import { createPrivateKey, sign } from 'node:crypto';

/**
 * The Test button for a game secret (H2c). Only the game can run it: the secret's value
 * never leaves the game. What is checked is written for a sign-in provider's client
 * (a field called clientSecret beside clientId and endpoints.tokenUrl, as in B3.1c):
 *  - OpenID providers: the discovery document of the issuer is fetched and must name it;
 *  - a token request with a code that cannot be valid. A provider that knows the client
 *    answers "invalid_grant" (the code is wrong, as expected). "invalid_client" or
 *    "unauthorized_client" means the client id or the secret is wrong. Twitch and Facebook
 *    answer in their own shapes, so they ask for an app token instead (client credentials):
 *    a token means the id and secret are right;
 *  - Apple: the key must be an EC P-256 private key, and the request is signed as a sign-in
 *    would sign it.
 * The answer is a sentence. It never holds the secret, nor anything the provider sent back
 * except a short error code that was checked against a list.
 */

export interface SecretTestResult {
  ok: boolean;
  message: string;
}

export interface SecretTestInput {
  path: string;
  /** The group's values in effect (secrets are not in them). */
  value: Record<string, unknown>;
  /** The secret itself, or undefined when it is not set. */
  secret: string | undefined;
  /** The redirect address of this client, as the provider's console must have it. */
  redirectUri?: string;
}

const TIMEOUT_MS = 8000;
const CODES = ['invalid_grant', 'invalid_client', 'unauthorized_client'];
const WRONG = 'unauthorized_client';

const valueAt = (value: unknown, path: string): unknown =>
  path
    .split('.')
    .filter(Boolean)
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      value,
    );

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
}

/** The most of an answer that is read: an address that streams on is cut off, not buffered. */
export const MAX_BODY = 64 * 1024;

/** The body as text, or undefined when it is longer than the cap (the stream is cancelled). */
export async function readCapped(res: Response, cap = MAX_BODY): Promise<string | undefined> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > cap) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function jsonOf(res: Response): Promise<Record<string, unknown>> {
  const text = await readCapped(res);
  if (text === undefined) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The error code the provider answered with, if it is one we know; never any other text. */
function codeOf(body: Record<string, unknown>): string | undefined {
  const code = body.error;
  return typeof code === 'string' && CODES.includes(code) ? code : undefined;
}

function reasonOf(err: unknown): string {
  const name = (err as Error).name;
  return name === 'TimeoutError' || name === 'AbortError'
    ? 'it did not answer in time'
    : 'it could not be reached';
}

const WRONG_SENTENCE =
  'The provider does not accept this client id and secret together. Check both in the provider’s console.';
const UNTOLD = (status: number) =>
  `The provider answered in a way that cannot be told apart (status ${status}).`;

const b64url = (v: Buffer | string): string => Buffer.from(v).toString('base64url');

/** Apple's client secret: a short token signed with the key (as modules/accounts makes it). */
function appleToken(key: string, teamId: string, keyId: string, clientId: string): string {
  const privateKey = createPrivateKey(key);
  const seconds = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const body = b64url(
    JSON.stringify({
      iss: teamId,
      iat: seconds,
      exp: seconds + 300,
      aud: 'https://appleid.apple.com',
      sub: clientId,
    }),
  );
  const signature = sign('sha256', Buffer.from(`${header}.${body}`), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${header}.${body}.${b64url(signature)}`;
}

/** Why a key cannot be Apple's, or undefined when it is an EC P-256 private key. */
function appleKeyProblem(key: string): string | undefined {
  try {
    const k = createPrivateKey(key);
    if (k.asymmetricKeyType !== 'ec' || k.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      return 'The key is not an EC P-256 private key. Paste the .p8 file that Apple gave you for Sign in with Apple.';
    }
    return undefined;
  } catch {
    return 'The text is not a private key. Open the .p8 file as text and paste all of it, from the BEGIN line to the END line. A certificate (.cer) or a cut-off key does not work.';
  }
}

export async function testSecret(i: SecretTestInput): Promise<SecretTestResult> {
  if (i.secret === undefined) return { ok: false, message: 'There is no key saved to test.' };
  if (!i.path.endsWith('clientSecret')) {
    return { ok: false, message: 'A test is not possible for this key.' };
  }
  const base = i.path.slice(0, -'clientSecret'.length);
  const provider = /(?:^|\.)(\w+)\.$/.exec(base)?.[1];
  const clientId = String(valueAt(i.value, `${base}clientId`) ?? '').trim();
  const tokenUrl = String(valueAt(i.value, `${base}endpoints.tokenUrl`) ?? '').trim();
  const issuer = String(valueAt(i.value, `${base}endpoints.issuer`) ?? '').trim();
  const kind = valueAt(i.value, `${base}endpoints.kind`);
  if (!clientId) {
    return { ok: false, message: 'Set the client id first (in the Client ID field of this card).' };
  }
  const redirect = i.redirectUri || 'http://localhost/key-test';
  let secret = i.secret;
  const worked: string[] = [];

  if (provider === 'apple') {
    const teamId = String(valueAt(i.value, `${base}teamId`) ?? '').trim();
    const keyId = String(valueAt(i.value, `${base}keyId`) ?? '').trim();
    if (!teamId || !keyId) {
      return { ok: false, message: 'Set the Team ID and the Key ID first (fields of this card).' };
    }
    const problem = appleKeyProblem(i.secret);
    if (problem) return { ok: false, message: problem };
    try {
      secret = appleToken(i.secret, teamId, keyId, clientId);
    } catch {
      return { ok: false, message: 'The key could not be used to sign. Paste the .p8 text again.' };
    }
    worked.push('the key is an EC P-256 private key');
  }
  if (!URL.canParse(tokenUrl) || !/^https?:$/.test(new URL(tokenUrl).protocol)) {
    return { ok: false, message: 'The token address in the settings is not a web address.' };
  }
  if (kind === 'oidc' && issuer) {
    try {
      const res = await call(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`);
      const text = res.ok ? await readCapped(res) : undefined;
      const doc =
        text === undefined ? undefined : (JSON.parse(text) as { issuer?: unknown } | null);
      if (!doc || typeof doc !== 'object' || doc.issuer !== issuer) {
        return {
          ok: false,
          message:
            'The provider’s discovery document was not found or does not name the issuer in the settings.',
        };
      }
      worked.push('the provider’s discovery document is right');
    } catch (err) {
      return {
        ok: false,
        message: `The provider’s discovery document could not be read: ${reasonOf(err)}.`,
      };
    }
  }
  const form = (extra: Record<string, string>) =>
    new URLSearchParams({ client_id: clientId, client_secret: secret, ...extra });
  const post = (body: URLSearchParams) =>
    call(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body,
    });
  const right = () => ({
    ok: true,
    message: `Works: ${[...worked, 'the provider knows this client id and secret'].join(', ')}.`,
  });
  try {
    if (provider === 'twitch' || provider === 'facebook') {
      // Their errors are not OAuth's: ask for an app token, which only a right pair gets.
      const res = await post(form({ grant_type: 'client_credentials' }));
      const body = await jsonOf(res);
      if (res.ok && typeof body.access_token === 'string') return right();
      const err = body.error as { type?: unknown; code?: unknown } | undefined;
      const message = String(body.message ?? '').toLowerCase();
      const facebookWrong =
        err !== null &&
        typeof err === 'object' &&
        err.type === 'OAuthException' &&
        [1, 101, 190].includes(Number(err.code));
      const twitchWrong = /invalid client/.test(message);
      if (facebookWrong || twitchWrong || codeOf(body) === 'invalid_client' || res.status === 401) {
        return { ok: false, message: WRONG_SENTENCE };
      }
      return { ok: false, message: UNTOLD(res.status) };
    }
    const res = await post(
      form({
        grant_type: 'authorization_code',
        code: 'kichicreator-key-test',
        redirect_uri: redirect,
      }),
    );
    const code = codeOf(await jsonOf(res));
    if (code === 'invalid_client' || code === WRONG || res.status === 401) {
      return { ok: false, message: WRONG_SENTENCE };
    }
    if (code === 'invalid_grant') return right();
    return { ok: false, message: UNTOLD(res.status) };
  } catch (err) {
    return { ok: false, message: `The token address could not be tried: ${reasonOf(err)}.` };
  }
}

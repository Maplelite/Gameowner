import type { JsonWebKey, KeyObject } from 'node:crypto';
import { nodeCrypto } from './node.js';
import { newToken } from './tokens.js';
import type { OidcProvider } from './provider.js';

/**
 * The OAuth 2 and OpenID Connect side of sign-in with other services (B3.1c), on
 * node:crypto and fetch only: the authorization code flow with PKCE, ID tokens checked
 * against the provider's published keys, and user pages for providers without ID tokens.
 * Every address comes from the settings, never from a request.
 */

/** Who the provider says signed in: its own id for them, never the email, is the key. */
export interface Profile {
  subject: string;
  email: string | null;
  /** The provider vouches that the person owns the email. */
  emailVerified: boolean;
}

/** Why a sign-in with a provider failed: logged for the operator, never shown in full. */
export class OAuthError extends Error {}

/**
 * The provider did not answer, or answered as broken (a timeout, a 5xx, not JSON, its keys
 * out of reach), or the game's own app settings are wrong (a refused client secret, a bad
 * Apple key). Not the player's doing: it never counts toward the login lockout.
 */
export class ProviderUnavailable extends OAuthError {}

/** A request to the provider; no answer at all is the provider's fault, not the player's. */
async function call(url: string, init: RequestInit, what: string): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new ProviderUnavailable(`${what}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const TIMEOUT_MS = 10_000;
/** Clocks may differ this much between the provider and this server. */
const SKEW_SECONDS = 60;

const b64url = (data: Buffer | string) => Buffer.from(data).toString('base64url');

/** A PKCE pair (RFC 7636, S256): the verifier stays here, the challenge goes out. */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = newToken();
  return { verifier, challenge: b64url(nodeCrypto.createHash('sha256').update(verifier).digest()) };
}

/** The provider's sign-in page for this attempt. */
export function authorizeUrl(
  p: OidcProvider,
  a: { state: string; nonce: string; challenge: string; redirectUri: string },
): string {
  const url = new URL(p.authorizeUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', p.clientId);
  url.searchParams.set('redirect_uri', a.redirectUri);
  url.searchParams.set('scope', p.scopes);
  url.searchParams.set('state', a.state);
  url.searchParams.set('code_challenge', a.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (p.kind === 'oidc') url.searchParams.set('nonce', a.nonce);
  return url.toString();
}

async function json(res: Response, what: string): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = JSON.parse(await res.text());
  } catch {
    throw new ProviderUnavailable(`${what}: not JSON (${res.status})`);
  }
  if (!res.ok || typeof body !== 'object' || body === null) {
    const error = (body as { error?: unknown } | null)?.error;
    const message = `${what}: ${res.status} ${typeof error === 'string' ? error : ''}`;
    // The game's app is refused (a wrong or missing secret): the settings, not the player.
    const config =
      res.status === 401 || error === 'invalid_client' || error === 'unauthorized_client';
    if (res.status >= 500 || (what === 'token' && config)) throw new ProviderUnavailable(message);
    throw new OAuthError(message);
  }
  return body as Record<string, unknown>;
}

/**
 * Apple's client secret: a short token signed with the developer's key (ES256), made
 * fresh for each sign-in. The key itself never leaves the server: without its team and
 * key ids, or with a key that is not an EC key, the sign-in stops here.
 */
export function appleSecret(
  p: OidcProvider,
  apple: { teamId: string; keyId: string },
  key: string,
  now = Date.now(),
): string {
  if (!apple.teamId.trim() || !apple.keyId.trim()) {
    throw new ProviderUnavailable('apple: teamId and keyId are not set');
  }
  let privateKey: KeyObject;
  try {
    privateKey = nodeCrypto.createPrivateKey(key);
  } catch {
    throw new ProviderUnavailable('apple: the client secret is not a private key');
  }
  if (privateKey.asymmetricKeyType !== 'ec') {
    throw new ProviderUnavailable('apple: the private key is not an EC key');
  }
  const seconds = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: apple.keyId }));
  const body = b64url(
    JSON.stringify({
      iss: apple.teamId,
      iat: seconds,
      exp: seconds + 300,
      aud: p.issuer,
      sub: p.clientId,
    }),
  );
  const signature = nodeCrypto.sign('sha256', Buffer.from(`${header}.${body}`), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${header}.${body}.${b64url(signature)}`;
}

/** Trades the code for tokens, with the PKCE verifier and the client secret. */
export async function exchangeCode(
  p: OidcProvider,
  a: { code: string; verifier: string; redirectUri: string; clientSecret?: string },
): Promise<{ idToken?: string; accessToken?: string }> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: a.code,
    redirect_uri: a.redirectUri,
    client_id: p.clientId,
    code_verifier: a.verifier,
  });
  if (p.apple) {
    // Apple's secret is made from the key; the key's text is never sent.
    if (!a.clientSecret) throw new ProviderUnavailable('apple: no private key');
    form.set('client_secret', appleSecret(p, p.apple, a.clientSecret));
  } else if (a.clientSecret) {
    form.set('client_secret', a.clientSecret);
  }
  const res = await call(
    p.tokenUrl,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: form.toString(),
    },
    'token',
  );
  const body = await json(res, 'token');
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return { idToken: str(body.id_token), accessToken: str(body.access_token) };
}

/** A field of a user page by dotted path (`data.0.id`). */
function at(value: unknown, path: string): unknown {
  let v = value;
  for (const part of path.split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = (v as Record<string, unknown>)[part];
  }
  return v;
}

const isTrue = (v: unknown) => v === true || v === 'true';

/**
 * The email in a user page or ID token, by the provider's field paths, and whether the
 * provider vouches for it: only for an email that is there, and only when the settings
 * name the field that says so (empty: never trusted).
 */
function emailOf(
  body: unknown,
  fields: OidcProvider['fields'],
): Pick<Profile, 'email' | 'emailVerified'> {
  const value = fields.email ? at(body, fields.email) : undefined;
  const email = typeof value === 'string' && value.trim() ? value.trim() : null;
  return {
    email,
    emailVerified:
      email !== null && fields.emailVerified !== '' && isTrue(at(body, fields.emailVerified)),
  };
}

/** Who signed in, from a provider's user page (Discord, Facebook: no ID token). */
export async function fetchProfile(p: OidcProvider, accessToken: string): Promise<Profile> {
  const res = await call(
    p.userinfoUrl,
    {
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
        // Twitch's user pages ask for the app's id as well; others ignore it.
        'client-id': p.clientId,
      },
    },
    'userinfo',
  );
  const body = await json(res, 'userinfo');
  const subject = at(body, p.fields.subject);
  if ((typeof subject !== 'string' && typeof subject !== 'number') || subject === '') {
    throw new OAuthError('userinfo: no id');
  }
  return { subject: String(subject), ...emailOf(body, p.fields) };
}

// ------------------------------------------------------------------ ID tokens

const ALGORITHMS = { RS256: 'RSA', ES256: 'EC' } as const;
type Algorithm = keyof typeof ALGORITHMS;

interface Jwk extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

const KEYS_TTL_MS = 3_600_000;
/**
 * A key id the kept set does not have fetches the set again (providers rotate keys), at
 * most this often, so made-up ids cannot make the server hammer the provider.
 */
const REFETCH_MS = 60_000;

/** The providers' published signing keys (JWKS), kept an hour and fetched again for a new key. */
export class SigningKeys {
  private readonly sets = new Map<string, { keys: Jwk[]; fetchedAt: number }>();
  private readonly missedAt = new Map<string, number>();

  clear(): void {
    this.sets.clear();
    this.missedAt.clear();
  }

  private async fetch(url: string): Promise<Jwk[]> {
    const res = await call(url, { headers: { accept: 'application/json' } }, 'jwks');
    if (!res.ok) throw new ProviderUnavailable(`jwks: ${res.status}`);
    const body = await json(res, 'jwks');
    const keys = Array.isArray(body.keys) ? (body.keys as Jwk[]) : [];
    this.sets.set(url, { keys, fetchedAt: Date.now() });
    return keys;
  }

  async find(url: string, kid: string | undefined, alg: Algorithm): Promise<KeyObject> {
    const pick = (keys: Jwk[]) => {
      const fits = keys.filter(
        (k) =>
          k.kty === ALGORITHMS[alg] &&
          (k.alg === undefined || k.alg === alg) &&
          (k.use === undefined || k.use === 'sig') &&
          (alg !== 'ES256' || k.crv === 'P-256'),
      );
      // A token without a key id is checked only against a set of one key.
      return kid === undefined
        ? fits.length === 1
          ? fits[0]
          : undefined
        : fits.find((k) => k.kid === kid);
    };
    const cached = this.sets.get(url);
    const now = Date.now();
    const fresh = cached !== undefined && now - cached.fetchedAt < KEYS_TTL_MS;
    let key = fresh ? pick(cached.keys) : undefined;
    if (!key && fresh && now - (this.missedAt.get(url) ?? 0) >= REFETCH_MS) {
      this.missedAt.set(url, now);
      key = pick(await this.fetch(url));
    } else if (!fresh) key = pick(await this.fetch(url));
    if (!key) throw new OAuthError(`jwks: no key ${kid ?? '(none)'} for ${alg}`);
    return nodeCrypto.createPublicKey({ key: key, format: 'jwk' });
  }
}

export type Claims = Record<string, unknown> & { sub: string };

function part(text: string | undefined, what: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(Buffer.from(text ?? '', 'base64url').toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // Falls through.
  }
  throw new OAuthError(`id token: bad ${what}`);
}

/**
 * Checks an ID token (OpenID Connect core 3.1.3.7): signed RS256 or ES256 by one of the
 * provider's published keys (never `none` or a shared secret), issued by the provider, for
 * one of the game's client ids, not expired, and carrying `nonce` when one is expected.
 */
export async function verifyIdToken(
  p: OidcProvider,
  keys: SigningKeys,
  token: string,
  nonce: ((value: unknown) => boolean) | null,
  now = Date.now(),
): Promise<Claims> {
  const pieces = token.split('.');
  if (pieces.length !== 3) throw new OAuthError('id token: not a JWT');
  const [h, b, s] = pieces as [string, string, string];
  const header = part(h, 'header');
  const alg = header.alg;
  if (alg !== 'RS256' && alg !== 'ES256') throw new OAuthError(`id token: alg ${String(alg)}`);
  const kid = typeof header.kid === 'string' ? header.kid : undefined;
  const key = await keys.find(p.jwksUrl, kid, alg);
  const good = nodeCrypto.verify(
    'sha256',
    Buffer.from(`${h}.${b}`),
    alg === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key,
    Buffer.from(s, 'base64url'),
  );
  if (!good) throw new OAuthError('id token: bad signature');

  const claims = part(b, 'body');
  // Google writes its issuer with or without the scheme.
  const issuers = [p.issuer, p.issuer.replace(/^https:\/\//, '')];
  if (typeof claims.iss !== 'string' || !issuers.includes(claims.iss)) {
    throw new OAuthError(`id token: issuer ${String(claims.iss)}`);
  }
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.some((a) => typeof a === 'string' && p.audiences.includes(a))) {
    throw new OAuthError('id token: audience');
  }
  // With several audiences, the party it was issued to must be one of the game's.
  if (aud.length > 1 && (typeof claims.azp !== 'string' || !p.audiences.includes(claims.azp))) {
    throw new OAuthError('id token: authorized party');
  }
  const seconds = now / 1000;
  if (typeof claims.exp !== 'number' || claims.exp < seconds - SKEW_SECONDS) {
    throw new OAuthError('id token: expired');
  }
  if (typeof claims.iat === 'number' && claims.iat > seconds + SKEW_SECONDS) {
    throw new OAuthError('id token: issued in the future');
  }
  if (typeof claims.nbf === 'number' && claims.nbf > seconds + SKEW_SECONDS) {
    throw new OAuthError('id token: not yet valid');
  }
  if (nonce && !nonce(claims.nonce)) throw new OAuthError('id token: nonce');
  if (typeof claims.sub !== 'string' || claims.sub === '') throw new OAuthError('id token: sub');
  return claims as Claims;
}

/**
 * Who signed in, from checked ID token claims: `sub`, and the email by the same field
 * settings as a user page (`email` and `email_verified` for the known providers).
 */
export function profileOf(claims: Claims, fields: OidcProvider['fields']): Profile {
  return { subject: claims.sub, ...emailOf(claims, fields) };
}

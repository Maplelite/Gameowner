import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';

/** A person signed in at the fake provider. */
export interface FakeUser {
  sub: string;
  email?: string;
  email_verified?: boolean;
}

interface Code {
  clientId: string;
  redirectUri: string;
  challenge: string;
  nonce?: string;
  user: FakeUser;
  used: boolean;
}

/** Apple's way: the client secret is an ES256 token signed with the developer's key. */
export interface AppleClient {
  teamId: string;
  keyId: string;
  publicKey: KeyObject;
}

/**
 * A sign-in provider for tests (B3.1c), on 127.0.0.1 with no network: an OpenID Connect
 * provider (authorize, token, keys) that also answers as a plain OAuth 2 one (a user page,
 * Discord's shape). It signs real RS256 (or ES256) ID tokens with keys made at start,
 * checks the client secret (or Apple's signed one), the redirect address and the PKCE
 * verifier like a real one, and lets the test choose who signs in next, sign tokens of its
 * own, and break it (an outage).
 */
export class FakeProvider {
  readonly clientId = 'game-web';
  readonly clientSecret = randomBytes(16).toString('hex');
  readonly kid = 'key-1';
  private readonly codes = new Map<string, Code>();
  private readonly tokens = new Map<string, FakeUser>();
  private readonly keys: { kid: string; privateKey: KeyObject; publicKey: KeyObject }[];
  private readonly ec = { kid: 'ec-1', ...generateKeyPairSync('ec', { namedCurve: 'P-256' }) };
  /** How ID tokens are signed: RS256 with the newest RSA key, or ES256 with an EC key. */
  alg: 'RS256' | 'ES256' = 'RS256';
  /** Set: the token endpoint checks Apple's signed client secret instead of `clientSecret`. */
  apple: AppleClient | null = null;
  /** Endpoints that answer this status instead (a provider that is down). */
  readonly broken: { token?: number; jwks?: number; userinfo?: number } = {};
  /** How often the key set was fetched. */
  jwksFetches = 0;
  /** Who signs in at the next authorize; the test changes it. */
  user: FakeUser = { sub: 'person-1', email: 'ana@example.com', email_verified: true };
  /** The player turns the sign-in down. */
  deny = false;
  /** What the token endpoint got, to check that the secret and verifier were sent. */
  readonly exchanges: Record<string, string>[] = [];
  /** Changes the next ID token's claims (a broken or hostile provider). */
  tamper: ((claims: Record<string, unknown>) => Record<string, unknown>) | null = null;

  private constructor(
    private readonly server: Server,
    readonly url: string,
  ) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.keys = [{ kid: this.kid, privateKey, publicKey }];
  }

  get issuer(): string {
    return this.url;
  }

  static async start(): Promise<FakeProvider> {
    const made: { provider?: FakeProvider } = {};
    const server = createServer((req, res) => {
      made.provider!.handle(req).then(
        (out) => {
          res.writeHead(out.status, {
            'content-type': 'application/json',
            ...(out.location && { location: out.location }),
          });
          res.end(out.body === undefined ? '' : JSON.stringify(out.body));
        },
        (err: unknown) => {
          res.writeHead(500);
          res.end(String(err));
        },
      );
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    made.provider = new FakeProvider(server, `http://127.0.0.1:${port}`);
    return made.provider;
  }

  close(): Promise<void> {
    return new Promise((done) => this.server.close(() => done()));
  }

  /** The accounts settings for this provider in a slot (`other`, or a preset's). */
  settings(kind: 'oidc' | 'oauth2' = 'oidc', extra: Record<string, unknown> = {}) {
    return {
      enabled: true,
      label: 'Test',
      clientId: this.clientId,
      audiences: ['game-android'],
      endpoints: {
        kind,
        scopes: kind === 'oidc' ? 'openid email' : 'identify email',
        issuer: this.issuer,
        authorizeUrl: `${this.url}/authorize`,
        tokenUrl: `${this.url}/token`,
        jwksUrl: `${this.url}/jwks`,
        userinfoUrl: `${this.url}/userinfo`,
        subject: 'id',
        email: 'email',
        // The ID token's claim, or the user page's field (Discord's name for it).
        emailVerified: kind === 'oidc' ? 'email_verified' : 'verified',
      },
      ...extra,
    };
  }

  /** A new signing key: tokens are signed with it, and the key set lists both. */
  rotate(): string {
    const kid = `key-${this.keys.length + 1}`;
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.keys.unshift({ kid, privateKey, publicKey });
    return kid;
  }

  /**
   * An ID token: RS256 with the current key, for the web client id, valid for an hour,
   * unless `claims` or `header` say otherwise. `key` signs with another key (a forger).
   */
  idToken(
    claims: Record<string, unknown> = {},
    options: { header?: Record<string, unknown>; key?: KeyObject; unsigned?: boolean } = {},
  ): string {
    const now = Math.floor(Date.now() / 1000);
    const key = this.alg === 'ES256' ? this.ec : this.keys[0]!;
    const header = { alg: this.alg, typ: 'JWT', kid: key.kid, ...options.header };
    const body = {
      iss: this.issuer,
      aud: this.clientId,
      sub: this.user.sub,
      iat: now,
      exp: now + 3600,
      ...(this.user.email !== undefined && { email: this.user.email }),
      ...(this.user.email_verified !== undefined && { email_verified: this.user.email_verified }),
      ...claims,
    };
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const data = `${b64(header)}.${b64(body)}`;
    if (options.unsigned) return `${data}.`;
    const signature = sign('sha256', Buffer.from(data), {
      key: options.key ?? key.privateKey,
      ...(this.alg === 'ES256' && !options.key && { dsaEncoding: 'ieee-p1363' as const }),
    });
    return `${data}.${signature.toString('base64url')}`;
  }

  private async handle(
    req: IncomingMessage,
  ): Promise<{ status: number; body?: unknown; location?: string }> {
    const url = new URL(req.url ?? '/', this.url);
    const down = this.broken[url.pathname.slice(1) as keyof FakeProvider['broken']];
    if (down) return { status: down, body: { error: 'temporarily_unavailable' } };
    if (req.method === 'GET' && url.pathname === '/authorize') return this.authorize(url);
    if (req.method === 'POST' && url.pathname === '/token') return this.token(req);
    if (req.method === 'GET' && url.pathname === '/jwks') {
      this.jwksFetches++;
      return {
        status: 200,
        body: {
          keys: [
            ...this.keys.map((k) => ({
              ...k.publicKey.export({ format: 'jwk' }),
              kid: k.kid,
              alg: 'RS256',
              use: 'sig',
            })),
            { ...this.ec.publicKey.export({ format: 'jwk' }), kid: this.ec.kid, alg: 'ES256' },
          ],
        },
      };
    }
    if (req.method === 'GET' && url.pathname === '/userinfo') {
      const user = this.tokens.get(req.headers.authorization?.replace(/^Bearer /, '') ?? '');
      if (!user) return { status: 401, body: { error: 'invalid_token' } };
      return {
        status: 200,
        body: { id: user.sub, email: user.email ?? null, verified: user.email_verified ?? false },
      };
    }
    return { status: 404, body: { error: 'not_found' } };
  }

  /** The player is signed in already and agrees at once (or turns it down). */
  private authorize(url: URL) {
    const q = (k: string) => url.searchParams.get(k) ?? '';
    const back = new URL(q('redirect_uri'));
    back.searchParams.set('state', q('state'));
    if (this.deny) {
      back.searchParams.set('error', 'access_denied');
      return { status: 302, location: back.toString() };
    }
    if (q('response_type') !== 'code' || q('code_challenge_method') !== 'S256') {
      return { status: 400, body: { error: 'invalid_request' } };
    }
    const code = randomBytes(12).toString('hex');
    this.codes.set(code, {
      clientId: q('client_id'),
      redirectUri: q('redirect_uri'),
      challenge: q('code_challenge'),
      nonce: url.searchParams.get('nonce') ?? undefined,
      user: { ...this.user },
      used: false,
    });
    back.searchParams.set('code', code);
    return { status: 302, location: back.toString() };
  }

  private async token(req: IncomingMessage) {
    let text = '';
    for await (const chunk of req) text += String(chunk);
    const form = Object.fromEntries(new URLSearchParams(text));
    this.exchanges.push(form);
    const code = this.codes.get(form.code ?? '');
    const challenge = createHash('sha256')
      .update(form.code_verifier ?? '')
      .digest('base64url');
    const client = this.apple
      ? this.appleSecretOk(form.client_secret ?? '', form.client_id ?? '')
      : form.client_secret === this.clientSecret;
    // A wrong client secret is the game's settings: 401, as real providers answer.
    if (!client) return { status: 401, body: { error: 'invalid_client' } };
    if (
      form.grant_type !== 'authorization_code' ||
      !code ||
      code.used ||
      form.client_id !== code.clientId ||
      form.redirect_uri !== code.redirectUri ||
      challenge !== code.challenge
    ) {
      return { status: 400, body: { error: 'invalid_grant' } };
    }
    code.used = true;
    const access = randomBytes(12).toString('hex');
    this.tokens.set(access, code.user);
    const previous = this.user;
    this.user = code.user;
    const claims = { ...(code.nonce && { nonce: code.nonce }) };
    const idToken = this.idToken(this.tamper ? this.tamper(claims) : claims);
    this.user = previous;
    return {
      status: 200,
      body: { access_token: access, token_type: 'Bearer', expires_in: 3600, id_token: idToken },
    };
  }

  /** Apple's client secret: ES256 by the team's key, for this client, not expired. */
  private appleSecretOk(secret: string, clientId: string): boolean {
    const apple = this.apple!;
    const [h, b, sig] = secret.split('.');
    if (!h || !b || !sig) return false;
    const read = (part: string) =>
      JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
    const header = read(h);
    const body = read(b);
    const signed = verify(
      'sha256',
      Buffer.from(`${h}.${b}`),
      { key: apple.publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sig, 'base64url'),
    );
    return (
      signed &&
      header.alg === 'ES256' &&
      header.kid === apple.keyId &&
      body.iss === apple.teamId &&
      body.sub === clientId &&
      body.aud === this.issuer &&
      typeof body.exp === 'number' &&
      body.exp > Date.now() / 1000
    );
  }
}

/**
 * The cookies a test browser keeps, by name, as a browser does on one host: each goes back
 * only to paths under its `Path`, and until its `Max-Age` or `Expires` (B3.1c: the sign-in
 * cookie lives under /api/accounts/oauth only).
 */
export class CookieJar {
  private readonly values = new Map<string, { value: string; path: string; until: number }>();

  take(res: Response): void {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(';');
      const [name, ...value] = pair!.trim().split('=');
      const attr = (key: string) =>
        attrs
          .map((a) => a.trim())
          .find((a) => a.toLowerCase().startsWith(`${key}=`))
          ?.slice(key.length + 1);
      const maxAge = attr('max-age');
      const expires = attr('expires');
      const until =
        maxAge !== undefined
          ? Date.now() + Number(maxAge) * 1000
          : expires !== undefined
            ? Date.parse(expires)
            : Infinity;
      if (until <= Date.now()) this.values.delete(name!);
      else this.values.set(name!, { value: value.join('='), path: attr('path') ?? '/', until });
    }
  }

  /** A cookie's value, whatever its path. */
  get(name: string): string | undefined {
    const c = this.values.get(name);
    return c && c.until > Date.now() ? c.value : undefined;
  }

  set(name: string, value: string, path = '/'): void {
    this.values.set(name, { value, path, until: Infinity });
  }

  delete(name: string): void {
    this.values.delete(name);
  }

  /** The Cookie header for a request to `url` (an address or a path). */
  header(url: string): string {
    const path = new URL(url, 'http://localhost').pathname;
    const fits = (p: string) =>
      path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`) || p === '/';
    return [...this.values]
      .filter(([, c]) => c.until > Date.now() && fits(c.path))
      .map(([k, c]) => `${k}=${c.value}`)
      .join('; ');
  }
}

/**
 * A browser's trip through a provider sign-in: the game's start route, the provider's
 * page, and the game's callback, following no redirect on its own. Returns where the
 * callback sent the browser (the client's /account/sign-in page, with its query).
 */
export async function providerTrip(
  server: { url(path: string): string },
  provider: string,
  jar: CookieJar,
  start: { path?: string; url?: string } = {},
): Promise<URL> {
  const get = async (url: string) => {
    const res = await fetch(url, { redirect: 'manual', headers: { cookie: jar.header(url) } });
    jar.take(res);
    return res;
  };
  let authorize = start.url;
  if (!authorize) {
    const begun = await get(server.url(start.path ?? `/api/accounts/oauth/${provider}/start`));
    if (begun.status !== 302) throw new Error(`start answered ${begun.status}`);
    authorize = begun.headers.get('location')!;
  }
  const consented = await get(authorize);
  if (consented.status !== 302) throw new Error(`provider answered ${consented.status}`);
  const callback = new URL(consented.headers.get('location')!);
  // The redirect address names the public URL; the test server is the same place.
  const back = await get(server.url(callback.pathname + callback.search));
  if (back.status !== 302) throw new Error(`callback answered ${back.status}`);
  return new URL(back.headers.get('location')!);
}

import { generateKeyPairSync, verify } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  appleSecret,
  OAuthError,
  profileOf,
  ProviderUnavailable,
  SigningKeys,
  verifyIdToken,
} from '../src/oauth.js';
import type { Provider } from '../src/providers.js';
import { FakeProvider } from '../../../tests/support/oidc.js';

let fake: FakeProvider;

beforeAll(async () => {
  fake = await FakeProvider.start();
});

afterAll(async () => {
  await fake.close();
});

afterEach(() => {
  vi.useRealTimers();
  fake.alg = 'RS256';
  delete fake.broken.jwks;
});

const FIELDS = { subject: 'id', email: 'email', emailVerified: 'email_verified' };

/** The fake provider as sign-in sees it, for the web client and the Android app. */
const provider = (over: Partial<Provider> = {}): Provider => ({
  id: 'other',
  label: 'Test',
  clientId: 'game-web',
  audiences: ['game-web', 'game-android'],
  kind: 'oidc',
  scopes: 'openid email',
  issuer: fake.issuer,
  authorizeUrl: `${fake.url}/authorize`,
  tokenUrl: `${fake.url}/token`,
  jwksUrl: `${fake.url}/jwks`,
  userinfoUrl: `${fake.url}/userinfo`,
  fields: FIELDS,
  ...over,
});

const check = (token: string, p = provider(), keys = new SigningKeys()) =>
  verifyIdToken(p, keys, token, null);

describe('ID tokens (B3.1c)', () => {
  it('takes several audiences only when the party it was issued to is the game', async () => {
    await expect(check(fake.idToken({ aud: ['game-web', 'another-game'] }))).rejects.toThrow(
      'authorized party',
    );
    await expect(
      check(fake.idToken({ aud: ['game-web', 'another-game'], azp: 'another-game' })),
    ).rejects.toThrow('authorized party');
    await expect(
      check(fake.idToken({ aud: ['game-web', 'another-game'], azp: 'game-android' })),
    ).resolves.toMatchObject({ sub: 'person-1' });
  });

  it('refuses a token issued, or valid, only in the future beyond a minute of clock skew', async () => {
    const now = Math.floor(Date.now() / 1000);
    await expect(check(fake.idToken({ iat: now + 3600 }))).rejects.toThrow('in the future');
    await expect(check(fake.idToken({ nbf: now + 3600 }))).rejects.toThrow('not yet valid');
    await expect(check(fake.idToken({ iat: now + 30, nbf: now + 30 }))).resolves.toBeTruthy();
    await expect(check(fake.idToken({ exp: now - 30 }))).resolves.toBeTruthy();
    await expect(check(fake.idToken({ exp: now - 90 }))).rejects.toThrow('expired');
  });

  it("takes Google's issuer written without its scheme, and no other", async () => {
    const google = provider({ issuer: 'https://accounts.example.com' });
    await expect(
      check(fake.idToken({ iss: 'accounts.example.com' }), google),
    ).resolves.toBeTruthy();
    await expect(
      check(fake.idToken({ iss: 'https://accounts.example.com' }), google),
    ).resolves.toBeTruthy();
    await expect(check(fake.idToken({ iss: 'evil.example.com' }), google)).rejects.toThrow(
      'issuer',
    );
  });

  it('checks ES256 tokens against an EC key, and never an RSA signature under its name', async () => {
    fake.alg = 'ES256';
    await expect(check(fake.idToken())).resolves.toMatchObject({ sub: 'person-1' });
    fake.alg = 'RS256';
    await expect(
      check(fake.idToken({}, { header: { alg: 'ES256', kid: 'ec-1' } })),
    ).rejects.toThrow('bad signature');
  });

  it('fetches the key set again for a new key at most once a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const keys = new SigningKeys();
    const start = fake.jwksFetches;
    await check(fake.idToken(), provider(), keys);
    await check(fake.idToken(), provider(), keys);
    expect(fake.jwksFetches - start).toBe(1);
    // Made-up key ids: one fetch, then none until a minute has gone.
    const unknown = () => check(fake.idToken({}, { header: { kid: 'made-up' } }), provider(), keys);
    await expect(unknown()).rejects.toThrow('no key made-up');
    await expect(unknown()).rejects.toThrow('no key made-up');
    expect(fake.jwksFetches - start).toBe(2);
    vi.setSystemTime(Date.now() + 61_000);
    // The provider rotated its key meanwhile: the new one is found.
    fake.rotate();
    await expect(check(fake.idToken(), provider(), keys)).resolves.toBeTruthy();
    expect(fake.jwksFetches - start).toBe(3);
  });

  it("calls the provider unavailable when its keys are out of reach, never the player's fault", async () => {
    fake.broken.jwks = 500;
    const down = check(fake.idToken());
    await expect(down).rejects.toBeInstanceOf(ProviderUnavailable);
    const nowhere = check(fake.idToken(), provider({ jwksUrl: 'http://127.0.0.1:9/jwks' }));
    await expect(nowhere).rejects.toBeInstanceOf(ProviderUnavailable);
    delete fake.broken.jwks;
    // A bad token is the player's: an OAuth error, not an outage.
    const forged = check(fake.idToken({ aud: 'another-game' }));
    await expect(forged).rejects.toBeInstanceOf(OAuthError);
    await expect(forged).rejects.not.toBeInstanceOf(ProviderUnavailable);
  });
});

describe('the email a provider gives (B3.1c)', () => {
  it('is vouched for only when it is there and the field the settings name says so', () => {
    expect(profileOf({ sub: 'a', email_verified: true }, FIELDS)).toEqual({
      subject: 'a',
      email: null,
      emailVerified: false,
    });
    expect(profileOf({ sub: 'a', email: 'a@example.com', email_verified: 'true' }, FIELDS)).toEqual(
      { subject: 'a', email: 'a@example.com', emailVerified: true },
    );
    const distrusted = { ...FIELDS, emailVerified: '' };
    expect(
      profileOf({ sub: 'a', email: 'a@example.com', email_verified: true }, distrusted),
    ).toMatchObject({ emailVerified: false });
    const nested = { ...FIELDS, email: 'data.mail', emailVerified: 'data.ok' };
    expect(
      profileOf({ sub: 'a', data: { mail: 'a@example.com', ok: true } }, nested),
    ).toMatchObject({ email: 'a@example.com', emailVerified: true });
  });
});

describe("Apple's client secret (B3.1c)", () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = ec.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const apple = () =>
    provider({ issuer: 'https://appleid.apple.com', clientId: 'com.example.game' });

  it('is a short ES256 token signed with the key, for the app, to Apple', () => {
    const now = Date.UTC(2026, 9, 31, 12);
    const secret = appleSecret(apple(), { teamId: 'TEAM123', keyId: 'KEY456' }, pem, now);
    const [h, b, s] = secret.split('.') as [string, string, string];
    const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    expect(read(h)).toEqual({ alg: 'ES256', kid: 'KEY456' });
    expect(read(b)).toEqual({
      iss: 'TEAM123',
      iat: now / 1000,
      exp: now / 1000 + 300,
      aud: 'https://appleid.apple.com',
      sub: 'com.example.game',
    });
    const signed = verify(
      'sha256',
      Buffer.from(`${h}.${b}`),
      { key: ec.publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(s, 'base64url'),
    );
    expect(signed).toBe(true);
  });

  it('is never made without its ids or from a key that is not an EC private key', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString();
    const cases: [{ teamId: string; keyId: string }, string][] = [
      [{ teamId: 'TEAM123', keyId: '' }, pem],
      [{ teamId: '', keyId: 'KEY456' }, pem],
      [{ teamId: 'TEAM123', keyId: 'KEY456' }, 'not a key'],
      [{ teamId: 'TEAM123', keyId: 'KEY456' }, rsa],
    ];
    for (const [ids, key] of cases) {
      expect(() => appleSecret(apple(), ids, key)).toThrow(ProviderUnavailable);
    }
  });
});

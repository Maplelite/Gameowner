import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  hashPassword,
  hashToken,
  lockSeconds,
  newToken,
  newTotpSecret,
  OAuthError,
  pkce,
  profileOf,
  SigningKeys,
  totp,
  verifyIdToken,
  verifyPassword,
  verifyPasswordOrDummy,
  verifyTotp,
  type OidcProvider,
} from '../src/index.js';

describe('tokens', () => {
  it('makes distinct tokens and stores only a stable hash', () => {
    const a = newToken();
    expect(a).not.toBe(newToken());
    expect(hashToken(a)).toBe(hashToken(a));
    expect(hashToken(a)).not.toContain(a);
  });
  it('round-trips base32 and refuses bad text', () => {
    const buf = Buffer.from('hello world');
    expect(base32Decode(base32Encode(buf)).equals(buf)).toBe(true);
    expect(() => base32Decode('not*base32')).toThrow('invalid base32');
  });
});

describe('TOTP (RFC 6238)', () => {
  const rfc = Buffer.from('12345678901234567890');
  it('matches the RFC test vector', () => {
    expect(totp(rfc, 59_000, 8)).toBe('94287082');
  });
  it('accepts one step of drift either way, and no more', () => {
    const secret = newTotpSecret();
    const now = 1_700_000_000_000;
    const at = (ms: number) => totp(base32Decode(secret), ms);
    expect(verifyTotp(secret, at(now), now)).toBe(true);
    expect(verifyTotp(secret, at(now - 30_000), now)).toBe(true);
    expect(verifyTotp(secret, at(now + 30_000), now)).toBe(true);
    expect(verifyTotp(secret, at(now - 90_000), now)).toBe(false);
    expect(verifyTotp(secret, at(now + 90_000), now)).toBe(false);
  });
  it('refuses a code that is not six digits', () => {
    const secret = newTotpSecret();
    expect(verifyTotp(secret, '12345')).toBe(false);
    expect(verifyTotp(secret, 'abcdef')).toBe(false);
  });
});

describe('passwords', () => {
  it('verifies the right password and refuses a wrong one', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(stored.startsWith('$argon2')).toBe(true);
    expect(await verifyPassword(stored, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(stored, 'wrong horse battery')).toBe(false);
  });
  it('fails for a missing hash, even for the dummy password', async () => {
    expect(await verifyPasswordOrDummy(null, 'anything')).toBe(false);
    expect(await verifyPasswordOrDummy(undefined, 'not a real password')).toBe(false);
    const stored = await hashPassword('abcdefghij');
    expect(await verifyPasswordOrDummy(stored, 'abcdefghij')).toBe(true);
    expect(await verifyPasswordOrDummy(stored, 'abcdefghik')).toBe(false);
  });
});

describe('lockout', () => {
  it('has no delay inside the free failures, then doubles up to the maximum', () => {
    expect([1, 2, 3, 4, 5].map((n) => lockSeconds(n, 3, 3600))).toEqual([0, 0, 0, 2, 4]);
    expect(lockSeconds(30, 3, 3600)).toBe(3600);
  });
});

describe('ID tokens', () => {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'ES256', use: 'sig' };
  const provider: OidcProvider = {
    audiences: ['app'],
    clientId: 'app',
    kind: 'oidc',
    scopes: 'openid',
    issuer: 'https://issuer.test',
    authorizeUrl: 'https://issuer.test/authorize',
    tokenUrl: 'https://issuer.test/token',
    jwksUrl: 'https://issuer.test/jwks',
    userinfoUrl: 'https://issuer.test/userinfo',
    fields: { subject: 'id', email: 'email', emailVerified: 'email_verified' },
  };
  const now = 1_700_000_000_000;
  const token = (claims: Record<string, unknown>, header: Record<string, unknown> = {}) => {
    const h = b64({ alg: 'ES256', kid: 'k1', ...header });
    const b = b64({
      iss: provider.issuer,
      aud: 'app',
      sub: 'u1',
      exp: now / 1000 + 600,
      email: 'a@b.test',
      email_verified: true,
      ...claims,
    });
    const s = sign('sha256', Buffer.from(`${h}.${b}`), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    return `${h}.${b}.${s.toString('base64url')}`;
  };
  const keys = () => {
    const k = new SigningKeys();
    const real = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })) as typeof fetch;
    return { k, restore: () => (globalThis.fetch = real) };
  };
  const check = async (t: string, nonce: ((v: unknown) => boolean) | null = null) => {
    const { k, restore } = keys();
    try {
      return await verifyIdToken(provider, k, t, nonce, now);
    } finally {
      restore();
    }
  };

  it('accepts a good ES256 token and reads the profile', async () => {
    const claims = await check(token({}));
    expect(profileOf(claims, provider.fields)).toEqual({
      subject: 'u1',
      email: 'a@b.test',
      emailVerified: true,
    });
  });
  it.each([
    ['a wrong issuer', { iss: 'https://evil.test' }],
    ['a wrong audience', { aud: 'other' }],
    ['an expired token', { exp: now / 1000 - 3600 }],
    ['a token from the future', { iat: now / 1000 + 3600 }],
    ['a token not yet valid', { nbf: now / 1000 + 3600 }],
    ['a missing subject', { sub: '' }],
  ])('refuses %s', async (_name, claims) => {
    await expect(check(token(claims))).rejects.toBeInstanceOf(OAuthError);
  });
  it('refuses a wrong nonce, a bad signature, alg none and a shared-secret alg', async () => {
    await expect(check(token({ nonce: 'a' }), (v) => v === 'b')).rejects.toThrow('nonce');
    const good = token({});
    const bad = `${good.slice(0, good.lastIndexOf('.'))}.${Buffer.alloc(64).toString('base64url')}`;
    await expect(check(bad)).rejects.toThrow('bad signature');
    await expect(check(token({}, { alg: 'none' }))).rejects.toThrow('alg none');
    await expect(check(token({}, { alg: 'HS256' }))).rejects.toThrow('alg HS256');
  });
  it('makes a PKCE pair whose challenge is the hash of the verifier', () => {
    const { verifier, challenge } = pkce();
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });
});

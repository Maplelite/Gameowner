import { verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decode, signRevocations } from '@mmorpg/licence';
import { build, iso, type World } from './helpers.js';
import { checkEs256, es256PublicKey } from '../src/keys.js';

function claims(w: World, overrides: Record<string, unknown> = {}) {
  const iat = Math.floor(w.clock.now.getTime() / 1000);
  return { sub: 'p_1', aud: 'client_1', iat, exp: iat + 300, nonce: 'abc', ...overrides };
}

async function reason(w: World, client = 'client_1', overrides: Record<string, unknown> = {}) {
  const result = await w.signer.signIdToken({ client, claims: claims(w, overrides) });
  return result.ok ? 'signed' : result.reason;
}

describe('ID tokens', () => {
  it('signs a token for a client on the list that checks with the certified ES256 key', async () => {
    const w = await build();
    await w.signer.addClient('client_1');
    const result = await w.signer.signIdToken({ client: 'client_1', claims: claims(w) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [header, payload, signature] = result.value.token.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
      alg: 'ES256',
      typ: 'JWT',
      kid: 'oidc-2026-11',
    });
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString());
    expect(body.iss).toBe('https://hub.test');
    expect(body.aud).toBe('client_1');
    const key = es256PublicKey(w.oidc.publicKey);
    expect(key && checkEs256(key, Buffer.from(`${header}.${payload}`), signature)).toBe(true);
    // A standard JWT library reads the signature as raw r and s.
    expect(decode(signature)?.length).toBe(64);
    expect(
      key &&
        verify(
          'sha256',
          Buffer.from(`${header}.${payload}`),
          { key, dsaEncoding: 'ieee-p1363' },
          decode(signature) as Buffer,
        ),
    ).toBe(true);
  });

  it('refuses a client that is not on the list', async () => {
    const w = await build();
    expect(await reason(w, 'client_1')).toBe('client-unknown');
    await w.signer.addClient('client_1');
    expect(await reason(w, 'client_1')).toBe('signed');
    expect(await reason(w, 'client_2', { aud: 'client_2' })).toBe('client-unknown');
  });

  it('refuses a malformed client id when adding one', async () => {
    const w = await build();
    expect((await w.signer.addClient('')).ok).toBe(false);
    expect((await w.signer.addClient('has space')).ok).toBe(false);
  });

  it('caps the clients added per hour', async () => {
    const w = await build({ limits: { clientsPerHour: 2 } });
    expect((await w.signer.addClient('a')).ok).toBe(true);
    expect((await w.signer.addClient('b')).ok).toBe(true);
    const third = await w.signer.addClient('c');
    expect(third.ok ? 'added' : third.reason).toBe('fleet-cap');
  });

  it('caps the rate per client and for the fleet, and lets a minute pass', async () => {
    const w = await build({ limits: { idTokensPerClientPerMinute: 2, idTokensFleetPerMinute: 3 } });
    await w.signer.addClient('client_1');
    await w.signer.addClient('client_2');
    expect(await reason(w)).toBe('signed');
    expect(await reason(w)).toBe('signed');
    expect(await reason(w)).toBe('id-token-rate');
    expect(await reason(w, 'client_2', { aud: 'client_2' })).toBe('signed');
    expect(await reason(w, 'client_2', { aud: 'client_2' })).toBe('id-token-rate'); // fleet cap
    await w.signer.shipLog();
    w.clock.advance(61_000);
    expect(await reason(w)).toBe('signed');
  });

  it("refuses claims that are not the signer's to give", async () => {
    const w = await build();
    await w.signer.addClient('client_1');
    expect(await reason(w, 'client_1', { aud: 'client_2' })).toBe('id-token-claims');
    expect(await reason(w, 'client_1', { aud: ['client_1', 'client_2'] })).toBe('id-token-claims');
    expect(await reason(w, 'client_1', { iss: 'https://evil.test' })).toBe('id-token-claims');
    expect(await reason(w, 'client_1', { sub: '' })).toBe('id-token-claims');
    expect(await reason(w, 'client_1', { sub: undefined })).toBe('id-token-claims');
    const iat = Math.floor(w.clock.now.getTime() / 1000);
    expect(await reason(w, 'client_1', { exp: iat + 601 })).toBe('id-token-claims');
    expect(await reason(w, 'client_1', { exp: iat })).toBe('id-token-claims');
    expect(await reason(w, 'client_1', { iat: iat - 3600, exp: iat - 3500 })).toBe(
      'id-token-claims',
    );
    expect(await reason(w, 'client_1', { iat: 1.5 })).toBe('id-token-claims');
    expect(await reason(w, 'client_1', { big: 'x'.repeat(9000) })).toBe('id-token-claims');
  });

  it('signs nothing once the OpenID Connect key is revoked', async () => {
    const w = await build();
    await w.signer.addClient('client_1');
    const list = signRevocations(w.root.privateKey, {
      v: 1,
      number: 1,
      issuedAt: iso(w.clock.now),
      keys: ['oidc-2026-11'],
      licences: [],
    });
    expect((await w.signer.acceptRevocations(list)).ok).toBe(true);
    expect(await reason(w)).toBe('key-unusable');
  });
});

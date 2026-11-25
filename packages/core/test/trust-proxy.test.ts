import { describe, expect, it } from 'vitest';
import { configFromEnv } from '../src/config.js';

/**
 * Behind Caddy on a VPS install every player came from 127.0.0.1 (security audit, 19 November):
 * one shared sign-in lockout, one connection cap. The install says it is a VPS install
 * (KICHI_SITE_MIRROR), and then one proxy is trusted unless TRUST_PROXY says otherwise.
 */
describe('the proxy in front', () => {
  it('is trusted on a VPS install, unless TRUST_PROXY says otherwise, and not elsewhere', () => {
    const base = { DATABASE_URL: 'postgres://x@localhost/x' };
    expect(
      configFromEnv({ ...base, KICHI_SITE_MIRROR: '/var/lib/kichicreator-site' }).trustProxy,
    ).toBe(1);
    expect(
      configFromEnv({ ...base, KICHI_SITE_MIRROR: '/var/lib/kichicreator-site', TRUST_PROXY: '0' })
        .trustProxy,
    ).toBe(0);
    expect(configFromEnv({ ...base }).trustProxy).toBe(0);
  });
});

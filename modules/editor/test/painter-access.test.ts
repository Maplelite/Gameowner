import { afterEach, describe, expect, it } from 'vitest';
import accounts from '@mmorpg/module-accounts';
import editor from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/** The editor's Painter button (W0x): shown to accounts that can edit, where Painter is served. */

let ts: TestServer | undefined;

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

async function accessOf(role: string, painter = true): Promise<{ painter?: boolean }> {
  await resetDatabase();
  ts = testServer([accounts, editor], { painter });
  await ts.server.start();
  const cookie = await signUp(ts, 'maker@example.com');
  if (role) {
    await ts.server.executeCommand('accounts.role', { email: 'maker@example.com', role });
  }
  const res = await fetch(ts.server.url('/api/editor/access'), { headers: { cookie } });
  return (await res.json()) as { painter?: boolean };
}

describe('the editor tells the page whether Painter is open to this account', () => {
  it('is yes for a role that can edit, no for one that cannot, and no where Painter is off', async () => {
    expect((await accessOf('designer')).painter).toBe(true);
    await ts?.server.stop();
    expect((await accessOf('', true)).painter).toBe(false);
    await ts?.server.stop();
    expect((await accessOf('admin', false)).painter).toBe(false);
  }, 90_000);
});

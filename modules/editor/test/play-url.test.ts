import { afterEach, describe, expect, it } from 'vitest';
import accounts from '@mmorpg/module-accounts';
import editor from '../src/index.js';
import { buildManifest } from '../src/web-app.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/** Play from here goes to the game, which is at /play when the website is at the front (W0w; /client before 13 November). */

let ts: TestServer | undefined;

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

async function playUrl(website: boolean): Promise<string> {
  await resetDatabase();
  ts = testServer([accounts, editor], website ? { website: true } : {});
  await ts.server.start();
  const cookie = await signUp(ts, 'maker@example.com');
  const r = await ts.server.commands.execute(
    'accounts.role',
    { email: 'maker@example.com', role: 'admin' },
    { kind: 'console', roles: [] },
  );
  expect(r.ok).toBe(true);
  const res = await fetch(ts.server.url('/api/editor/access'), { headers: { cookie } });
  expect(res.status).toBe(200);
  return ((await res.json()) as { playUrl: string }).playUrl;
}

describe('Play from here with the website', () => {
  it('opens the game at /play when the website is on, and where it was when it is off', async () => {
    expect(await playUrl(true)).toMatch(/\/play$/);
    await ts?.server.stop();
    expect(await playUrl(false)).not.toMatch(/\/play$/);
  }, 60_000);

  it("keeps the installed app's identity when the game moves to /play/", () => {
    const input = {
      kind: 'game' as const,
      settings: {
        appName: '',
        appShortName: '',
        appIcon: '',
        appThemeColour: '',
        appBackgroundColour: '',
      },
      gameName: 'Test',
    };
    const off = buildManifest(input);
    const on = buildManifest({ ...input, website: true });
    expect(on.id).toBe(off.id);
    expect([on.start_url, on.scope]).toEqual(['/play/', '/play/']);
    expect(off.start_url).toBe('/');
  });
});

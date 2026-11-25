import { afterEach, describe, expect, it } from 'vitest';
import accounts from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { SIGN_UP } from '../../../tests/support/accounts.js';

// L16: where the account mails link, and what they call the game.

let ts: TestServer;
afterEach(async () => {
  await ts.server.stop();
});

async function boot(config: Parameters<typeof testServer>[1], publicUrl: string) {
  await resetDatabase();
  ts = testServer([accounts], config);
  await ts.server.start();
  await ts.server.settings.set('accounts', { publicUrl });
}

const post = (path: string, body: unknown) =>
  fetch(ts.server.url(`/api/accounts${path}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const mails = () =>
  ts.logs
    .filter((l) => l.msg === 'mail')
    .map((l) => ({ subject: String(l.data?.subject), text: String(l.data?.text) }));

const EMAIL = 'ana@example.com';
const PASSWORD = 'correct horse battery';

async function allKinds() {
  expect((await post('/register', { email: EMAIL, password: PASSWORD, ...SIGN_UP })).status).toBe(
    201,
  );
  await post('/password/forgot', { email: EMAIL });
  await post('/delete/request', { email: EMAIL });
  return mails();
}

describe('the links in account mails (L16)', () => {
  it('a game with a website links to its own website pages and keeps its own name', async () => {
    await boot({ website: true }, 'https://play.example.com');
    const [verify] = await allKinds();
    expect(verify!.subject).toBe('Confirm your email for Sample Realm');
    expect(verify!.text).toContain('https://play.example.com/#/account/verify?token=');
    expect(verify!.text).not.toContain('/client');
  });

  it('a game without a website keeps the game client pages', async () => {
    await boot({ website: false }, 'https://play.example.com');
    const [verify] = await allKinds();
    expect(verify!.text).toContain('https://play.example.com/account/verify?token=');
  });
});

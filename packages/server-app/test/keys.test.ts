import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Manager } from '../src/manager.js';
import { startPanel, type Panel } from '../src/panel.js';
import { loadSettings } from '../src/settings.js';
import { FakeDoor } from './support/fake-door.js';

/**
 * Keys and tokens (H2c): the page's routes, the app's own token, the game's keys through the
 * local door (a stand-in for the game here; the real door is tested in packages/core) and the
 * Test button against a stand-in for GitHub. No real key, no real service.
 */

const TOKEN = 'github_pat_11ABCDEFG0planted_release_token_xyz';
const GAME_SECRET = 'planted-game-secret-7d1f9a';
const DOOR_TOKEN = 'door-token-for-tests-0123456789abcdef';

let home: string;
let manager: Manager;
let panel: Panel;
let door: FakeDoor;
let github: FakeGitHub;

/** A stand-in for GitHub's API: one repository that wants one token. */
class FakeGitHub {
  server!: Server;
  url = '';
  mode: 'ok' | 'bad-token' | 'no-access' | 'limited' = 'ok';
  seen: (string | undefined)[] = [];
  async start() {
    this.server = createServer((req, res) => {
      this.seen.push(req.headers.authorization);
      const status = { ok: 200, 'bad-token': 401, 'no-access': 404, limited: 403 }[this.mode];
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(status === 200 ? '[]' : JSON.stringify({ message: 'Bad credentials' }));
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'keys-'));
  door = new FakeDoor();
  github = new FakeGitHub();
  await Promise.all([door.start(), github.start()]);
  manager = new Manager({ home, appDir: home, releaseApi: github.url });
  await manager.init();
  // As if the game were running on the door's port, with the app's token for it.
  const inside = manager as unknown as Record<string, unknown>;
  inside.status = 'running';
  inside.adminToken = DOOR_TOKEN;
  inside.settings = {
    ...(inside.settings as object),
    gamePort: door.port,
    releaseRepo: 'owner/private-releases',
  };
  panel = await startPanel(manager, { port: 0 });
});

afterEach(async () => {
  await panel.close();
  door.server.close();
  github.server.close();
  await rm(home, { recursive: true, force: true });
});

const call = async (path: string, body?: unknown, raw?: string) => {
  const res = await fetch(new URL(path, panel.url), {
    method: body === undefined && raw === undefined ? 'GET' : 'POST',
    headers: { 'x-panel-token': panel.token, 'content-type': 'application/json' },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Record<string, unknown> };
};
type Keys = {
  keys: { id: string; name: string; set: boolean; changedAt: string | null }[];
  gameNote: string | null;
};
const keys = async () => (await call('/api/keys')).json as unknown as Keys;
const find = (k: Keys, id: string) => k.keys.find((x) => x.id === id)!;
const logText = () => JSON.stringify(manager.logsSince(0));

describe('the app’s own token (the release token)', () => {
  it('is set, replaced and removed from the panel, and kept in app.json for the app’s user only', async () => {
    expect(find(await keys(), 'app:releaseToken')).toMatchObject({ set: false, changedAt: null });

    const set = await call('/api/keys/set', { id: 'app:releaseToken', value: TOKEN });
    expect(set.status).toBe(200);
    expect(find(set.json as unknown as Keys, 'app:releaseToken')).toMatchObject({
      set: true,
      changedAt: expect.any(String),
    });
    const file = join(home, 'data', 'app.json');
    expect(JSON.parse(await readFile(file, 'utf8')).releaseToken).toBe(TOKEN);
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);

    await call('/api/keys/set', { id: 'app:releaseToken', value: `${TOKEN}2` });
    expect(JSON.parse(await readFile(file, 'utf8')).releaseToken).toBe(`${TOKEN}2`);

    const gone = await call('/api/keys/clear', { id: 'app:releaseToken' });
    expect(find(gone.json as unknown as Keys, 'app:releaseToken')).toMatchObject({ set: false });
    expect(JSON.parse(await readFile(file, 'utf8')).releaseToken).toBe('');
  });

  it('is never in a response, the page, the status, the log or an error', async () => {
    const seen = [(await call('/api/keys/set', { id: 'app:releaseToken', value: TOKEN })).text];
    seen.push((await call('/api/keys')).text, (await call('/api/status')).text);
    seen.push(await (await fetch(panel.url)).text());
    // An error from a bad value, from a bad request, from a test that fails.
    seen.push(
      (await call('/api/keys/set', { id: 'app:releaseToken', value: `${TOKEN} not a token` })).text,
    );
    seen.push(
      (
        await call(
          '/api/keys/set',
          { id: 'app:releaseToken' },
          `{"id":"app:releaseToken","value":"${TOKEN}`,
        )
      ).text,
    );
    github.mode = 'bad-token';
    seen.push((await call('/api/keys/test', { id: 'app:releaseToken' })).text);
    github.mode = 'no-access';
    seen.push((await call('/api/keys/test', { id: 'app:releaseToken' })).text);
    await call('/api/keys/clear', { id: 'app:releaseToken' });
    seen.push(logText());
    for (const text of seen) expect(text).not.toContain(TOKEN);
    expect(logText()).toContain('Release token (read-only) saved.');
  });

  it('refuses a request body that is not JSON with a sentence that does not quote it', async () => {
    const res = await call('/api/keys/set', undefined, `{"id":"x","value":"${GAME_SECRET}`);
    expect(res.status).toBe(400);
    expect(res.text).not.toContain(GAME_SECRET);
    expect(res.json.error).toMatch(/could not be read/);
  });

  it('closes an app.json that was left readable by others', async () => {
    if (process.platform === 'win32') return;
    const file = join(home, 'data', 'app.json');
    await chmod(file, 0o644);
    await loadSettings(file);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    // A temp file an older version left behind (readable by others) is removed at start,
    // and a save never writes into a file that is already there.
    await writeFile(`${file}.tmp`, 'old', { mode: 0o644 });
    await loadSettings(file);
    await expect(stat(`${file}.tmp`)).rejects.toThrow();
    await writeFile(`${file}.tmp`, 'old', { mode: 0o644 });
    await manager.keys.set('app:releaseToken', TOKEN);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readFile(`${file}.tmp`, 'utf8')).toBe('old');
    const left = (await readdir(join(home, 'data'))).filter((n) => n.endsWith('.tmp'));
    expect(left).toEqual(['app.json.tmp']);
  });

  it('puts the release page’s old field away: the page has one place for the token', async () => {
    const html = await (await fetch(panel.url)).text();
    expect(html).toContain('Keys and tokens');
    expect(html).not.toContain('id="s-token"');
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
    expect(() => new Function(script)).not.toThrow();
  });

  it('tests the token against the release repository and says plainly what worked', async () => {
    expect((await call('/api/keys/test', { id: 'app:releaseToken' })).json).toMatchObject({
      ok: false,
      message: 'There is no token saved to test.',
    });
    await call('/api/keys/set', { id: 'app:releaseToken', value: TOKEN });

    github.mode = 'bad-token';
    const wrong = (await call('/api/keys/test', { id: 'app:releaseToken' })).json;
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toMatch(/GitHub refused this token/);

    github.mode = 'no-access';
    expect((await call('/api/keys/test', { id: 'app:releaseToken' })).json.message).toMatch(
      /could not find owner\/private-releases/,
    );

    github.mode = 'limited';
    expect((await call('/api/keys/test', { id: 'app:releaseToken' })).json.message).toMatch(
      /limiting/,
    );

    github.mode = 'ok';
    const right = (await call('/api/keys/test', { id: 'app:releaseToken' })).json;
    expect(right).toMatchObject({ ok: true });
    expect(right.message).toMatch(/can read the releases of owner\/private-releases/);
    // The token went to GitHub, as a bearer, and only there.
    expect(new Set(github.seen)).toEqual(new Set([`Bearer ${TOKEN}`]));
  });
});

describe('the game’s keys, through the local door', () => {
  const id = 'game:accounts:signIn.google.clientSecret';

  it('lists what the game marks as secret, in plain words, with its state', async () => {
    const k = await keys();
    expect(k.gameNote).toBeNull();
    expect(find(k, id)).toMatchObject({ name: 'Google sign-in: client secret', set: false });
    const mail = find(k, 'game:server:mail.password') as unknown as { forLater: boolean };
    expect(mail.forLater).toBe(true);
    // The steps say where to get it.
    const google = (await call('/api/keys')).json.keys as { id: string; steps: string[] }[];
    expect(google.find((x) => x.id === id)!.steps.join(' ')).toMatch(/console\.cloud\.google\.com/);
  });

  it('sets, replaces and removes one, always with the app’s bearer token', async () => {
    await call('/api/keys/set', { id, value: GAME_SECRET });
    expect(door.values.get('signIn.google.clientSecret')).toBe(GAME_SECRET);
    expect(find(await keys(), id).set).toBe(true);
    await call('/api/keys/set', { id, value: `${GAME_SECRET}2` });
    expect(door.values.get('signIn.google.clientSecret')).toBe(`${GAME_SECRET}2`);
    await call('/api/keys/clear', { id });
    expect(find(await keys(), id).set).toBe(false);
    expect(new Set(door.auth)).toEqual(new Set([`Bearer ${DOOR_TOKEN}`]));
  });

  it('shows a key that is set in the game (for example in the editor) as set', async () => {
    door.values.set('signIn.google.clientSecret', 'from-the-editor');
    door.fields[0]!.set = true;
    door.fields[0]!.updatedAt = '2026-11-08T10:00:00.000Z';
    expect(find(await keys(), id)).toMatchObject({
      set: true,
      changedAt: '2026-11-08T10:00:00.000Z',
    });
  });

  it('is never in a response, the page, the status or the log', async () => {
    const seen = [(await call('/api/keys/set', { id, value: GAME_SECRET })).text];
    seen.push((await call('/api/keys')).text, (await call('/api/keys/test', { id })).text);
    seen.push((await call('/api/status')).text, await (await fetch(panel.url)).text());
    // Errors: an unknown key, the mail password, a value that is too long, a door that is down.
    seen.push((await call('/api/keys/set', { id: 'game:accounts:nope', value: GAME_SECRET })).text);
    seen.push(
      (await call('/api/keys/set', { id: 'game:server:mail.password', value: GAME_SECRET })).text,
    );
    seen.push((await call('/api/keys/set', { id, value: GAME_SECRET.repeat(2000) })).text);
    door.down = true;
    seen.push((await call('/api/keys/set', { id, value: GAME_SECRET })).text);
    seen.push((await call('/api/keys')).text, logText());
    for (const text of seen) expect(text).not.toContain(GAME_SECRET);
    // Nothing of it in the app's folder either: the game keeps it, not the app.
    expect(await readFile(join(home, 'data', 'app.json'), 'utf8')).not.toContain(GAME_SECRET);
  });

  it('lists the Save to GitHub token with its words and a Test', async () => {
    const k = (await call('/api/keys')).json.keys as {
      id: string;
      name: string;
      canTest: boolean;
      steps: string[];
    }[];
    const gh = k.find((x) => x.id === 'game:editor:github.token')!;
    expect(gh).toMatchObject({ name: 'Save to GitHub token', canTest: true });
    expect(gh.steps.join(' ')).toMatch(/Contents to Read and write/);
    door.values.set('github.token', 'right');
    door.fields.find((f) => f.path === 'github.token')!.set = true;
    expect((await call('/api/keys/test', { id: 'game:editor:github.token' })).json).toMatchObject({
      ok: true,
    });
  });

  it('passes the game’s own Test through and refuses the keys that have none', async () => {
    await call('/api/keys/set', { id, value: 'wrong' });
    expect((await call('/api/keys/test', { id })).json).toMatchObject({ ok: false });
    await call('/api/keys/set', { id, value: 'right' });
    expect((await call('/api/keys/test', { id })).json).toMatchObject({ ok: true });
    expect((await call('/api/keys/test', { id: 'game:server:mail.password' })).json).toMatchObject({
      ok: false,
      message: expect.stringMatching(/not possible/),
    });
  });

  it('says in words when the game is stopped or its door is closed', async () => {
    door.down = true;
    expect((await keys()).gameNote).toMatch(/game answered 503/);
    (manager as unknown as Record<string, unknown>).status = 'stopped';
    const stopped = await keys();
    expect(stopped.gameNote).toMatch(/Launch the server/);
    expect(stopped.keys.map((k) => k.id)).toEqual(['app:releaseToken']);
    const res = await call('/api/keys/set', { id, value: GAME_SECRET });
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/not running/);
  });

  it('refuses an empty value and a key it does not know', async () => {
    expect((await call('/api/keys/set', { id, value: '   ' })).json.error).toMatch(/first/);
    expect((await call('/api/keys/set', { id: 'nope', value: 'x' })).status).toBe(400);
    expect((await call('/api/keys/set', { id: 'app:secretsKey', value: 'x' })).status).toBe(400);
    expect(JSON.parse(await readFile(join(home, 'data', 'app.json'), 'utf8')).secretsKey).not.toBe(
      'x',
    );
  });
});

describe('the port of the running game', () => {
  const id = 'game:accounts:signIn.google.clientSecret';

  it('sends keys and the door token to the port the game runs on, never to a port saved for the next start', async () => {
    (manager as unknown as Record<string, unknown>).runningPort = door.port;
    const other = createServer((req, res) => {
      req.on('data', () => undefined);
      res.end('{}');
    });
    const heard: string[] = [];
    other.on('request', (req) =>
      heard.push(`${req.method} ${req.url} ${req.headers.authorization}`),
    );
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
    const next = (other.address() as AddressInfo).port;
    try {
      const settings = (await call('/api/status')).json.settings as Record<string, unknown>;
      expect((await call('/api/settings', { ...settings, gamePort: next })).status).toBe(200);
      expect((await call('/api/status')).json.settings).toMatchObject({ gamePort: next });
      await call('/api/keys/set', { id, value: GAME_SECRET });
      expect(door.values.get('signIn.google.clientSecret')).toBe(GAME_SECRET);
      expect(find(await keys(), id).set).toBe(true);
      await call('/api/sign-in');
      expect(heard).toEqual([]);
    } finally {
      other.close();
    }
  });
});

describe('the sign-in cards', () => {
  type Card = {
    id: string;
    enabled: boolean;
    clientId: string;
    redirectUri: string;
    steps: string[];
    secret: { id: string; name: string; set: boolean; section?: string };
  };
  type SignIn = { available: boolean; note: string | null; publicUrl: string; providers: Card[] };
  const view = async () => (await call('/api/sign-in')).json as unknown as SignIn;

  it('shows a card per provider with its redirect address, steps and secret row', async () => {
    const v = await view();
    expect(v).toMatchObject({ available: true, publicUrl: 'https://play.example.com' });
    const google = v.providers.find((p) => p.id === 'google')!;
    expect(google.redirectUri).toBe('https://play.example.com/api/accounts/oauth/google/callback');
    expect(google.steps.join(' ')).toMatch(/Authorized redirect URIs/);
    expect(google.secret).toMatchObject({
      id: 'game:accounts:signIn.google.clientSecret',
      name: 'Client secret',
      set: false,
      section: 'signin',
    });
    const apple = v.providers.find((p) => p.id === 'apple')!;
    expect(apple.secret.name).toMatch(/\.p8/);
    expect(apple.steps.join(' ')).toMatch(/Services ID/);
    // The general list leaves the sign-in secrets to the cards.
    const general = (await keys()).keys.filter(
      (k) => (k as { section?: string }).section === 'signin',
    );
    expect(general.map((k) => k.id)).toContain('game:accounts:signIn.google.clientSecret');
  });

  it('saves a provider’s plain settings and the public address through the door, and says why when the game refuses', async () => {
    const refused = await call('/api/sign-in/settings', { provider: 'google', enabled: true });
    expect(refused.status).toBe(400);
    expect(refused.json.error).toMatch(/Needed to turn it on/);
    await call('/api/sign-in/settings', {
      provider: 'google',
      clientId: ' abc.apps ',
      enabled: true,
    });
    expect(door.saves.at(-1)).toEqual({ provider: 'google', clientId: 'abc.apps', enabled: true });
    expect((await view()).providers[0]).toMatchObject({ enabled: true, clientId: 'abc.apps' });
    await call('/api/sign-in/settings', { publicUrl: 'https://play.pocketms.com/' });
    expect((await view()).providers[0]!.redirectUri).toBe(
      'https://play.pocketms.com/api/accounts/oauth/google/callback',
    );
    expect((await call('/api/sign-in/settings', { publicUrl: 'ftp://x' })).status).toBe(400);
    expect((await call('/api/sign-in/settings', { clientId: 5 })).status).toBe(400);
  });

  it('says when saving a changed client id removed the secret, and keeps it when the id is the same', async () => {
    const secretId = 'game:accounts:signIn.google.clientSecret';
    await call('/api/sign-in/settings', { provider: 'google', clientId: 'one' });
    await call('/api/keys/set', { id: secretId, value: GAME_SECRET });
    const same = await call('/api/sign-in/settings', { provider: 'google', clientId: 'one' });
    expect(same.json.cleared).toEqual([]);
    const changed = await call('/api/sign-in/settings', { provider: 'google', clientId: 'two' });
    expect(changed.json.cleared).toEqual([secretId]);
    expect((changed.json as unknown as SignIn).providers[0]!.secret.set).toBe(false);
    expect(changed.text).not.toContain(GAME_SECRET);
  });

  it('keeps one public address: the card writes Settings’ too, Settings writes the game’s, and empty goes back to the default', async () => {
    await call('/api/sign-in/settings', { publicUrl: 'https://play.pocketms.com/' });
    expect(door.saves.at(-1)).toEqual({ publicUrl: 'https://play.pocketms.com' });
    expect((await call('/api/status')).json.settings).toMatchObject({
      publicUrl: 'https://play.pocketms.com',
    });
    const settings = (await call('/api/status')).json.settings as Record<string, unknown>;
    await call('/api/settings', { ...settings, publicUrl: 'https://other.example.com' });
    expect(door.saves.at(-1)).toEqual({ publicUrl: 'https://other.example.com' });
    // Empty on the card goes back to the default, which is Settings' address now.
    expect((await call('/api/sign-in/settings', { publicUrl: '  ' })).status).toBe(200);
    expect(door.saves.at(-1)).toEqual({ publicUrl: 'https://other.example.com' });
    // Clearing Settings' address reaches the game too, as an empty one (its launch default).
    await call('/api/settings', { ...settings, publicUrl: '' });
    expect(door.saves.at(-1)).toEqual({ publicUrl: '' });
  });

  it('gives the game Settings’ address at launch, and says so when the game refuses it', async () => {
    // Settings was changed while the game was stopped; the game kept a card-saved address.
    (manager as unknown as { settings: { publicUrl: string } }).settings.publicUrl =
      'https://b.example.com';
    await (manager as unknown as { syncPublicAddress(): Promise<void> }).syncPublicAddress();
    expect(door.saves.at(-1)).toEqual({ publicUrl: 'https://b.example.com' });
    door.down = true;
    await (manager as unknown as { syncPublicAddress(): Promise<void> }).syncPublicAddress();
    expect(logText()).toMatch(/public address was not updated/);
  });

  it('sets and tests the secret through the same key routes, and never shows it', async () => {
    const id = 'game:accounts:signIn.google.clientSecret';
    const seen = [(await call('/api/keys/set', { id, value: GAME_SECRET })).text];
    expect((await view()).providers[0]!.secret.set).toBe(true);
    seen.push((await call('/api/sign-in')).text, (await call('/api/keys/test', { id })).text);
    seen.push(await (await fetch(panel.url)).text(), logText());
    for (const text of seen) expect(text).not.toContain(GAME_SECRET);
  });

  it('is not there while the game is stopped', async () => {
    (manager as unknown as Record<string, unknown>).status = 'stopped';
    expect(await view()).toMatchObject({ available: false, note: expect.stringMatching(/Launch/) });
  });

  it('is in the page: a section, a public address field and a redirect address with a copy button', async () => {
    const html = await (await fetch(panel.url)).text();
    for (const id of ['signin-card', 'signin-url', 'signin-url-save'])
      expect(html).toContain(`id="${id}"`);
    expect(html).toContain('Redirect address');
    expect(html).toMatch(/exactly/);
  });
});

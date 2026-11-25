import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gameEnv, readableLine } from '../src/game.js';
import {
  checkEditable,
  checkReleaseRepo,
  checkReleaseToken,
  DEFAULT_RELEASE_REPO,
  defaultBackupSettings,
  loadSettings,
} from '../src/settings.js';

let dir: string | undefined;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('app settings', () => {
  it('makes the secrets once and keeps them', async () => {
    dir = await mkdtemp(join(tmpdir(), 'app-settings-'));
    const file = join(dir, 'data', 'app.json');
    const first = await loadSettings(file);
    expect(Buffer.from(first.secretsKey, 'base64')).toHaveLength(32);
    expect(first.databasePassword.length).toBeGreaterThanOrEqual(24);
    expect(first.gamePort).toBe(3000);
    const again = await loadSettings(file);
    expect(again).toEqual(first);
    expect(JSON.parse(await readFile(file, 'utf8')).secretsKey).toBe(first.secretsKey);
  });

  it('checks what is typed in the form with sentences', () => {
    expect(
      checkEditable({
        staffEmail: ' me@example.com ',
        gamePort: '3001',
        publicUrl: 'https://a.b/',
      }),
    ).toEqual({
      staffEmail: 'me@example.com',
      gamePort: 3001,
      publicUrl: 'https://a.b',
      website: false,
      tunnel: false,
      releaseRepo: 'maplelite/kichicreator-releases',
      // A form without the backup settings (H4g) gets the defaults.
      backups: defaultBackupSettings(),
    });
    expect(checkEditable({ gamePort: 3000, tunnel: true }).tunnel).toBe(true);
    expect(() => checkEditable({ staffEmail: 'nope', gamePort: 3000 })).toThrow(/email/);
    expect(() => checkEditable({ staffEmail: '', gamePort: 80 })).toThrow(/port/);
    expect(() => checkEditable({ staffEmail: '', gamePort: 7777 })).toThrow(/7777/);
    expect(() => checkEditable({ staffEmail: '', gamePort: 3000, publicUrl: 'ftp://x' })).toThrow(
      /address/,
    );
  });
});

describe('the game process', () => {
  const input = {
    databaseUrl: 'postgres://x',
    port: 3000,
    secretsKey: 'k',
    staffEmail: '',
    publicUrl: '',
    adminToken: 't'.repeat(30),
    clientDir: 'packages/client-web/dist',
    editorDir: 'packages/editor/dist',
  };

  it('gets what production sets (Dockerfile and docker-compose.pc.yml)', () => {
    const env = gameEnv(input, { STAFF_EMAIL: 'old@x.y', RESET_DATABASE: 'word', PATH: 'p' });
    expect(env).toMatchObject({
      NODE_ENV: 'production',
      SERVER_ROLE: 'live',
      SEED_EMPTY: '1',
      GAME_WORLD: 'opening',
      DEMO_WORLD: '0',
      SECOND_PASSWORD: 'optional',
      TWO_STEP: 'off',
      CLIENT_DIR: 'packages/client-web/dist',
      EDITOR_DIR: 'packages/editor/dist',
      DATABASE_URL: 'postgres://x',
      PORT: '3000',
      SECRETS_KEY: 'k',
      PUBLIC_URL: 'http://localhost:3000',
      PATH: 'p',
    });
    expect(env.STAFF_EMAIL).toBeUndefined();
    expect(env.RESET_DATABASE).toBeUndefined();
    expect(gameEnv({ ...input, staffEmail: 'me@x.y', publicUrl: 'https://p.q' }, {})).toMatchObject(
      {
        STAFF_EMAIL: 'me@x.y',
        PUBLIC_URL: 'https://p.q',
      },
    );
  });

  it('asks for the authenticator code when a public address is set, unless told otherwise', () => {
    expect(gameEnv(input, {}).TWO_STEP).toBe('off');
    expect(gameEnv({ ...input, publicUrl: 'https://p.q' }, {}).TWO_STEP).toBe('on');
    // The environment the app was started from decides either way.
    expect(gameEnv({ ...input, publicUrl: 'https://p.q' }, { TWO_STEP: 'off' }).TWO_STEP).toBe(
      'off',
    );
    expect(gameEnv(input, { TWO_STEP: 'on' }).TWO_STEP).toBe('on');
  });

  it('puts the website at the front of the address only when the owner says so (W0w)', () => {
    // Off by default, so every other game stays as it is.
    expect(checkEditable({ gamePort: 3000 }).website).toBe(false);
    expect(checkEditable({ gamePort: 3000, website: true }).website).toBe(true);
    expect(checkEditable({ gamePort: 3000, website: 'true' }).website).toBe(true);
    expect(gameEnv(input, { WEBSITE: '1' }).WEBSITE).toBeUndefined();
    expect(gameEnv({ ...input, website: true }, {}).WEBSITE).toBe('1');
    expect(gameEnv({ ...input, website: false }, {}).WEBSITE).toBeUndefined();
  });

  it('trusts the tunnel proxy only when the owner says players come through one', () => {
    expect(gameEnv(input, { TRUST_PROXY: '5' }).TRUST_PROXY).toBeUndefined();
    expect(gameEnv({ ...input, tunnel: true }, {}).TRUST_PROXY).toBe('1');
  });

  it('shows the JSON log as plain lines', () => {
    expect(
      readableLine(
        '{"t":"2026-11-07T17:43:46.418Z","level":"info","scope":"core","msg":"server started","port":3000,"modules":["a"]}',
      ),
    ).toBe('INFO core: server started port=3000 modules=["a"]');
    expect(readableLine('boot failed: no')).toBe('boot failed: no');
    expect(readableLine('{broken')).toBe('{broken');
  });
});

describe('the release source', () => {
  it('defaults to the public releases repository and no token', async () => {
    dir = await mkdtemp(join(tmpdir(), 'settings-'));
    const s = await loadSettings(join(dir, 'app.json'));
    expect(s.releaseRepo).toBe(DEFAULT_RELEASE_REPO);
    expect(s.releaseToken).toBe('');
  });

  it('keeps the source when a form that does not carry it is saved', () => {
    const form = { staffEmail: '', gamePort: 3000, publicUrl: '', tunnel: false };
    expect(checkEditable(form, { releaseRepo: 'a/b' }).releaseRepo).toBe('a/b');
    expect(checkEditable({ ...form, releaseRepo: 'c/d' }, { releaseRepo: 'a/b' }).releaseRepo).toBe(
      'c/d',
    );
  });

  it('takes owner/name, also as a GitHub address, and nothing else', () => {
    expect(checkReleaseRepo(' maplelite/my-game ')).toBe('maplelite/my-game');
    expect(checkReleaseRepo('https://github.com/maplelite/my-game.git')).toBe('maplelite/my-game');
    for (const bad of [
      '',
      'nobody',
      'a/b/c',
      'a b/c',
      '../etc',
      'a/b?x=1',
      'a/b#c',
      'a//b',
      '/a/b',
    ]) {
      expect(() => checkReleaseRepo(bad), bad).toThrow(/owner\/name/);
    }
  });

  it('takes a token that looks like one, keeps the saved one when empty', () => {
    expect(checkReleaseToken(undefined)).toBeUndefined();
    expect(checkReleaseToken('   ')).toBeUndefined();
    expect(checkReleaseToken(' github_pat_AB12-cd_34 ')).toBe('github_pat_AB12-cd_34');
    expect(() => checkReleaseToken('two words')).toThrow(/GitHub token/);
    expect(() => checkReleaseToken('x'.repeat(300))).toThrow(/GitHub token/);
    expect(() => checkReleaseToken('line\nbreak')).toThrow(/GitHub token/);
  });
});

describe('temp files a crash left behind', () => {
  it('are removed at start, the old fixed name too, and nothing else is', async () => {
    dir = await mkdtemp(join(tmpdir(), 'settings-'));
    const file = join(dir, 'app.json');
    await loadSettings(file);
    const left = ['app.json.1234.0123456789ab.tmp', 'app.json.tmp'];
    const keep = ['app.json.notes', 'other.json.1234.0123456789ab.tmp', 'app.json.12.xyz.tmp'];
    for (const n of [...left, ...keep]) await writeFile(join(dir, n), '{"releaseToken":"old"}');
    await loadSettings(file);
    const names = await readdir(dir);
    for (const n of left) expect(names).not.toContain(n);
    for (const n of [...keep, 'app.json']) expect(names).toContain(n);
  });
});

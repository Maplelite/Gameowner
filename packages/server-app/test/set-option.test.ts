import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { applySettingOptions, defaultSettings, loadSettings } from '../src/settings.js';

/**
 * The non-interactive way to the first settings (B1): `--set key=value` on the server app, so the
 * VPS install can write them without the control panel.
 */
let dir: string | undefined;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('--set key=value', () => {
  it('changes only the named settings and checks them like the settings form', () => {
    const before = defaultSettings();
    const after = applySettingOptions(before, [
      'staffEmail=owner@example.com',
      'publicUrl=https://pocketms.com/',
      'website=true',
      'tunnel=true',
      'gamePort=3000',
    ]);
    expect(after.staffEmail).toBe('owner@example.com');
    expect(after.publicUrl).toBe('https://pocketms.com');
    expect(after.website).toBe(true);
    expect(after.tunnel).toBe(true);
    expect(after.secretsKey).toBe(before.secretsKey);
    expect(after.backups).toEqual(before.backups);
  });

  it('refuses a key that is not a setting, a missing =, and a value the form would refuse', () => {
    const s = defaultSettings();
    expect(() => applySettingOptions(s, ['secretsKey=abc'])).toThrow(/not a setting/);
    expect(() => applySettingOptions(s, ['website'])).toThrow(/key=value/);
    expect(() => applySettingOptions(s, ['staffEmail=nope'])).toThrow(/email/);
    expect(() => applySettingOptions(s, ['gamePort=80'])).toThrow(/1024/);
  });

  it('the app writes them to app.json and stops with --settings-only, before any game starts', async () => {
    dir = await mkdtemp(join(tmpdir(), 'set-option-'));
    const main = join(import.meta.dirname, '../src/main.ts');
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        main,
        '--home',
        dir,
        '--settings-only',
        '--set',
        'staffEmail=owner@example.com',
        '--set',
        'website=true',
      ],
      { encoding: 'utf8', timeout: 60_000 },
    );
    expect(run.status).toBe(0);
    const saved = await loadSettings(join(dir, 'data', 'app.json'));
    expect(saved.staffEmail).toBe('owner@example.com');
    expect(saved.website).toBe(true);
    expect(JSON.parse(await readFile(join(dir, 'data', 'app.json'), 'utf8')).secretsKey).toBe(
      saved.secretsKey,
    );
  });

  it('a wrong value stops the app with a sentence and changes nothing', async () => {
    dir = await mkdtemp(join(tmpdir(), 'set-option-'));
    const main = join(import.meta.dirname, '../src/main.ts');
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        main,
        '--home',
        dir,
        '--settings-only',
        '--set',
        'tunnel=true',
        '--set',
        'staffEmail=nope',
      ],
      { encoding: 'utf8', timeout: 60_000 },
    );
    expect(run.status).toBe(1);
    expect(run.stdout + run.stderr).toMatch(/email address/);
    // The valid pair before the wrong one was not saved either.
    const saved = await loadSettings(join(dir, 'data', 'app.json'));
    expect(saved.tunnel).toBe(defaultSettings().tunnel);
    expect(saved.staffEmail).toBe(defaultSettings().staffEmail);
  });
});

import { describe, expect, it } from 'vitest';
import {
  GAME_WEBSITE_LIMITS,
  gameCommand,
  gameEnv,
  limitModeFor,
  websiteLimits,
} from '../src/game.js';

/**
 * K2: one game cannot starve the others. The command that runs a game carries its memory and CPU
 * limits: a systemd scope when it can (kernel-enforced), else Node's heap size as the floor.
 */
const MAIN = '/srv/app/packages/core/src/main.ts';
const LIMITS = { memoryMb: 1024, cpu: 1 };

describe('the limits of a game', () => {
  it('runs a game with no limits as it always did', () => {
    expect(gameCommand({ node: '/usr/bin/node', main: MAIN, mode: 'none' })).toEqual({
      command: '/usr/bin/node',
      args: ['--import', 'tsx', MAIN],
    });
    expect(limitModeFor(undefined, true)).toBe('none');
  });

  it('wraps a game in a systemd scope with MemoryMax and CPUQuota when systemd is there', () => {
    const c = gameCommand({ node: '/usr/bin/node', main: MAIN, limits: LIMITS, mode: 'systemd' });
    expect(c.command).toBe('systemd-run');
    expect(c.args).toEqual(
      expect.arrayContaining(['--scope', '-p', 'MemoryMax=1024M', '-p', 'CPUQuota=100%']),
    );
    expect(c.args.at(-1)).toBe(MAIN);
    // Half a core is 50 percent; the heap is three quarters of the memory, under the scope's limit.
    const half = gameCommand({
      node: '/usr/bin/node',
      main: MAIN,
      limits: { memoryMb: 512, cpu: 0.5 },
      mode: 'systemd',
    });
    expect(half.args).toEqual(expect.arrayContaining(['MemoryMax=512M', 'CPUQuota=50%']));
    expect(half.args).toContain('--max-old-space-size=384');
  });

  it('switches to the install account inside the scope, not before it', () => {
    const c = gameCommand({
      node: '/usr/bin/node',
      main: MAIN,
      limits: LIMITS,
      mode: 'systemd',
      runAs: { uid: 1234, gid: 1235 },
    });
    expect(c.args).toEqual(expect.arrayContaining(['--uid=1234', '--gid=1235']));
  });

  it("falls back to Node's heap size as the floor when there is no systemd", () => {
    const c = gameCommand({ node: '/usr/bin/node', main: MAIN, limits: LIMITS, mode: 'node' });
    expect(c).toEqual({
      command: '/usr/bin/node',
      args: ['--max-old-space-size=768', '--import', 'tsx', MAIN],
    });
    expect(limitModeFor(LIMITS, false)).toBe('node');
    expect(limitModeFor(LIMITS, true)).toBe('systemd');
  });

  it('limits the website process of a limited game too, and leaves an unlimited install alone', () => {
    expect(websiteLimits(LIMITS)).toEqual(GAME_WEBSITE_LIMITS);
    expect(websiteLimits(undefined)).toBeUndefined();
    const cmd = gameCommand({
      node: 'node',
      main: MAIN,
      limits: GAME_WEBSITE_LIMITS,
      mode: 'node',
    });
    expect(cmd.args.join(' ')).toContain('--max-old-space-size=192');
  });

  it("seeds a creator's game with the starter world", () => {
    const env = (world?: string) =>
      gameEnv({
        databaseUrl: 'postgres://x',
        port: 3001,
        secretsKey: 'k',
        staffEmail: '',
        publicUrl: 'https://moss.example.com',
        adminToken: 'a'.repeat(24),
        clientDir: 'c',
        editorDir: 'e',
        ...(world && { world }),
      });
    expect(env('demo').GAME_WORLD).toBe('demo');
    expect(env().GAME_WORLD).toBe('opening');
  });
});

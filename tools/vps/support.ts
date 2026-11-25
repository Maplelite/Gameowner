import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Helpers for the VPS install tests (B1): a fake release folder and a way to run the script. */
export const SCRIPT = join(import.meta.dirname, 'install.sh');
export const ZIP_NAME = 'kichicreator-server-linux-x64.zip';

export const UBUNTU_2404 = 'NAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\n';

export interface FakeRelease {
  /** The folder the script downloads from (file://). */
  dir: string;
  url: string;
}

/** A release folder: the Linux zip (a fake launcher that records its arguments) and SHA256SUMS.txt. */
export function fakeRelease(
  opts: { wrongSum?: boolean; noSums?: boolean; settingsFail?: boolean } = {},
): FakeRelease {
  const dir = mkdtempSync(join(tmpdir(), 'vps-release-'));
  const stage = join(dir, 'stage', 'KichiCreator Server');
  mkdirSync(join(stage, 'node'), { recursive: true });
  mkdirSync(join(stage, 'app'), { recursive: true });
  const launcher = join(stage, 'kichicreator-server');
  const fail = opts.settingsFail
    ? 'case "$*" in *--settings-only*) echo "Could not change the settings: refused value for test"; exit 1;; esac\n'
    : '';
  writeFileSync(
    launcher,
    `#!/bin/sh\n${fail}printf "%s\\n" "$*" >> "$(dirname "$0")/launcher-args.log"\n`,
  );
  chmodSync(launcher, 0o755);
  writeFileSync(join(stage, 'node', 'node'), '#!/bin/sh\n');
  writeFileSync(join(stage, 'app', 'release.json'), '{"tag":"server-test"}');
  const zip = join(dir, ZIP_NAME);
  const made = spawnSync('zip', ['-qr', zip, 'KichiCreator Server'], { cwd: join(dir, 'stage') });
  if (made.status !== 0) throw new Error(`zip failed: ${made.stderr}`);
  const bytes = spawnSync('cat', [zip]).stdout;
  const hash = opts.wrongSum ? '0'.repeat(64) : createHash('sha256').update(bytes).digest('hex');
  if (!opts.noSums) writeFileSync(join(dir, 'SHA256SUMS.txt'), `${hash}  ${ZIP_NAME}\n`);
  return { dir, url: `file://${dir}` };
}

export function scratch(): string {
  return mkdtempSync(join(tmpdir(), 'vps-root-'));
}

export function osRelease(text: string): string {
  const file = join(mkdtempSync(join(tmpdir(), 'vps-os-')), 'os-release');
  writeFileSync(file, text);
  return file;
}

export interface Run {
  status: number | null;
  out: string;
  err: string;
}

/** Runs install.sh with the given flags; the environment says Ubuntu 24.04 on x86-64 unless told otherwise. */
export function runInstall(args: string[], env: Record<string, string> = {}, stdin = ''): Run {
  const r = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    input: stdin,
    timeout: 60_000,
    env: {
      PATH: process.env.PATH ?? '',
      KICHI_OS_RELEASE: osRelease(UBUNTU_2404),
      KICHI_ASK_STDIN: '1',
      KICHI_ARCH: 'x86_64',
      ...env,
    },
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

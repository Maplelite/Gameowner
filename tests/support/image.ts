import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

/**
 * The deploy image's start (B9.0b), read from the Dockerfile, so a test starts the server
 * exactly as the image does: its environment, its command, from the repository root (the
 * image's /app), with only DATABASE_URL, SECRETS_KEY and PORT added.
 */

export const ROOT = resolve(import.meta.dirname, '../..');

export interface ImageRecipe {
  /** The final stage's ENV lines. */
  env: Record<string, string>;
  /** Its CMD (exec form). */
  command: string[];
  /** The build stage's RUN lines that build the web apps. */
  builds: string[];
}

export function readDockerfile(path = resolve(ROOT, 'Dockerfile')): ImageRecipe {
  const text = readFileSync(path, 'utf8').replace(/\\\n/g, ' ');
  const stages = text.split(/^FROM /m);
  const last = stages.at(-1)!;
  const env: Record<string, string> = {};
  for (const m of last.matchAll(/^ENV (\w+)=(\S+)$/gm)) env[m[1]!] = m[2]!;
  const cmd = /^CMD (\[.*\])$/m.exec(last)?.[1];
  if (!cmd) throw new Error('the Dockerfile has no CMD in exec form');
  const builds = [...text.matchAll(/^RUN (pnpm .*build.*)$/gm)].map((m) => m[1]!.trim());
  return { env, command: JSON.parse(cmd) as string[], builds };
}

/** Runs a shell command from the repository root; rejects with its output when it fails. */
export function sh(command: string, timeoutMs = 300_000): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn('sh', ['-c', command], { cwd: ROOT, env: process.env });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) done(out);
      else fail(new Error(`${command} exited with ${code}:\n${out.slice(-4000)}`));
    });
  });
}

/** A port nothing listens on. */
export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => done(port));
    });
  });
}

/** A server process started as the image starts it. */
export interface Spawned {
  child: ChildProcess;
  /** Every line the server wrote. */
  lines: string[];
  /** The server's JSON log records. */
  records(): Record<string, unknown>[];
  /** Its exit code, once it ends (null: killed by a signal). */
  exit: Promise<number | null>;
  ended(): boolean;
}

export interface Started extends Omit<Spawned, 'child' | 'ended'> {
  url: string;
  /** Sends SIGTERM (a redeploy) and resolves with the exit code. */
  stop(): Promise<number | null>;
}

/** Waits until GET /healthz answers 200, or fails when the process ends first. */
export async function healthy(url: string, exited: () => boolean, lines: string[], ms: number) {
  const start = Date.now();
  for (;;) {
    if (exited()) throw new Error(`the server stopped while starting:\n${lines.join('\n')}`);
    try {
      const res = await fetch(`${url}healthz`);
      if (res.status === 200) return;
    } catch {
      // Not listening yet.
    }
    if (Date.now() - start > ms)
      throw new Error(`no /healthz after ${ms} ms:\n${lines.join('\n')}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

function track(child: ChildProcess): { lines: string[]; exit: Promise<number | null> } {
  const lines: string[] = [];
  const add = (d: Buffer) => lines.push(...d.toString().split('\n').filter(Boolean));
  child.stdout?.on('data', add);
  child.stderr?.on('data', add);
  const exit = new Promise<number | null>((done) => child.on('exit', (code) => done(code)));
  return { lines, exit };
}

const recordsOf = (lines: string[]) => () =>
  lines.flatMap((l) => {
    try {
      return [JSON.parse(l) as Record<string, unknown>];
    } catch {
      return [];
    }
  });

/**
 * Starts the server as the image does, on this machine, without waiting for it: the
 * Dockerfile's environment and command, from the repository root, with `env`
 * (DATABASE_URL, SECRETS_KEY, PORT and any extra) and nothing else from the test's own
 * environment but PATH and HOME.
 */
export function spawnLikeImage(env: Record<string, string>): Spawned {
  const recipe = readDockerfile();
  const [command, ...args] = recipe.command;
  const child = spawn(command!, args, {
    cwd: ROOT,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...recipe.env, ...env },
  });
  const { lines, exit } = track(child);
  let ended = false;
  void exit.then(() => (ended = true));
  return { child, lines, records: recordsOf(lines), exit, ended: () => ended };
}

/** Starts the server as the image does (spawnLikeImage) and waits until /healthz answers. */
export async function startLikeImage(
  env: Record<string, string>,
  bootMs = 120_000,
): Promise<Started> {
  const { child, lines, records, exit, ended } = spawnLikeImage(env);
  const url = `http://127.0.0.1:${env.PORT}/`;
  try {
    await healthy(url, ended, lines, bootMs);
  } catch (err) {
    child.kill('SIGKILL');
    throw err;
  }
  return {
    url,
    lines,
    records,
    exit,
    stop: async () => {
      if (!ended()) child.kill('SIGTERM');
      return exit;
    },
  };
}

/** Whether a Docker daemon answers here. */
export async function dockerWorks(): Promise<boolean> {
  try {
    await sh('docker info', 20_000);
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds the image and starts it on the host's network with only `env`, as Railway does.
 * A machine behind a proxy that re-signs TLS passes its certificates (NODE_EXTRA_CA_CERTS)
 * as the build secret the Dockerfile reads.
 */
export async function startImage(
  tag: string,
  env: Record<string, string>,
  bootMs = 120_000,
): Promise<Started & { name: string }> {
  const ca = process.env.NODE_EXTRA_CA_CERTS;
  await sh(`docker build ${ca ? `--secret id=ca,src=${ca} ` : ''}-t ${tag} .`, 900_000);
  const name = `${tag.replace(/[^a-z0-9]+/g, '-')}-${process.pid}`;
  const vars = Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
  const child = spawn('docker', ['run', '--rm', '--name', name, '--network', 'host', ...vars, tag]);
  const { lines, exit } = track(child);
  let ended = false;
  void exit.then(() => (ended = true));
  const url = `http://127.0.0.1:${env.PORT}/`;
  try {
    await healthy(url, () => ended, lines, bootMs);
  } catch (err) {
    await sh(`docker rm -f ${name}`).catch(() => undefined);
    throw err;
  }
  return {
    url,
    name,
    lines,
    records: recordsOf(lines),
    exit,
    // docker stop sends SIGTERM to the server, then waits; the run exits with its code.
    stop: async () => {
      if (!ended) await sh(`docker stop --time 30 ${name}`).catch(() => undefined);
      return exit;
    },
  };
}

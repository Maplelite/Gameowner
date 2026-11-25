import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { zipSync } from 'fflate';

/**
 * A stand-in for GitHub's releases API, for the update tests (never the real GitHub): the
 * list of releases, their files, a private repository that wants a token, and a download
 * that is sent from another host the way GitHub does it. It records what it was asked.
 */

export interface FakeVersion {
  tag: string;
  /** What the fake game does: serve /healthz (ok), or end at once (broken). */
  game?: 'ok' | 'broken';
  /** The launcher protocol the version asks for (release.json). */
  launcher?: number;
  /** Changes the zip's bytes after the checksum was made (a damaged or swapped download). */
  tamper?: boolean;
  /** Writes a wrong checksum for the zip. */
  wrongSum?: boolean;
  /** Leaves the checksum file out of the release. */
  noSums?: boolean;
  /** Leaves the signature out, or signs the checksum file with another key. */
  noSig?: boolean;
  badSig?: boolean;
  /** Pads the checksum file far past what the app accepts. */
  bigSums?: boolean;
  /** Extra files in the zip: path relative to the zip's top folder. */
  files?: Record<string, string>;
  /** Says it is another tag inside release.json. */
  insideTag?: string;
  /** release.json's builtAt. */
  builtAt?: string;
  notes?: string;
  publishedAt?: string;
}

const enc = (s: string) => new TextEncoder().encode(s);

/** A release key made for the tests only (H5f): the fake signs every checksum file with it. */
const TEST_KEY = generateKeyPairSync('ed25519');
export const TEST_RELEASE_KEY = TEST_KEY.publicKey.export({
  type: 'spki',
  format: 'pem',
}) as string;
export const TOP = 'KichiCreator Server';
export const ZIP_NAME = 'kichicreator-server-linux-x64.zip';

/**
 * A tiny game: answers /healthz on PORT, stops when the manager says so. The app starts it twice
 * (W0s2): as the hub (`SERVER_MODE=hub`, which also answers /hub/healthz) and as the game.
 */
function gameSource(mode: 'ok' | 'broken', tag: string): string {
  if (mode === 'broken') return `console.log('version ${tag} cannot start'); process.exit(1);\n`;
  return `
const http = require('node:http');
const server = http.createServer((req, res) => {
  if (req.url === '/healthz' || req.url === '/hub/healthz') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ status: 'ok', connections: 0, version: '${tag}' })); }
  else { res.statusCode = 404; res.end(); }
});
server.listen(Number(process.env.PORT), '127.0.0.1', () => console.log('listening ${tag}'));
process.on('message', (m) => { if (m === 'mmorpg:shutdown') { server.close(); process.exit(0); } });
`;
}

/** The files of a version, as they sit in the zip. */
export function versionFiles(v: FakeVersion): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {
    [`${TOP}/app/release.json`]: enc(
      JSON.stringify({ tag: v.insideTag ?? v.tag, launcher: v.launcher ?? 2, builtAt: v.builtAt }),
    ),
    [`${TOP}/app/packages/server-app/src/main.ts`]: enc(`// ${v.tag}\n`),
    [`${TOP}/app/packages/core/src/main.ts`]: enc(gameSource(v.game ?? 'ok', v.tag)),
    // `--import tsx` must find something: an empty module will do for a game written as plain code.
    [`${TOP}/app/node_modules/tsx/package.json`]: enc(
      JSON.stringify({ name: 'tsx', version: '0.0.0', type: 'module', exports: './index.mjs' }),
    ),
    [`${TOP}/app/node_modules/tsx/index.mjs`]: enc('export {};\n'),
    [`${TOP}/node/node`]: enc(`node of ${v.tag}`),
    [`${TOP}/KichiCreator Server.exe`]: enc('launcher'),
    [`${TOP}/README.txt`]: enc('readme'),
  };
  for (const [path, text] of Object.entries(v.files ?? {})) files[`${TOP}/${path}`] = enc(text);
  return files;
}

const ZIP_TIME = new Date(2026, 0, 1, 12, 0, 0);

/**
 * The zip of a version. Its files carry one fixed time: a zip records when its files were made,
 * and the checksum file and the zip are built on separate requests, so with the clock's time
 * two requests either side of a 2-second step gave a zip that did not match its checksum.
 */
export function zipOf(v: FakeVersion): Uint8Array {
  return zipSync(versionFiles(v), { mtime: ZIP_TIME });
}

export interface FakeReleases {
  url: string;
  versions: FakeVersion[];
  /** Asks for this token on the repository, as a private repository does. */
  requireToken: string | null;
  /** Every request: method, path and the Authorization header it came with. */
  requests: { path: string; authorization: string | undefined; host: string | undefined }[];
  /** Where the download of an asset is sent from (a second host name for the same server). */
  redirectDownloads: boolean;
  /** Sends every asset download round an endless chain of redirects. */
  redirectForever: boolean;
  close(): Promise<void>;
}

export async function fakeReleases(
  repo = 'maplelite/kichicreator-releases',
  versions: FakeVersion[] = [],
): Promise<FakeReleases> {
  const state = { versions, requireToken: null as string | null, requests: [] as never[] };
  const fake = state as unknown as FakeReleases;
  fake.requests = [];
  fake.redirectDownloads = false;
  fake.redirectForever = false;
  const blobs = new Map<string, Uint8Array>();
  let origin = '';

  const publish = () => {
    blobs.clear();
    return [...fake.versions].map((v, i) => {
      const zip = zipOf(v);
      const real = createHash('sha256').update(zip).digest('hex');
      const sum = v.wrongSum ? createHash('sha256').update('x').digest('hex') : real;
      const sums = enc(`${sum}  ${ZIP_NAME}\n${v.bigSums ? '#'.repeat(200_000) + '\n' : ''}`);
      const sent = v.tamper ? Uint8Array.from(zip, (b, j) => (j === 200 ? b ^ 0xff : b)) : zip;
      blobs.set(`${i}-zip`, sent);
      blobs.set(`${i}-sums`, sums);
      const signer = v.badSig ? generateKeyPairSync('ed25519').privateKey : TEST_KEY.privateKey;
      const sig = enc(sign(null, sums, signer).toString('base64'));
      blobs.set(`${i}-sig`, sig);
      const asset = (name: string, key: string, size: number) => ({
        name,
        size,
        url: `${origin}/assets/${key}`,
        browser_download_url: `${origin}/download/${key}`,
      });
      return {
        tag_name: v.tag,
        name: `Server ${v.tag}`,
        body: v.notes ?? `Notes of ${v.tag}`,
        draft: false,
        prerelease: false,
        published_at: v.publishedAt ?? `2026-11-0${i + 1}T10:00:00Z`,
        assets: [
          asset(ZIP_NAME, `${i}-zip`, sent.length),
          ...(v.noSums ? [] : [asset('SHA256SUMS.txt', `${i}-sums`, sums.length)]),
          ...(v.noSig ? [] : [asset('SHA256SUMS.txt.sig', `${i}-sig`, sig.length)]),
        ],
      };
    });
  };

  const server: Server = createServer((req: IncomingMessage, res) => {
    const path = req.url ?? '/';
    fake.requests.push({ path, authorization: req.headers.authorization, host: req.headers.host });
    const deny = () => {
      res.statusCode = 404;
      res.end('{"message":"Not Found"}');
    };
    const needsToken = path.startsWith('/repos/') || path.startsWith('/assets/');
    if (
      needsToken &&
      fake.requireToken &&
      req.headers.authorization !== `Bearer ${fake.requireToken}`
    ) {
      return deny();
    }
    if (path.startsWith(`/repos/${repo}/releases`)) {
      res.setHeader('content-type', 'application/json');
      return void res.end(JSON.stringify(publish()));
    }
    const hop = /^\/hop\/(\d+)$/.exec(path);
    if (hop) {
      res.statusCode = 302;
      res.setHeader('location', `${origin}/hop/${Number(hop[1]) + 1}`);
      return void res.end();
    }
    const asset = /^\/(assets|download|blob)\/(\d+-(?:zip|sums|sig))$/.exec(path);
    if (!asset) return deny();
    publish();
    const bytes = blobs.get(asset[2]!);
    if (!bytes) return deny();
    if (fake.redirectForever) {
      res.statusCode = 302;
      res.setHeader('location', `${origin}/hop/0`);
      return void res.end();
    }
    if (asset[1] === 'assets' && fake.redirectDownloads) {
      res.statusCode = 302;
      res.setHeader('location', `${origin.replace('127.0.0.1', 'localhost')}/blob/${asset[2]}`);
      return void res.end();
    }
    res.setHeader('content-type', 'application/octet-stream');
    res.end(Buffer.from(bytes));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.url = origin;
  fake.close = () =>
    new Promise((r) => {
      server.closeAllConnections();
      server.close(() => r());
    });
  return fake;
}

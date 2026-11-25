#!/usr/bin/env node
/**
 * Builds the server app (H1): a folder and a zip per platform, in dist/server-app/.
 *
 *   pnpm server-app:build                       win-x64 and linux-x64
 *   pnpm server-app:build -- --target win-x64   one platform
 *   pnpm server-app:build -- --skip-web-build   reuse the built client and editor
 *   pnpm server-app:build -- --no-zip           leave the zip out
 *   pnpm server-app:build -- --version <tag>    the release name written into app/release.json
 *                                               (default: dev); with the zips it writes
 *                                               SHA256SUMS.txt beside them
 *
 * What the folder holds (and what the owner unzips):
 *   KichiCreator Server.exe | kichicreator-server   the launcher: a Node single executable application
 *   node/                               the official Node binary for the platform (nodejs.org)
 *   app/                                the game's files, with production node_modules for the
 *                                       platform (embedded Postgres included)
 *   README.txt
 * It needs a network (npm and nodejs.org; nothing from GitHub) and nothing installed beyond
 * Node 22 and pnpm. Run it on any platform: the other platform's native packages come from npm.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  chmod,
  cp,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import {
  checksumFor,
  readmeText,
  releaseJson,
  sha256sums,
  TARGETS,
  tsconfigPaths,
  wantedPackages,
  zipName,
} from './lib.mjs';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outRoot = join(root, 'dist', 'server-app');
const cache = join(outRoot, '.cache');
const NODE_VERSION = process.version; // the blob and the binary must be the same Node
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const version = option('version') ?? process.env.RELEASE_TAG ?? 'dev';
const targets = (option('target') ?? Object.keys(TARGETS).join(',')).split(',');
for (const t of targets) if (!TARGETS[t]) throw new Error(`unknown target ${t}`);

const say = (text) => console.log(`[server-app] ${text}`);

function run(cmd, cmdArgs, options = {}) {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, cmdArgs, {
      stdio: 'inherit',
      shell: process.platform === 'win32',
      ...options,
    });
    p.on('error', fail);
    p.on('exit', (code) =>
      code === 0 ? ok() : fail(new Error(`${cmd} ${cmdArgs.join(' ')} exited ${code}`)),
    );
  });
}

async function download(url, file) {
  if (existsSync(file)) return;
  say(`downloading ${url}`);
  await mkdir(dirname(file), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  await writeFile(`${file}.part`, Buffer.from(await res.arrayBuffer()));
  await rename(`${file}.part`, file);
}

/** The official Node binary for a target, checked against nodejs.org's SHASUMS256.txt. */
async function nodeBinary(target) {
  const spec = TARGETS[target];
  const base = `https://nodejs.org/dist/${NODE_VERSION}`;
  const name = `node-${NODE_VERSION}-${spec.node}.${spec.nodeArchive}`;
  const archive = join(cache, name);
  const sums = join(cache, `SHASUMS256-${NODE_VERSION}.txt`);
  await download(`${base}/SHASUMS256.txt`, sums);
  await download(`${base}/${name}`, archive);
  const hash = createHash('sha256')
    .update(await readFile(archive))
    .digest('hex');
  if (hash !== checksumFor(await readFile(sums, 'utf8'), name)) {
    await rm(archive);
    throw new Error(`${name} does not match nodejs.org's checksum; deleted, run again`);
  }
  const dir = join(cache, `node-${NODE_VERSION}-${target}`);
  const inner = `node-${NODE_VERSION}-${spec.node}`;
  const binary = join(dir, inner, spec.nodeBinary);
  if (!existsSync(binary)) {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    if (spec.nodeArchive === 'zip') {
      const files = unzipSync(new Uint8Array(await readFile(archive)), {
        filter: (f) => f.name === `${inner}/${spec.nodeBinary}` || f.name === `${inner}/LICENSE`,
      });
      for (const [path, data] of Object.entries(files)) {
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), data);
      }
    } else {
      await run(
        'tar',
        ['-xJf', archive, '-C', dir, `${inner}/${spec.nodeBinary}`, `${inner}/LICENSE`],
        {
          shell: false,
        },
      );
    }
  }
  return { binary, license: join(dir, inner, 'LICENSE') };
}

/** Every directory with a package.json under packages/ and modules/. */
async function workspacePackages() {
  const out = [];
  for (const parent of ['packages', 'modules']) {
    for (const name of await readdir(join(root, parent))) {
      const file = join(root, parent, name, 'package.json');
      if (existsSync(file)) {
        out.push({ dir: `${parent}/${name}`, ...JSON.parse(await readFile(file, 'utf8')) });
      }
    }
  }
  return out;
}

/** Production node_modules for a platform, with no symlinks (a zip cannot carry them). */
async function installModules(target, appDir) {
  const spec = TARGETS[target];
  const stage = join(outRoot, `.stage-${target}`);
  await rm(stage, { recursive: true, force: true });
  await mkdir(stage, { recursive: true });
  const packages = await workspacePackages();
  for (const f of ['pnpm-lock.yaml', 'package.json']) await cp(join(root, f), join(stage, f));
  for (const p of packages) {
    await mkdir(join(stage, p.dir), { recursive: true });
    await cp(join(root, p.dir, 'package.json'), join(stage, p.dir, 'package.json'));
  }
  const yaml = [
    'packages:',
    '  - packages/*',
    '  - modules/*',
    'onlyBuiltDependencies:',
    '  - esbuild',
    'supportedArchitectures:',
    ...Object.entries(spec.pnpm).flatMap(([k, v]) => [`  ${k}:`, ...v.map((x) => `    - ${x}`)]),
    '',
  ].join('\n');
  await writeFile(join(stage, 'pnpm-workspace.yaml'), yaml);
  await writeFile(join(stage, '.npmrc'), 'node-linker=hoisted\nauto-install-peers=true\n');
  say(`installing production packages for ${target}`);
  await run(
    'pnpm',
    [
      'install',
      '--frozen-lockfile',
      '--prod',
      '--ignore-scripts',
      '--filter',
      '@mmorpg/server-app...',
      '--filter',
      '@mmorpg/core...',
      '--filter',
      './modules/*...',
    ],
    { cwd: stage },
  );
  // The repository's own packages are linked into node_modules; the app finds them through
  // tsconfig paths instead (lib.mjs), so those links go, and so does everything else that is
  // a link (the .bin shims).
  async function unlink(dir) {
    for (const name of await readdir(dir).catch(() => [])) {
      const path = join(dir, name);
      const info = await lstat(path);
      if (info.isSymbolicLink()) {
        await rm(path, { recursive: true, force: true });
      } else if (info.isDirectory()) {
        if (name === '.bin') await rm(path, { recursive: true, force: true });
        else await unlink(path);
      }
    }
  }
  await unlink(join(stage, 'node_modules'));
  for (const p of packages) await unlink(join(stage, p.dir, 'node_modules'));
  await rm(join(stage, 'node_modules', '.pnpm'), { recursive: true, force: true });
  await rm(join(stage, 'node_modules', '.modules.yaml'), { force: true });
  await rm(join(stage, 'node_modules', '.pnpm-workspace-state-v1.json'), { force: true });
  await cp(join(stage, 'node_modules'), join(appDir, 'node_modules'), { recursive: true });
  for (const p of packages) {
    const nm = join(stage, p.dir, 'node_modules');
    if (existsSync(nm)) await cp(nm, join(appDir, p.dir, 'node_modules'), { recursive: true });
  }
  await rm(stage, { recursive: true, force: true });
}

/** Reports any symlink left under a folder: a zip would break it on Windows. */
async function findLinks(dir, found = []) {
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    const info = await lstat(path);
    if (info.isSymbolicLink()) found.push(`${relative(outRoot, path)} -> ${await readlink(path)}`);
    else if (info.isDirectory()) await findLinks(path, found);
  }
  return found;
}

/** The game's files: sources of the packages and modules, the built apps, the seed's art. */
async function copySources(appDir) {
  const packages = await workspacePackages();
  const wanted = wantedPackages(packages);
  for (const p of packages) {
    if (!wanted.has(p.dir)) continue;
    await mkdir(join(appDir, p.dir), { recursive: true });
    await cp(join(root, p.dir, 'package.json'), join(appDir, p.dir, 'package.json'));
    await cp(join(root, p.dir, 'src'), join(appDir, p.dir, 'src'), { recursive: true });
    // A module's own files (the editor's default app icon) sit beside src/.
    if (existsSync(join(root, p.dir, 'assets'))) {
      await cp(join(root, p.dir, 'assets'), join(appDir, p.dir, 'assets'), { recursive: true });
    }
  }
  await cp(join(root, 'modules.json'), join(appDir, 'modules.json'));
  for (const dist of ['packages/client-web/dist', 'packages/editor/dist']) {
    if (!existsSync(join(root, dist, 'index.html'))) throw new Error(`${dist} is not built`);
    await cp(join(root, dist), join(appDir, dist), { recursive: true });
  }
  // The game's own website at the front of the address (packages/core/src/net/site.ts SITE_FILES;
  // a test keeps the two lists equal): its page, stylesheet, script and credited art.
  for (const part of ['index.html', 'site.css', 'site.js', 'assets']) {
    await cp(join(root, 'packages/site', part), join(appDir, 'packages/site', part), {
      recursive: true,
    });
  }
  // Painter at /painter/ (W0x, our own code since W0k): the files the server serves
  // (packages/core/src/net/painter.ts PAINTER_FILES; a test keeps the two lists equal).
  for (const part of [
    'index.html',
    'styles.css',
    'sw.js',
    'manifest.webmanifest',
    'version.json',
    'pixel-studio.config.json',
    'src',
    'assets',
  ]) {
    await cp(join(root, 'packages/painter', part), join(appDir, 'packages/painter', part), {
      recursive: true,
    });
  }
  // The client's public art the server reads as it starts (a test keeps this list complete):
  // the seeds' object atlases and tiles, and shared's effect list (effects.json, E15).
  for (const art of [
    'packages/client-web/public/assets/lpc-objects',
    'packages/client-web/public/assets/lpc-effects',
    // The first island (OG4): its objects and its terrain tiles.
    'packages/client-web/public/assets/opening-objects/isle',
    'packages/client-web/public/assets/opening-tiles/terrain-v7',
  ]) {
    await cp(join(root, art), join(appDir, art), { recursive: true });
  }
  // Which version this is: the server app's Update button and Game version read it.
  await writeFile(
    join(appDir, 'release.json'),
    releaseJson({ tag: version, builtAt: new Date().toISOString() }),
  );
  await writeFile(
    join(appDir, 'package.json'),
    JSON.stringify({ name: 'kichicreator-server-app', private: true, type: 'module' }, null, 2),
  );
  await writeFile(
    join(appDir, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2023',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          paths: tsconfigPaths(
            packages.filter((p) => existsSync(join(appDir, p.dir, 'package.json'))),
          ),
        },
        include: ['packages/*/src', 'modules/*/src'],
      },
      null,
      2,
    ),
  );
}

/** The launcher: esbuild bundle, SEA blob, injected into a copy of the platform's node. */
async function buildLauncher(target, nodeFile, outFile) {
  const work = join(outRoot, `.sea-${target}`);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const { build } = require('esbuild');
  await build({
    entryPoints: [join(root, 'tools/server-app/launcher.cjs')],
    outfile: join(work, 'launcher.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    minify: false,
  });
  await writeFile(
    join(work, 'sea-config.json'),
    JSON.stringify({
      main: 'launcher.cjs',
      output: 'launcher.blob',
      disableExperimentalSEAWarning: true,
    }),
  );
  const made = spawnSync(process.execPath, ['--experimental-sea-config', 'sea-config.json'], {
    cwd: work,
    stdio: 'inherit',
  });
  if (made.status !== 0) throw new Error('node --experimental-sea-config failed');
  await cp(nodeFile, outFile);
  await chmod(outFile, 0o755);
  const { inject } = require('postject');
  await inject(outFile, 'NODE_SEA_BLOB', await readFile(join(work, 'launcher.blob')), {
    sentinelFuse: SEA_FUSE,
  });
  await rm(work, { recursive: true, force: true });
}

async function zipFolder(parent, folder, zipFile) {
  await rm(zipFile, { force: true });
  const hasZip = spawnSync('zip', ['-v'], { stdio: 'ignore' }).status === 0;
  if (hasZip)
    await run('zip', ['-q', '-r', '-9', '-y', zipFile, folder], { cwd: parent, shell: false });
  else {
    // Only bsdtar (Windows 10 and later, macOS) writes a zip with -a; GNU tar ignores the
    // suffix and writes a tar archive that Windows cannot open.
    await run('tar', ['-a', '-c', '-f', zipFile, folder], { cwd: parent, shell: false });
    const head = Buffer.alloc(4);
    const file = await open(zipFile, 'r');
    try {
      await file.read(head, 0, 4, 0);
    } finally {
      await file.close();
    }
    if (!head.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
      await rm(zipFile, { force: true });
      throw new Error(
        'tar did not write a zip file (GNU tar cannot). Install the "zip" program and build again.',
      );
    }
  }
}

async function sizeOf(path) {
  const info = await stat(path);
  return `${(info.size / 1_048_576).toFixed(1)} MB`;
}

async function buildTarget(target) {
  const spec = TARGETS[target];
  const parent = join(outRoot, target);
  const folderName = 'KichiCreator Server';
  const folder = join(parent, folderName);
  say(`--- ${target}`);
  await rm(parent, { recursive: true, force: true });
  await mkdir(join(folder, 'node'), { recursive: true });
  const appDir = join(folder, 'app');
  await mkdir(appDir, { recursive: true });

  const node = await nodeBinary(target);
  await cp(node.binary, join(folder, 'node', spec.nodeBinary.replace(/^bin\//, '')));
  await cp(node.license, join(folder, 'node', 'LICENSE'));
  await chmod(join(folder, 'node', spec.nodeBinary.replace(/^bin\//, '')), 0o755);

  await copySources(appDir);
  await installModules(target, appDir);
  const pgPackage = target === 'win-x64' ? 'windows-x64' : 'linux-x64';
  if (!existsSync(join(appDir, 'node_modules', '@embedded-postgres', pgPackage, 'native'))) {
    throw new Error(`the Postgres for ${target} (@embedded-postgres/${pgPackage}) is missing`);
  }
  const links = await findLinks(folder);
  if (links.length > 0) throw new Error(`links are left in the app:\n${links.join('\n')}`);

  await buildLauncher(target, node.binary, join(folder, spec.launcher));
  await writeFile(join(folder, 'README.txt'), readmeText(target).replace(/\n/g, '\r\n'));

  if (!flag('no-zip')) {
    const zip = join(outRoot, zipName(target));
    say('making the zip');
    await zipFolder(parent, folderName, zip);
    say(`${target}: ${zip} (${await sizeOf(zip)})`);
  }
  say(`${target}: ${folder}`);
}

if (!flag('skip-web-build')) {
  say('building the client and the editor');
  await run('pnpm', ['--filter', '@mmorpg/client-web', 'build']);
  await run('pnpm', ['--filter', '@mmorpg/editor', 'build']);
}
await mkdir(outRoot, { recursive: true });
for (const t of targets) await buildTarget(t);
if (!flag('no-zip')) {
  // The checksum file of this build's zips: the Update button refuses a zip that does not match.
  const entries = [];
  for (const t of targets) {
    const hash = createHash('sha256')
      .update(await readFile(join(outRoot, zipName(t))))
      .digest('hex');
    entries.push({ name: zipName(t), hash });
  }
  await writeFile(join(outRoot, 'SHA256SUMS.txt'), sha256sums(entries));
  say(`SHA256SUMS.txt for ${entries.map((e) => e.name).join(', ')}`);
}

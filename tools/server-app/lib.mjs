/**
 * Small pure helpers of the server app's build (build.mjs), apart so they can be tested.
 */

/** The platforms the app is built for. */
export const TARGETS = {
  'win-x64': {
    node: 'win-x64',
    nodeArchive: 'zip',
    nodeBinary: 'node.exe',
    launcher: 'KichiCreator Server.exe',
    pnpm: { os: ['win32'], cpu: ['x64'] },
  },
  'linux-x64': {
    node: 'linux-x64',
    nodeArchive: 'tar.xz',
    nodeBinary: 'bin/node',
    launcher: 'kichicreator-server',
    pnpm: { os: ['linux'], cpu: ['x64'], libc: ['glibc'] },
  },
};

/** The line of a SHASUMS256.txt file for a file name; throws when it is not there. */
export function checksumFor(shasums, file) {
  for (const line of shasums.split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(line.trim());
    if (m && m[2] === file) return m[1];
  }
  throw new Error(`${file} is not in SHASUMS256.txt`);
}

/**
 * The tsconfig `paths` that stand in for node_modules links between the repository's own
 * packages: the zip cannot carry symlinks to Windows, and a copy of a package would be a
 * second instance of it, so the app resolves `@mmorpg/x` straight to the package's source.
 * `packages` is [{ dir, name, exports }] with dir relative to the app folder.
 */
export function tsconfigPaths(packages) {
  const paths = {};
  for (const { dir, name, exports } of packages) {
    if (!name || !exports) continue;
    const entries = typeof exports === 'string' ? { '.': exports } : exports;
    for (const [key, target] of Object.entries(entries)) {
      if (typeof target !== 'string' || key.includes('*')) continue;
      const specifier = key === '.' ? name : `${name}/${key.replace(/^\.\//, '')}`;
      paths[specifier] = [`./${dir}/${target.replace(/^\.\//, '')}`];
    }
  }
  return paths;
}

/**
 * Which workspace packages go into the app: the server (core, server-app), every module, and
 * everything they depend on through `@mmorpg/*` (found by following the dependencies, so a
 * new package such as auth-kit cannot be left out). `packages` is [{ dir, name, dependencies }].
 */
export function wantedPackages(packages) {
  const byName = new Map(packages.filter((p) => p.name).map((p) => [p.name, p]));
  const roots = ['packages/core', 'packages/server-app'];
  const wanted = new Set();
  const visit = (p) => {
    if (wanted.has(p.dir)) return;
    wanted.add(p.dir);
    for (const dep of Object.keys(p.dependencies ?? {})) {
      const next = byName.get(dep);
      if (next) visit(next);
    }
  };
  for (const p of packages) if (roots.includes(p.dir) || p.dir.startsWith('modules/')) visit(p);
  return wanted;
}

/** The text of the zip's README.txt, for a person who has never seen a terminal. */
export function readmeText(target) {
  const exe = TARGETS[target].launcher;
  return `KichiCreator Server
=============

1. Unzip this whole folder somewhere you can keep it inside your own user folder, for
   example %USERPROFILE%\\KichiCreator Server (that is C:\\Users\\<you>\\KichiCreator Server). Not
   directly on C:\\, where other accounts of this PC could read your game's keys and backups;
   not inside the zip file, and not on a USB stick you will pull out.
2. Double-click "${exe}".
3. A black window opens (keep it open) and your web browser shows the control panel.
   If Windows says "Windows protected your PC", press "More info", then "Run anyway":
   the program is not signed yet.
4. Press Launch in the control panel. The first start takes a few minutes.

Your game, accounts and backups stay in the folders "data" and "backups" next to
"${exe}". Copy those two folders to keep everything; never share "data" (it holds keys).

To get a newer version later, press "Check for updates" and then "Update" in the control
panel: nothing needs to be downloaded or unzipped by hand.

More: docs/server-app.md in the repository.
`;
}

/**
 * The launcher protocol the app inside the zip expects (H4). 2 is the first launcher that can
 * swap the program folders for an Update; launcher-core.cjs says the same number. Raise both
 * only when a release needs a new .exe, and say so in the release notes.
 */
export const LAUNCHER_PROTOCOL = 2;

/** The zip file name of a platform. */
export const zipName = (target) => `kichicreator-server-${target}.zip`;

/** app/release.json: which version this is (the Update button reads it). */
export function releaseJson({ tag, builtAt }) {
  return JSON.stringify({ tag, builtAt, launcher: LAUNCHER_PROTOCOL }, null, 2);
}

/**
 * SHA256SUMS.txt: the SHA-256 of each zip, in the format `sha256sum -c` reads
 * (hash, two spaces, file name). `entries` is [{ name, hash }].
 */
export function sha256sums(entries) {
  return entries.map((e) => `${e.hash}  ${e.name}`).join('\n') + '\n';
}

/** The short release notes (the release's text, shown in the panel's list of versions). */
export function releaseNotes({ tag, sha, commits = [], extra = '' }) {
  const lines = [`KichiCreator Server ${tag}`, '', `Built from ${sha.slice(0, 7)}.`];
  if (extra.trim()) lines.push('', extra.trim());
  if (commits.length > 0) {
    lines.push('', 'What changed:');
    for (const c of commits.slice(0, 20)) lines.push(`- ${c.replace(/\s+/g, ' ').trim()}`);
    if (commits.length > 20) lines.push(`- and ${commits.length - 20} more`);
  }
  lines.push(
    '',
    'To update: open the control panel, press Check for updates, then Update. A backup is saved first, and the app goes back to the old version by itself if this one does not start.',
    'Installing by hand (also if you run a version with no Update button yet): 1) in the old app press Shutdown, then close its window; 2) unzip the zip for your computer in a new folder inside your user folder; 3) copy the folders data and backups from the old folder into the new one; 4) double-click KichiCreator Server.exe; 5) keep the old folder until the game runs.',
    'SHA256SUMS.txt lists the SHA-256 of each zip; the Update button checks it.',
    `Program file (.exe): works with an .exe of version ${LAUNCHER_PROTOCOL} or newer. An older .exe keeps running the game but needs one fresh unzip (the steps above) before it can update.`,
  );
  return lines.join('\n') + '\n';
}

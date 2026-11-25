#!/usr/bin/env node
/**
 * Writes the short release notes of a server app release (H4), for the release workflow:
 *
 *   node tools/server-app/release-notes.mjs --tag server-2026.11.07 --sha <commit> --out notes.md [--extra "text"]
 *
 * "What changed" is the subject lines of the commits since the release before this one (the
 * newest earlier tag named server-*), at most 20. Needs the repository's full history and tags.
 */
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { releaseNotes } from './lib.mjs';

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const tag = option('tag');
const sha = option('sha') ?? 'unknown';
const out = option('out');
if (!tag || !out)
  throw new Error('usage: release-notes.mjs --tag <name> --sha <commit> --out <file>');

const git = (...a) => spawnSync('git', a, { encoding: 'utf8' });
const previous = git(
  'describe',
  '--tags',
  '--abbrev=0',
  '--match',
  'server-*',
  '--exclude',
  tag,
  sha,
);
const range = previous.status === 0 ? `${previous.stdout.trim()}..${sha}` : sha;
const log = git('log', '--no-merges', '--format=%s', '-n', '60', range);
const commits = log.status === 0 ? log.stdout.split('\n').filter(Boolean) : [];
await writeFile(out, releaseNotes({ tag, sha, commits, extra: option('extra') ?? '' }));
console.log(
  `wrote ${out} (${commits.length} commits since ${previous.stdout.trim() || 'the start'})`,
);

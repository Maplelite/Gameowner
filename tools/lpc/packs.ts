import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { unzipSync } from 'fflate';

/**
 * An art pack in the drop folder (`assets/lpc-packs/<slug>/`): its files and a
 * `pack.json` that credits them. Packs come from OpenGameArt through `pnpm lpc:fetch`, or
 * the owner adds a folder by hand with the same `pack.json`.
 */
export interface PackInfo {
  title: string;
  /** Where the pack was published. */
  url: string;
  /** The artists to credit. The OpenGameArt submitter at least; add the rest by hand. */
  authors: string[];
  licenses: string[];
  /** The page's attribution notice, or notes on whose work the pack builds on. */
  attribution?: string;
  /** Files in the pack folder, relative to it. */
  files: string[];
  /** How the pack arrived, when not from `url` directly (an upload, for example). */
  source?: string;
  /** The pack's own credit files, shipped with any art built from it. */
  creditFiles?: string[];
  /** Set while the pack waits in `assets/lpc-inbox` for its source or credits. */
  review?: string;
}

/** Why a pack cannot be used: art must name its license and its artists. */
export function packProblems(pack: PackInfo): string[] {
  const problems: string[] = [];
  if (!pack.title) problems.push('no title');
  if (!pack.url) problems.push('no url');
  if (pack.licenses.length === 0) problems.push('no license');
  if (pack.authors.length === 0) problems.push('no authors');
  for (const f of pack.creditFiles ?? []) {
    if (!pack.files.includes(f)) problems.push(`credit file ${f} is not in files`);
  }
  if (pack.review) problems.push(`waiting for review: ${pack.review}`);
  return problems;
}

export async function readPack(dir: string): Promise<PackInfo> {
  const pack = JSON.parse(await readFile(join(dir, 'pack.json'), 'utf8')) as PackInfo;
  const problems = packProblems(pack);
  if (problems.length > 0) throw new Error(`${dir}/pack.json: ${problems.join(', ')}`);
  return pack;
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

/** The Drupal field block with this name, or undefined. */
function field(html: string, name: string): string | undefined {
  const at = html.indexOf(`field-name-${name}`);
  if (at < 0) return undefined;
  const end = html.indexOf('<div class="field field-name-', at + 1);
  return html.slice(at, end < 0 ? undefined : end);
}

/** Reads an OpenGameArt art page: title, submitter, licenses, attribution and file links. */
export function parseOgaPage(
  html: string,
  url: string,
): {
  title: string;
  submitter?: string;
  licenses: string[];
  attribution?: string;
  files: string[];
} {
  const title = text(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(field(html, 'title') ?? html)?.[1] ?? '');
  const submitter = /<a[^>]*>([^<]+)<\/a>/.exec(field(html, 'author-submitter') ?? '')?.[1];
  const licenses = [
    ...(field(html, 'field-art-licenses') ?? '').matchAll(/class=["']license-name["']>([^<]+)</g),
  ].map((m) => text(m[1]!));
  const attributionField = field(html, 'field-art-attribution');
  const attribution = attributionField
    ? text(attributionField.replace(/^[\s\S]*?field-items">/, '')) || undefined
    : undefined;
  const files = [
    ...(field(html, 'field-art-files') ?? '').matchAll(
      /href="(https:\/\/opengameart\.org\/sites\/default\/files\/[^"]+)"/g,
    ),
  ].map((m) => m[1]!);
  return {
    title: title || url,
    submitter: submitter ? text(submitter) : undefined,
    licenses,
    attribution,
    files: [...new Set(files)],
  };
}

/**
 * Downloads an OpenGameArt pack into `<into>/<slug>/` and writes its `pack.json`. Zips are
 * unpacked into a folder of their name. The submitter is the first author; add co-authors from the
 * attribution notice before shipping the art.
 */
export async function fetchPack(
  url: string,
  into: string,
): Promise<{ dir: string; pack: PackInfo }> {
  const slug = basename(new URL(url).pathname);
  const dir = join(into, slug);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const page = parseOgaPage(await res.text(), url);
  const files: string[] = [];
  for (const fileUrl of page.files) {
    const name = decodeURIComponent(basename(new URL(fileUrl).pathname));
    const data = new Uint8Array(await (await fetch(fileUrl)).arrayBuffer());
    await mkdir(dir, { recursive: true });
    if (!name.toLowerCase().endsWith('.zip')) {
      await writeFile(join(dir, name), data);
      files.push(name);
      continue;
    }
    // A zip is unpacked into a folder of its name instead of being kept.
    for (const [entry, bytes] of Object.entries(unzipSync(data))) {
      if (entry.endsWith('/') || entry.includes('..') || entry.startsWith('__MACOSX')) continue;
      const rel = `${name.slice(0, -4)}/${entry}`;
      await mkdir(dirname(join(dir, rel)), { recursive: true });
      await writeFile(join(dir, rel), bytes);
      files.push(rel);
    }
  }
  const pack: PackInfo = {
    title: page.title,
    url,
    authors: page.submitter ? [page.submitter] : [],
    licenses: page.licenses,
    ...(page.attribution ? { attribution: page.attribution } : {}),
    files,
  };
  await writeFile(join(dir, 'pack.json'), `${JSON.stringify(pack, null, 2)}\n`);
  return { dir, pack };
}

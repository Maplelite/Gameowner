/**
 * Builds the website into a temporary folder and checks it: every page exists, every link
 * lands, nothing private is published, and the preview keeps to its page rules.
 */
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyEdits, buildSite } from './build.js';
import { ALL_PAGES, EXCLUDED_MENTIONS, NAV, isExcluded } from './docs-map.js';
import { decodeEntities } from './markdown.js';

const ROOT = resolve(import.meta.dirname, '..');
let dir: string;
let dist: string;
let preview: string;

async function files(base: string): Promise<string[]> {
  const entries = await readdir(base, { withFileTypes: true, recursive: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(base, join(e.parentPath, e.name)).split('\\').join('/'))
    .sort();
}

const text = (html: string) =>
  decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')
      .replace(/<[^>]+>/g, ' '),
  );

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean);

function shingles(list: string[], size: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + size <= list.length; i++) out.add(list.slice(i, i + size).join(' '));
  return out;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kichi-site-'));
  dist = join(dir, 'dist');
  preview = join(dir, 'preview');
  await buildSite({ distDir: dist, previewDir: preview });
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('the docs map', () => {
  it('gives every page a unique slug and a file in both outputs', async () => {
    const slugs = ALL_PAGES.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const out of [dist, preview]) {
      const have = new Set(await files(out));
      expect(have.has('index.html')).toBe(true);
      expect(have.has('search.json')).toBe(true);
      for (const slug of slugs) expect(have.has(`docs/${slug}.html`), slug).toBe(true);
    }
    expect((await files(join(dist, 'docs'))).length).toBe(slugs.length);
  });

  it('has a page for every module and package README, or a reason to leave it out', async () => {
    const sources = new Set(ALL_PAGES.map((p) => p.source.split('#')[0]));
    const readmes: string[] = [];
    for (const parent of ['modules', 'packages']) {
      for (const entry of await readdir(join(ROOT, parent), { withFileTypes: true })) {
        const path = `${parent}/${entry.name}/README.md`;
        if (entry.isDirectory() && (await stat(join(ROOT, path)).catch(() => null))) {
          readmes.push(path);
        }
      }
    }
    expect(readmes.length).toBeGreaterThan(30);
    const missing = readmes.filter((path) => !sources.has(path) && !isExcluded(path));
    expect(missing).toEqual([]);
    for (const group of NAV) expect(group.pages.length).toBeGreaterThan(0);
  });

  it('stops the build when a privacy edit no longer matches its file', () => {
    expect(() => applyEdits('docs/deploy.md', 'nothing to rewrite here')).toThrow(
      /no longer matches/,
    );
  });
});

describe('links', () => {
  it('point to a page and a heading that exist, in both outputs', async () => {
    for (const out of [dist, preview]) {
      const all = await files(out);
      const have = new Set(all);
      const html = new Map<string, string>();
      for (const file of all.filter((f) => f.endsWith('.html'))) {
        html.set(file, await readFile(join(out, file), 'utf8'));
      }
      const broken: string[] = [];
      let checked = 0;
      let anchors = 0;
      for (const [file, page] of html) {
        for (const [, attr, value] of page.matchAll(/\s(href|src)="([^"]*)"/g)) {
          const url = decodeEntities(value!);
          checked += 1;
          if (/^https?:\/\//.test(url)) continue;
          if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
            broken.push(`${file}: ${attr}="${url}" (not a web link)`);
            continue;
          }
          const [path, anchor] = url.split('#') as [string, string | undefined];
          const target = path ? posix.normalize(posix.join(posix.dirname(file), path)) : file;
          if (!have.has(target)) {
            broken.push(`${file}: ${url} (no file)`);
            continue;
          }
          if (anchor) anchors += 1;
          if (anchor && !html.get(target)?.includes(`id="${anchor}"`)) {
            broken.push(`${file}: ${url} (no heading)`);
          }
        }
      }
      expect(broken).toEqual([]);
      expect(checked).toBeGreaterThan(3000);
      expect(anchors).toBeGreaterThan(300);
    }
  });

  it('never name an excluded file', async () => {
    for (const out of [dist, preview]) {
      for (const file of await files(out)) {
        if (!/\.(html|json)$/.test(file)) continue;
        const content = await readFile(join(out, file), 'utf8');
        for (const pattern of EXCLUDED_MENTIONS) {
          expect(content.match(pattern)?.[0], `${file}: ${pattern}`).toBeUndefined();
        }
      }
    }
  });
});

describe('privacy', () => {
  it('publishes no e-mail address but example ones', async () => {
    const found: string[] = [];
    for (const out of [dist, preview]) {
      for (const file of await files(out)) {
        if (!/\.(html|json|css)$/.test(file)) continue;
        const content = decodeEntities(await readFile(join(out, file), 'utf8'));
        for (const [address] of content.matchAll(
          /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
        )) {
          const [local, domain] = address.split('@') as [string, string];
          if (/(^|\.)example\.(com|org|net)$/i.test(domain)) continue;
          // LPC part ids with their palette (lpc.male.body@body.lavender) are not addresses.
          if (local.startsWith('lpc.')) continue;
          found.push(`${file}: ${address}`);
        }
        if (/mailto:/i.test(content)) found.push(`${file}: a mailto link`);
      }
    }
    expect(found).toEqual([]);
  });

  it('publishes no session branch or session id', async () => {
    const found: string[] = [];
    for (const out of [dist, preview]) {
      for (const file of await files(out)) {
        if (!/\.(html|json)$/.test(file)) continue;
        const content = await readFile(join(out, file), 'utf8');
        for (const [hit] of content.matchAll(/\bclaude\/[\w-]+|\bsession_[0-9A-Za-z]{8,}/g)) {
          found.push(`${file}: ${hit}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('publishes no text from the excluded files', async () => {
    // Text the site may hold: the kept sources and the site's own copy.
    const kept: string[] = [];
    for (const path of new Set(ALL_PAGES.map((p) => p.source.split('#')[0]!))) {
      kept.push(...words(await readFile(join(ROOT, path), 'utf8')));
      kept.push('.');
    }
    kept.push(...words(await readFile(join(ROOT, 'site/capabilities.json'), 'utf8')));
    kept.push(...words(await readFile(join(ROOT, 'site/docs-map.ts'), 'utf8')));
    const SIZE = 12;
    const keptShingles = shingles(kept, SIZE);

    const site: string[] = [];
    for (const file of await files(dist)) {
      if (file.endsWith('.html'))
        site.push(...words(text(await readFile(join(dist, file), 'utf8'))), '.');
    }
    const siteShingles = shingles(site, SIZE);

    const excludedFiles = ['CLAUDE.md', 'packages/licence/README.md'];
    for (const file of await files(join(ROOT, 'docs'))) {
      const path = `docs/${file}`;
      if (path.endsWith('.md') && isExcluded(path)) excludedFiles.push(path);
    }
    expect(excludedFiles).toContain('docs/PLAN.md');
    expect(excludedFiles).toContain('docs/conversation-log.md');

    const leaks: string[] = [];
    let shared = 0;
    for (const path of excludedFiles) {
      const content = await readFile(join(ROOT, path), 'utf8').catch(() => '');
      for (const shingle of shingles(words(content), SIZE)) {
        if (!siteShingles.has(shingle)) continue;
        if (keptShingles.has(shingle)) shared += 1;
        else leaks.push(`${path}: ${shingle}`);
      }
    }
    expect(leaks).toEqual([]);
    // The check sees real overlap: internal notes quote the published docs often.
    expect(shared).toBeGreaterThan(0);
  });
});

describe('the preview', () => {
  const allowedResource = (url: string) =>
    url.startsWith('https://fonts.googleapis.com/') || url.startsWith('https://fonts.gstatic.com');

  it('has a front page that is page content only', async () => {
    const page = await readFile(join(preview, 'index.html'), 'utf8');
    expect(page).not.toMatch(/<!doctype/i);
    expect(page).not.toMatch(/<(html|head|body)[\s>]/i);
    expect(page.startsWith('<title>')).toBe(true);
    expect(page.slice(0, 200)).toContain('<meta name="claude:viewport-fit-sides" content="cover">');
    expect(page.indexOf('<style>')).toBeLessThan(page.indexOf('<header'));
    const external = [...page.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0]);
    expect(
      external.filter((url) => !allowedResource(url) && !url.startsWith('https://github.com/')),
    ).toEqual([]);
  });

  it('has full documents for every other page, loading nothing but fonts from outside', async () => {
    for (const file of await files(preview)) {
      if (!file.endsWith('.html') || file === 'index.html') continue;
      const page = await readFile(join(preview, file), 'utf8');
      expect(page.startsWith('<!doctype html>'), file).toBe(true);
      expect(page).toContain('<meta charset="utf-8">');
      expect(page).toContain('viewport-fit=cover');
      expect(page).toMatch(/<title>[^<]+<\/title>/);
    }
    for (const file of await files(preview)) {
      if (!file.endsWith('.html')) continue;
      const page = await readFile(join(preview, file), 'utf8');
      const resources = [
        ...[
          ...page.matchAll(/<(?:script|img|link|source|iframe)\b[^>]*\s(?:src|href)="([^"]+)"/g),
        ].map((m) => m[1]!),
        ...[...page.matchAll(/@import url\("([^"]+)"\)/g)].map((m) => m[1]!),
      ].filter((url) => /^https?:/.test(url));
      expect(
        resources.filter((url) => !allowedResource(url)),
        file,
      ).toEqual([]);
      expect(page).not.toMatch(/<script\s+src=/);
    }
  });

  it('keeps every file under 15 MB and the whole preview under 60 MB', async () => {
    let total = 0;
    for (const file of await files(preview)) {
      const size = (await stat(join(preview, file))).size;
      expect(size, file).toBeLessThan(15 * 1024 * 1024);
      total += size;
    }
    expect(total).toBeLessThan(60 * 1024 * 1024);
  });

  it('serves the static site with one stylesheet', async () => {
    const all = await files(dist);
    expect(all.filter((f) => f.endsWith('.css'))).toEqual(['site.css']);
    for (const file of all.filter((f) => f.endsWith('.html'))) {
      const page = await readFile(join(dist, file), 'utf8');
      expect(page.startsWith('<!doctype html>'), file).toBe(true);
      const css = posix.relative(posix.dirname(file), 'site.css');
      expect(page, file).toContain(`href="${css}"`);
    }
    expect(dirname(dist)).toBe(dir);
  });
});

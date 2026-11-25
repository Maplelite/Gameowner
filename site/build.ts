/**
 * Builds the KichiCreator website from the repository: `pnpm site:build`.
 *
 * Two outputs from one build:
 * - site/dist: the static website (index.html, docs/<slug>.html, shots/, search.json, site.css);
 * - site/preview: the same pages for a private preview page, with the CSS inline and the front
 *   page as page content only (no doctype, html, head or body tags).
 *
 * Which files become pages, what is left out and what the privacy check rewrites are in
 * docs-map.ts; the front page's facts are capabilities.json. README.md explains both.
 */
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Lexer, type Links, type Token, type Tokens } from 'marked';
import {
  ALL_PAGES,
  DROP_SECTIONS,
  EDITS,
  EXCLUDED_MENTIONS,
  IMAGES,
  SOURCE_BASE,
  isExcluded,
  type NavPage,
} from './docs-map.js';
import {
  type LinkTarget,
  type RenderedPage,
  decodeEntities,
  githubSlug,
  inlineText,
  renderTokens,
  resolveRelative,
  safeId,
} from './markdown.js';
import { type Capabilities, docPage, frontPage, type Layout, type SearchEntry } from './pages.js';

const SITE_DIR = import.meta.dirname;
const REPO_ROOT = resolve(SITE_DIR, '..');

export interface BuildOptions {
  /** The repository to read (default: this one). */
  root?: string;
  /** Where the static site goes (default: site/dist). */
  distDir?: string;
  /** Where the preview goes (default: site/preview). */
  previewDir?: string;
}

export interface BuildReport {
  pages: number;
  distDir: string;
  previewDir: string;
  /** Links that point to no page (excluded files, dropped sections), shown as plain text. */
  plainLinks: { page: string; href: string }[];
}

interface SourceFile {
  path: string;
  tokens: Token[];
  links: Links;
  /** Top-level heading tokens in order, with their GitHub ids. */
  headings: { token: Tokens.Heading; index: number; id: string }[];
}

interface PagePlan {
  page: NavPage & { group: string };
  file: SourceFile;
  /** Indexes of the file's top-level tokens on this page. */
  tokenIndexes: number[];
  /** How many levels the page's headings move up. */
  shift: number;
}

/** Applies EDITS to a file; a `find` that matches nothing stops the build. */
export function applyEdits(path: string, text: string): string {
  let out = text;
  for (const { find, replace } of EDITS[path] ?? []) {
    const pattern = new RegExp(
      find
        .trim()
        .split(/\s+/)
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s+'),
      'g',
    );
    if (!pattern.test(out)) {
      throw new Error(`site: the edit for ${path} no longer matches: "${find.slice(0, 80)}"`);
    }
    out = out.replace(pattern, () => replace);
  }
  return out;
}

async function loadSource(root: string, path: string): Promise<SourceFile> {
  const text = applyEdits(path, await readFile(join(root, path), 'utf8'));
  const tokens = new Lexer({ gfm: true }).lex(text);
  const seen = new Map<string, number>();
  const headings: SourceFile['headings'] = [];
  tokens.forEach((token, index) => {
    if (token.type !== 'heading') return;
    const heading = token as Tokens.Heading;
    const base = githubSlug(inlineText(heading.tokens));
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    headings.push({ token: heading, index, id: count ? `${base}-${count}` : base });
  });
  return { path, tokens, links: tokens.links, headings };
}

/** The token range of the section that starts at heading `start`: [start, end). */
function sectionRange(file: SourceFile, start: number): [number, number] {
  const heading = file.tokens[start] as Tokens.Heading;
  const next = file.headings.find((h) => h.index > start && h.token.depth <= heading.depth);
  return [start, next ? next.index : file.tokens.length];
}

function planPages(files: Map<string, SourceFile>): PagePlan[] {
  const plans: PagePlan[] = [];
  for (const page of ALL_PAGES) {
    const [path, anchor] = page.source.split('#') as [string, string | undefined];
    const file = files.get(path)!;
    if (anchor) {
      const heading = file.headings.find((h) => h.id === anchor);
      if (!heading) throw new Error(`site: ${page.source} has no heading #${anchor}`);
      const [start, end] = sectionRange(file, heading.index);
      plans.push({
        page,
        file,
        tokenIndexes: range(start + 1, end),
        shift: heading.token.depth - 1,
      });
      continue;
    }
    const left = new Set<number>();
    // Sections that are pages of their own, and sections dropped from this file.
    for (const other of ALL_PAGES) {
      const [otherPath, otherAnchor] = other.source.split('#');
      if (otherPath !== path || !otherAnchor) continue;
      const heading = file.headings.find((h) => h.id === otherAnchor)!;
      range(...sectionRange(file, heading.index)).forEach((i) => left.add(i));
    }
    for (const title of DROP_SECTIONS[path] ?? []) {
      const heading = file.headings.find((h) => inlineText(h.token.tokens).startsWith(title));
      if (!heading) throw new Error(`site: ${path} has no section "${title}" to drop`);
      range(...sectionRange(file, heading.index)).forEach((i) => left.add(i));
    }
    const first = file.tokens.findIndex((t) => t.type !== 'space');
    const firstToken = file.tokens[first];
    if (firstToken?.type === 'heading' && (firstToken as Tokens.Heading).depth === 1) {
      left.add(first);
    }
    plans.push({
      page,
      file,
      tokenIndexes: range(0, file.tokens.length).filter((i) => !left.has(i)),
      shift: 0,
    });
  }
  return plans;
}

function range(start: number, end: number): number[] {
  return Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
}

/** Where every heading of every source file ended up: a page and an id, or nowhere. */
function headingIndex(plans: PagePlan[]) {
  const where = new Map<string, Map<string, { slug: string; id: string | null }>>();
  for (const plan of plans) {
    const map = where.get(plan.file.path) ?? new Map();
    where.set(plan.file.path, map);
    const onPage = new Set(plan.tokenIndexes);
    const [, anchor] = plan.page.source.split('#');
    for (const heading of plan.file.headings) {
      if (anchor && heading.id === anchor) {
        map.set(heading.id, { slug: plan.page.slug, id: null });
      } else if (onPage.has(heading.index)) {
        map.set(heading.id, { slug: plan.page.slug, id: safeId(heading.id) });
      } else if (
        !anchor &&
        heading.index === plan.file.tokens.findIndex((t) => t.type !== 'space')
      ) {
        map.set(heading.id, { slug: plan.page.slug, id: null });
      }
    }
  }
  return where;
}

export async function buildSite(options: BuildOptions = {}): Promise<BuildReport> {
  const root = options.root ?? REPO_ROOT;
  const distDir = options.distDir ?? join(SITE_DIR, 'dist');
  const previewDir = options.previewDir ?? join(SITE_DIR, 'preview');

  const files = new Map<string, SourceFile>();
  for (const page of ALL_PAGES) {
    const path = page.source.split('#')[0]!;
    if (!files.has(path)) files.set(path, await loadSource(root, path));
  }
  const plans = planPages(files);
  const headingsAt = headingIndex(plans);
  const fullPages = new Map<string, string>();
  for (const page of ALL_PAGES)
    if (!page.source.includes('#')) fullPages.set(page.source, page.slug);

  // Paths a page may be linked from when a doc names them in plain text.
  const mentionable = new Map<string, string>();
  for (const [path, slug] of fullPages) {
    if (!path.includes('/')) continue;
    mentionable.set(path, slug);
    const dir = path.endsWith('/README.md') ? path.slice(0, -'/README.md'.length) : '';
    if (dir.includes('/')) mentionable.set(dir, slug);
  }
  const mentionPattern = new RegExp(
    `(?<![\\w/.-])(?:${[...mentionable.keys()]
      .sort((a, b) => b.length - a.length)
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|')})(?![\\w/-])(?!\\.\\w)`,
    'g',
  );

  const plainLinks: BuildReport['plainLinks'] = [];
  const rendered = new Map<string, RenderedPage>();
  for (const plan of plans) {
    const slug = plan.page.slug;
    const href = (target: string, anchor: string | null) => {
      if (target === slug) return anchor ? `#${anchor}` : `${slug}.html`;
      return `${target}.html${anchor ? `#${anchor}` : ''}`;
    };
    const resolveLink = (link: string, from: string): LinkTarget => {
      if (/^mailto:/i.test(link)) return { kind: 'text' };
      if (/^https?:\/\//i.test(link)) {
        if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?:[:/]|$)/i.test(link)) return { kind: 'text' };
        return { kind: 'external', href: link };
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(link)) return { kind: 'text' };
      const { path, anchor } = resolveRelative(link, from);
      const image = IMAGES[path];
      if (image) return { kind: 'image', href: `../shots/${image.file}`, alt: image.alt };
      if (anchor) {
        const where = headingsAt.get(path)?.get(anchor);
        if (where) return { kind: 'page', href: href(where.slug, where.id) };
        if (headingsAt.has(path)) return { kind: 'text' };
      }
      const full = fullPages.get(path) ?? fullPages.get(`${path}/README.md`);
      if (full) return { kind: 'page', href: href(full, null) };
      if (isExcluded(path) || headingsAt.has(path)) return { kind: 'text' };
      return SOURCE_BASE
        ? { kind: 'code', path, href: `${SOURCE_BASE}/${path}` }
        : { kind: 'code', path };
    };
    const headings = new WeakMap<Token, { id: string; depth: number }>();
    for (const heading of plan.file.headings) {
      const depth = Math.min(6, Math.max(2, heading.token.depth - plan.shift));
      headings.set(heading.token, { id: safeId(heading.id), depth });
    }
    const page = renderTokens(
      plan.tokenIndexes.map((i) => plan.file.tokens[i]!),
      plan.file.links,
      {
        source: plan.file.path,
        headings,
        resolveLink,
        pathLink: (text) => {
          const target = mentionable.get(text);
          return target && target !== slug ? href(target, null) : null;
        },
        mentionPattern,
      },
    );
    for (const link of page.dropped) plainLinks.push({ page: slug, href: link });
    const text = decodeEntities(page.html.replace(/<[^>]+>/g, ' '));
    for (const pattern of EXCLUDED_MENTIONS) {
      const hit = text.match(pattern) ?? page.html.match(pattern);
      if (hit) throw new Error(`site: page ${slug} still names an excluded file: ${hit[0]}`);
    }
    rendered.set(slug, page);
  }

  const capabilities = JSON.parse(
    await readFile(join(SITE_DIR, 'capabilities.json'), 'utf8'),
  ) as Capabilities;
  const docSlugOf = (source: string) => {
    const slug = fullPages.get(source);
    if (!slug) throw new Error(`site: capabilities.json names ${source}, which has no page`);
    return slug;
  };

  const search: SearchEntry[] = ALL_PAGES.map((page) => {
    const html = rendered.get(page.slug)!;
    return {
      s: page.slug,
      t: page.title,
      g: page.group,
      b: page.blurb,
      h: html.headings.map((h) => [h.id, h.text] as [string, string]),
      x: decodeEntities(html.html.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .replace(/ #(?= |$)/g, '')
        .trim(),
    };
  });

  const css = await readFile(join(SITE_DIR, 'style.css'), 'utf8');
  const script = await readFile(join(SITE_DIR, 'client.js'), 'utf8');
  const shots = new Set<string>([
    capabilities.hero.game.file,
    capabilities.hero.editor.file,
    ...capabilities.sections.flatMap((s) => s.shots.map((shot) => shot.file)),
    ...Object.values(IMAGES).map((i) => i.file),
  ]);
  const shotSizes = new Map<string, { width: number; height: number }>();
  for (const file of shots) shotSizes.set(file, await jpegSize(join(SITE_DIR, 'shots', file)));

  for (const [dir, mode] of [
    [distDir, 'dist'],
    [previewDir, 'preview'],
  ] as const) {
    await rm(dir, { recursive: true, force: true });
    await mkdir(join(dir, 'docs'), { recursive: true });
    await mkdir(join(dir, 'shots'), { recursive: true });
    const layout: Layout = { mode, css, script, shotSizes };
    await writeFile(join(dir, 'index.html'), frontPage(layout, capabilities, docSlugOf, ALL_PAGES));
    for (const [i, page] of ALL_PAGES.entries()) {
      const html = rendered.get(page.slug)!;
      await writeFile(
        join(dir, 'docs', `${page.slug}.html`),
        docPage(layout, {
          page,
          body: html.html,
          headings: html.headings,
          prev: ALL_PAGES[i - 1] ?? null,
          next: ALL_PAGES[i + 1] ?? null,
          all: ALL_PAGES,
        }),
      );
    }
    await writeFile(join(dir, 'search.json'), JSON.stringify(search));
    if (mode === 'dist') await writeFile(join(dir, 'site.css'), css);
    for (const file of shots)
      await copyFile(join(SITE_DIR, 'shots', file), join(dir, 'shots', file));
  }

  return { pages: ALL_PAGES.length, distDir, previewDir, plainLinks };
}

/** Width and height from a JPEG's frame header, for the img tags (no layout shift). */
async function jpegSize(path: string): Promise<{ width: number; height: number }> {
  const data = await readFile(path);
  let i = 2;
  while (i < data.length) {
    if (data[i] !== 0xff) throw new Error(`site: ${path} is not a JPEG`);
    const marker = data[i + 1]!;
    const length = data.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  throw new Error(`site: no size in ${path}`);
}

async function dirSize(dir: string): Promise<number> {
  const { readdir } = await import('node:fs/promises');
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) total += (await stat(join(entry.parentPath, entry.name))).size;
  }
  return total;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(SITE_DIR, 'build.ts')) {
  const report = await buildSite();
  const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  console.log(`site: ${report.pages} documentation pages and the front page`);
  console.log(`site: ${report.distDir} (${mb(await dirSize(report.distDir))})`);
  console.log(`site: ${report.previewDir} (${mb(await dirSize(report.previewDir))})`);
  if (report.plainLinks.length) {
    console.log(`site: ${report.plainLinks.length} links shown as plain text (no page to go to):`);
    for (const { page, href } of report.plainLinks) console.log(`  ${page}: ${href}`);
  }
}

/**
 * The site's HTML: the front page from capabilities.json and the frame around each
 * documentation page. The same pages go to site/dist (full documents with site.css) and to
 * site/preview (CSS inline; the front page as page content only).
 */
import type { NavPage } from './docs-map.js';
import { escapeHtml as esc } from './markdown.js';

export interface Shot {
  file: string;
  caption: string;
}

export interface Capabilities {
  counted: string;
  tagline: string;
  summary: string;
  hero: { game: Shot; editor: Shot };
  numbers: { label: string; value: string; how: string }[];
  sections: {
    id: string;
    title: string;
    lead: string;
    shots: Shot[];
    features: { text: string; evidence: string; doc: string }[];
  }[];
  planned: {
    highlights: { block: string; text: string }[];
    groups: { title: string; items: { block: string; text: string }[] }[];
  };
}

export interface Layout {
  mode: 'dist' | 'preview';
  css: string;
  script: string;
  shotSizes: Map<string, { width: number; height: number }>;
}

/** One page in search.json: slug, title, group, blurb, headings [id, text], text. */
export interface SearchEntry {
  s: string;
  t: string;
  g: string;
  b: string;
  h: [string, string][];
  x: string;
}

type Page = NavPage & { group: string };

const FONTS =
  'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Next:ital,wght@0,400;0,600;0,700;0,800;1,400' +
  '&family=JetBrains+Mono:wght@400;600&family=Pixelify+Sans:wght@500;700&display=swap';

const FONT_LINKS =
  '<link rel="preconnect" href="https://fonts.googleapis.com">\n' +
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
  `<link rel="stylesheet" href="${esc(FONTS)}">\n`;

/** The preview's pages carry their CSS inline, fonts included, and load nothing else. */
function inlineStyle(layout: Layout): string {
  return `<style>\n@import url("${FONTS}");\n${layout.css}</style>\n`;
}

/** Applies a theme the viewer picked on this site before the page draws. */
const THEME_EARLY =
  "<script>try{var t=localStorage.getItem('kichi-theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>\n";

const SITE_NAME = 'KichiCreator';

function img(layout: Layout, root: string, shot: Shot, extra = '', eager = false): string {
  const size = layout.shotSizes.get(shot.file);
  const dims = size ? ` width="${size.width}" height="${size.height}"` : '';
  return (
    `<img src="${root}shots/${esc(shot.file)}" alt="${esc(shot.caption)}"${dims}` +
    `${eager ? '' : ' loading="lazy"'} decoding="async"${extra}>`
  );
}

function header(root: string, current: 'home' | 'docs'): string {
  return `<a class="skip" href="#main">Skip to the content</a>
<header class="masthead">
  <div class="wrap masthead-inner">
    <a class="brand" href="${root}index.html"${current === 'home' ? ' aria-current="page"' : ''}>${SITE_NAME}</a>
    <nav class="topnav" aria-label="Site">
      <a href="${root}index.html#capabilities">What it does</a>
      <a href="${root}docs/overview.html"${current === 'docs' ? ' aria-current="true"' : ''}>Documentation</a>
    </nav>
    <form class="search" id="search" role="search" data-root="${root}" autocomplete="off">
      <label class="vh" for="search-q">Search the documentation</label>
      <input id="search-q" name="q" type="search" placeholder="Search the docs" spellcheck="false">
      <div class="search-results" id="search-results" hidden></div>
    </form>
    <button class="theme" id="theme" type="button" hidden>Dark theme</button>
  </div>
</header>`;
}

function footer(root: string): string {
  return `<footer class="footer">
  <div class="wrap footer-inner">
    <p class="brand brand-small">${SITE_NAME}</p>
    <p>An engine, an editor and a server for online role-playing games. The characters, tiles and objects in the pictures are community LPC art by their credited artists: see <a href="${root}docs/art-packs.html">Art packs and credits</a>.</p>
    <p><a href="${root}index.html">What it does</a> · <a href="${root}docs/overview.html">Documentation</a></p>
  </div>
</footer>`;
}

function document(
  layout: Layout,
  opts: { title: string; description: string; root: string; bodyClass: string; body: string },
): string {
  const style =
    layout.mode === 'dist'
      ? `${FONT_LINKS}<link rel="stylesheet" href="${opts.root}site.css">\n`
      : inlineStyle(layout);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(opts.title)}</title>
<meta name="description" content="${esc(opts.description)}">
${style}${THEME_EARLY}</head>
<body class="${opts.bodyClass}">
${opts.body}
<script>
${layout.script}</script>
</body>
</html>
`;
}

function docShort(page: Page): string {
  return page.title.split(':')[0]!;
}

export function frontPage(
  layout: Layout,
  data: Capabilities,
  docSlugOf: (source: string) => string,
  pages: Page[],
): string {
  const root = '';
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  const featureCount = data.sections.reduce((n, s) => n + s.features.length, 0);
  const plannedCount =
    data.planned.highlights.length + data.planned.groups.reduce((n, g) => n + g.items.length, 0);

  const areas = data.sections
    .map((section) => {
      const docs = [...new Set(section.features.map((f) => docSlugOf(f.doc)))];
      const features = section.features
        .map((f) => {
          const page = bySlug.get(docSlugOf(f.doc))!;
          return `<li><a href="docs/${page.slug}.html"><span class="f-text">${esc(f.text)}</span><span class="f-doc">${esc(docShort(page))}</span></a></li>`;
        })
        .join('\n');
      const shots = section.shots
        .map(
          (shot) =>
            `<figure class="shot">${img(layout, root, shot)}<figcaption>${esc(shot.caption)}</figcaption></figure>`,
        )
        .join('\n');
      return `<section class="area${section.shots.length ? ' has-shots' : ' no-shots'}" id="${section.id}" aria-labelledby="${section.id}-title">
  <div class="area-head">
    <p class="kicker">${section.features.length} built features · ${docs.length} ${docs.length === 1 ? 'page' : 'pages'} of docs</p>
    <h2 id="${section.id}-title">${esc(section.title)}</h2>
    <p class="area-lead">${esc(section.lead)}</p>
  </div>
  <ul class="features">
${features}
  </ul>
${shots ? `  <div class="area-shots">\n${shots}\n  </div>\n` : ''}</section>`;
    })
    .join('\n');

  const numbers = data.numbers
    .map((n) => `<div class="fact"><dt>${esc(n.label)}</dt><dd>${esc(n.value)}</dd></div>`)
    .join('\n');
  const counted = data.numbers
    .map((n) => `<li><strong>${esc(n.label)}:</strong> ${esc(n.how)}</li>`)
    .join('\n');

  const groups = new Map<string, Page[]>();
  for (const page of pages) groups.set(page.group, [...(groups.get(page.group) ?? []), page]);
  const docsIndex = [...groups]
    .map(
      ([group, list]) =>
        `<div class="docs-group"><h3>${esc(group)}</h3><ul>${list
          .map((p) => `<li><a href="docs/${p.slug}.html">${esc(p.title)}</a></li>`)
          .join('')}</ul></div>`,
    )
    .join('\n');

  const plannedList = (items: { text: string }[]) =>
    items.map((i) => `<li>${esc(i.text)}</li>`).join('\n');

  const body = `${header(root, 'home')}
<main id="main">
<section class="hero" aria-labelledby="hero-title">
  <div class="wrap hero-inner">
    <div class="hero-text">
      <p class="hero-name">${SITE_NAME}</p>
      <h1 id="hero-title">${esc(data.tagline)}</h1>
      <p class="hero-summary">${esc(data.summary)}</p>
      <p class="hero-actions"><a class="button" href="docs/overview.html">Read the documentation</a><a class="button button-quiet" href="#capabilities">See what it does</a></p>
    </div>
    <figure class="hero-game">${img(layout, root, data.hero.game, ' fetchpriority="high"', true)}<figcaption>${esc(data.hero.game.caption)}</figcaption></figure>
  </div>
</section>
<div class="wrap hero-editor">
  <figure>${img(layout, root, data.hero.editor, '', true)}<figcaption>${esc(data.hero.editor.caption)}</figcaption></figure>
</div>
<section class="wrap facts" aria-labelledby="facts-title">
  <h2 class="vh" id="facts-title">In numbers</h2>
  <dl class="fact-list">
${numbers}
  </dl>
  <div class="counted">
    <p class="counted-title">How these were counted (from the repository, ${esc(data.counted)})</p>
    <ul>
${counted}
    </ul>
  </div>
</section>
<section class="wrap capabilities" id="capabilities" aria-labelledby="capabilities-title">
  <div class="capabilities-head">
    <h2 id="capabilities-title">What it does today</h2>
    <p>${featureCount} features in ${data.sections.length} areas, each built and in the repository now. Every line links to the page of the documentation that explains it.</p>
    <nav class="area-index" aria-label="Areas">
      <ul>${data.sections.map((s) => `<li><a href="#${s.id}">${esc(s.title)}</a></li>`).join('')}</ul>
    </nav>
  </div>
${areas}
</section>
<section class="next" id="next" aria-labelledby="next-title">
  <div class="wrap next-inner">
    <div class="next-head">
      <p class="badge">Planned · not built yet</p>
      <h2 id="next-title">Coming next</h2>
      <p>These are on the plan and not in the engine yet. Nothing on this list works today.</p>
    </div>
    <ul class="planned planned-highlights">
${plannedList(data.planned.highlights)}
    </ul>
    <details class="planned-all">
      <summary>All ${plannedCount} planned items</summary>
      <div class="planned-groups">
${data.planned.groups
  .map(
    (g) =>
      `<div><h3>${esc(g.title)}</h3><ul class="planned">\n${plannedList(g.items)}\n</ul></div>`,
  )
  .join('\n')}
      </div>
    </details>
  </div>
</section>
<section class="wrap docs-entry" id="documentation" aria-labelledby="docs-title">
  <div class="docs-entry-head">
    <h2 id="docs-title">Read the documentation</h2>
    <p>${pages.length} pages, made from the guides and the README of every module and package. Start with <a href="docs/overview.html">What KichiCreator is</a>, or run a game on your own PC with <a href="docs/server-app.html">KichiCreator Server</a>.</p>
  </div>
  <div class="docs-groups">
${docsIndex}
  </div>
</section>
</main>
${footer(root)}`;

  const title = SITE_NAME;
  if (layout.mode === 'dist') {
    return document(layout, {
      title,
      description: data.summary,
      root,
      bodyClass: 'home',
      body,
    });
  }
  // The preview's front page is page content only: its host adds the document around it.
  return `<title>${title}</title>
<meta name="claude:viewport-fit-sides" content="cover">
${inlineStyle(layout)}${THEME_EARLY}<div class="home">
${body}
</div>
<script>
${layout.script}</script>
`;
}

export function docPage(
  layout: Layout,
  opts: {
    page: Page;
    body: string;
    headings: { id: string; depth: number; text: string }[];
    prev: Page | null;
    next: Page | null;
    all: Page[];
  },
): string {
  const root = '../';
  const { page } = opts;
  const groups = new Map<string, Page[]>();
  for (const p of opts.all) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);
  const nav = [...groups]
    .map(
      ([group, list]) =>
        `<li class="nav-group"><p class="nav-group-title">${esc(group)}</p><ul>${list
          .map(
            (p) =>
              `<li><a href="${p.slug}.html"${p.slug === page.slug ? ' aria-current="page"' : ''}>${esc(p.title)}</a></li>`,
          )
          .join('')}</ul></li>`,
    )
    .join('\n');

  const tocItems = opts.headings.filter((h) => h.depth <= 3);
  const toc =
    tocItems.length >= 4
      ? `<ol class="toc-list">${tocItems
          .map((h) => `<li class="toc-${h.depth}"><a href="#${h.id}">${esc(h.text)}</a></li>`)
          .join('')}</ol>`
      : '';

  const [path, anchor] = page.source.split('#');
  const from = anchor
    ? `From a section of <code>${esc(path!)}</code> in the repository.`
    : `From <code>${esc(path!)}</code> in the repository.`;

  const pager = `<nav class="pager" aria-label="Previous and next page">
${opts.prev ? `<a class="pager-prev" href="${opts.prev.slug}.html"><span>Previous</span>${esc(opts.prev.title)}</a>` : '<span></span>'}
${opts.next ? `<a class="pager-next" href="${opts.next.slug}.html"><span>Next</span>${esc(opts.next.title)}</a>` : '<span></span>'}
</nav>`;

  const body = `${header(root, 'docs')}
<div class="wrap docs-shell${toc ? ' has-toc' : ''}">
  <nav class="docs-nav" id="docs-nav" aria-label="Documentation">
    <button class="docs-nav-toggle" id="docs-nav-toggle" type="button" aria-expanded="false" aria-controls="docs-nav-list" hidden>All pages</button>
    <ul class="docs-nav-list" id="docs-nav-list">
${nav}
    </ul>
  </nav>
  <main id="main" class="doc">
    <header class="doc-head">
      <p class="crumb">${esc(page.group)}</p>
      <h1>${esc(page.title)}</h1>
      <p class="blurb">${esc(page.blurb)}</p>
      <p class="from">${from}</p>
    </header>
${toc ? `    <details class="toc toc-inline"><summary>On this page</summary>${toc}</details>\n` : ''}    <div class="prose">
${opts.body}
    </div>
${pager}
  </main>
${toc ? `  <aside class="toc toc-rail" aria-label="On this page"><p class="toc-title">On this page</p>${toc}</aside>\n` : ''}</div>
${footer(root)}`;

  return document(layout, {
    title: `${page.title} · ${SITE_NAME} docs`,
    description: page.blurb,
    root,
    bodyClass: 'docs',
    body,
  });
}

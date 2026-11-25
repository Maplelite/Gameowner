/**
 * Markdown to HTML for the documentation pages: GitHub heading ids, links rewritten by the
 * site's link rules, code highlighted with plain CSS classes, raw HTML shown as text.
 */
import { posix } from 'node:path';
import { type Links, Marked, Renderer, type Token, type Tokens } from 'marked';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

/** GitHub's heading ids: lower case, punctuation dropped, spaces to hyphens. */
export function githubSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-');
}

/** Hash names the preview's host keeps for itself; a heading with one gets a suffix. */
const RESERVED_IDS = new Set(['settings', 'sidebar', 'customize', 'upgrade', 'downloads']);

export function safeId(id: string): string {
  return RESERVED_IDS.has(id) || id.startsWith('comment-') ? `${id}-section` : id;
}

/** The plain text of inline tokens, as GitHub reads a heading for its id. */
export function inlineText(tokens: Token[] | undefined): string {
  if (!tokens) return '';
  let out = '';
  for (const token of tokens) {
    if ('tokens' in token && token.tokens && token.type !== 'codespan') {
      out += inlineText(token.tokens);
    } else if (token.type === 'br') {
      out += ' ';
    } else if ('text' in token && typeof token.text === 'string') {
      out += token.type === 'escape' || token.type === 'codespan' ? token.text : token.text;
    }
  }
  return decodeEntities(out);
}

// ---------------------------------------------------------------------------------------------
// Code highlighting with plain classes, done once at build time.

const TS_KEYWORDS = new Set(
  (
    'as async await break case catch class const continue default delete do else enum export ' +
    'extends false finally for from function if implements import in instanceof interface let new ' +
    'null of return satisfies static super switch this throw true try type typeof undefined var ' +
    'void while yield'
  ).split(' '),
);

interface Rule {
  re: RegExp;
  cls: string | ((match: string) => string | null);
}

const RULES: Record<string, Rule[]> = {
  ts: [
    { re: /\/\/[^\n]*|\/\*[\s\S]*?\*\//y, cls: 't-c' },
    { re: /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`/y, cls: 't-s' },
    { re: /\b\d[\d_]*(?:\.\d+)?\b/y, cls: 't-n' },
    { re: /[A-Za-z_$][\w$]*/y, cls: (word) => (TS_KEYWORDS.has(word) ? 't-k' : null) },
  ],
  json: [
    { re: /"(?:\\.|[^"\\\n])*"(?=\s*:)/y, cls: 't-p' },
    { re: /"(?:\\.|[^"\\\n])*"/y, cls: 't-s' },
    { re: /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y, cls: 't-n' },
    { re: /\b(?:true|false|null)\b/y, cls: 't-k' },
  ],
  sh: [
    { re: /#[^\n]*/y, cls: 't-c' },
    { re: /'[^'\n]*'|"(?:\\.|[^"\\\n])*"/y, cls: 't-s' },
    { re: /\$\{?[A-Za-z_]\w*\}?/y, cls: 't-v' },
    { re: /(?<=^|\s)--?[A-Za-z][\w-]*/my, cls: 't-k' },
    { re: /[A-Z_][A-Z0-9_]+(?==)/y, cls: 't-v' },
  ],
};
RULES.js = RULES.ts!;
RULES.typescript = RULES.ts!;
RULES.bash = RULES.sh!;
RULES.shell = RULES.sh!;

export function highlight(code: string, lang: string): string {
  const rules = RULES[lang];
  if (!rules) return escapeHtml(code);
  let out = '';
  let plain = '';
  let i = 0;
  outer: while (i < code.length) {
    for (const rule of rules) {
      rule.re.lastIndex = i;
      const match = rule.re.exec(code);
      if (!match || match.index !== i || match[0].length === 0) continue;
      const cls = typeof rule.cls === 'function' ? rule.cls(match[0]) : rule.cls;
      if (cls) {
        out += escapeHtml(plain) + `<span class="${cls}">${escapeHtml(match[0])}</span>`;
        plain = '';
      } else {
        plain += match[0];
      }
      i += match[0].length;
      continue outer;
    }
    plain += code[i];
    i += 1;
  }
  return out + escapeHtml(plain);
}

// ---------------------------------------------------------------------------------------------
// Rendering one page.

/** Where a link in the docs goes once the site's link rules have looked at it. */
export type LinkTarget =
  | { kind: 'external'; href: string }
  | { kind: 'page'; href: string }
  | { kind: 'image'; href: string; alt: string }
  | { kind: 'code'; path: string; href?: string }
  | { kind: 'text' };

export interface PageRenderContext {
  /** The repository file the page's text comes from. */
  source: string;
  /** Heading tokens of this page: id and depth on the page. */
  headings: WeakMap<Token, { id: string; depth: number }>;
  resolveLink(href: string, from: string): LinkTarget;
  /** A page address for text that names a page's file exactly (`docs/deploy.md`), or null. */
  pathLink(text: string): string | null;
  /** Mapped paths, longest first, for linking plain-text mentions. */
  mentionPattern: RegExp | null;
}

export interface RenderedPage {
  html: string;
  headings: { id: string; depth: number; text: string }[];
  /** Links left out because they pointed nowhere on the site, for the build's report. */
  dropped: string[];
}

export function renderTokens(tokens: Token[], links: Links, ctx: PageRenderContext) {
  const headings: RenderedPage['headings'] = [];
  const dropped: string[] = [];
  let inLink = 0;
  let figures: string[] = [];
  const flush = () => {
    const out = figures.join('');
    figures = [];
    return out;
  };
  const withLink = (render: () => string) => {
    inLink += 1;
    try {
      return render();
    } finally {
      inLink -= 1;
    }
  };

  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading(this: Renderer, token: Tokens.Heading) {
        const info = ctx.headings.get(token);
        const depth = info?.depth ?? token.depth;
        const inner = this.parser.parseInline(token.tokens);
        if (!info) return `<h${depth}>${inner}</h${depth}>\n`;
        headings.push({ id: info.id, depth, text: inlineText(token.tokens) });
        return (
          `<h${depth} id="${info.id}">${inner}` +
          `<a class="hlink" href="#${info.id}" aria-label="Link to this section">#</a></h${depth}>\n`
        );
      },
      paragraph(this: Renderer, token: Tokens.Paragraph) {
        return `<p>${this.parser.parseInline(token.tokens)}</p>\n${flush()}`;
      },
      listitem(this: Renderer, item: Tokens.ListItem) {
        const html = Renderer.prototype.listitem.call(this, item);
        return html.replace(/<\/li>\n?$/, `${flush()}</li>\n`);
      },
      table(this: Renderer, token: Tokens.Table) {
        const html = Renderer.prototype.table.call(this, token);
        return `<div class="table-wrap" tabindex="0" role="region" aria-label="Table">${html}</div>\n${flush()}`;
      },
      code(token: Tokens.Code) {
        const lang = (token.lang ?? '').trim().split(/\s+/)[0]!.toLowerCase();
        const text = token.text.replace(/\n$/, '');
        if (lang === 'mermaid') {
          return (
            `<figure class="diagram"><pre class="mermaid code" tabindex="0">${escapeHtml(text)}</pre>` +
            `<figcaption>Diagram, written in Mermaid</figcaption></figure>\n`
          );
        }
        const label = lang ? ` data-lang="${escapeHtml(lang)}"` : '';
        return `<pre class="code" tabindex="0"${label}><code>${highlight(text, lang)}</code></pre>\n`;
      },
      html(token: Tokens.HTML | Tokens.Tag) {
        return escapeHtml(token.text);
      },
      image(token: Tokens.Image) {
        const target = ctx.resolveLink(token.href, ctx.source);
        if (target.kind === 'image') {
          return `<img src="${target.href}" alt="${escapeHtml(token.text || target.alt)}" loading="lazy">`;
        }
        return escapeHtml(token.text);
      },
      codespan(token: Tokens.Codespan) {
        const code = `<code>${escapeHtml(token.text)}</code>`;
        if (inLink) return code;
        const href = ctx.pathLink(token.text.trim());
        return href ? `<a href="${href}">${code}</a>` : code;
      },
      text(this: Renderer, token: Tokens.Text | Tokens.Escape) {
        if ('tokens' in token && token.tokens) return this.parser.parseInline(token.tokens);
        const text = 'escaped' in token && token.escaped ? token.text : escapeHtml(token.text);
        if (inLink || !ctx.mentionPattern) return text;
        return text.replace(ctx.mentionPattern, (match) => {
          const href = ctx.pathLink(match);
          return href ? `<a href="${href}">${match}</a>` : match;
        });
      },
      link(this: Renderer, token: Tokens.Link) {
        const inner = withLink(() =>
          token.autolink ? escapeHtml(token.text) : this.parser.parseInline(token.tokens),
        );
        const target = ctx.resolveLink(token.href, ctx.source);
        switch (target.kind) {
          case 'external':
            return `<a href="${escapeHtml(target.href)}" rel="noopener">${inner}</a>`;
          case 'page':
            return `<a href="${target.href}">${inner}</a>`;
          case 'image':
            figures.push(
              `<figure class="doc-figure"><img src="${target.href}" alt="${escapeHtml(target.alt)}" loading="lazy">` +
                `<figcaption>${escapeHtml(target.alt)}</figcaption></figure>\n`,
            );
            return `<a href="${target.href}">${inner}</a>`;
          case 'code': {
            const code = /<code>/.test(inner) ? inner : `<code>${inner}</code>`;
            return target.href ? `<a href="${escapeHtml(target.href)}">${code}</a>` : code;
          }
          default:
            dropped.push(token.href);
            return inner;
        }
      },
    },
  });

  const list = Object.assign([...tokens], { links }) as unknown as Parameters<
    typeof marked.parser
  >[0];
  const html = marked.parser(list) + flush();
  return { html, headings, dropped } satisfies RenderedPage;
}

/** Resolves a relative link in `from` to a repository path and anchor. */
export function resolveRelative(href: string, from: string): { path: string; anchor: string } {
  const hash = href.indexOf('#');
  const rawPath = hash >= 0 ? href.slice(0, hash) : href;
  const anchor = hash >= 0 ? decodeURIComponent(href.slice(hash + 1)) : '';
  if (!rawPath) return { path: from, anchor };
  const path = rawPath.startsWith('/')
    ? posix.normalize(rawPath.slice(1))
    : posix.normalize(posix.join(posix.dirname(from), decodeURIComponent(rawPath)));
  return { path: path.replace(/\/$/, ''), anchor };
}

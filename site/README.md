# The KichiCreator website

The engine's website: a front page that shows what KichiCreator does today, and the full
documentation as pages made from the repository's guides and READMEs. Nothing here is drawn
in code: the pictures are screenshots of the real game and editor.

## Build it

```sh
pnpm site:build
```

It writes two folders (both ignored by git):

- `site/dist/`: the website for a web host. `index.html` (the front page),
  `docs/<slug>.html` (one per documentation page), `shots/` (the pictures), `search.json`
  (what the search box reads) and `site.css`. Links between pages are relative, so the folder
  works on any host and in any sub-folder. A host that serves `docs/<slug>.html` at
  `/docs/<slug>` (Cloudflare Pages and most others do) gives the short addresses.
- `site/preview/`: the same site for a private preview page on claude.ai. The CSS is inside
  each page, `index.html` is page content only (the host adds the document around it), and
  nothing loads from outside but the Google Fonts stylesheet.

The build prints the sizes and every link it showed as plain text because it had no page to
go to. It stops with an error when a privacy edit no longer matches its file, or when a page
still names an internal file (see below).

`pnpm vitest run site` builds both into a temporary folder and checks them: every page in the
map exists, every link and heading anchor lands, every module and package README is a page or
left out on purpose, no e-mail address but example ones, no text or file name from the
excluded files, and the preview's page rules and size limits.

## What goes on the site

| File                | What it holds                                                                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capabilities.json` | The front page: the tagline, the facts and how they were counted, the capability areas with their features (each with the doc that explains it), the screenshots, and the planned list |
| `docs-map.ts`       | The documentation: `NAV` (groups, pages, slugs, titles and blurbs), `DROP_SECTIONS`, `EDITS` (the privacy rewrites), `EXCLUDED` (files that never become pages) and `SOURCE_BASE`      |
| `build.ts`          | Reads the sources, applies the edits, splits section pages, rewrites links and writes both outputs                                                                                     |
| `markdown.ts`       | Markdown to HTML: GitHub heading ids, the link rules, code highlighted with plain classes                                                                                              |
| `pages.ts`          | The front page and the frame around each documentation page                                                                                                                            |
| `style.css`         | The one stylesheet: colour tokens for light and dark, the type, the layouts                                                                                                            |
| `client.js`         | The one small script, inlined in each page: search, the theme button and the docs menu on phones                                                                                       |
| `shots/`            | The screenshots and `take.ts`, the script that takes them                                                                                                                              |

### How pages are chosen

A page is a whole file (`modules/combat/README.md`) or one section of a file
(`README.md#commands`). Only files listed in `NAV` become pages: a new doc stays off the site
until it is added. `EXCLUDED` lists the files that must never be published (the plan, the
handovers, the conversation log, owner answers, research, legal drafts, the game's design) and
why; a link to one becomes plain text, and the test fails if a page names one or quotes it.

The build rewrites what it publishes:

- `EDITS` changes text before rendering (a private plan here, a personal device there). A `find` that no longer matches stops the build, so a changed file is looked at
  again before it is published.
- `DROP_SECTIONS` leaves out whole sections, such as the old Status section of the README.
- Links: a relative link is resolved from its file's folder and looked up in the map, anchors
  kept (`../combat/README.md#damage-rules-b51b` goes to `modules-combat.html#damage-rules-b51b`).
  Links to excluded files and dropped sections become plain text. Links to code and other files
  with no page become code text; set `SOURCE_BASE` to the repository's GitHub address once it is
  public and they become links to the files. Links to `localhost` become plain text.
- A path in the text that names a page's file exactly (`docs/deploy.md`, `modules/demo-world`)
  becomes a link to the page.
- `docs/art/atmosphere.png` and `docs/art/buildings.png` are shown in the page (`IMAGES`).
- Heading ids follow GitHub's rules, so links written for GitHub still land. A heading called
  `Settings` gets the id `settings-section`, because the preview's host keeps `#settings`.
- Raw HTML in a doc is shown as text. Mermaid diagrams are shown as their source.

## Add a page

1. Add an entry to a group in `NAV` in `docs-map.ts`: `source` (the file, or `file#heading-id`
   for one section), `slug` (by the rule: drop a leading `docs/`, `<dir>/README.md` becomes
   `<dir>`, drop `.md`, `/` becomes `-`), a `title` and a one-sentence `blurb`.
2. Read the file for anything private: owner's plans, names, money, internal notes, links to
   excluded files. Rewrite it with an `EDITS` entry or leave a section out with
   `DROP_SECTIONS`.
3. Run `pnpm site:build` and `pnpm vitest run site`.

A new module or package README fails the test until it has a page or an `EXCLUDED` entry.

## Change the front page

Edit `capabilities.json`. Every feature's `doc` must be a file that has a page; the build stops
otherwise. Keep it to what is built: planned work goes in `planned`, which the page marks as not
built. Numbers carry a `how` that says how they were counted, shown under the facts.

## Retake the screenshots

`pnpm tsx site/shots/take.ts` starts a server on the test database with test accounts, opens
the game and the editor in a browser and saves each shot as a JPEG next to the script.
`SHOTS=game-town,editor-map pnpm tsx site/shots/take.ts` takes only those. The publish shot
publishes a small change to the test database only. `atmosphere.jpg` and `buildings.jpg` are
JPEG copies of the pictures in `docs/art/`.

# Worker block w0t: a theme picker in the website footer

Branch `worker/w0t`. You may change only the files listed for `w0t` in
docs/admin/worker-blocks.json (the guard refuses anything else):

- `packages/website/src/themes.js` (new), `packages/website/src/theme-boot.js` (new),
  `packages/website/src/main.js`, `packages/website/index.html`, `packages/website/hub.css`,
  `packages/website/README.md`;
- `packages/website/test/themes.test.js` (new);
- `modules/themes/src/index.ts`, `modules/themes/README.md`, `modules/themes/test/themes.test.ts`;
- `tests/e2e/website-themes.test.ts` (new).

## The problem (PLAN row W0t; lane B line B19a)

Owner, 13 November: "To do: themes for hub available in dropdown on footer". The row: the
website's footer gets a dropdown of the themes the hub offers (light and dark, and the premade
themes of the themes module). Picking one changes the whole site at once. It is remembered for
the visitor. Done when an e2e on a phone and a PC picks each theme from the footer, sees the page
change, reloads and keeps it, and the website layout sweep passes in every theme.

Checked in the code on 13 November:

- The website is plain ES modules with no build step (packages/website/README.md). The public
  pages are drawn by `siteLayout` (packages/website/src/main.js:77); the footer is
  main.js:101-105 (`.site-foot`, `.foot-row`: the logo and line, then a `nav` of links). The
  signed-in panel (`panelLayout`, main.js:108) has no footer.
- The site has one look today. hub.css stacks several older `:root` blocks; the last one, "the
  KichiCreator app look" (hub.css:1089-1104), sets every colour variable for dark and wins, so
  the site is always dark. Nothing picks a theme and nothing is stored.
- That look also writes some dark colours straight into rules, so a light theme would make text
  unreadable there: `#3a3121` (the chosen tab or chip: hub.css:1138, 1144, 1152, 1154, 1180,
  1256, 1273), inputs `#15171c` (1157), placeholder `#7f7d7a` (1158), notice text `#f2d48a` and
  its border (1160-1161), toast `#2a2e37` (1163), hover `rgb(255 255 255 / .04)` (1126, 1143,
  1272), primary hover `#f0c866` (1128), the version chip on a cover `rgb(18 19 24 / .85)`
  (1201, the colour of `--night`), the hero scrim and the hero's ghost button `rgb(23 25 30 /
...)` (1219, 1224, the colour of `--bg`). Older rules that are still active may do the same;
  the sweep below finds them.
- Some text is coloured straight in the CSS, or in `--lamp`, and is unreadable in a light theme;
  most of it is not a control, and some sits over the hero's gradient, so the sweep's control
  check alone would not see it: the hero heading `.hub-hero h1` (`#fff`, hub.css:756; no later
  rule sets its colour), the hero's numbers `.hero-stats strong` (`#fff`, 761), the hero's gold
  word `.hub-hero .gold` (`--lamp`, 757), a news card's "Read" `.note-more` (`--lamp`, 1263),
  the server log `.log`, its `time`, `.log-line.warn` and `.log-line.error` (`#d6dbe6`,
  `#7f8aa3`, `#f2c66b`, `#ff8a80` on `--night`, 287-290; game.js:300), the news kind
  `.kind-event` (`#ff8fb1` on `--pink-soft`, 579). The plan card's "Start here"
  `.plan-card .badge.free` (`#fff` on `--mint`, 377; on `#/create` and `#/pricing`) is 1.93:1
  even in Kichi dark today. `.cta-banner .btn.primary` (843, `#1d1a2e`) outranks `.btn.primary`'s
  `--on-lamp` (1127), so on a light theme's dark `--lamp` its text is dark on dark.
- `--night` and `--night-2` are backgrounds under `--ink` text (header, side menu, table heads,
  hero, banners: hub.css:1137, 1141, 1159, 1166, 1168, 1197), so in every theme they must read
  with `--ink`.
- Some old rules follow the device's dark setting (`@media (prefers-color-scheme: dark)`,
  hub.css:20, 347, 360, 516, 716, 799, 833, 920, 923). Under a picked theme the device setting
  must change nothing.
- The premade themes are TypeScript in the themes module (`PREMADE`,
  modules/themes/src/premade.ts: ten themes, each with `light` and `dark` colour sets of the 21
  `COLOUR_KEYS`). Its test already keeps text on `panel` readable (themes.test.ts:71-97). The
  website cannot import TypeScript, and the module has no route that lists them all: its only
  route is `GET /api/themes/theme` (index.ts:76-84), the game's own theme and those offered to
  players.
- The page is served at `/` with a `<base href="/site/hub/">` and an inline script put right
  after `<head>` (packages/core/src/net/website.ts:305-310). No content security policy blocks
  scripts.
- An account has no place to keep a website choice: the website's account adapter
  (packages/core/src/net/website-accounts.ts) keeps no preferences, and the themes module keeps
  a character's pick, not an account's (`themes_player`). Accounts are never a worker block. So
  this block keeps the choice in the visitor's browser only (local storage), and the README says
  so.
- A game's own website (game.html, src/gamesite/) is not served yet: the server sends game.html
  to the front page (website.ts:373-377) and every `/api/sites/...` request answers 501
  (website.ts:150-170). It cannot be tested on the real server, so it is a later part.

## What to build

### 1. `GET /api/themes/premade` (modules/themes/src/index.ts)

A route next to `/theme`, no sign-in: `{ themes: PREMADE.map(({ id, name, light, dark }) => ({ id,
name, light, dark })) }`, in PREMADE's order, `cache-control: no-cache`. Block e20 also changes
this file and the README: keep your change to the one route block, placed right after the
`/theme` route. README: one line under "Route".

### 2. The themes (packages/website/src/themes.js, new)

Pure rules plus two small browser helpers. No DOM work at import time.

- `SITE_VARS`: every variable a theme sets: `--bg --surface --surface-2 --ink --ink-2 --ink-3
--rule --rule-2 --link --focus --lamp --lamp-deep --lamp-hover --on-lamp --night --night-2
--night-rule --on-night --on-night-2 --edge --edge-shadow --shadow --pick --hover --input
--placeholder --toast --notice-ink`, and the families `--good --good-soft --bad --bad-soft
--warn --warn-soft --busy --busy-soft --mint --mint-soft --sky --sky-soft --lilac --lilac-soft
--grey --grey-soft --paw --paw-soft --pink-soft`. Every value is `#rrggbb` or `#rrggbbaa`
  (an `rgb(95 208 143 / .14)` of the CSS is `#5fd08f24`).
- `siteVars(c, mode)`: a theme's colour set (a premade theme's `light` or `dark`) as those variables. `mix(a, b, t)` moves
  colour `a` a share `t` toward `b` in sRGB. Use only the theme's own colours and these rules:

  | Variable                             | From                                                                                                                                                                                                                                                                |
  | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `--bg`, `--surface`                  | the darker and the lighter of `panel` and `field`                                                                                                                                                                                                                   |
  | `--surface-2`                        | `mix(surface, text, .06)`                                                                                                                                                                                                                                           |
  | `--ink`, `--ink-2`, `--ink-3`        | `text`, `mix(text, muted, .5)`, `muted`                                                                                                                                                                                                                             |
  | `--rule`, `--rule-2`, `--edge`       | `line`, `edge`, `edge`                                                                                                                                                                                                                                              |
  | `--link`, `--focus`                  | whichever of `accent` and `accent_edge` has the higher lowest contrast on `--bg` and `--surface`                                                                                                                                                                    |
  | `--lamp`, `--lamp-deep`, `--on-lamp` | `accent`, `accent_edge`, `on_accent`                                                                                                                                                                                                                                |
  | `--lamp-hover`                       | `accent` moved 10% toward black when `on_accent` is light, toward white when it is dark (light: it reads better on `#000000` than on `#ffffff`, as `onColour` in src/website.js:101 decides)                                                                        |
  | `--night`                            | dark: `mix(bg, #000000, .25)`; light: `mix(bg, text, .05)`                                                                                                                                                                                                          |
  | `--night-2`, `--night-rule`          | `mix(bg, surface, .5)`, `line`                                                                                                                                                                                                                                      |
  | `--on-night`, `--on-night-2`         | `text`, `muted`                                                                                                                                                                                                                                                     |
  | `--pick`                             | `mix(surface, accent, .16)`                                                                                                                                                                                                                                         |
  | `--hover`                            | dark `#ffffff0a`, light `#0000000a`                                                                                                                                                                                                                                 |
  | `--input`                            | dark: `mix(bg, #000000, .15)`; light: `surface`                                                                                                                                                                                                                     |
  | `--placeholder`, `--toast`           | `muted`, `mix(surface, text, .1)`                                                                                                                                                                                                                                   |
  | `--edge-shadow`, `--shadow`          | `#00000000`; dark `#00000059`, light `#0a0e1824`                                                                                                                                                                                                                    |
  | `--notice-ink` and the families      | Kichi's own of that mode: dark from hub.css:1098-1101 (`#f2d48a` for the notice), light from hub.css:12-13, :346 and :713-714 (`--warn` for the notice); in both modes `--grey-soft` is the theme's `--surface-2` (Kichi dark's `#262a32` is its own `--surface-2`) |

  Checked on 13 November with these rules: every pair of `READ_PAIRS` below reads at 4.5:1 or
  more in all 20 premade sets and in Kichi light (the lowest is 4.66, `--on-lamp` on `--lamp` in
  Desert light; quiet text on `--night` there is 4.67). `--lamp` itself is not a text colour: as
  text on `--bg` it is under 4.5:1 in six light sets (1.69 in Kichi light), so text uses `--link`.

- `KICHI_LIGHT`: Kichi light as a colour set (its vars are `siteVars(KICHI_LIGHT, 'light')`),
  from colours the CSS already has: `panel #ffffff`, `field #f4f5f9`, `line #e0e3eb`, `edge
#c5cad7`, `text #171a26`, `muted #5c6377`, `accent #e8b84a`, `accent_edge #6b4d00`,
  `on_accent #1b1606` (`siteVars` reads only these nine keys). Kichi dark is the stylesheet's
  own look: it has no variables of its own and stays the default.
- `themeList(premade)`: `[{ id, name, mode, vars }]`. First `kichi-dark` ("Kichi dark", no vars)
  and `kichi-light` ("Kichi light"), then for each premade theme `<id>-dark` and `<id>-light`
  ("Ocean dark", "Ocean light"). With `null` (no list) only the two Kichi themes.
- `READ_PAIRS`: the text pairs the site reads in, with the ratio each needs: ink, ink-2 and
  ink-3 on bg, surface and surface-2; link on bg, surface and surface-2; on-lamp on lamp and on
  lamp-hover; ink and ink-3 on night and night-2; on-night and on-night-2 on night; ink on pick,
  input and toast; notice-ink on warn-soft over surface. 4.5 each. Use `contrast` from
  src/website.js:92 (blend an `#rrggbbaa` over `--surface` first).
- `parseStored(text)`: the stored record `{ v: 1, id, name, mode, vars }` or `null`. Null when
  it is not JSON, the id is not `^[a-z0-9-]{1,40}$`, the mode is not `light` or `dark`, or any
  var is not in `SITE_VARS` or not a hex colour.
- `applyTheme(choice)`: on `document.documentElement` set each var (or remove all of
  `SITE_VARS` for `kichi-dark`), `data-theme` to the id, `style.colorScheme` to the mode, and
  `<meta name="theme-color">` to `--bg` (back to its first value for `kichi-dark`).
  `storeTheme(choice)` writes the record to `localStorage['kc-theme']`. Wrap every storage read
  and write in try/catch: a blocked storage never stops the page.

### 3. Before the first paint (src/theme-boot.js, new; index.html)

A plain script (not a module, so it runs before the page paints), loaded in `<head>` right after
`<meta name="theme-color">`: `<script src="src/theme-boot.js"></script>`. It reads
`kc-theme`, checks it exactly as `parseStored` does (it cannot import it: keep the check short
and the same, and the unit test runs both on the same records), and applies it as
`applyTheme` does. Nothing stored, or a bad record: it does nothing. It never throws.

### 4. The picker in the footer (src/main.js)

In `siteLayout`'s footer (main.js:101-105) add a third part to `.foot-row`: `<label
class="theme-pick">Theme <select data-theme-pick>`, with two `<optgroup>`s, "Dark" and "Light",
each holding Kichi first and then the premade themes in PREMADE's order. The list is fetched once
per page load from `/api/themes/premade` (absolute path; the page has a `<base>`) and kept in
memory, so each re-render of the layout reuses it. The select shows the stored choice. On change:
`applyTheme`, then `storeTheme`. No reload, no re-render: the whole site follows at once, the
signed-in panel too (it reads the same variables).

When the list is known:

- 200: if the stored id is among the offered ones, its vars are worked out afresh from the list,
  applied and stored (a stored record from before a premade theme or `siteVars` changed follows
  the change); if it is not, Kichi dark is applied and the record is cleared.
- 404 (the themes module is off): only the two Kichi themes are offered, and a stored premade
  theme falls back to Kichi dark and is cleared.
- Any other failure (no network): offer the two Kichi themes and keep the stored theme as the
  chosen option, by its stored name.

### 5. The stylesheet (hub.css)

- Give each hard-coded colour listed above a variable from `SITE_VARS`. In the app look's
  `:root` (hub.css:1093-1104) add `--pick: #3a3121; --hover: #ffffff0a; --input: #15171c;
--placeholder: #7f7d7a; --toast: #2a2e37; --notice-ink: #f2d48a; --lamp-hover: #f0c866`, so
  Kichi dark computes exactly the same colours as before. The notice and bad borders become
  `color-mix(in srgb, var(--warn) 35%, transparent)` and `var(--bad) 35%`, the version chip
  `var(--night) 85%`, the hero scrim and the hero's ghost button `var(--bg)` at their old shares
  (.96, .93, .45, 0 and .7).
- The text listed above: `.hub-hero .gold` and `.note-more` use `--link` (the same colour as
  `--lamp` in Kichi dark); the hero heading, the hero's numbers, the log's lines and `.kind-event`
  use a variable that reads where they sit, written as `light-dark(var(--x), <the old colour>)`
  where Kichi dark's old colour must stay (the colour scheme `applyTheme` sets picks the side);
  `.cta-banner .btn.primary` uses `--on-lamp`; `.plan-card .badge.free` gets a pair that reads in
  every theme (a variable pair such as `--good-soft` and `--good`; the one Kichi dark change).
- Fix any other rule the sweep below finds unreadable, the same way: a variable (or
  `light-dark()` of a variable and the old colour), never a new colour per theme. Leave the
  mockups' `.mk-*` rules (hub.css:1052-1086) alone: no route shows them.
- A picked theme must not follow the device's dark setting. The inline variables already win
  over the `:root` media blocks; for the media blocks that set other properties (hub.css:360,
  516, 799, 833, 923) make sure a later rule sets the same property for every theme, or add one.
- `.theme-pick`: label and select on one line, the select at least 2.5rem tall (a touch target),
  using `--input`, `--ink` and `--rule-2`. On a phone `.foot-row` wraps; the picker takes its own
  line and stays inside the screen.

### 6. README

packages/website/README.md: a section "Themes (W0t)": the picker, where the list comes from,
`kc-theme` in local storage (per browser only: an account has no place to keep it yet), the boot
script, `siteVars`'s rules and the readable pairs, and how to add a theme (a premade theme in
the themes module shows up by itself). Add the two new files to the file list (README "Files").

## Not in this block

- **W0t2, a game's own website.** It offers its game's themes the same way (the game's theme and
  those offered to players, `GET /api/themes/theme`, through the same `siteVars`). Built with
  W0y, when the server serves game sites; today it cannot be tested on the real server.
- **W0t3, the choice kept on the account when signed in.** No place exists, and accounts are
  never a worker block: the admin adds it. Until then the choice is per browser.
- **W0t4, the sweep on the other pages.** The pages this block's sweep does not visit (a
  player's page, a game's page, the game panel's tabs, Admin) follow the same variables but are
  not swept in every theme here; the log's colours are the one part of them checked (above).
- A "follow my device" choice (not asked), the game client's own theme choice (B4.10), the
  editor and the server app (their own look).
- No test-game content.

## Tests (each seen failing before the change)

`modules/themes/test/themes.test.ts`: `GET /api/themes/premade` without sign-in answers 200 with
the ten themes, ids, names and both colour sets equal to `PREMADE`, in its order (404 before).

`packages/website/test/themes.test.js` (`node --test`, run by `pnpm --filter @mmorpg/website
test`):

- `themeList(null)` is `kichi-dark`, `kichi-light`; with a two-theme fixture it is the two Kichi
  themes then each fixture theme's dark and light, named "Ocean dark", "Ocean light".
- `siteVars` gives exactly `SITE_VARS`, each `#rrggbb` or `#rrggbbaa`; `--bg` is the darker of
  panel and field in a light and a dark fixture; with a fixture whose `accent` reads badly on
  `--bg`, `--link` is `accent_edge`.
- `KICHI_LIGHT` and a light and a dark fixture meet every pair of `READ_PAIRS`.
- `parseStored`: a good record comes back whole; not JSON, a bad id, mode `dim`, a var `--evil`,
  and a value `red; background: url(x)` each give `null`.
- theme-boot.js run in `node:vm` with a fake `localStorage` and `document`, on the same six
  records as `parseStored`: the good one sets each var, `data-theme` and the colour scheme, and
  each of the five bad ones sets nothing, exactly where `parseStored` gives `null`; nothing
  stored and a `localStorage` that throws set nothing; none of them throws.

`tests/e2e/website-themes.test.ts` (new), in Chromium at a phone (390x844) and a PC (1280x800).
Server: copy the one server of tests/e2e/hub-admin.test.ts:43-51 (website on, `websiteDir`,
mode `hub`, no client build, no panel) with `[accounts, themes]`, and `signUp` one account
(tests/support/accounts.ts). If a request is refused for too many requests, open its limit in
the test server as `routeRateLimits` does there; never raise the server's defaults. Collect
`pageerror`: none in any case.

- **Default:** the footer select shows "Kichi dark", `<html>` has no inline `--bg`, and the
  colours are the old ones: body `#17191e`, footer `#121318`, the current nav link `#3a3121`, the
  e-mail input on `#/sign-in` `#15171c`, the hero heading on `#/` `#ffffff` (seen failing: no
  select).
- **Readable rules, every theme:** in the page, `import('/site/hub/src/themes.js')` and, for
  each of the 22 themes of `themeList(<the fetched list>)` (Kichi dark from the page's own
  computed variables), every pair of `READ_PAIRS` meets its ratio (seen failing: no module).
- **Each theme (all 22):** pick it in the footer. At once `<html data-theme>` is its id, the
  body background is its `--bg` and differs from the previous pick's (the test works the `--bg`
  out itself: the darker of `panel` and `field` from `/api/themes/premade` for a premade theme,
  `#f4f5f9` for Kichi light, `#17191e` for Kichi dark), the footer background is the page's
  `--night`, and a marker set on `window` before the pick is still there (no reload).
  Reload: the select shows it and the body background is still its `--bg`.
- **A stale record follows the list:** with a stored `ocean-dark` record whose `--bg` is
  `#123456`, a load ends with the body on Ocean dark's real `--bg` and `kc-theme` holding it.
- **Before the page draws:** with `src/main.js` blocked (`page.route(..., r => r.abort())`), a
  reload still shows the stored theme's `data-theme` and body background.
- **The website layout sweep, in every theme:** on `#/`, `#/games`, `#/create`, `#/pricing`,
  `#/sign-in`, and signed in on `#/app/account` (sign in once per size with the helper at
  hub-machine.test.ts:123-146; pick on `#/`, then change the hash, no reload): no sideways page
  scroll; every visible `a`, `button`, `select`, `input` and `summary` inside the screen (inside
  its row for a row that scrolls sideways by design, such as the front page's game rows and the
  phone's panel tabs; skip those scrolled out of view and those hidden by design, `.sr` and the
  unfocused `.skip`, hub.css:47); no two of them overlapping (one inside another excepted); each
  of them with text, and every other visible element with its own non-blank text, reads at
  4.5:1 against the first solid background behind it (3:1 for text of 24px, or 18.66px bold;
  skip disabled ones and those over a picture or a gradient). Work out each page's problems in
  one `page.evaluate` and expect the list to be empty, naming each problem (22 themes x 6 pages x
  2 sizes: keep each state fast). The helpers at hub-admin.test.ts:98-133 show the overlap check.
- **Text over the hero and the log:** in Kichi light and in Ocean light, on `#/` the hero
  heading and its gold word read at 3:1 and the hero's numbers at 4.5:1 against the page's
  `--bg` (they sit on the scrim, .93 to .96 of `--bg`, which the sweep skips as a gradient); a
  `pre.log` holding a `time`, a `.log-line.warn` and a `.log-line.error` that the test adds to
  `#/app/account` reads at 4.5:1 on its own background in every one of the 22 themes.
- **Back to Kichi dark:** after another theme, picking Kichi dark removes every inline variable
  and the five default colours above are back.
- **Device dark:** with Kichi light and with Ocean light picked, a context with `colorScheme:
'dark'` and one with `'light'` give the same computed background, colour, border colour and
  box shadow for the body, the footer, a primary button, a card and a nav link on `#/`.
- **Module off and no network:** with `/api/themes/premade` answered 404, only the two Kichi
  themes are offered and a stored `ocean-dark` becomes Kichi dark with `kc-theme` cleared. With
  the request aborted, the stored `ocean-dark` stays applied and chosen.
- **Storage blocked:** with `localStorage` made to throw (`addInitScript`), the page renders in
  Kichi dark and picking a theme still changes the page.

Run `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm --filter @mmorpg/website test`, and
`pnpm vitest run modules/themes packages/core/test/website.test.ts
packages/core/test/website-mascot.test.ts tests/e2e/website-themes.test.ts
tests/e2e/hub-machine.test.ts tests/e2e/website.test.ts` before you commit. The website layout
sweep is the one in tests/e2e/website-themes.test.ts, at the phone and the PC size above;
hub-machine.test.ts is the panel tab row's sweep at a phone, an iPad and a PC.

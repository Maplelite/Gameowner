# Worker block issue37: one rule for the "this computer" addresses, in the agent

Branch `worker/issue37`. You may change only the files listed for `issue37` in
docs/admin/worker-blocks.json (the guard refuses anything else):

- `packages/agent/src/install.ts`, `packages/agent/test/addresses.test.ts` (new),
  `packages/agent/README.md`;
- `packages/server-app/src/page.ts`, `packages/server-app/test/addresses-browser.test.ts`,
  `packages/server-app/README.md`.

## The problem (docs/admin/issues.md, 37; line B5 of The list in docs/PLAN.md)

The h4e review (docs/partner-jobs.md, "worker/h4e", note 1): "page.ts now builds the 'this
computer' addresses itself (`localhost:<port>`, `/client/` when the website is on), the same
rule the agent already has in install.ts `info()`. Two copies of a rule drift apart." This
block puts the rule in one place, the agent, and makes the page show what it is given.

Checked in the code:

- The agent's rule. `Install.info()` (packages/agent/src/install.ts:379) builds the addresses
  at lines 381-382 and 397-403: `base` is the public address or `http://localhost:<gamePort>`;
  Play is `base` plus `/client/` when the website is on, else `/`; Editor is `base` plus
  `/editor/`; the home network ones are the same on `http://<network address>:<gamePort>`,
  or null. The type is `StatusInfo.addresses` (install.ts:160-165): `players`, `editor`,
  `network`, `networkEditor`. There is no "this computer" address in it, so when a public
  address is set, `info()` gives no `localhost` address at all.
- The page's copy. `render()` in packages/server-app/src/page.ts builds the "this computer"
  rows itself from the settings: `const local = 'http://localhost:' + s.settings.gamePort`
  (line 318), then `local + (s.settings.website ? '/client/' : '/')` and `local + '/editor/'`
  (line 320). The home network rows (line 321) and the card's Play and Editor (line 316) come
  from `s.addresses`. The card is in the page at lines 112-117 (`#addresses`, and More options,
  `#local-addresses` with `#local-list`).
- The page gets `info()` as it is: `GET /api/status` sends `manager.info()` to the page's token
  (packages/server-app/src/panel.ts:137-139); the hub's token gets it without `settings` and
  `addresses` (line 141). Nothing else reads `addresses` (the fake status in
  packages/server-app/test/game-control.test.ts:93 is untyped).
- The port is the same in both copies: the hub (the website) listens on `settings.gamePort`
  (`startHub`, install.ts:576-578). A public address never ends in `/`: `checkEditable` trims
  it (packages/agent/src/settings.ts:126-128).
- The test. packages/server-app/test/addresses-browser.test.ts gets a home network address by
  replacing `manager.info` on the instance (lines 41-46). That is the kind of test-only patch
  note 2 of the same review asks to avoid when the class can offer a door; here it cannot yet.
  The home network address comes from `networkAddress()` (install.ts:179-188), which reads the
  machine's own network cards.

## What to build

### 1. The agent (packages/agent/src/install.ts)

- An exported `interface Addresses` with six fields, each with a one-line comment:
  `players`, `editor` (as today), `local`, `localEditor` (new: this computer),
  `network`, `networkEditor` (as today, `string | null`). `StatusInfo.addresses` becomes
  `Addresses`.
- An exported pure function, next to `networkAddress()`:

  ```ts
  export function addressesFor(
    s: Pick<AppSettings, 'gamePort' | 'publicUrl' | 'website'>,
    network: string | null,
  ): Addresses;
  ```

  It is the one rule. With `game` = `/client/` when `s.website`, else `/`;
  `local` = `http://localhost:<gamePort>`; `base` = `s.publicUrl` or else `local`:
  - `players` = `base + game`, `editor` = `base + '/editor/'`;
  - `local` = `local + game`, `localEditor` = `local + '/editor/'`;
  - `network` = `http://<network>:<gamePort>` + `game` and `networkEditor` = the same host
    with `/editor/`, both null when `network` is null.

  Write `/client/` and `/editor/` once each in the function, not once per address.

- A new option in `InstallOptions`: `networkAddress?: () => string | null`, with the comment
  "How this computer's home network address is found (default: `networkAddress()`). Tests give
  a fixed one." `info()` uses
  `addressesFor(this.settings, (this.o.networkAddress ?? networkAddress)())` and builds no
  address itself: lines 381-382 and 397-403 go.

### 2. The page (packages/server-app/src/page.ts)

In `render()`, the "this computer" rows show `s.addresses.local` and `s.addresses.localEditor`.
The `const local = ...` line (318) goes, and the page no longer reads `s.settings.gamePort` or
`s.settings.website` to make an address (it still reads them for the Settings fields, lines
328-331). Labels, order, Copy and Open stay exactly as they are: "Play (this computer)",
"Editor (this computer)", then "Play (home network)" and "Editor (home network)" when
`s.addresses.network` is set. The card's choice to show Play and Editor only when a public
address is set (line 316) stays: it is what to show, not an address. The card looks the same
as today at every size; no CSS changes.

### 3. The READMEs

- packages/agent/README.md, under "What a game sees" or a short new heading "The addresses":
  `addressesFor` is the one rule for every address the panel shows (this computer, the home
  network, the public address; `/client/` when the website is on), `info().addresses` is it,
  and the `networkAddress` option is how a test fixes the home network address.
- packages/server-app/README.md, line 11: add that the page shows `info().addresses` and builds
  none itself.

## Not in this block

- The log lines "The website is running at http://localhost:<port>/" (install.ts:622) and
  "The game is running at http://localhost:<port>/" (install.ts:701), and the game's
  `PUBLIC_URL` fallback (packages/agent/src/game.ts:104): leave them.
  packages/server-app/test/app-signal.test.ts:61 waits for the words of line 701. (Line 701
  names the website's address, not the game's, when the website is on; if you think it should
  use `addressesFor`, say so in your report and the admin decides.)
- The hub's status without addresses (panel.ts:141): stays as it is.
- The addresses follow the saved settings, before the restart that applies them: as today.
- docs/server-app.md: the page does not change, so the guide does not.
- No switch in the editor: this is the server app's own page, not a game feature.

## Tests (each seen failing before the change)

- `packages/agent/test/addresses.test.ts` (new):
  - `addressesFor`, port 3456, no public address, website off, no network: exactly this
    (`toEqual`, so no other field):

    ```ts
    {
      players: 'http://localhost:3456/',
      editor: 'http://localhost:3456/editor/',
      local: 'http://localhost:3456/',
      localEditor: 'http://localhost:3456/editor/',
      network: null,
      networkEditor: null,
    }
    ```

  - The same, website on, network `'192.168.77.23'`: `players` and `local`
    `http://localhost:3456/client/`, `editor` and `localEditor`
    `http://localhost:3456/editor/`, `network` `http://192.168.77.23:3456/client/`,
    `networkEditor` `http://192.168.77.23:3456/editor/`.
  - Public address `https://play.example.com`, website on: `players`
    `https://play.example.com/client/`, `editor` `https://play.example.com/editor/`, and
    `local` still `http://localhost:3456/client/`, `localEditor`
    `http://localhost:3456/editor/`. Website off: `players` `https://play.example.com/`,
    `local` `http://localhost:3456/`.
  - `Install.info()`: an install made as packages/agent/test/backups.test.ts:210-211 makes one
    (a temp folder, `new Install({ home, appDir: home, networkAddress: () => '10.0.0.5' })`,
    `init()`). After `saveSettings({ gamePort: 3456, website: true })`,
    `(await install.info()).addresses` equals
    `addressesFor({ gamePort: 3456, publicUrl: '', website: true }, '10.0.0.5')` and its `local`
    is `http://localhost:3456/client/`. After `saveSettings({ gamePort: 3456, website: false })`:
    `local` is `http://localhost:3456/` and `network` is `http://10.0.0.5:3456/`.
  - Without the option, `info().addresses` equals `addressesFor` of the same settings and
    `networkAddress()`: the default still reads the machine.
- `packages/server-app/test/addresses-browser.test.ts`:
  - In `beforeEach`, make the manager with `networkAddress: () => '192.168.77.23'` and remove
    the `manager.info` replacement (lines 41-46). The three tests there must pass unchanged.
  - New: "with the website on, More options has the game at /client/ on this computer and the
    home network". `manager.saveSettings({ gamePort: PORT, website: true })`, open the page,
    open More options. Read the rows of `#local-list` as `[label, address]` pairs (the `span`
    and the `code` of each `.addr`, with `evaluateAll`) and poll until they equal, in this
    order: `['Play (this computer)', 'http://localhost:3456/client/']`,
    `['Editor (this computer)', 'http://localhost:3456/editor/']`,
    `['Play (home network)', 'http://192.168.77.23:3456/client/']`,
    `['Editor (home network)', 'http://192.168.77.23:3456/editor/']`.
  - New: "shows exactly the addresses the agent gives and builds none itself". Set a public
    address (`setPublic(PUBLIC)`). Then replace `manager.info` on the instance with one that
    returns the real status with `addresses` made up, none of which the page could build:
    `players: 'https://given.example/play-here/'`, `editor: 'https://given.example/edit-here/'`,
    `local: 'http://this-computer.example:4001/play/'`,
    `localEditor: 'http://this-computer.example:4001/edit/'`,
    `network: 'http://home-network.example:4002/play/'`,
    `networkEditor: 'http://home-network.example:4002/edit/'`. Put a one-line comment on it:
    the page must show what it is given, and only a replaced `info()` can give it addresses no
    rule makes. Open the page and More options. The card's two rows are Play and Editor with
    the two given addresses (`cardAddress`); the four rows of `#local-list` are the four labels
    above with the four given addresses, in order; the page's text (`shown()`) has no
    `localhost`. Before the change this fails: "Play (this computer)" shows
    `http://localhost:3456/`. Keep that line for your report.
  - No fixed waits (h4e review, note 3): poll (`expect.poll`) or wait for an element or a
    response.

Run them with `pnpm vitest run packages/agent/test/addresses.test.ts
packages/server-app/test/addresses-browser.test.ts`. Run the rest of both packages too:
`pnpm vitest run packages/agent` (about 10 s, real embedded Postgres) and
`pnpm vitest run packages/server-app` (its three slow tests need the web client built first, as
your h4e report found; if you cannot run them, say so).

## Done

`git fetch origin && git merge origin/claude/new-session-wqq51f` first (fix any conflict in your
own files); `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the tests above; the two README
lines; push to `worker/issue37` with your report in the last commit's message body: what
changed, each new test with its failing line before the change, every check's result, and
anything not done.

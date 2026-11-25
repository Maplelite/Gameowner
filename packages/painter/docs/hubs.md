# The two hubs: Kichi Game Hub and Kichi Creator Hub

**Owner, 11 November:** "When I have been saying hub I am actually referring to 2 things on
accident." This page sets out what each one is, as the owner described it, and what is built
here (`hub/`). It is written for the admin who builds them in mmorpgmaker.

## Kichi Game Hub: for players

The front page. Everything about playing:

- **Every game hosted on it**, found by its rows (favourites, popular, new, highly rated), the
  Games page and search; each game's page with ratings, reviews and updates.
- **Played right there**: in the browser now, and in the Game Hub app later.
- **Our own test game**, to show what KichiCreator can do (`testGame` in `hub.config.json`, on
  the front page as "Made by us").
- **Lumens**, its coins, for the shop of every hosted game (`#/lumens`). Not on sale until the
  prices, payouts and terms are approved (H7y).
- **Downloads** of games that have their own apps.
- **One Kichi Account** for every hosted game (`docs/accounts.md`). Each game registers players
  on its own "Sign up for your Kichi Account to play *the game*" page (`#/join/<slug>`).

Built: `hub/index.html` (`src/pages/site.js`, `showcase.js`, `players.js`, `join.js`).

## Kichi Creator Hub: for makers and their teams

Where games are made and run (`#/app`, `src/pages/panel.js`, `game.js`, `staff-tools.js`,
`website-admin.js`):

- **Buying or subscribing**: plans, extra team members, gift codes, invoices.
- **Your games**: every game the person is on the team of, with their role, the game's server
  and whether its licence is active. Games of other teams are there too, for their staff. When a
  game's plan has ended, its tools close. Only an owner or admin keeps the server page, to renew
  or export.
- **Each game opens with the tools its team role gives** (`src/roles.js`; the hub API checks
  the same table):

  | Role | Kind | Tools |
  | --- | --- | --- |
  | Owner, Admin | production | Server, Editor, Painter, Website, Moderation, GM tools |
  | Developer | production | Server, Editor, Painter, Website, Moderation, GM tools |
  | Editor | production | Editor, Painter, Website |
  | Viewer | production | Server (status) |
  | Billing | production | none (the plan only) |
  | Game master | staff | GM tools, Moderation |
  | Moderator | staff | Moderation |

  - **Server**: status and settings: the server page (overview, players, log, backups,
    versions, domains, settings).
  - **Editor**: in the browser on the game's own server (`/editor/`), or in the app.
  - **Painter**: in the browser (this repository's Painter), or in the app.
  - **Website**: the game's website and its page on the Game Hub.
  - **Moderation** (for staff who are not in production): player reports with the chat at the
    time; warn, mute (1 hour to 30 days) and ban (for a time or for good), with a reason players
    see; lifting; looking up a player (online, level, map, recent chat, record).
  - **GM tools**, in the live game: send a player to a map, give an item, start an event
    (double drops, double experience, boss rush; 1 to 48 hours), announce, kick; the GM log.
  - Everything is in the team's activity, with the person's name.
- **Everything online.** The whole suite works in the browser: the server page, the editor,
  Painter and the game. Nothing has to be installed.

The design-only mockups of the server page and the editor in the browser come when the owner
sends screenshots of them.

## The look

- **The Kichi Game Hub** (the public website) matches the game (owner, 12 November: the
  wood-and-paper signs, the purple dusk and the side-view parallax packs did not match the game,
  so they are gone):
  - the look is the game's own interface: slate panels with thin borders, lamp gold for what to
    press, plain bold type, the same as the Creator Hub, the editor and the server app;
  - the top of the front page is the game's world from above at the game's own size, a square
    of its tiles and objects (`hub/assets/scene/hero.png`, put together by
    `tools/compose-hero.py`), under the interface's slate where the words are; its animals
    walk the road, which nothing stands on, facing the way they walk;
  - the titles carry the game's own item pictures (mmorpgmaker's item sheet);
  - our own test game, News from us, Play your way (phone, PC, the app later) and the
    Documentation pages;
  - on phones the words and buttons of the top are centred and the buttons are as wide as each
    other.
- **The Kichi Creator Hub** keeps the look of the editor and the server app, as the tools it is.
- **Each game's website** keeps its makers' own theme. New sites start in Night, the app's
  palette.
- **Painter** has the editor's slate and lamp gold.

## A game's address

Each hosted game is at a subdomain its makers choose, `<name>.kichi.games`, and at any domain
they point at it. In the Website tab's Address card they choose what the address shows:

- **A website, with the game** (`hub/game.html`; the website and its admin suite, H7x);
- **Just the game, no website**: the address opens the game itself, where players sign up with
  their Kichi Account.

Registration is always through the game, for a Kichi Account. Studio+ games are hosted by their
makers and keep their own accounts (`docs/accounts.md`).

## Two apps, later

- **The Kichi Game Hub app**, for players: every game on the hub, played in the app, with
  downloads, Lumens and the test game.
- **The Kichi Creator Hub app**, for makers, on every plan: the same as the Creator Hub in the
  browser (server page, editor, Painter, website, moderation, GM tools). For Studio+, the server
  inside it is switched on, to run the game and its website on the maker's own machines.

The downloads pages list both. The Game Hub app is marked "Later"; the Creator Hub app's builds
are in the console's Downloads.

## For the admin: the game's sheets face the other way

The game's `lpc-monsters/monsters.json` names the rows `up 0, left 1, down 2, right 3`, but in
the sheets the hub copies (`kichi-tuxedo`, `hen`, `fox`; checked by eye) row 1 faces right and
row 3 faces left. The hub uses the rows as the pictures face (`hub/src/sprites.js`, `ROWS`). If
the game reads `rows.right` as row 3, its animals may walk backwards in the game too: worth a
look in mmorpgmaker.

## The requests

The Creator Hub adds `workGames`, `gmState`, `gmAction`, `modReports`, `modAction`, `modPlayer`
and `lumens` to the contract (`hub/src/api/contract.js`; the table in `hub/README.md`).

# The game's own website (packages/site)

The website of our one game (owner, 14 November: "an all new website"), at the front of the game's
address: `https://kichicreator.com/` is this site, the game is at `/play/`, the editor at `/editor/`
and Painter at `/painter/`. It replaces the old Kichi pages (`packages/website`) for a game's own
server; those stay only for the hub until the hub code goes.

It is three files and the art, with no build step, no framework and no dependency:

| File         | What it is                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `index.html` | The one page. No inline script or style, so the server's strict policy (CSP) holds.             |
| `site.css`   | The look: one dark theme (night blue, gold and teal), from 320 px to 2560 px wide.              |
| `site.js`    | The pages (an ES module): hash routes over the server's routes. Text is set as text only.       |
| `assets/`    | The front page's picture of the game world and the pixel font, credited in `assets/CREDITS.md`. |

## How the server serves it

`packages/core/src/net/site.ts` (`registerSite`), when the server runs the game and the website in one
process (`WEBSITE=1`, server mode `single`, no licences):

- `GET /` is `index.html`, with `Content-Security-Policy: default-src 'self'; script-src 'self'; ...;
frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and the other
  security headers, never cached.
- `/site/web/` serves `site.css`, `site.js` and `assets/` (nothing else of the folder).
- `/play/` is the game; `/play`, `/Play`, `/client/...` and `/Client/...` go there for good, and the old
  game links `/account/...` go to `/play/account/...`. `/Editor` goes to `/editor/`.
- `GET /api/site/info` (public): the game's name (the accounts setting **legal.gameName**), the texts,
  links and news below, the server's status (online or maintenance, players online, version), and
  whether Painter is on.
- `GET /api/site/tools` (signed in, 401 otherwise): `{ editor, painter, server }`; editor and painter
  true for an account whose role holds `editor.view` (the editor's own permission), Painter only where
  it is on; server true for the owner (`game.transfer`).
- `/api/site/server`, `/players`, `/log?after=`, `/backups`, `/releases` (GET) and `/command` (POST
  `{ cmd, args }`, a two-step code in `x-two-step-code` for a restore or going back): the owner's
  Server page (`packages/core/src/net/site-server.ts`, docs/server-app.md "Run the live server from the
  website"). 401 signed out, 403 for anyone but the owner.

The folder is found from the server's files (`packages/site`); `SITE_DIR` names another one. The
release zip (`tools/server-app/build.mjs`) and the Docker image carry it.

## The pages (hash routes)

| Route                                         | Page                                                                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `#/`                                          | Home: the game's name and tagline, a large Play button, the status, the description, the latest news, the community links and newsletter.    |
| `#/news`                                      | All the news, newest first (the nav shows News only when there is some).                                                                     |
| `#/sign-in`                                   | E-mail and password; the authenticator code and "Trust this device" when the account asks for it; Google and the other providers.            |
| `#/sign-up`                                   | E-mail, password, date of birth, country, the terms and the privacy policy. Signs the player in at once where the game lets them play first. |
| `#/forgot`                                    | Forgot your password: sends the reset link.                                                                                                  |
| `#/account`                                   | The e-mail, confirmed or not (send the link again), Play, Sign out; Keep my account while it is being deleted; the Team section.             |
| `#/server`                                    | The owner's Server page: state, Launch, Stop, Restart, tell the players, updates, backups, players online and the log.                       |
| `#/account/verify?token=`                     | The confirmation mail's link: confirms on opening.                                                                                           |
| `#/account/reset?token=`                      | The reset mail's link: a new password, typed twice.                                                                                          |
| `#/account/delete`, `#/account/delete?token=` | Without a link: asks for one by e-mail (the privacy policy sends people here). With it: confirms the deletion.                               |
| `#/account/second-password?token=`            | The second password mail's link: a new second password.                                                                                      |
| `#/app`, `#/me`                               | Old addresses (a provider's sign-in begun here comes back to `/#/app`): the account page.                                                    |

The pages call only the accounts module's routes (`/api/accounts/...`, the same sign-in cookie as the
game at `/play`) and the site's routes above. A provider sign-in starts at
`/api/accounts/oauth/<provider>/start?next=site`; a last step (the sign-up questions or the code) is the
game's own page at `/play/account/sign-in`, which comes back to the account page when done.

## Changing the texts and links (the owner)

Open the editor, **Settings**, group **Website**:

- **Tagline**: one line under the game's name. **Description**: a few sentences; line breaks are kept.
- **Social**: Discord, YouTube, X, TikTok, Instagram, Reddit, Facebook and Twitch. Each is an address that
  starts with `https://`; an empty one is hidden. They show on the front page and in the footer.
- **News**: up to 20, each a title, a date (YYYY-MM-DD), the text and an optional `https://` link. The
  newest shows first.
- **Newsletter**: optional, the `https://` address of the newsletter's sign-up page.

Save, and the website shows it on its next load. The game's name is the accounts group's
**Legal: game name**. The legal pages in the footer are the accounts module's (`/api/accounts/legal/...`).

## Rules for this folder

- Every text the owner or a player wrote is set with `textContent` (never `innerHTML`), and only an
  `https://` address the server checked becomes a link.
- No inline script, style attribute or event attribute: the page runs under `script-src 'self'`.
- No art drawn in code: colours, gradients, borders and layout only; pictures come from credited art.
- Tests: `packages/core/test/site.test.ts` (the server side), `tests/e2e/site.test.ts` (the pages in
  Chromium at a PC and a phone size, with the overlap and sideways-scroll checks).

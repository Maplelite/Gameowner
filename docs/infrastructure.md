# KichiCreator: how it all fits (simple version)

The owner's design (14 November). Fault numbers refer to `HANDOFF.md`.

## 1. Two places

**The hub: `kichicreator.com`.** Everything for people and creators:

- the Kichi website (find games, make a game, news, docs);
- the Kichi account (sign in, sign up, e-mail, password, two-step, deletion);
- the creator console (`#/app`): **Your games** and **Account**;
- **the one editor** (`/editor/`) and **the one Painter** (`/painter/`), each opening the game you pick. Each
  has a **Load game** option that lists every game your role lets you edit (editor) or paint (Painter), so
  you can switch games without going back to Your games. Every version of both is kept, and each game opens
  with the editor and Painter of its own engine version (owner, 14 November: "Yes, we keep all versions of editors and painters- and they are loaded per games version.");
- **Admin, the hub's admin console** (the hub's team only, each by hub role). It holds everything the hub needs:
  all its server settings, Launch, Restart and Update of the hub, logs, backups, team, licences, keys and mail,
  and **versions**: every engine version with its number and which games run it, the LTS and
  "known security problem" marks, and suspending the games on a version).

**A game: `<slug>.kichicreator.com`,** and, if its makers point one at it, a domain of its own such as
`mygame.com` (owner, 14 November: "They get their subdomain by default- they have an option to point their own domain"). Only that game:

- its own website, customized by its makers;
- the game itself at `/play` (`/client` opens it too); never a separate `play.` address (owner, 14 November:
  "It doesnt need a play.game.kichicreator, it can just be at game.kichicreator com/client").

Every game is hosted on the hub; no game runs outside it (owner, 14 November: "No games are run outaide of hub").

Nothing of one place ever shows in the other. The hub's page and card about a game show the hub's own facts
about it (name, state, version, players online, ratings), its news and events read from the game's server, and
link to it; the hub's forum lists each
hosted game's subforum. A game's links to the hub are "Kichi account" and, in its forum, the way back up to the
hub's forum.

## 2. Your games

Each game in Your games shows only what your role in that game allows:

| Option      | Does                                                                                 |
| ----------- | ------------------------------------------------------------------------------------ |
| **Play**    | Opens `<slug>.kichicreator.com/play`                                                 |
| **Edit**    | Opens the hub's editor on this game                                                  |
| **Paint**   | Opens the hub's Painter on this game                                                 |
| **Website** | Changes this game's own website (theme, pages, news)                                 |
| **Server**  | Launch, Stop, Restart; players online; log; backups; its engine version and Update   |
| **Admin**   | This game's admin panel: its settings, team and roles, players, GM tools, moderation |

Roles in a game: that game's creator names them and ticks what each may do, in the game and in its own
subforum; no fixed list of roles. The roles live at the hub, as part of the players' Kichi accounts, not in the
game (owner, 14 November: "Hub doesnt need a copy? The hub contains the account database, game roles are a part of a players account. Thats the whole role system."). The proposed ticks are in `docs/rules-hub-and-games.md` section 1b; the
game's owner always has them all.

### Two admin panels, never mixed

Owner, 14 November: "Hub and game admin panel els are different".

|               | **The hub's admin console**                                                                                                                                                                                                                                  | **A game's admin panel**                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Where         | The hub, Admin                                                                                                                                                                                                                                               | The hub, Your games, the game, Admin                                                         |
| Who           | The hub's team (owner, admin, support, moderator, read-only, finance), each by their hub role                                                                                                                                                                | That game's people, each by their role in that game                                          |
| What it holds | Everything the hub needs: all its server settings, Launch, Restart and Update of the hub, logs, backups, the team, keys and mail, versions, licences, accounts, every game's state (suspend, open again), the engine limits, the forum and social moderation | That game's settings, its team and roles, its players, GM tools, its moderation              |
| Never         | A game's own settings, content or players                                                                                                                                                                                                                    | Anything of the hub: the hub's team, keys, engine, versions, licences, accounts, other games |

Mixed today: a game's editor shows account settings and the machine's server settings (faults 6 and 8), and a
game's address shows the hub's console (fault 1).

## 3. One account

- One Kichi account for everything (owner, 14 November: "1 account- for everything."). Sign in once at the hub and you are signed in everywhere; sign out
  anywhere and you are signed out everywhere.
- The account itself (e-mail, password, two-step) lives only at the hub.
- A game keeps only its own things about you: characters, items, progress, your role in it. It has no
  passwords and no e-mail.
- Delete your Kichi account at the hub, and each game deletes your data in its own tables when the hub says
  the account is gone. A creator's licence agreement is not deleted with the account: the hub keeps
  what the licence contract needs until it ends; the licence cannot be used meanwhile, and resumes if the
  account comes back before the licence's end date, its time still running (owner, 14 November): by signing in
  within 30 days; after that through "Recover my licence" (a link to the licence's e-mail, plus two-step if it was
  on); a support form with the payment receipt only when that e-mail is lost.
- A creator pays for a licence, not a game: closing a game never ends or revokes the licence (owner, 14
  November: "Your game being closed doesnt revoke access to your license" and "You are paying for a license").

## 4. Where data lives

| Data                                                                                                                                      | Lives in                 |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Accounts, sign-ins, two-step, licences, the list of games, the hub's team, every game's roles and who holds them, Lumens                  | The hub's database       |
| The hub's social network and forum, every game's subforum included (H9), hub news, ratings and favourites of games                        | The hub's database       |
| A game's maps, items, monsters, art, website, characters                                                                                  | That game's own database |
| A game's own news, community, friends, guilds, chat, mail                                                                                 | That game's own database |
| A row per Kichi account that played the game: its Kichi id, no e-mail, no password (today it still holds a copy of the e-mail: section 7) | That game's own database |

- A game's server writes only its own tables, never the hub's or another game's (owner, 14 November: "Games
  only edit tables for their specific games.").
- What a game has of the hub's activities (friends, guilds, news) is its own copy of the same feature,
  in its own tables (owner, 14 November: "Tables for games and actions fir games are cleaned and repeated from
  kichi hub activities", read as "cloned and repeated").
- No game ever sees another game's data.

## 5. The machine

```
Internet → Caddy (HTTPS) ─→ Hub server (kichicreator.com), the hub's database
                        ├─→ Game A server (a.kichicreator.com), own database, own engine ─┐
                        └─→ Game B server (b.kichicreator.com), own database, own engine ─┴→ connect to the hub server
Server app (behind the scenes): makes, starts, stops, updates and backs up the hub and every game
```

- **Each game is its own server; it connects to the hub server** (owner, 14 November: "Each game is its own server- that server just connects to hub server."). A game's
  address reaches the game's server, not through the hub's, so it still answers while the hub is down. (Today
  it goes through the hub's process: section 7.)
- **While a server is updating, its main page shows a maintenance notice** (the hub's while the hub updates, a
  game's while its engine updates; owner, 14 November: "While servwrnis updating main page displays maintenance notice").
- **A stopped game keeps its website**: stopped by its makers or crashed, only /play and the world
  close ("The game is offline"); its website, news, community and subforum stay up, as the server app already
  does (W0s2) and as with a suspended game. (Today a hosted game's whole address shows the hub's offline page:
  section 7.)
- **Warning first** (owner, 14 November: "When hub is going for maintenance it sends warning to all games with countdown"): before planned hub maintenance every game shows its
  players a countdown to it, in /play and on its website; the hub's staff set it in the hub's admin console.
- **Kichi hub maintenance** (owner, 14 November: "When hub update is necessary and goes offline it displaying kichi hub maintenance for all games" and "That is primarily for when tables and etc need to update- when a game cant reach the hub server"). While a game cannot reach the hub server (above
  all during a hub update that changes its tables), every game shows "Kichi hub maintenance" on its website
  and in /play, and goes back to normal by itself when the hub answers.
- **When the countdown ends, everyone is sent out**, and for as long as the maintenance was set for nothing is
  available: no game server, client, website, editor, Painter or console, only "Kichi hub maintenance" with
  its end time (owner, 14 November: "Sent out- then maintenance starts for however long it was set for. No servers clients or anything available until complete.").
- **Each game runs its own engine version**, never forced to the hub's or the latest (owner, 14 November:
  "Each game uses their own engine- they dont have to be up to date with hub version or latest version").
  - The hub's engine: updated at the hub, Admin, Machine. It changes the hub only.
  - A game's engine: updated from Your games, the game, Server. After it, the game comes back by itself.
  - The hub works with games on older engines (sign-in, Server controls, editor, Painter).
  - Versions (owner, 14 November: "We create LTS versions- however once we move on we no longer update previous. For latest features and fixes must update. It can keep all versions."): the machine keeps every version; only the newest gets
    fixes and features; a game gets them by updating.
  - Security (owner, 14 November: "Security issues can be fixed per version but not guaranteed- failure to update to new version can result in game suspension if versioncis known tonhave issues."): a fix to an older version is possible, never promised; a game
    on a version known to have a security problem may be suspended until it updates.
  - A suspended game loses only play: its website, news, community and subforum stay up (owner, 14 November:
    "A suspended game doesnt lost website and etc- just the game itself").
  - Current and LTS (owner, 14 November: "We will have the LTS versions (each version we release) and we will also have current version. Every major version becomes LTS until it is nonlonger compatible with modern hub version"): the newest version is current; every major
    version becomes LTS when a newer one is current, and stays LTS while it still works with the current hub.
  - A game on a version that no longer works with the current hub (whatever its number; LTS is only a label):
    its makers get a warning (3 days by default; the hub's staff can
    change it in the hub's admin console), then the game is suspended by itself until it updates (owner, 14 November: "3 day warning and auto suspension").
  - Every version has a number (0.x until v1); none is LTS yet; staff manage versions in the hub's admin
    console (owner, 14 November: "Yes- versions should get a number and none of them count as LTS right now? We dont even have a v1. The hub needs a real admin console for shit like that.").
  - No release schedule: a version comes out when it is done; the engine is not at v1 yet (owner, 14
    November: "Its not how often- its when we can. There is no schedule- its when a version gets done. At thisnpoint I wouldnt even consider it v1").

## 6. Social

| Social part                                                                                                                                                           | Where                                                                                              | Set by                                       | Data lives in        | Now                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------- | -------------------- | ----------------------------------- |
| **A game's social links**: Discord, YouTube, X, Twitch, Instagram, TikTok, Bluesky                                                                                    | The game's own website (header and footer) and its Community page                                  | Its makers, in Your games, the game, Website | That game's database | 501 (the Website tab does not save) |
| **A game's Community page**: its social links, news, and a newsletter button only if its makers set a link                                                            | `<slug>.kichicreator.com/#/community`                                                              | Its makers (Website)                         | That game's database | 501                                 |
| **A game's news**                                                                                                                                                     | The game's website (News), and the hub's page about the game, read directly from the game's server | Its makers (Website)                         | That game's database | 501                                 |
| **A player's profile** (the one H9a grows): bio, up to five links, their socials, favourite, played and rated games (played: from the Kichi sign-ins the hub answers) | The hub: `/#/me` (edit), `/#/players/<handle>` (public)                                            | The player                                   | The hub's database   | 501                                 |
| **Ratings and favourites of games**                                                                                                                                   | The hub: each game's hub page and the game lists                                                   | Players                                      | The hub's database   | 501                                 |
| **Hub news**                                                                                                                                                          | The hub: `/#/news`                                                                                 | Hub staff                                    | The hub's database   | OK                                  |

**A game's newsletter** (owner, 14 November: "Add link option but make sure newsletter os optional"): optional; its makers paste the link to their
own newsletter sign-up page in Website, and the game's website shows a button that opens it. No link, no
newsletter anywhere. The game takes no e-mail; the hub sends nothing. Today the Community page has an e-mail
box that answers "not yet" (PLAN H10k).

### The hub's social network and forums (PLAN H9, not built)

Owner, 12 November: "an entire social media system to go with it. That means friends, guilds for the hub,
profiles, pictures, posting, reacting, favorites, blocking, sharing (basically any modern social media and styled
like one) but also includes forum style discussion- posting to boards". Later the same evening: "Social media
isnt an immediate concern".

It lives **at the hub, on the hub's database**, tied to the Kichi account. Each game repeats the parts it
uses (in-game friends B7.4, guilds B7.7) in its own tables, never the hub's. A game's forum is its subforum,
which is part of the hub's forum.

| Row | Part                         | What it is                                                                                                                |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| H9a | Profiles and pictures        | Profile page (name, picture, banner, about, games made and played) with privacy settings                                  |
| H9b | Friends, following, blocking | Requests, follow, favourite profiles; a blocked account cannot see, find, message or react                                |
| H9c | Posts and feed               | Posts with text, pictures and game links; feed of friends and followed; reactions, comments, favourites, share and repost |
| H9d | Hub guilds                   | Guilds across the hub with roles, a page, their own feed, invites and join requests                                       |
| H9e | **Forums**                   | The hub's forum with **every hosted game as a subforum**, listed by itself; boards, threads, replies, quotes, pins, locks |
| H9f | Notifications and messages   | Notifications for requests, reactions, comments, replies; direct messages between friends                                 |
| H9g | Reports and moderation       | Reports on anything; staff hide, remove and ban from posting; two roles moderate: **Support** and **Moderator**           |
| H9h | The look                     | Styled like a modern social network on PC and phone                                                                       |

**The forum** (owner, 14 November: "Our forum automatically lists all game forums histed on us as subforums within ours- on their website their subforum can go back to ours but defaults to displayibg thwir own subforum per game"):

```
Hub forum (kichicreator.com/#/forums)          hub boards in the hub's tables
 ├─ Hub boards (news, help, general...)
 └─ Games
     ├─ Game A subforum   ← listed by itself    in the hub's tables; Game A's moderators run it
     └─ Game B subforum                         in the hub's tables; Game B's moderators run it

Game A's website (a.kichicreator.com/#/forums) opens on Game A's subforum
 └─ "Back to the Kichi forum" → kichicreator.com/#/forums
```

- A game made on the hub gets its subforum by itself; a removed game's subforum stays, read-only, under "Past
  games".
- A game's subforum is part of the hub's forum and stays with it, in the hub's tables, like a small partitioned
  space inside the larger one (owner, 14 November: "Games subforums are apart of our forum- they just get privelug3s within their own subforum. Subforums stay with ours- like a small partiined volume within our larger space."). It shows whether the game runs or not.
- The game's people whose role has the Moderation tick get privileges only within their own subforum; the hub's
  staff (Support, Moderator) moderate the whole forum.
- The forum and the social network are parts of the hub's website, not separate sites (owner, 14 November:
  "Integrated into hub, its just a part of it."): `kichicreator.com/#/forums` and `kichicreator.com/#/social`.

A player's profile and ratings belong to the Kichi account, so they live at the hub. A game's social links,
community and news belong to that game, so they live with the game and show only on its own website.

## 7. Not built yet, or wrong today

1. A game's address shows the hub's site and console (fault 1). A build waits unreviewed on `worker/gsite`; it
   predates most of these rules (its game-site Account page shows the player's e-mail), so its review checks it
   against all of them.
2. The editor and Painter are served from each game's address, not the hub.
3. Your games shows every tab to every creator, and roles other than the owner do not exist (faults 7, 9).
4. Server: no Launch, Stop or Restart on the hub (fault 4); games stay offline after an update (fault 3).
5. Website, Game page, Team, Domains, GM tools, Moderation and every social part (section 6) answer "not yet"
   (fault 7).
6. The editor shows account and machine settings it should not (faults 6, 8); it does not fit a phone
   (fault 5).
7. New game's password panel: removed in code, not released (fault 2).
8. Each game its own engine version: not built. Every game runs from the machine's one app folder, and an
   update at Admin, Machine replaces it for the hub and every game at once (fault 3 in `HANDOFF.md`). The
   machine keeps only the current version and the one before it (`app` and `app.previous`,
   `packages/agent/src/update.ts`), not every version.
9. A game still keeps a copy of each player's e-mail; it must keep none (owner, 14 November: "Why does the game ever need someone's email? All hub activities like editi g are done from kichi hub account per game.").
   The five reasons it has one today, with code pointers: fault 10 in `HANDOFF.md`.
10. Every request for a game's address goes through the hub's own process (`packages/core/src/net/hub-front.ts`):
    while the hub is down, every game's address is down too, with no message (fault 11 in `HANDOFF.md`).
11. No "Kichi hub maintenance": a game that cannot reach the hub keeps a player's sign-in for 60 seconds, then
    treats them as signed out (fault 11).
12. Suspending games on a version known to have a security problem: not built. Staff can suspend one game at
    a time (`suspend`, `packages/core/src/net/hub-games.ts`); no version carries a "known problem" mark.
13. A suspended game loses its website too: suspending stops the game's server and the whole address shows
    the suspended page (fault 12 in `HANDOFF.md`).
14. Versions: releases are named by date (`server-2026.11.14`), not numbered; the hub's Admin has nothing that
    lists versions or marks them LTS or "known security problem". (The release check already accepts a
    numbered name such as `server-0.1.0`, and the machine orders versions by publish date.)
15. A stopped hosted game loses its website: while it is not up, the hub answers its whole address with the
    plain offline page (`answerFor`, `packages/core/src/net/hub-front.ts`; fault 12 in `HANDOFF.md`).
16. Games outside the hub: the published server app and installer can still set up a game on its own, with no
    hub (`tools/vps/install.sh` without `--hub`, the app on a PC: `docs/host-on-pc.md`). No game may run
    outside the hub, so that goes (PLAN H10h).
17. A game's own domain: not built. Domains answers "not yet"; the shared sign-in cookie reaches only
    `*.kichicreator.com`, so on a game's own domain the Kichi sign-in must go through the hub and back (PLAN
    H10i).
18. The hub's maintenance warning: not built. Nothing warns the games or counts down before the hub goes down
    (a game's own maintenance mode, `maintenance` in `packages/core/src/config.ts`, only limits who may sign in).

## 8. For the owner to decide

Answered on 14 November: a game's website is separate and can be suspended on its own, with penalty points
("Website is seperate and can also be suspended, and can put penalty points on."); written into
`docs/rules-hub-and-games.md`. Left:

1. **Penalty points for creators: the details.** Proposals:
   - **points per offence**: inappropriate content 2, stolen content 3, a game shut down with refunds 3, a
     suspension by the hub's admin 2. Automatic suspensions for an old version or a security problem give none,
     since they are not misconduct;
   - **who gives them**: the hub's admin, after reviewing the case, with the reason; the creator is told and sees
     their points in Your games;
   - **how long they last**: answered: removed after 1 year, or after 6 months when no other points were given
     since (owner, 14 November: "Penalty points are removed after 1 year, or 6 months if no other points since then.");
   - **what the ban means**: for 1 year the creator cannot make, edit or run games; their games are suspended and
     can be handed to a team member; they can still play games as a player; their licence time keeps running
     (no refund, as with any licence);
   - **appeals**: through the hub's support form, decided by the hub's admin.

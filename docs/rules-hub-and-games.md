# How the hub and the games fit together: the rules

> **Not in force on the `own-game` branch.** This is the hub timeline (main branch). On `own-game` the rules are
> `docs/timeline-own-game.md`.

The owner's rules (14 November). Every session, worker and builder follows them; a change that breaks one
is a bug, whatever a test says. Where something is not covered here, ask the owner before building it.

## 1. Two kinds of place, never mixed

| Place               | Address                   | What is there                                                                                                                                                                                                                                                              | What is never there                                                                                                                                                                                    |
| ------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **The hub** (Kichi) | `kichicreator.com`        | Kichi's own website (find and browse games, a page about each game, make a game, the forum), the Kichi account, the creator console (`#/app`: Your games, Account, and Admin for the hub's team), and **the one editor and the one Painter**, which open the game you pick | A game itself, any game's website (the hub's page about a game shows the hub's facts about it, its news and events read from the game's server, and links to it; the forum lists each game's subforum) |
| **A game**          | `<slug>.kichicreator.com` | That game's own website and its game at `/play`                                                                                                                                                                                                                            | Anything of the hub (its front page, its menus, its game lists, the creator console, the editor, Painter), except its own subforum of the hub's forum and the "Kichi hub maintenance" page             |

- The hub has no game of its own. There is **one editor and one Painter**, at the hub
  (`kichicreator.com/editor/` and `kichicreator.com/painter/`); each opens the game you pick and reads and saves
  that game's data in that game's own database, through that game's server (owner, 14 November: "a single editor
  and painter that loads the game they selected").
- **Every version of the editor and the Painter is kept, and each game opens with the editor and Painter of
  its own engine version** (owner, 14 November: "Yes, we keep all versions of editors and painters- and they are loaded per games version."). Loading another game in them switches to that
  game's version.
- The editor and Painter each have a **Load game** option listing every game the person's role lets them
  edit (editor) or paint (Painter); picking one opens it there (owner, 14 November).
- **Your games** (in the creator console at the hub) shows, on each game, the options your role in that game
  allows: Play, Edit (opens the editor on that game), Paint (opens Painter on that game), Website (that game's
  own website), Server (Launch, Stop, Restart, players, log, backups, its engine version, and Update for a role
  with the "Update the engine" tick), Admin
  (that game's admin panel: section 1b). An option your role does not allow is not shown (owner, 14 November).
  The roles and what each may do are set by that game's admin (section 1b).
- **A game's address** (owner, 14 November: "They get their subdomain by default- they have an option to point their own domain"): every game gets `<slug>.kichicreator.com` by default,
  and its makers may also point a domain of their own at it (for example `mygame.com`), from Your games.
  Both addresses show the same game and website, and the subdomain keeps working.
- On a game's own domain the Kichi sign-in goes through the hub (the game sends the player to
  `kichicreator.com` and back), because the shared sign-in cookie only reaches `*.kichicreator.com`. Signed in at
  the hub is still signed in there, and signed out anywhere is signed out there too.
- **No extra subdomains** (owner, 14 November: "we dont need excessive aubdomains"): a game has one subdomain, and everything of it is
  a path there: the website at `/`, the game at `/play`, its forum page at `/#/forums`.
- **The game itself is a path on the game's address, never an address of its own** (owner, 14 November:
  "It doesnt need a play.game.kichicreator, it can just be at game.kichicreator com/client"): `<slug>.kichicreator.com/play` (owner, 13 November: "(GameTitle).kichicreator.com/play / For
  every game"), and `<slug>.kichicreator.com/client` opens the same game (it forwards to `/play`). There is no
  `play.` address.
- A game's address shows only that game. Its links to the hub are the Kichi account (sign in, the account
  page) and, in its forum, the way back up to the hub's forum.
- Every game's website is its own, customizable by its makers. It is never a copy of the hub's website.

## 1b. Two admin panels, never mixed

Owner, 14 November: "Hub and game admin panel els are different". Both are at the hub and both are called Admin;
they share nothing else.

|               | **The hub's admin console**                                                                                                                                                                                                                                  | **A game's admin panel**                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Where         | The hub, Admin                                                                                                                                                                                                                                               | The hub, Your games, the game, Admin                                                         |
| Who           | The hub's team (owner, admin, support, moderator, read-only, finance), each by their hub role                                                                                                                                                                | That game's people, each by their role in that game                                          |
| What it holds | Everything the hub needs: all its server settings, Launch, Restart and Update of the hub, logs, backups, the team, keys and mail, versions, licences, accounts, every game's state (suspend, open again), the engine limits, the forum and social moderation | That game's settings, its team and roles, its players, GM tools, its moderation              |
| Never         | A game's own settings, content or players                                                                                                                                                                                                                    | Anything of the hub: the hub's team, keys, engine, versions, licences, accounts, other games |

**Roles in a game** (owner, 14 November: "Game admin sets up role names and what they can do with simple permissions."):

- Each game's creator makes that game's roles: names them as they like and ticks what each may do, both in the
  game and in its own subforum (owner, 14 November: "Allow game creators to create their own roles with permissions for their own subforum and game."). There is no fixed list of roles from
  KichiCreator.
- **Roles live at the hub, as part of the player's Kichi account** (owner, 14 November: "Hub doesnt need a copy? The hub contains the account database, game roles are a part of a players account. Thats the whole role system."): each
  game's roles, their permissions and who holds them are kept in the hub's account database. A game keeps no
  roles of its own; it learns a player's role in it from the hub (with the sign-in answer), so Your games, Load
  game and subforum moderation work even while the game is down.
- The permissions are a short list of simple ticks. Proposed: Edit, Paint, Website, Server (Launch, Stop,
  Restart, players online, log, backups), Update the engine, Admin (roles, people and the game's settings),
  Players (see, kick, ban), GM tools, Moderation (in the game, and in its subforum of the hub's forum). Playing
  the game needs no role.
- The game's owner (the Kichi account that made it) always has every permission and cannot lose it, unless the
  game is handed to another owner.
- **A creator pays for a licence, not for a game** (owner, 14 November: "Your game being closed doesnt revoke access to your license" and "You are paying for a license"). Closing a game (removing it,
  suspending it, or its automatic suspension) never ends or revokes its owner's licence: the licence runs to its
  end date and stays theirs to use. Deleting the Kichi account stops its use until the account comes back (section 2). (Today ending a
  licence ends its games, `endLicence` in `packages/core/src/net/hub-games.ts`; nothing ends a licence when a game
  closes, which agrees with this.)
- **Removing a game, or handing it to another owner**, is done only by the game's owner or the hub's staff. A
  removed game's address and data are kept 30 days, so it can be brought back, then deleted (owner, 14
  November: "Yes to proposals"). During those 30 days its address shows "This game was removed" (its makers can
  bring it back from Your games), its room on the machine stays reserved, its backups go with it on day 30, and
  its subforum is kept under the game's own id, so a new game taking the same name never inherits it (owner, 14
  November: "Yes." (to the proposals of the second review not otherwise answered)).
- **Handing a game to another owner needs the owner's authenticator code** (owner, 14 November: "Authenticator safe guard"),
  and the receiver must accept; the team is told, and it can be undone for 3 days. A role can give only the
  permissions it holds itself, and restoring or downloading backups is a permission of its own (owner: "Yes." (to the proposals of the second review not otherwise answered)).
- **While the game owner's Kichi account is deleted**, the game is suspended (play closed, website up) and its
  team is told; if the licence ends with the account not back, the 30-day removal applies (owner: "Yes." (to the proposals of the second review not otherwise answered)).
- The game's own settings (its basic game functions: rules, look, text) are its makers' to change in the game's
  admin panel (owner, 14 November: "editing basic game functions is obviously something a game creator can
  do"). The engine limits that guard the shared machine and fair play are the hub's team's, and the account and
  machine settings are not the game's at all: every setting, sorted, in `docs/game-settings.md`.

## 2. One Kichi account

- A person has one account: the Kichi account (owner, 14 November: "1 account- for everything."). It is the account everywhere: the hub, every game's website,
  every game, the editor and Painter.
- Signed in once at the hub is signed in everywhere. Signed out anywhere is signed out everywhere.
- The Kichi account's e-mail, password, two-step and devices are changed only at the hub (Account). Two-step
  on is two-step on everywhere.
- A game never has a password of its own, never shows one, and never asks to make an account. That includes the
  second password (owner, 14 November: "2nd password is nothing to do with game- editing basic game functions is obviously something a game creator can do.").
- A game keeps only what is that game's for that account: its characters, items and progress. (The account's
  role in a game is kept at the hub: section 1b.)
- When a Kichi account is deleted at the hub, each game deletes that account's data from its own tables when
  the hub says the account is gone (a game asks the hub, `POST /hub/kichi/gone`); the hub never deletes from
  a game's tables.
- **Deleting a Kichi account deletes the account, not the licence agreement** (owner, 14 November: "Account deletion is surrendered license and payment- account can be reinstated and license resumed before license expiration but license time keeps going."
  Then: "Deleting an account doesn't remove that person's agreement on purchasing license- it's just their account that needs deleted. We can keep info until contract(license) is terminated"):
  - the account itself goes (its sign-in, profile and the rest, as for anyone);
  - the licence contract stands until it ends: the hub keeps what the contract needs (who holds it, what was
    paid, its dates and games) until the licence ends, then deletes it;
  - while the account is deleted the licence cannot be used, and nothing is refunded;
  - if the account is brought back before the licence's end date, the licence resumes; its time keeps running
    meanwhile, so the end date never moves. A licence holder's account can therefore be brought back until the
    licence ends, not only within the usual 30 days;
  - **getting the licence back** (owner, 14 November: "If deleted user wants to regain access to license they
    must fill out support form and include a verification of identity", then the simpler way, "Perfect"):
    1. within the 30 days after deleting, signing in cancels the deletion and nothing is lost;
    2. after that, until the licence's end date: a "Recover my licence" page on the hub; the person enters the
       e-mail the licence was bought with, the hub sends a recovery link to it (it keeps that address for the
       licence contract), and if two-step was on they also give their two-step code; the account and the
       licence come back at once, the licence's time having kept running;
    3. only when they no longer have that e-mail: the support form, proving who they are with the licence's
       payment receipt or transaction number (checked with the payment service); a photo ID only as a last
       resort, and never kept after the check. The hub's Support staff handle it in the hub's admin console.
- **A game keeps no e-mail.** It knows the account by its Kichi id. The name, whether the e-mail is
  confirmed, and every account mail come from the hub; editing a game is done from the hub with the Kichi
  account (owner, 14 November: "Why does the game ever need someone's email? All hub activities like editi g are done from kichi hub account per game.").

## 3. Each game is separate

- Every game has its own database. One game's data never shows in another game.
- A game's server reads and writes **only its own game's tables**. It never writes the hub's tables or another
  game's (owner, 14 November: "Games only edit tables for their specific games."). For who is signed in, it
  asks the hub, server to server; it never opens the hub's database.
- **What a game has of the hub's activities is the game's own copy, in its own tables** (owner, 14 November:
  "Tables for games and actions fir games are cleaned and repeated from kichi hub activities", read as "cloned
  and repeated"). A game's friends, guilds, news and community page are its own copies of features the hub
  also has; its chat and mail are its own. (The forum is not among them: a game's subforum is part of the hub's
  forum, below.) They live in that game's tables, never in the
  hub's, and are never mixed with the hub's: a player's friends in a game and their friends at the hub are two
  separate lists.
- The hub's own activities (its social network and forums, PLAN H9; hub news; ratings and favourites of games)
  live in the hub's tables.
- The hub's page about a game, and its card in the hub's lists, show what the hub itself knows: what is in its
  list of games (name, address, owner, state), the version the game runs and its players online (asked of the
  game's server), and its ratings; they link to the game's website and Play. The hub's page about a game also
  shows that game's news and events, read directly from the game's server, never copied into the hub's tables
  (owner, 14 November: "Hubs page does show news and events- it reads directly from the games server"). The games a player has played
  come from the Kichi sign-ins the hub answers for each game, never from a game writing to the hub.
- A game's website settings (theme, sections, pages, news) are that game's data, kept with the game.
- **A game's newsletter is optional and is a link** (owner, 14 November: "Add link option but make sure newsletter os optional"): its makers may paste the
  link to their own newsletter sign-up page (any newsletter service) in the game's Website settings; the game's
  website then shows a "Sign up for our newsletter" button that opens it. With no link set, nothing about a
  newsletter shows anywhere. The game never takes or keeps an e-mail for it, and the hub never sends a game's
  newsletter.
- **Forums** (owner, 14 November: "Our forum automatically lists all game forums histed on us as subforums within ours- on their website their subforum can go back to ours but defaults to displayibg thwir own subforum per game"):
  - the hub's forum lists **every game hosted on the hub as a subforum** of its own, by itself: a new game's
    subforum appears when the game is made; when the game is removed its subforum stays, read-only, under "Past
    games" (owner, 14 November: "Yes to proposals");
  - on a game's website the forum opens on **that game's own subforum**, with a way back up to the hub's forum;
  - **a game's subforum is part of the hub's forum and stays with it** (owner, 14 November: "Games subforums are apart of our forum- they just get privelug3s within their own subforum. Subforums stay with ours- like a small partiined volume within our larger space."): its
    boards and posts are in the hub's forum, in the hub's tables, like a small partitioned space inside the
    larger one, whether the game is running or not;
  - the game's people get privileges only within their own subforum (those whose role in the game has the
    Moderation tick: moderate, pin, lock, remove posts, arrange its boards); the hub's staff (Support, Moderator)
    moderate the whole forum, subforums included;
  - a game moderator's removal hides a post (never deletes it), is logged, and the hub's staff can undo it; game
    moderators never see a poster's e-mail or network address; a subforum ban covers only that subforum; "Past
    games" subforums are moderated by the hub's staff only (owner, 14 November: "Yes." (to the proposals of the second review not otherwise answered)).
- **The forum and the social network are parts of the hub's website** (owner, 14 November: "Integrated into hub, its just a part of it."): no
  separate site or address, for example `kichicreator.com/#/forums` and `kichicreator.com/#/social`. A game's
  subforum also shows on that game's own website (`<slug>.kichicreator.com/#/forums`), read from the hub's forum:
  the one part of the hub a game's address shows.
- Making a game (hub: Make a game) gives a fresh game with a plain default website, owned by the creator's
  Kichi account. Nothing is copied or migrated from another game.

- **Lumens belong to the Kichi account, not to a game** (owner, 14 November: "Players Lumens are account based not in a game. If a game has been shut down permanently for 7 days all items within the last 1 week of game are refunded."): a game closing
  never loses a player's Lumens. When a game has been shut down for good for 7 days, every item players bought in
  it during its last week is refunded to them.
- **A game's staff never see a player's network address**: its security tools show only "same device" or "same
  network" (owner, 14 November: "Yes." (to the proposals of the second review not otherwise answered)).

## 4. Where each thing is done

| To do this                                                                            | Go here                                                                     |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Sign in, sign up, change e-mail, password, two-step, delete the account               | The hub, Account                                                            |
| Make a game, see your games, licences                                                 | The hub, Your games                                                         |
| Run a game: Launch, Stop, Restart, players, log, backups                              | The hub, Your games, the game, Server                                       |
| Change a game's website (theme, sections, news, pages)                                | The hub, Your games, the game, Website                                      |
| A game's settings, team and roles, players, GM tools, moderation                      | The hub, Your games, the game, Admin (that game's admin panel)              |
| Change the game itself (maps, items, monsters, skills...)                             | The hub, Your games, the game, Edit (the one editor, opened on that game)   |
| Make or change pixel art                                                              | The hub, Your games, the game, Paint (the one Painter, opened on that game) |
| Play                                                                                  | `<slug>.kichicreator.com/play` (or Play on its website)                     |
| Update a game's engine                                                                | The hub, Your games, the game, Server                                       |
| The hub's team, keys and mail, licences, versions, suspending games, the hub's engine | The hub, Admin (the hub's admin console; each by hub role)                  |
| Read and post in the forum                                                            | The hub's forum, or a game's subforum on that game's website                |

## 5. The engine and updates

- **Each game runs its own engine version** (owner, 14 November: "Each game uses their own engine- they dont have to be up to date with hub version or latest version"). A game never has to be on
  the hub's version or the latest one.
- The hub's engine is updated at the hub, Admin, Machine. That updates the hub only: no game's engine changes
  with it, and no game stops or goes offline because of it.
- A game's engine is updated only from that game: Your games, the game, Server, by a role with the "Update the
  engine" tick.
  Before it updates, its players get a countdown and are then sent out, through the game's own maintenance
  (PLAN H4d: its makers set how long; owner, 14 November: "Yes to proposals").
  After its own update the game comes back by itself on its new version; a game that was stopped stays
  stopped.
- A game's card and pages show the engine version it actually runs.
- **"Current" and "newest" mean the highest version number**, never the latest date: a fix made to an older line
  (for example 0.3.1 after 0.4.0) is a patch in that line and never becomes current.
- **A hub update never changes a game's engine or stops a game's process.** When a hub update needs the hub to go
  down, it is done as hub maintenance (section 5b: warning, everyone sent out, "Kichi hub maintenance"): the
  games are closed for its length, not changed, and afterwards each comes back as it was (a stopped game stays
  stopped, a suspended one stays suspended). A hub update that needs no downtime closes nothing.
- **Every suspension keeps its reason** (the hub's staff, an unsupported version, a security problem, a lapsed
  licence). Updating the game lifts only a version or security suspension; the game opens again only when no
  reason is left, and Your games shows which reasons apply.
- **Versions** (owner, 14 November: "We create LTS versions- however once we move on we no longer update previous. For latest features and fixes must update. It can keep all versions."):
  - each release is a version a game may stay on while that version still works with the current hub and has no
    known security problem (below); every version is kept: it stays downloadable and listed for ever, and the
    machine unpacks only the versions a game runs (and the current one), fetching an old one again when needed and
    counting them in its capacity (owner, 14 November: "Yes." (to the proposals of the second review not otherwise answered));
  - **before a hub update ends support for a version, its games are warned first**: the hub's staff announce it
    in the hub's admin console, the warning time runs while the old version still works, and the console refuses
    that hub update until the warning time is over. The hub's admin can notify users (the games' makers and their
    players) when a version will go out of LTS (owner, 14 November: "Allow admin to notify users when a version will go out of LTS.");
  - once a newer version is out, older ones get no more updates: no fixes, no new features;
  - the newest features and fixes come only by updating the game to the newest version. A game is never
    updated for it without its makers doing so.
- **Security** (owner, 14 November: "Security issues can be fixed per version but not guaranteed- failure to update to new version can result in game suspension if versioncis known tonhave issues."):
  - a security problem may be fixed in an older version too, but that is never promised;
  - a game that stays on a version known to have a security problem gets the same warning and warning time as
    below, then is suspended by itself until it updates; for a serious hole the hub's staff may suspend it at
    once (owner, 14 November: "Yes to proposals").
- **A game with illegal content is suspended by the hub's admin**, after the hub's team review it themselves
  (owner, 14 November: "Games with any illegal content will be suspended by admin. We will personally review."). (The website and the game are suspended separately: next point.)
- **Penalty points for creators** (owner, 14 November: "Strike system for creators- point penalty system for creatora. Things like inappropriate o4 stolen content, shut down refunds and game being suspended give penalty points. At 10 points you're banned for 1 year."): inappropriate or stolen content, a game
  shut down with refunds to its players, and a game being suspended each give its creator penalty points; at 10
  points the creator is banned for 1 year. A suspension of the game's website gives points too (owner, 14
  November: "Website is seperate and can also be suspended, and can put penalty points on."). Points are removed
  1 year after they were given, or after 6 months when no other points were given since (owner, 14 November:
  "Penalty points are removed after 1 year, or 6 months if no other points since then."). The other details are open (`docs/infrastructure.md` section 8).
- **A game's website is separate and can be suspended on its own** (owner, 14 November: "Website is seperate and can also be suspended, and can put penalty points on."): the hub's
  admin can suspend the website (it shows a plain "This website is suspended" page; play goes on unless the game is
  suspended too), the game (play closed, website up), or both. Illegal content on the website, or a security bug
  in a version's website code, is handled by suspending the website. A website suspension can also give its
  creator penalty points.
- **A suspended game loses only the game itself** (owner, 14 November: "A suspended game doesnt lost website and etc- just the game itself"). Its website, news,
  community and subforum stay up; /play and joining the world are closed, with a notice that the game is
  suspended. Its makers still reach it from Your games, so they can update it.
- **Releases** (owner, 14 November: "Its not how often- its when we can. There is no schedule- its when a version gets done. At thisnpoint I wouldnt even consider it v1"): there is no release schedule; a version comes out when it is
  done. The engine is not at v1 yet.
- **Version numbers** (owner, 14 November: "Yes- versions should get a number and none of them count as LTS right now? We dont even have a v1. The hub needs a real admin console for shit like that."): every version has a number, below 1 until v1
  (0.x); no version is LTS yet.
- **Current and LTS** (owner, 14 November: "We will have the LTS versions (each version we release) and we will also have current version. Every major version becomes LTS until it is nonlonger compatible with modern hub version"): the newest version is the current one. Every major
  version becomes LTS once a newer one is current, and stays LTS for as long as it still works with the current
  hub; when it no longer does, it is no longer LTS. Before v1 no version is LTS. The hub's admin console shows
  each version as current, LTS or no longer LTS.
- **A game on a version that no longer works with the current hub** (owner, 14 November: "3 day warning and
  auto suspension", and "Yes to proposals"), whatever its number (0.x before v1, an older minor version, or a major
  version that is no longer LTS): a version that still works with the current hub and has no known security
  problem is fine. Its makers are warned (in
  Your games, in the game's admin panel, and by mail from the hub to the game's owner) and have 3 days to update;
  the 3 days is a setting the hub's staff can change in the hub's admin console (owner, 14 November:
  "Make the morning time editable", then "Make the warnjng\*\*\*": the warning time). When the warning time is up the game is suspended by itself (it loses only play: section 5, "A suspended game"). Updating it to
  a supported version opens it again by itself.
- **The hub's admin console holds everything the hub needs** (owner, 14 November: "What else the hub's admin console holds besides versions. Everything it needs? Ehat? All server settings, launch, retsrat, update - everything what?"): all of the
  hub's server settings, Launch, Restart and Update of the hub, its logs and backups, versions, every game's
  state, the team, keys and mail, licences, and the engine limits of `docs/game-settings.md` ("Hub only").
  Nothing of the hub is run from a local panel on the machine (PLAN H6e).
- **The hub's admin console** (same message as the version numbers) is where the hub's staff manage versions: every engine version with
  its number, its notes and which games run it; marking a version LTS; marking a version as having a known
  security problem; suspending, and opening again, the games on a version.
- The hub keeps working with games on older engines: the Kichi sign-in, the hub's game pages and Server
  controls, the one editor and the one Painter all work with a game whatever its version.

## 5b. Each game is its own server; when the hub is down

- **Every game is hosted on the hub** (owner, 14 November: "No games are run outaide of hub"). No game runs on someone's own PC or
  server, and there are no self-host licences or builds. The engine running a game on its own is for building
  and testing the engine only.
- In these rules **"the hub" always means kichicreator.com** (the Kichi hub). A hosted game is two programs: its
  **front** (its website, the sign-in hand-off and its notices: maintenance, offline, suspended) and its
  **world** (play). Launch, Stop and Restart act on the world only. (The server app's own docs call a game's
  front "the hub", W0s2; that older name means the game's front, never kichicreator.com.)
- **Each game is its own server, which connects to the hub server** (owner, 14 November: "Each game is its own server- that server just connects to hub server."). A
  game's address is answered by the game's own server, so a game still answers while the hub is down.
- **A warning with a countdown first** (owner, 14 November: "When hub is going for maintenance it sends warning to all games with countdown"): before the hub goes down for
  maintenance, it warns every game, and each game shows its players a countdown to it, in /play and on its
  website. The hub's staff set the maintenance and its start in the hub's admin console.
- **Kichi hub maintenance** (owner, 14 November: "When hub update is necessary and goes offline it displaying kichi hub maintenance for all games" and "That is primarily for when tables and etc need to update- when a game cant reach the hub server"). When a game cannot reach the hub server (above
  all while the hub is updated and its tables change), the game shows "Kichi hub maintenance": on its
  website and in /play. When the hub answers again, the game goes back to normal by itself.
- **The hub going down without warning** (a crash): a game waits 60 seconds, so a short restart throws nobody
  out; after that it is the same as planned maintenance: players are sent out and every address shows "Kichi hub
  maintenance" until the hub answers again (owner, 14 November: "Yes to proposals").
- **When the countdown ends, everyone is sent out** (owner, 14 November: "Sent out- then maintenance starts for however long it was set for. No servers clients or anything available until complete."): players in every game are
  taken out of the world, and the maintenance lasts as long as the hub's staff set it for (the page says until
  when). Until it is complete nothing is available: no game server, no client, no game website, no editor,
  Painter or console; every address shows "Kichi hub maintenance". Everything comes back by itself when it is
  complete.
- While the hub is in maintenance, "Kichi hub maintenance" wins over everything below: a game's website,
  stopped or not, shows only that page until the maintenance is complete.
- **A stopped game keeps its website.** When a game is stopped (its makers pressed Stop, or it crashed), its
  website, news, community and subforum stay up and only /play and the world are closed, with "The game is
  offline" until it is back. This is how the server app already works (`docs/server-app.md`, "Two programs",
  W0s2), and it matches a suspended game (section 5).
- **While a server is updating, its main page shows a maintenance notice** (owner, 14 November: "While servwrnis updating main page displays maintenance notice"):
  the hub's main page while the hub updates, and a game's main page while that game's engine updates, until the
  update is done.

## 6. Never

- Never show the hub's website, menus or console at a game's address.
- Never show a game, or any game's website, at the hub's address. The hub's own page and card about a game
  (the hub's facts and links) and each game's subforum in the hub's forum are not that. Never serve the editor
  or Painter at a game's address.
- Never show an option on a game that the person's role in that game does not allow.
- Never change a game's engine because the hub's was updated, and never stop a game for the hub's update.
- Never let a game's address depend on the hub's process being up; never show a signed-out page or an error
  when the hub cannot be reached: show "Kichi hub maintenance".
- Never take down a stopped or suspended game's website, news, community or subforum: stopping and suspending
  close only play.
- Never show the hub's admin tools in a game's admin panel, its editor or its address, and never a game's own
  settings in the hub's admin console.
- Never make, show or ask for a game password.
- Never keep an account's e-mail in a game's tables, and never send account mail from a game.
- Never ask for an e-mail address on a game's website (a newsletter is only a link to its makers' own page).
- Never ask a player to sign in again on a game when they are signed in at the hub.
- Never copy one game's data into another, or migrate old accounts into a game.
- Never let a game write the hub's tables or another game's; never keep a game's own data (its friends,
  guilds, news, website) in the hub's tables. A game's subforum is not the game's data: it is part of the hub's
  forum.
- Never offer a way to run a game outside the hub.
- Never build a guess where these rules are silent: ask the owner.

## Where things stand (14 November)

- One Kichi account: built and released (server-2026.11.14); New game no longer shows a password (pushed,
  in the next update).
- A game's own website and the console only at the hub: **not merged.** A build (10 commits, 23 files) waits
  unreviewed on `worker/gsite`. It was made before most of these rules, so its review checks it against all of
  them: for one, its game-website Account page shows the player's e-mail
  (`packages/website/src/gamesite/account.js` there), which a game may no longer keep.
- A stopped game's website: **wrong today.** While a hosted game is not up, the hub answers its whole address
  with the plain offline page (`answerFor` in `packages/core/src/net/hub-front.ts`), website included.
- A suspended game's website: **wrong today.** Suspending stops the game's server (`suspend` in
  `packages/core/src/net/hub-games.ts`), and the hub shows the plain suspended page for the whole address
  (`answerFor` in `packages/core/src/net/hub-front.ts`), so the website goes too.
- Versions in the hub's admin console: **not built.** Releases are named by date (`server-2026.11.14`); the
  hub's Admin has Team, Staff, Machine and Keys tabs (`packages/website/src/pages/hub-admin.js`,
  `staff-hub.js`) and nothing that lists versions or marks them.
- Suspending the games on a version known to have a security problem: **not built.** Staff can suspend one
  game at a time (`suspend` in `packages/core/src/net/hub-games.ts`); no version carries a "known problem"
  mark, and nothing finds or suspends the games on one.
- Each game its own engine version: **not built.** Today every game on the machine runs from the machine's
  one app folder (`appDir` in `packages/agent/src/agent.ts`), and an update at Admin, Machine replaces it for the
  hub and every game at once (`packages/agent/src/update.ts`). Launch, Stop, Restart on the hub's game page:
  next (block H4f).
- The hub's maintenance warning: **not built.** Nothing warns the games or counts down before the hub goes
  down. (A game's own maintenance mode only limits who may sign in: `maintenance` in
  `packages/core/src/config.ts`; PLAN H4d.)
- Each game its own server, and "Kichi hub maintenance": **not built.** Today every request for a game's
  address goes through the hub's own process (`packages/core/src/net/hub-front.ts`), so while the hub is
  down every game's address is down too, with no message. A game that cannot reach the hub keeps a player's
  last good sign-in for 60 seconds, then treats them as signed out (`KICHI_KEEP_MS`,
  `modules/accounts/src/kichi-account.ts`); nothing says "Kichi hub maintenance".
- A game's own domain: **not built.** The console's Domains requests answer "not yet"; the shared sign-in
  cookie is set for the hub's domain only (`modules/accounts/src/http.ts`); certificates come from Caddy's
  on-demand TLS for the hub's names (`tools/vps/install.sh`). PLAN H10i.
- A licence holder's deleted account: **wrong today.** At the account purge (30 days after deleting) the
  licences end for good and every game made on them is removed with its players' data
  (`docs/legal/play-data-safety.md`, the `core_hub_licences` row). The rules keep the licence agreement and its
  information until the licence ends, and a game is never wiped with its owner's account.
- Getting a licence back after deleting the account ("Recover my licence", and the support form as the fallback):
  **not built**; the hub has neither today (PLAN H10l).
- Roles at the hub: **wrong today.** A game keeps its roles in its own database (`accounts_roles`), and the hub
  tells it only whether the player is the game's owner (`admin` in the `/hub/kichi/session` answer,
  `packages/core/src/net/hub-oidc.ts`).
- Roles in a game: **not built.** Only the game's creator has a role today (fault 9 in `HANDOFF.md`), and the
  Team requests answer "not yet".
- No games outside the hub: **not yet true of what we publish.** The published server app and installer can still
  set up a game on its own, with no hub: `tools/vps/install.sh` without `--hub`, and the app on a PC
  (`docs/host-on-pc.md`, `docs/server-app.md`). Offering that to people goes (PLAN H10h).
- Each game in its own tables: true today. A game's process is given only its own database
  (`packages/agent/src/game.ts`), asks the hub who is signed in (`POST /hub/kichi/session`), and keeps a thin
  row per Kichi account with no password, but that row still holds a copy of the e-mail
  (to be removed: `docs/infrastructure.md` section 7) (`accountFor` in `modules/accounts/src/kichi-account.ts`). Its friends,
  chat, mail and parties are game modules in its own database. Game guilds (B7.7) and game forums are not built.
- The hub's social network and forums (H9), with each game's subforum: not built.

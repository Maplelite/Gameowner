# The server app (Windows)

On a rented Linux server (one command, https, a service) see [Put KichiCreator Server on a VPS](vps.md). This page is the PC.

**No more Windows builds** (owner, 12 November, about 10 pm PST: the server runs on the VPS now). Releases from server-2026.11.13 on are Linux
only; server-2026.11.12 is the last with a Windows zip, and a Windows install's Update button finds nothing newer.

Host the game from any Windows 10 or 11 PC (64-bit) with one download. No GitHub, no Docker and
no other install: the app carries its own Postgres and its own Node. (H1, H2 and H4 of the
plan.) After the first download, new versions come through the **Update** button; you never
unzip again.

## Start it

1. Download `kichicreator-server-win-x64.zip` (about 140 MB): on GitHub, open the repository's
   **Releases** page and take the newest **KichiCreator Server** release. (A new one is made from
   the **Actions** tab: **KichiCreator Server build**, **Run workflow**, with a name such as
   `server-2026.11.07`.)
2. Unzip it where it can stay, inside your own user folder: for example
   `%USERPROFILE%\KichiCreator Server` (that is `C:\Users\<you>\KichiCreator Server`). Not
   directly on `C:\`, where the other accounts of the PC can read the game's keys and backups.
   Not inside the zip, and not on a USB stick you will pull out. Keep the path short. On the
   first start the app also limits the folder to your account, SYSTEM and the administrators.
3. Open the folder `KichiCreator Server` and double-click **KichiCreator Server.exe**.
   - Windows may say "Windows protected your PC" (the program is not signed yet). Press
     **More info**, then **Run anyway**.
   - Windows may ask whether to let it use the network. Say **Allow** (private networks); that is
     what lets other computers and phones in your home reach the game.
4. A black window opens: **keep it open** while the game runs. Your web browser opens the
   **control panel** (`http://127.0.0.1:7777`). If it did not, type that into the browser.
5. Press **Launch**. The first start makes the database and the world and takes a few minutes;
   the live log shows what it is doing. When the top says **Running**, the game is up.

To play, open **Addresses**, then **More options**, and open **Play (this computer)**. The
**Editor** address is the same with `/editor/` at the end. **Addresses** itself shows only the
public address (Play and Editor) once you set one under **Settings**, Public address: that is
the one players use. The addresses on this computer and your home network are always under
**More options**, closed until you open it. To become the admin, put your email under
**Settings**, save, press **Restart**, then sign up in the game with that same email and open
the editor (no authenticator code is asked on your own computer, unless you set a Public
address: see below).

## Options for scripts (B1)

`--set key=value` (repeatable) changes a setting before the app starts, with the same checks as the Settings form: `staffEmail`,
`gamePort`, `publicUrl`, `website`, `tunnel`, `releaseRepo`. `--settings-only` saves them and ends without starting anything
(an unknown key or a wrong value ends it with a sentence and changes nothing). The VPS install writes its first settings this
way: `kichicreator-server --settings-only --set staffEmail=you@example.com --set publicUrl=https://pocketms.com --set website=true`.
`--no-open` and `--launch` (start the game at once) are what the VPS service runs with.

## Put the website at the front of your address (W0w)

By default your address (for example `https://kichicreator.com`) opens the game. To show the game's own website
there instead, with the game one click away, open the control panel's **Settings**, tick **Website at the front of
this address** and save, then **Restart** (or set `WEBSITE=1` for a server you start yourself). Nothing else changes
for the rest of the game.

**The game's own website (owner, 14 November: "an all new website").** A server that runs the game and the website in
one process (server mode `single`: the Docker image, a game started by hand with `WEBSITE=1`, the tests) serves the new
website, `packages/site` (its README has every page and route):

- `https://kichicreator.com/` is the website: the game's name (the accounts setting **Legal: game name**), its
  tagline, a large **Play** button, whether the server is online (or in maintenance), players online and the version,
  the description, the news, and the community links. The owner writes the texts, links and news in the editor's
  **Settings**, group **Website** (Discord, YouTube, X, TikTok, Instagram, Reddit, Facebook, Twitch and the newsletter:
  each an `https://` address, an empty one hidden; up to 20 news items, newest first).
- Its sign-in is the game's own: **an account made on the website signs in to the game, and the other way round**
  (the same cookie). Sign up asks for the e-mail, a password, the date of birth, the country and the terms and privacy
  policy; sign in asks for the authenticator code when the account has two-step, with "Trust this device"; Google and
  the other providers sign in from there too. The pages every account mail opens (`/#/account/verify`, `reset`,
  `delete`, `second-password`) are the website's.
- The **Account** page shows the e-mail and whether it is confirmed (with "Send the link again"), Play and Sign out,
  and, for an account whose role opens the editor (`editor.view`), a **Team** section with **Open the editor**
  (`/editor/`) and **Open Painter** (`/painter/`, only while Painter is on).
- The page runs under a strict Content-Security-Policy (its own scripts only, nothing inline, no frame around it).
- The game is at `https://kichicreator.com/play` (since 13 November; every old `/client` link, `/Client` and `/client/` go there for good). The sign-in with Google or Discord, the app a phone installs and the
  editor's **Play from here** all go there. Set the **Public address** to `https://kichicreator.com` (without
  `/play`); the redirect addresses for Google and Discord stay as they are.
- The editor stays at `/editor/`, Painter at `/painter/`.
- The switch lives in one place, the server app's Settings (or `WEBSITE=1`); the editor's server settings do not hold
  it, so the two can never disagree.
- A phone that installed the game as an app before the switch keeps working: the app keeps its identity and takes
  the new start address (`/play/`) when the phone next checks the manifest; if it still opens the website,
  remove it and install it again from the game's page.
- Untick it and restart to go back: the game is at the address itself again and the website is gone.

The website's files are `packages/site`; the server app's zip and the Docker image carry them (`SITE_DIR` names
another folder).

**With the server app** the website runs as a program of its own in front of the game (the two programs below, server
mode `hub`) and shows the same new website, so it stays up while the game is stopped.

**Painter** (the art tool) is served at `/painter/` on this server, with the website on or off, from the same
vendored copy (`vendor/pixeleditor`: its own files only, not the hub pages, docs or tools). The server writes its
`pixel-studio.config.json` (`kichicreator`: api `/api`, assets `/assets`, lpc `/assets/lpc`, editor `/editor/`, label the
game's name), so Painter opens this game's tilesets, object sets and pictures and saves drafts with the editor's
sign-in; an account needs the editor's edit permission for that. Painter's service worker is limited to `/painter/`
and does not touch the game or the editor. `/Painter` goes to `/painter/`. The editor's menu bar has a **Painter**
button (a palette icon only on a phone) for accounts that can edit. Setting `PAINTER=0` in the environment takes
`/painter/`, the button and the website's Painter link away (default on). The release zip carries Painter's files.

## Two programs: the website stays up when the game is stopped (W0s2)

The app starts **two programs from the same code**. The **hub** holds the sign-in (the accounts), the website and its Server
page, on your public port (the **Game port** in Settings, 3000 by default); it is up whenever the app
is up and the database runs. The **game** runs every module, listens only on this computer (127.0.0.1) on the next free
port after the public one, and is what **Launch** and **Stop** start and stop. Both use the game's database, which the app
keeps running while the game is stopped. The hub never runs the world, the characters or the maps, and the game no longer
serves the website.

- **What the hub passes to the game, unchanged:** `/play` (its old `/client` links the hub answers itself with a redirect to `/play`), `/editor/`, `/painter/`, the game's
  own `/api` routes (every one the hub does not have itself: the hub has the accounts and the website's), the game's
  WebSocket `/ws`, `/assets` and the game's `/healthz`. Cookies, the player's address (`X-Forwarded-For`, set by the hub
  from the connection it saw: a header a stranger sends is dropped, and a tunnel's is believed only when **Players come
  through a tunnel** is ticked), WebSocket upgrades, streamed answers and big uploads all pass. The game's local door,
  `/metrics` and the hub's own questions to the game are never passed.
- **While the game is stopped or starting,** its pages (`/play`, `/editor/`, `/painter/`) answer a plain page in the
  website's look, "The game is offline" (or "The game is starting"), that opens the game by itself when it is back; a call
  to the game's API answers 503 with the same sentence. The website, sign-in, the account page and the Server page keep
  working. You and your players stay signed in: both programs read the same sessions from the database.
- **The app's own page** shows **Website**, **Game** and **Database** separately (running, stopped, starting) and keeps one
  log for both, each line marked `[website]` or `[game]`. **Launch** starts the database, the website and the game;
  **Restart** restarts the game only; **Shutdown** stops the game, the website and the database. **Update** and **Go back**
  swap the program folders, so they close the app (website and all) for the moment of the swap, then start everything again.
- **What the hub tells the game (it runs the accounts, the game runs everything else).** A password reset, a request to
  delete an account, a device no longer trusted or an account claimed, made on the website, closes that account's
  connection in the game at once (`account.disconnect`); a sign-in made on the website reaches the game's security records
  (`account.signed-in`). Both go over the token-guarded `/hub-link/event`, and only while the game runs. The deleted
  accounts are purged by the game's hourly job only: the hub does not run it, because only the game has the modules that
  drop an account's characters, items and chat.
- **Settings and the hub.** The hub keeps the settings it started with (the website, the tunnel, the public address, the
  staff email, the port). **Restart** and **Launch** from the app's page start it again when one of them changed, so a
  setting that "applies the next time the server starts" does. A hub that stops on its own and starts again keeps its
  secret with the running game, so the Server page still sees the players.
- A deploy without the app (a cloud deploy, a game started by hand, the tests) keeps the old single process:
  `SERVER_MODE` is `single` unless the app sets it to `hub` or `game`.

## Run the live server from the website (owner, 15 November)

The account you name in Settings, **Your email (the editor admin)**, is the game's owner (the permission `game.transfer`).
Signed in on the website, its account page has a **Run the server** button in the Team section, which opens the **Server**
page (`/#/server`). Nobody else sees it, and every one of its requests (`/api/site/server/...`) answers 403 to anyone but
the owner.

What the Server page does: the **state** (running, stopped, starting), players online, version, how long it has been up
and the last backup, with **Launch**, **Stop** and **Restart**; **Tell the players** (a message in every player's chat);
**Updates** (the releases, Update to a newer one, Check for updates, Go back one version); **Backups** (Back up now, the
list, Restore); **Players online**; and the **Log** (the app's lines as they come). The page looks again every few seconds.
It works because the app tells the website where its control panel is (this computer only) and gives it a token made for
that one start of the website; the panel takes that token for the closed list of calls above and nothing else (no
settings, keys, save to GitHub, game zip, the app's own launch, shutdown or quit). The token is new at every start, kept in
memory, never written to a file or a log, and never sent to a browser. The website answers the Server page, so it works
while the game is stopped. Every command, done or refused, is written to the game's audit log with the account
(`site.server.command`). **Restore** and **Go back** also need a fresh 6-digit code from the owner's authenticator app,
each code once: turn on two-step sign-in first. Launch and Stop need the website apart from the game (the server app);
a game started by hand or in the cloud is told so.

- **Stop** asks you to confirm and lets you write a message. Players online are told (the message shows in their chat), then
  saved and signed out, then the game stops. The website, sign-in and this page stay up. The page then offers **Launch**.
- **Launch** starts the game through the app.
- **Restart** and **Restore** restart the game only: the website stays up, and the game's own pages say the game is starting
  for the time it takes. Restart refuses a stopped game ("Use Launch"). **Update** and **Go back** also close the app, website included, for the moment the program
  folders are swapped (the files the website runs from change), and the page says so ("The website is away for a moment").
- **Launch and Stop show their result.** The row in the page's tray follows the app until the game runs (or stopped), then
  says done and goes; a launch that did not work says why (for example no free port). The audit log has "started" when the
  app took the request and "done" or "failed" (with the reason) when it ended.
- **Restore** and **Go back** need a fresh code from your account's authenticator app. An account with no two-step
  sign-in set up is told "Set up two-step sign-in in your account first." and refused.
- Update only goes to a newer release (an older one is Go back, with a code). The Versions tab asks GitHub again when its
  list is a few minutes old or the last check failed, has a **Check for updates** button, shows why a check failed, and
  offers no Update when the server app cannot update itself (it says why). While an update downloads the page says so;
  if it ends without a new version the page shows the reason instead of "back". A code is used once. A token gone stale
  after a restart is renewed by the page and the command sent again.
- Every command, allowed or refused, is written to the game's audit log (`website.server.command`) with the account and
  the outcome (Launch and Stop too). Restart, Update, Go back and Restore write an `accepted` line before the server app
  is asked (a restore replaces the database: the line is kept in the backup saved just before it). The usual website
  rules apply: the page's own token and the same address.
- A game that was not started by this app (a cloud deploy) says "Server controls work when the game runs from KichiCreator
  Server." and nothing else changes. A game that runs together with its website in one process cannot offer Stop and
  Launch: a stopped game could not be started from the website it served.

## Install the game and the editor on a phone (B9.3)

The game and the editor are web apps a phone installs from its browser: an icon on the home
screen that opens them full screen, with no address bar. It needs the **https** link (a Public
address under **Settings**, or the tunnel's link): a browser installs apps only from https
(and from the computer itself). Over plain `http://` on your home network, playing works, but
there is no install.

- **Android (Chrome, Edge):** open the game's link. The login screen shows **Install the
  game**; press it. (Or the browser's menu, **Install app**.) The game opens full screen and
  sideways from its icon. The editor does the same at `/editor/`: **Install the editor** is in
  its top bar, and it opens in its own window, any way up.
- **iPhone and iPad (Safari; Chrome, Edge and Firefox from iOS 16.4):** the login screen shows
  a card with the two steps: tap **Share**, then **Add to Home Screen**. The card is shown
  once (the next visit does not show it); close it with the **x**. The game's settings window
  always has it (Interface tab).
- **PC (Chrome, Edge):** the same **Install** button, or the install icon in the address bar.
  On a PC you may install both the game and the editor.

**One icon on a phone: the game.** The game's address holds the editor's (`/editor/`), so a
phone with the game installed counts the editor as the same app ("already installed"), and an
installed app has no address bar. So on a phone install the game only. If your account has an
editor role, the game's **Settings** window shows **Open the editor**: one tap loads the
editor in the same window. In the editor's menu bar, **Play the game** goes back. Players
never see the button. The editor's own Install offer is hidden on a phone that has the game
installed, with a note that the editor opens from the game app.

The name, short name, icon and colours are the game's own: in the editor, **Settings**, group
**editor**, **Phone app**. Pick a square PNG of 512 to 2048 pixels a side from the asset
library; until then the game has a default icon. The preview shows the icon with a round and
a square mask, and the splash colours. The colours follow the UI theme until you set them.
After a change, an installed app takes the new name and colours the next time the phone checks
(Android does so within a day; remove the icon and add it again to see it at once).

When you update the game, an installed app takes the new version by itself behind the loading
screen when it opens, and a page open on the sign-in screen or the character list loads it by
itself; only a player in the world is asked to **Refresh** (a banner), and nothing changes under
that player until they say yes. The app keeps only its own scripts and
styles for a fast start and a small "cannot reach the server" page; the game's data and
anything signed in are never stored by it.

## The control panel

**Server**

- **Launch** starts the database and the game. **Restart** saves everyone, stops the game and
  starts it again (the database keeps running). **Shutdown** saves everyone, makes a last
  backup, stops the game and then the database. Players are told the server is stopping; they
  keep their progress.
- The status says Stopped, Starting, Running or Stopping, how many players are online and how
  long the server has been up. **Addresses** shows Play and Editor at the public address (or
  says to set one); the addresses on this computer and the home network are under **More
  options**. Each has Copy and Open buttons.
- If the game stops by itself, the app starts it again (up to three times in ten minutes), and
  says so in the log. After that it waits for you.
- **Game version** shows the version that runs, with **Check for updates**, **Update** and
  **Go back**. See "Updating" below.

**Announcement.** Type a line and press Send: everyone online sees it in the game's chat as a
server announcement (the same line the editor's Publish can send).

**Backups.** While the server runs, a backup is made every 15 minutes (on the quarter hour) unless
you choose otherwise below, and **Back up now** makes one at once. The list shows the date, time
and size of each, and the line above it says when the next one is due, or "Scheduled backups are
off".

- **Make backups on a schedule**: untick it for no scheduled backups (Back up now still works).
- **When**: every 15 or 30 minutes, every hour, every few hours (2 to 24, counted from
  midnight: every 5 hours is 00:00, 05:00, 10:00, 15:00, 20:00), every day at a set time, or on
  chosen days of the week at a set time. Times are this computer's own time.
- **How long to keep them**: the rule below (the default), the newest few (1 to 1000), or some
  days (1 to 365). With some days, the newest 10 are always kept as well, so a long break never
  empties the folder. The saves made before an update or a restore are kept by every rule for at
  least 30 days and do not count towards "the newest few".
- **More options**: a backup before an update, before a restore and at shutdown, each on by
  default. Turning one off shows a warning, and the log says so each time no backup was made.
  Without the one before an update, a failed update cannot put your data back from a backup.
- Press **Save backup settings**: they apply at once, are kept in `data\app.json` and stay
  through updates. A settings file from before these options starts with the behaviour above.
- **Restore...** asks to confirm. Then the app saves everyone and stops the game, **saves the
  current state as a backup first** (marked "saved before a restore", kept for 30 days), puts the
  chosen backup in, and starts the game again. If the backup cannot be read, nothing is
  changed.
- The default keep rule: every backup is kept for 24 hours, then one per hour for 7 days, then
  one per day for 30 days; older ones are deleted by themselves. The newest 10 are always kept,
  however old (after weeks away nothing is deleted down to nothing). The save made before a
  restore is never thinned away during that restore.
- The files are in the folder `backups` next to `KichiCreator Server.exe`, named like
  `2026-11-07_14-30-05.dump` (to the second, so two saves in one minute never replace each
  other). Names from the first version (`2026-11-07_14-30.dump`) still work. A save that was
  cut off by a crash leaves a `.partial` file; the app removes it at the next start. Copy that
  folder to another drive or a USB stick now and then: a backup on the same disk does not help
  if the disk fails.

**Settings.** Your email (the editor admin), the game's port (3000 unless another program uses
it) and a public address (only when the game can be reached from the internet; it is the address
in the game's links), and **Players come through a tunnel** (see below). They apply the next time
the server starts. The **Release source** (see "Updating") applies at once. The read-only token
for a private release source is under **Keys and tokens**. "Start with Windows" is shown greyed out: it comes later.

**Keys and tokens.** One page for every key the app and your game use, so you never hunt for
them in several places. Each key shows its name, what it is for, **Where to get it** (short
steps), whether it is set and when it was last changed, and a box to **Save** or **Replace** it,
a **Remove** button and, where a check is possible, a **Test** button. Read this once:

- **A key is never shown again.** After you save it, the page only says "Set" and the time. To
  change it you paste a new one; to stop using it you press Remove. If you lose a key, make a
  new one at the service and replace it.
- **Never paste a key into a chat, an email or a document**, not even to ask for help. Paste it
  only into this page (or the editor's Settings, which keeps it the same way).
- The app's own keys stay in `data\app.json` on this computer, in a file only your account can
  read (on Linux and macOS, mode 600; on Windows the file stays in the app's own folder). They
  are never copied into the game or the log.
- The game's keys (sign-in with Google, Discord and so on) are handed to the running game, which
  keeps them encrypted in its own database. The editor's Settings screen shows the same
  "set or not", so a key set in one shows as set in the other. **Launch the server first**: the
  game's keys are listed and changed through the running game.
- Which keys are listed is decided by the game, so a key of a module added later shows up by
  itself.
- **Remove is not a recall.** It deletes the key from the game, but backups of the game's database
  (kept for up to 30 days) still hold the old value, and a restore brings it back. If a key leaked,
  also revoke it at the service that gave it to you.

**Sign in with other services.** Under Keys and tokens there is one card for each service players
can sign in with: Google, Discord, Apple, Twitch, Facebook and "other" (any OpenID Connect
service). Each card has:

- an on/off switch ("Show this sign-in in the game"),
- the **client id** (not secret, shown as typed), and for Apple its team id and key id,
- the **redirect address** with a Copy button: paste it into the service's console exactly as it
  is,
- short steps for where to make the app (Google Cloud Console credentials, Discord Developer
  Portal OAuth2, Apple Developer, Twitch and Facebook for Developers),
- the **client secret** (Apple: the `.p8` key as text): Save, Replace, Remove and Test, never
  shown again.

Above the cards is the **public address of the game** (for example `https://play.example.com`).
The redirect addresses are built from it, so set it first, and the address you enter in each
console must match it **exactly**: one different letter, or `http` instead of `https`, and the
service refuses the sign-in. If you change the public address later, enter the new redirect
addresses in each console. These are the same settings the editor's Settings screen shows (Sign-in
and the public address); a change in either place shows in the other. The game must be running.
**Test** checks, without a player: that the client id is set; for OpenID services, the service's
discovery document; and a token request with a made-up code, which must fail with "invalid grant"
(that proves the client id and secret are accepted) and not "invalid client" (one of them is
wrong). Twitch and Facebook are asked for an app token instead (their errors are not OAuth's), and
Apple's key must be an EC P-256 key (the `.p8` file, not a certificate) with the team and key ids
set. If you change a card's client id while its secret is saved, the secret is removed (it belonged
to the old app) and the card says so: paste it again. The card's **Save** on the secret saves the
client id first, so you can type both and press one button. The public address here and the one
under Settings are the same setting; leave this field empty to go back to the default.

Where each key comes from:

- **Release token (read-only).** Only if your releases are in a **private** GitHub repository.
  On github.com: your picture, Settings, Developer settings, Personal access tokens,
  Fine-grained tokens, Generate new token. Give it a short expiry, under Repository access pick
  only the releases repository, and under Repository permissions set **Contents** to
  Read-only. **Test** checks that the token can read that repository's releases.
- **Google, Discord, Apple, Twitch and Facebook sign-in: client secret.** From each service's
  developer console, where you also make the app and enter your game's sign-in address (the steps
  are under Where to get it). The matching **client id** is not secret: it is typed in the
  editor's Settings. **Test** asks the service whether it accepts the client id and secret
  together (it sends a request that can only fail for a harmless reason). Apple's key is a file
  you cannot try without a player signing in, so Test only checks that it looks right.
- **Save to GitHub token.** Appears when the game has the Save to GitHub setting. The same steps
  as the release token, but with **Contents** set to Read and write on your game's repository.
- **Mail password.** Shown as **For later**: the game does not send email yet, so there is
  nothing to enter.
- **Cloudflare Tunnel.** The app has no tunnel token to enter: the tunnel program runs on its
  own and the "Players come through a tunnel" switch under Settings only tells the game to trust
  its address header.

**Live log.** The last 500 lines of the app, the database and the game.

**Shut down and close** (bottom of the page) stops everything cleanly and closes the app. Ctrl+C in
the black window does the same (on Linux, closing the terminal too: the game and the database
run in their own process groups, so a terminal's Ctrl+C reaches only the app, which stops them
in order). Prefer these to the window's X button: the X ends the app at
once. The game and the database run on their own and should finish saving by themselves, but
that is the one way to lose the last half minute of play; the database repairs itself the next
time you start.

## Save the game to GitHub

When you have edited the game in the editor and published it, **Save to GitHub** keeps a
readable copy of it in your GitHub repository, on a branch the admin can review. It is in two
places: the **editor** (Publish, right after you publish, and the Transfer tab), and this
panel, under **Save the game to GitHub**. They do the same thing. Admins with two-step sign-in
only (in the panel, whoever has it open on this computer).

**What it does.** It writes the game as it is published (maps, items, text, pictures) as
readable files and makes one commit with what changed. You can type the message for the commit;
if you do not, it is "Game edits from this server on today's date". If nothing changed since the
last save it says so and makes no commit. It shows a link to the commit. **Download as a zip**
gives you the same files in a zip file instead. Never accounts, characters, passwords, keys or
this server's own settings: only the game. The files and how the admin merges them are in
[game-files.md](game-files.md).

**Set it up once, in the editor: Settings, Editor, Save to GitHub.**

1. **Repository**: where the files go, as `owner/name`. It starts empty (saving is off until
   you fill it in). Use your own game repository, never the public releases one.
2. **Branch**: `content/game-edits` unless you want another. It **must start with
   `content/`**; the editor refuses anything else. If the branch does not exist, the first save
   makes it from the repository's main branch.
3. **Save token**: make it on GitHub, then paste it in the editor and press save, or under
   **Keys and tokens** in this app (it has a **Test** there: it checks that GitHub accepts the
   token, that it can see the repository and may write to it; to be sure of writing it uploads a
   one-byte piece of data that no file or commit refers to, which GitHub clears away by itself). It is kept
   encrypted on this computer and is never shown again; you can replace it or clear it. If you
   change the repository, or reset the editor's settings, enter the token again (so it cannot
   be sent somewhere you did not mean).

**Making the Save token.** It is a _fine-grained_ token for that one repository, with the right
to write files:

1. On GitHub, open your profile picture, **Settings**, **Developer settings**, **Personal
   access tokens**, **Fine-grained tokens**, **Generate new token**.
2. Give it a name such as "KichiCreator saves" and an expiry (you will make a new one then).
3. **Repository access**: _Only select repositories_, and pick the game repository.
4. **Permissions**, Repository permissions: **Contents: Read and write**. Leave the rest at
   "No access" ("Metadata: Read" is added for you).
5. **Generate token**, copy it (it starts with `github_pat_`), and paste it into the editor
   setting. GitHub will not show it again.

This token can change files in that repository, so keep it to the one repository, and revoke it
on GitHub if you ever lose it. It is **not** the "Read-only token" in this app's settings (that
one only reads releases and stays in this app). A token that can only read is refused with a
clear message, as is a wrong, expired or revoked one.

**If it says no.** The message says what to fix: "The branch must start with content/", "GitHub
does not know the repository ...", "The Save token can only read this repository", "The
repository has no commits yet" (add a first file, such as a README, on GitHub), and so on.
Nothing is written when a check fails.

## Updating

New versions of the game's program are released on GitHub. You do not download or unzip them: the
app does it.

**Check for updates** asks GitHub which versions are released and lists them, newest first, with
their notes and a mark on the one that runs. **Update** (or **Update to this...** on a row) asks
you to confirm, then:

1. downloads the version into a temporary folder (the game keeps running meanwhile);
2. checks the download against the release's checksum file (SHA-256). If it does not match, if the
   release has no checksum file, or if the zip is not what it says it is, **it stops and
   changes nothing**;
3. saves everyone and stops the game, and makes a backup, shown in the list as **saved before an
   update** (kept 30 days, like the one before a restore);
4. closes itself and opens again from the new version. Your **data** and **backups** folders are
   not touched. The old program folders stay as the **previous version** (`app.previous` and
   `node.previous`);
5. starts the game. **If the game does not start** (the same wait as a normal Launch), the app
   goes back to the old version by itself, puts the data back as it was before the update (the
   new version never ran for anyone), starts the game, and says so in the log and in the
   panel. The control panel page loads again by itself when the app is back; if it does not,
   reload the page.

The update starts the game when it is done, also if it was stopped before. If the update brings
new content, the start publishes only that content. Your own drafts, finished or not, stay
drafts: you do not need to publish or discard them before pressing Update. The Publish panel's
version list and the Warnings tab say how many rows the update published.

**Go back to the previous version** (**Game version**) does the same with the previous version: a
backup first, then the swap. Press it again to go forward. Be careful: a newer version may have
changed the database, and an older version may then refuse to start. If it does not start, the
app comes back to the version you had by itself. To get the old data back too, restore the
backup **saved before an update** from the Backups list (that loses the play since the update).
Only one previous version is kept; an update after that replaces it.

**Release source.** Under Settings: a GitHub repository written `owner/name`. The default is
`maplelite/kichicreator-releases`, a **public repository that holds only the built zips**, so no
token is needed. If your releases are in a **private** repository, write its name and paste a
**read-only token** under Keys and tokens (a fine-grained token with "Contents: read-only" on that one repository is
enough). The token is saved in `data\app.json` with the app's other secrets, sent only to
GitHub's API as the sign-in for the list and the download, never written to the log, and never
shown again: the page only says that one is saved. **Remove** next to the token deletes it. Anyone
who can open your `data` folder can read it, as with the other keys there: use a token that can
only read.

What the check proves: the checksum file guards against a damaged download or a swapped zip. It
does not guard against someone who can change the release on GitHub itself (they can change the
zip and the checksum file together). Signed releases, where the app checks a signature made with
a key that is not on GitHub, come with the hosting service (H5f in the plan).

**The program file (.exe) stays.** An update replaces `app` and `node`, not
`KichiCreator Server.exe`. The .exe of this version can do the swap (it is "version 2"). If a
copy was started from an older .exe, or from the repository, the Update button explains it
cannot work and the app keeps running as it is. Install the new version by hand instead
(this is also how to get from a version that has no Update button, such as 2026.11.07, to this one):

1. In the old app press **Shutdown** in the control panel, then close its window. Wait until it
   is gone: copying `data` while the game's database still runs gives a broken copy.
2. Unzip the newest download in a **new folder** inside your user folder (not over the old one).
3. Copy the folders **data** and **backups** from the old folder into the new one.
4. Double-click `KichiCreator Server.exe` in the new folder.
5. Keep the old folder until you have seen the game run.

If a later release ever needs a newer .exe, the Update
button refuses it (nothing changed) and the release notes say so.

If the power fails in the middle of the swap, the .exe puts the folders back at the next start.
After an update the folders `app.previous`, `node.previous` and `update` sit beside `data`;
`update` is cleaned up by the app. Do not delete `app.previous` unless you do not want to go
back.

## Where everything is

All of it sits beside `KichiCreator Server.exe`:

| Folder                          | What it holds                                                                |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `data`                          | the database (`data\postgres`) and `app.json`: your settings and secret keys |
| `backups`                       | the backups                                                                  |
| `app`                           | the game's program files (replaced by an update)                             |
| `node`                          | the program that runs it (replaced by an update)                             |
| `app.previous`, `node.previous` | the version before the last update (made by an update)                       |
| `update`                        | what an update is working on; the app removes it                             |

To move the game to another PC, close the app and copy the whole folder. **Never share `data`:**
`app.json` holds the keys that protect passwords stored in the game's settings.

## Other things worth knowing

- **Reaching the game from outside your home.** The app does not open your router. On your home
  network use the "home network" address (under Addresses, More options). For friends elsewhere, either forward the game's port
  on your router to this PC, or use a tunnel as in `docs/host-on-pc.md` (Cloudflare Tunnel runs
  on Windows without Docker), then put the address it gives under Settings, Public address. The
  tunnel is not part of the app yet.
- **Email confirmation is off until mail is set up.** Settings, accounts, "Email confirmation"
  is `auto`: a confirmed email is asked for only when the server really sends mail. The app's
  mail is in `log` mode (the mail text goes to the live log, nothing is sent), so on your PC
  your staff email opens the editor at once, with no link to open. Set mail up later and
  confirmation turns back on by itself. **The risk:** with confirmation not asked for, whoever
  signs up first with the staff email gets the admin role. Sign up with it yourself before you
  share the game's address. If the editor says "Admin is waiting for: your email
  confirmation", the setting is `always` or mail is set up: its button sends the link again,
  and while mail is not set up the link is in the app's live log.
  Turning confirmation off (or setting mail to log) makes a staff role held by an unconfirmed
  account count at once: check who holds one first. With `off` and mail set up, staff roles
  still wait for the confirmed email.
- **Public address means strangers can reach the editor.** With a Public address set, the app
  asks for the authenticator code in the editor again (two-step sign-in on); with none it asks
  for the password only. Enrol an authenticator before you open the game to the internet: the editor
  offers it itself ("Admin is waiting for: an authenticator code at sign-in", then **Set up
  two-step sign-in**), even while your role is held back. To decide yourself, start the app with `TWO_STEP=on` or
  `TWO_STEP=off` in its environment; that wins over the Public address. `TWO_STEP` is the only
  setting taken from the app's environment: since the agent move (H5a) the game gets a short
  allowed list (the system's `PATH`, language, time zone and temp folders, and `TWO_STEP`) and
  nothing else, so a name such as `LOG_LEVEL` set in your shell no longer reaches the game (nor the database, which gets the same list).
  The game runs as the same Windows or Linux user as the app, and can read what that user can
  read (the agent for many games on one Linux server gives each game an account of its own;
  see packages/agent/README.md).
- **Trusted devices.** With a Public address the editor asks for the authenticator code. Tick
  **Trust this device** when you enter it and that browser is not asked again for 30 days
  (Settings, accounts, "trustedDeviceDays"; 0 turns it off). File, Account in the editor
  lists your trusted browsers with Remove and Remove all. A new password, a new authenticator,
  a locked account or removing the device asks for the code again. Settings can still ask for
  the code on a trusted device when publishing (editor, "codeOnPublish") or for chosen roles
  (accounts, "trustCodeRoles"). Only trust a computer that is yours.
- **Tunnel or port forwarding: tick the right setting.** A tunnel program (Cloudflare Tunnel,
  ngrok) connects to the game from this computer, so the game would see every player as
  `127.0.0.1` and one person typing wrong passwords could lock everyone out. If you use a
  tunnel, tick **Players come through a tunnel** under Settings: the game then reads the
  player's address from the tunnel's header. **Do not tick it if you forward the port on your
  router, or play only at home**: then anyone could forge that header.
- **Use it on a PC you share with care.** The control panel is protected from web pages, but
  not from other accounts on the same PC (they can open `http://127.0.0.1:7777` too). Run the
  app on a PC where you trust everyone who signs in to Windows or Linux.
- **Only this PC can open the control panel** (`127.0.0.1`), and only the panel's own page can
  press its buttons.
- The computer must stay on and awake while people play.
- Two apps cannot share a folder: opening the app a second time just shows the panel that is
  already open, and a copy started with another panel port is refused (the folder holds
  `data\app.lock` while an app uses it; delete it only if no app is open).
- The database is made as UTF-8, so any letter can be saved. If you made the database with an
  earlier build on a computer with another language, the app refuses to start it and says so;
  delete `data\postgres` while the game holds nothing worth keeping.
- If the app is started with "Run as administrator" the database still starts (on Windows the
  app starts it through Postgres's own `pg_ctl`, which drops the administrator rights).

## Making the zip (for the person who builds releases)

On any computer with Node 22.3 or later and pnpm, in the repository:

```
pnpm install
pnpm server-app:build                      # win-x64 and linux-x64
pnpm server-app:build -- --target win-x64  # one platform
```

It builds the game client and the editor, downloads Node from nodejs.org (checked against its
checksums), installs the production packages for each platform (the Windows packages come from
npm, so building for Windows works on Linux), makes the launcher with Node's single executable
feature, and writes `dist/server-app/<platform>/KichiCreator Server/` and
`dist/server-app/kichicreator-server-<platform>.zip`, with `SHA256SUMS.txt` beside the zips.
`-- --version <name>` writes the release name into `app/release.json`, which is how the app
knows its own version (a build with no name says `dev`). Nothing comes from GitHub.

### Releasing a version

The workflow **KichiCreator Server build** (`.github/workflows/server-app-release.yml`) does it:
**Actions**, **KichiCreator Server build**, **Run workflow**, with a name such as
`server-2026.11.07` (or push a tag named `server-v...`). It builds the Linux zip (no Windows zip
from server-2026.11.13: the server runs on the VPS), writes `SHA256SUMS.txt` (the SHA-256 of the
zip) and short release notes (the commits since the last release, and how to update), and makes a
GitHub Release with the zip, the checksum file and `install.sh` on this repository.

A run that failed part way can be run again under the same name: a release already there gets
the new run's files and notes, a draft left in the public repository is removed first, and a public
repository with no commit yet gets a README so a release can be tagged in it (server-2026.11.13
first met "Repository is empty" there). New code needs a new name: an app that already has a name
does not fetch it again.

**The public releases-only repository.** Customers' apps read the releases of
`maplelite/kichicreator-releases` by default. To set it up (once, by the owner):

1. On GitHub make a new **public** repository with that name (or another; then change
   `RELEASES_REPO` at the top of the workflow file and the default in
   `packages/server-app/src/settings.ts` to match). Tick "Add a README": it needs one commit so
   releases can be made in it. Put nothing else in it: it holds only the built zips.
2. Make a token that may create releases in that one repository (a fine-grained token with
   "Contents: read and write" on it only).
3. In **this** repository: Settings, **Environments**, New environment, named exactly
   `releases`. Turn on **Required reviewers** and add yourself, and under "Deployment branches
   and tags" allow only the `main` branch and the tag pattern `server-*`. Then add the token to
   that environment (not to the repository) as the secret `RELEASES_TOKEN`. Never put it in a
   file. Also add a tag ruleset (Settings, Rules) so that only you can create tags named
   `server-*`.

Why so careful: the Update button installs whatever the release source holds on the owner's PC,
and the app's checksum cannot tell a good release from a bad one made by someone who can write
to the source. The workflow therefore builds with read-only rights and no secret, and a second
step publishes only after you approve it in GitHub (the token is only handed to that step).
**Until signed releases exist (H5f in the plan), the release source must be a repository only
you can make releases in. Never point the app at this repository while other people have write
access to it.**

Until the secret exists the workflow still works: it says so in its log and the release is only
on this repository (so only an app with a token for this private repository can update from it).

How a backup works, and why it is not `pg_dump`: the npm packages that carry Postgres have no
`pg_dump` or `pg_restore`, so the app saves the database itself over a normal connection (one
consistent snapshot: tables, sequences, constraints, indexes and every row, compressed in one file) and
restores it in one transaction. It refuses, with a message, a database that has things it
cannot carry (views, functions, triggers, other schemas); the game has none today.

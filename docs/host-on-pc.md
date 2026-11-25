# Host the game on your own computer

> **Not for running games.** Every game is hosted on the hub, and no game runs outside it (owner, 14 November:
> "No games are run outaide of hub"). This page is kept for building and testing the engine only.

A stopgap until the Railway link (docs/deploy.md): your computer runs the game, and a free
Cloudflare tunnel gives it a public HTTPS link that investors can open in a PC browser. No
router setup and no account are needed.

While people play, the computer must stay on, awake and online. If it sleeps or restarts,
the game stops until you start it again, and the link changes (see "A link that stays the
same" below).

## What you need

- Windows 10 or 11, or a Mac, with about 8 GB of memory.
- Docker Desktop (docker.com, Download Docker Desktop). Install it, start it, and wait until
  it says it is running. On Windows it may ask to turn on WSL 2: say yes and restart.
- This repository on your computer: on GitHub open `maplelite/mmorpgmaker`, switch the branch
  to `claude/new-session-wqq51f`, click **Code**, then **Download ZIP**, and unzip it. (With
  git: `git clone -b claude/new-session-wqq51f https://github.com/maplelite/mmorpgmaker`.)

## Start it

1. Open a terminal in the unzipped folder (Windows: open the folder, type `cmd` in the
   address bar and press Enter; Mac: right-click the folder, **New Terminal at Folder**).
2. Make a secret key once. Run:

   ```
   docker run --rm node:22-slim node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

   Make a file named `.env` in the folder with one line, `SECRETS_KEY=` followed by the key
   it printed. Keep it there and never share it: not in a chat, not in an email. (Optional: a
   second line `STAFF_EMAIL=you@example.com` makes the account with that email an editor
   admin, as in docs/deploy.md. While no mail is set up the game does not ask for a
   confirmed email, so whoever signs up first with that address gets admin: sign up with it
   yourself before you share the game's address.)

3. Run:

   ```
   docker compose -f docker-compose.pc.yml up --build
   ```

   The first time takes 5 to 10 minutes (it builds the game). On an empty database the game
   builds the game by itself (`GAME_WORLD=opening`, set in docker-compose.pc.yml): the opening,
   levels 1 to 40. It is built block by block; a new character starts as a Beginner in
   Tidewick. The demo world (Brightwater, Green Meadow and the Old Ruins) is off.

4. Look for a line from `tunnel` with `https://` and `trycloudflare.com`. That is the link:
   open it, sign up, make a character and play. Send that link to the investors. The editor is
   the same link plus `/editor/`.

5. Tell the game its link, so the links it makes point there (the editor's **Play from here**
   and its invite link, and links in mails): open a second terminal in the same folder, add a
   line `PUBLIC_URL=` followed by the link (for example
   `PUBLIC_URL=https://some-words.trycloudflare.com`) to the `.env` file, and run:

   ```
   docker compose -f docker-compose.pc.yml up -d game
   ```

   Only the game restarts (a few seconds); the tunnel and its link stay. Without this step
   those links point to `http://localhost:8080`, which opens only on this computer. Playing
   from the link works either way. Each time the tunnel starts again it has a new link: change
   the line in `.env` and run that command again.

To stop, press Ctrl+C in that terminal. To start again later, run the same command; the
world and the accounts are kept. To start over with a fresh world, see "Start over" below.

On your own computer you can also open `http://localhost:8080/`.

## Become the admin (the editor)

1. Put `STAFF_EMAIL=` and your email in `.env` (see "Start it") and start the game.
2. Sign up in the game with exactly that email, and confirm it with the link from the log:
   `docker compose -f docker-compose.pc.yml logs game | findstr "Confirm your email"` (Mac:
   `grep` in place of `findstr`).
3. Open the editor (`/editor/`) and log in with that email and password. On your own computer
   no authenticator code is asked (`TWO_STEP=off` in docker-compose.pc.yml; owner, 6 November).
   Put `TWO_STEP=on` in `.env` to ask for the code again, for example when strangers can reach
   the editor through the public link: with it off, your password alone opens the editor.

If the editor still says "no editor role", give the role from a second terminal in the same
folder while the game runs (your email in both lines; keep the quotes and backslashes):

```
docker compose -f docker-compose.pc.yml exec game node --import tsx tools/console/cli.ts accounts.role "{\"email\":\"you@example.com\",\"role\":\"admin\"}"
docker compose -f docker-compose.pc.yml exec game node --import tsx tools/console/cli.ts accounts.verify "{\"email\":\"you@example.com\"}"
```

## Install the game and the editor on a phone

With the tunnel's `https://` link (not the home-network `http://` address), a phone can install
the game as an app: on **Android**, open the link and press **Install the game** on the login
screen; on an **iPhone or iPad**, open it in **Safari**, tap **Share**, then **Add to Home
Screen** (the login screen shows these steps once). The game then opens full screen and sideways
from its icon. The editor installs the same way from `/editor/` (**Install the editor** in its
top bar). The name, icon and colours are set in the editor under **Settings**, **editor**,
**Phone app**. docs/server-app.md has the details.

## Update to the newest build

The game on your computer does not update by itself: it runs the code you downloaded. While
the game is being built, new parts land several times a day. To get them:

1. Stop the game: press Ctrl+C in its window (or close the window).
2. In GitHub Desktop: **Fetch origin**, then **Pull**. (With git: `git pull`.)
3. Double-click `update-pc.bat` in the game's folder (Mac: run `./update-pc.sh` in Terminal).
   It builds the new code, which takes a few minutes, and starts the game.

An update keeps your accounts, your characters and every change you made in the editor.
New maps and content arrive on their own when the game starts: each new part of the game is
written once, as it comes, and published. What you already have is never overwritten, and
settings you changed (such as the EXP rate) stay. The tunnel's link changes each time it
starts.

## Start over

Only when you want a fresh world: double-click `reset-pc.bat` (Mac: `./reset-pc.sh`). It
prints a warning first, then deletes every account, every character and every editor change,
and builds a new game. Do not use it to update. After it, sign up and become the admin again.

## A link that stays the same

The quick tunnel's link changes every time it starts. For a fixed link, use Railway
(docs/deploy.md), or a free Cloudflare account with a domain of your own and a named tunnel
(Cloudflare Zero Trust, Networks, Tunnels).

## The website at the front, the game at /play

If you have your own address (for example `https://play.pocketms.com`), you can show the website there and keep the
game one click away: in the control panel's Settings tick **Website at the front of this address**, save and
restart. The address then opens the website; **the game is at `https://play.pocketms.com/play`** (old `/client` links go there), and emailed
links, the phone app and the editor's Play from here use that address. An account made on the website is the same
account in the game. Keep the **Public address** setting as `https://play.pocketms.com`. Untick it to play at the
address itself again. More in docs/server-app.md.

## Good to know

- Speed depends on your home upload speed and how far the players are from you; a few
  players at once is fine on a normal home connection.
- Only the game's port goes through the tunnel; nothing else on your computer is reachable.
- Confirmation mails are not sent (no mail server): players can play without confirming,
  as on the demo.

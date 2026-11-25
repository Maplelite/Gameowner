# Deploy on Railway

This puts the game online with one HTTPS link: players open it and play in a PC browser,
staff open `/editor/` on the same link. One Docker image holds the game server, the game
client and the editor. Railway builds it from this repository and deploys again on every
push.

At each start the server updates the database. On an empty database it also builds a new
game from the modules' starter content and the opening (the real game, levels 1 to 40, built
block by block: the Beginner, the five stats, weapons, the EXP table and what each later
block adds; the image sets `GAME_WORLD=opening` and `DEMO_WORLD=0`), so the first player
has a world to play in. Content you publish later is never overwritten. To start with the
old investor demo instead, set `GAME_WORLD` to `demo`; to start a game of your own with the
starter field alone, set `GAME_WORLD` to an empty value and `DEMO_WORLD` to `0` in Railway's
variables before the first start (or with a reset).

No Railway account yet? [host-on-pc.md](host-on-pc.md) runs the same game on your own computer with a free HTTPS link for a while.

## What you need

- A Railway account (railway.com, Hobby plan), signed in with GitHub, with access to
  `maplelite/mmorpgmaker`.
- An authenticator app on your phone (Google Authenticator, Microsoft Authenticator,
  1Password or similar) for the editor.
- A secret key. On your computer run:

  ```
  openssl rand -base64 32
  ```

  Keep the line it prints. It goes only into Railway's variables: never into the
  repository, a chat or an email. (No openssl? Run
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.)

## 1. Make the project

1. On railway.com click **New Project**, then **Deploy from GitHub repo**.
2. Pick `maplelite/mmorpgmaker`. If it is not listed, click **Configure GitHub App** and
   allow that repository.
3. Railway makes a service for the game and starts a first build. That first deploy fails
   until the next steps are done. This is expected.
4. Click the game service, then **Settings**. Under **Source**, check that **Branch
   connected to production** is `claude/new-session-wqq51f`.

## 2. Add the database

1. In the project, click **+ Create** (some screens say **+ New**), then **Database**, then
   **Add PostgreSQL**.
2. Wait until the Postgres box shows it is running.

## 3. Set the variables

Click the game service, then **Variables**. Add each of these with **+ New Variable**:

| Name           | Value                                                        |
| -------------- | ------------------------------------------------------------ |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (Railway offers it as you type) |
| `SECRETS_KEY`  | the line from `openssl rand -base64 32`                      |
| `STAFF_EMAIL`  | your own email: this account gets the editor                 |

Do not set `PORT`: Railway sets it. Railway then shows the changes at the top of the
project: click **Deploy**.

## 4. Get the link

1. Game service, **Settings**, **Networking**, **Generate Domain**. If Railway asks for a
   port, give the one in the deploy log's `server started` line (`"port":8080` or
   similar).
2. Open **Deployments** and click **Redeploy** on the latest one (in its **⋮** menu), so the
   server knows its new address for the links in mails.
3. Wait until the deployment shows **Active**. Railway checks `/healthz` before it sends
   anyone to a new deployment.
4. Open the link, for example `https://mmorpgmaker-production.up.railway.app`. The game is
   at the link, the editor at the link plus `/editor/`.

## 5. Make the first staff account

1. Open the game link and click **New here? Create an account**. Sign up with the email you
   put in `STAFF_EMAIL`. You can play at once.
2. Right after you sign up, the log says `STAFF_EMAIL has the admin role`.
3. Confirm your email, if the server asks for it. While no mail is set up (the default),
   it does not ask: your account opens the editor at once, with no link. **The risk:**
   whoever signs up first with the `STAFF_EMAIL` address gets the admin role, so sign up
   with it before you share the game's address. Set mail up later and confirmation turns
   back on by itself (Settings, accounts, "Email confirmation": auto, always or off). When it
   is asked for and mail is not set up, mails are written to the log.
   In Railway open the game service, **Deployments**, the active deployment, **View logs**,
   and search for `Confirm your email`. Copy the link in that line
   (`https://…/account/verify?token=…`) into your browser.
4. Open the editor (`/editor/`) and log in. It says that Admin is waiting for an
   authenticator code; click **Set up two-step sign-in** there. Add the key it shows to your authenticator app, type the **Code from
   the app**, and click **Turn on**.
5. Click **Log out**, then log in again with your email, password and the **Authenticator
   code**. Every editor tab now works.

If sign-up says your email is already used, someone else signed up with it first. Do not
open the confirmation link for that account, and do not reset its password: whoever made
it knows the password and could add their own authenticator, and then the editor would be
theirs. While mail is not set up (log mode), that account already has the admin role, as
the server asks for no confirmation: whoever holds it holds your editor. Reset the demo
(below) at once, then sign up with your email as soon as the new deployment is **Active**,
and do not share the address before you have. With mail set up (smtp) the stranger's account
gets nothing: staff roles count only for a confirmed email, and the link goes to your
mailbox.

## Every push deploys

Each push to `claude/new-session-wqq51f` builds a new image and deploys it. The old
deployment keeps running until the new one passes its health check. Then the old one is
told to stop: it saves every player and closes (it has 30 seconds). Players see "The
server is restarting" and join again in a moment.

## Reset the demo

This deletes everything: players, characters and all editor work.

1. Game service, **Variables**, add `RESET_DATABASE` with any new word, for example today's
   date `2026-11-06`.
2. Click **Deploy**.

The new deployment first asks the running one to stop: it saves its players and closes, so
nothing from the old game ends up in the new one. Then it empties the database, remembers
the word and builds a new game. Players see "The server is restarting" for a moment longer
than on a normal deploy. Restarts and later deploys with the same word change nothing. To
reset again, change the word. After a reset, sign up again with your `STAFF_EMAIL` and
confirm it (step 5).

## The variables

| Name              | Set by                | What it does                                                                             |
| ----------------- | --------------------- | ---------------------------------------------------------------------------------------- |
| `DATABASE_URL`    | you                   | The Postgres database                                                                    |
| `SECRETS_KEY`     | you                   | Encrypts the secrets typed into the editor's settings (mail password, sign-in providers) |
| `PORT`            | Railway               | The port the server listens on                                                           |
| `STAFF_EMAIL`     | you, optional         | This account gets the admin role as soon as it signs in                                  |
| `RESET_DATABASE`  | you, optional         | A new word empties the database once, after the running server stopped                   |
| `PUBLIC_URL`      | Railway's domain      | The game's address in mails; set it if you use your own domain                           |
| `SERVER_ROLE`     | the image: live       | `test` shows a test banner in the game and the editor                                    |
| `SECOND_PASSWORD` | the image: optional   | `required` makes every player set a second password before playing                       |
| `TRUST_PROXY`     | the image: 1          | Railway's proxy is in front, so the real player address is used for limits               |
| `SEED_EMPTY`      | the image: 1          | An empty database gets the starter game                                                  |
| `GAME_WORLD`      | the image: opening    | The starter game: `opening` (the real game), `demo` (the investor demo), empty for none  |
| `DEMO_WORLD`      | the image: 0          | `1` also turns the demo world on when `GAME_WORLD` is empty (kept for older setups)      |
| `NODE_ENV`        | the image: production | Staff need the authenticator code; sign-in cookies only over HTTPS                       |

Anything the image sets can be changed in Railway's variables. The rest of the settings are
in the editor's **Settings** tab, for example real mail (SMTP) and the game's name.

## When something goes wrong

- **The deployment never gets Active.** Open its logs. A line with `boot failed` says why;
  most often `DATABASE_URL` is missing or mistyped, or `SECRETS_KEY` is not the whole line
  from `openssl rand -base64 32`. After a reset, `did not stop` means the old deployment
  was still running after two minutes: remove it (its **⋮** menu, **Remove**) and deploy
  again.
- **You are signed out after each page.** Open the game through the `https://` link
  Railway gave. Sign-in cookies are only kept over HTTPS (or on your own computer).
- **Mails never arrive.** They are in the log until mail is set up in the editor's
  **Settings** tab (server group, mail).
- **Two copies of the game.** Keep one replica (the repository's `railway.json` says 1):
  players on two copies would not see each other.

## Run the image yourself

With Docker and a Postgres database:

```
docker build -t mmorpgmaker .
docker run -p 3000:3000 -e DATABASE_URL=postgres://… -e SECRETS_KEY=… -e PORT=3000 mmorpgmaker
```

Open `http://localhost:3000/`. Over plain HTTP only `localhost` keeps you signed in.
`IMAGE_TEST=1 pnpm vitest run tests/e2e/deploy.test.ts` builds the image, starts it with
those three variables against the test database and plays it in a browser.

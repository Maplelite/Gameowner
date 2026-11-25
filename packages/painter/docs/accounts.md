# One account for everything: the Kichi Account

**Owner, 11 November:** "all signing up is for same account that connects throughout apps", and
later the same day: sign-up for each game is "a page thats sign up for your Kichi Account to
play 'the game name' with their logo and ours … for all registering within all games (other
than Studio+)". Studio+ "does not include hosting, it is access to the full suite and hosting
your own with their own copies of website also hosted by them. Their accounts are not connected
to ours."

A person signs up once and uses that one account everywhere. There is no separate account for
the console, a game, a game's website, the app or Painter. Being a maker, a team member or a
player is something the account *does*, not a different account.

This page is the rule and how each app follows it. It is written for the admin who builds the
hub API (`packages/hub` in mmorpgmaker) and for anyone changing the pages in `hub/`.

## What the account is used for

| Where | What the account does there | How it signs in |
| --- | --- | --- |
| **The hub website** (`hub/index.html`) | Play and find games, rate them, keep favourites, the player's own profile page | The hub's own sign-in; the hub's cookie |
| **The developer console** (`#/app`) | Make games, run their servers, the team, the plan, machines, licences, downloads, the Website tab | The same sign-in; two-step required (below) |
| **A game's website** (`hub/game.html`, at `<slug>.kichi.games` or the game's own domain) | Sign in to write in the wiki (if the makers allow it), see "Edit this website" when on the game's team | "Sign in" goes to the hub and comes back (below) |
| **A game** (the game's web client and apps) | Play, with the same account on every hosted game | "Sign in with KichiCreator": the hub as an OpenID Connect provider (mmorpgmaker `docs/design/hub.md` 6.1) |
| **The game's editor** | Edit the game, with the roles the person has on that game's team | The same provider; publish and game-master roles need two-step (hub.md 6.1, 6.2) |
| **The KichiCreator app** (one download for every plan) | Control servers, the editor, Painter; the server inside it for Studio+ | The system browser with PKCE and a loopback address (hub.md 6.2) |
| **Painter** | Drawing needs no account, and works offline, as today. Signing in (later) adds what needs one, such as art shared with the person's games and team | The same as the app |
| **The launcher** (later) | Lists and opens hosted games; signs in to each without typing | The same as the app (hub.md 6.3) |

## A game's sign-up page

Every game hosted by us registers its players through one page: **"Sign up for your Kichi
Account to play *the game*"**, with the game's logo beside ours, in the game's colours and on its
ground tiles (`hub/src/pages/join.js`, at `#/join/<slug>`). It has **New here** (name, e-mail,
password, year of birth, the terms) and **I have an account**. Afterwards the player goes back
to where they came from: the game, or its website.

- A player who is signed in already sees "Signed in as …" and goes straight on.
- The game's website's **Sign in** and **Make an account**, and its wiki's sign-in, open this
  page. The hub's game page links to it ("Play with your Kichi Account. Make one").
- On the real hub, this page is also the sign-in screen the game itself shows (the OpenID
  Connect authorize step, hub.md 6.1), so registering in the game is the same page.
- **Studio+ games** have no such page: it says "*the game* has its own accounts" and links
  to the game's own address.

## Studio+ is not connected

Studio+ is the whole suite for running everything yourself, not hosting with us:
- The game runs on the maker's own machines, with the server in the app switched on.
- Its website is the maker's own copy, served by that server, with its admin suite.
- Its players use the game's own accounts. They are **not** Kichi Accounts, and the hub does
  not sign them in.
- The maker's own Kichi Account still buys the plan, holds the licences, and opens the console
  and the tools.

In these pages:
- The Studio+ plan card says so.
- The console's New game sends a Studio+ maker to the app instead of building a hosted game.
- A move to Studio+ is refused while a game runs on our servers.

## The rules

1. **One sign-up.** The sign-up page makes the one account: name, e-mail, password, the year
   of birth (13 and over; hub-plans.md 7) and agreeing to the terms. The pages say so on the
   sign-in and sign-up forms ("One account for everything…").
2. **Where it starts, it returns.** A sign-in or sign-up started on a game's website goes back
   to that page afterwards, signed in. A person who signs up from the hub to make a game goes on
   to the console's setup instead.
3. **Two-step is optional for everyone** (owner, 11 November: "make 2 step optional for all").
   - Anyone can turn it on, from My page or the console's Account page. It starts off, and no
     plan or role requires it.
   - With two-step on, risky actions (restore, downloads, team changes, cancelling) take a fresh
     code. Without it, they take the password, sent as `X-Confirm-Password` instead of
     `X-Two-Step-Code`.
   - This differs from the hub design (hub.md 5.3, 6.1), which required two-step for the
     console and for the editor's publish and game-master roles. The admin should drop those
     requirements, or ask the owner about any that should stay.
4. **Teams are memberships, not accounts.** Inviting someone to a team adds a role to *their*
   account. Removing them takes the role away; their account stays (hub.md 6.1 revocation).
5. **Privacy between games.** Each game gets a different id for the same person (pairwise
   subjects), and the e-mail only if the person agrees at that game's first sign-in. Games cannot
   match a player across games (hub.md 6.3). The hub's own pages (ratings, favourites,
   the profile) show only what the person turned on (`hub/src/profile.js`).
6. **One place to leave.** Deleting the account at the hub deletes it everywhere the hub
   controls, and tells every game that holds its pairwise id (hub.md 6.3). Export is at the hub.
7. **Staff are separate.** The hub's own staff (support, operations) use separate staff
   accounts with passkeys on the staff console (hub.md 5.3). That is the one exception, and it is
   for security, not for players or makers.

## Signing in on a game's own domain

A game's website can be on a domain the makers own, such as `play.my-game.com`. A page
there cannot read the hub's cookie, so signing in hands the session over:

1. The website's **Sign in** sends the person to the hub: `/sign-in?return=<this page>`.
2. They sign in at the hub, or are signed in already.
3. The hub page calls `POST /api/sign-in/return { return }`. The hub checks the address is a
   domain of a hosted game. It answers with the address plus `?signin=<code>`: a one-time code,
   good for 60 seconds, used once.
4. Back on the game's domain, the website calls `POST /api/sites/current/sign-in { code }`. The
   hub (which serves that domain) sets that domain's session cookie, **for the same account**.
5. The website removes `?signin=` from the address bar.

The return address is never trusted from the page alone. The hub only sends people back to
domains of hosted games, so a link cannot send someone's session elsewhere. Pages on the
same site share the session.

## In these pages today

- `hub/src/pages/site.js`: the sign-in and sign-up forms say one account is for everything.
  They honour `?return=` (checked by `returnUrl`), and
  pass it from one form to the other.
- `hub/src/gamesite/main.js`: every game's website has an account button in its header ("Sign
  in", or the person's name linking to their page on the hub). It trades `?signin=` codes, and
  sends "Sign in" and "Make an account" from the wiki back to the same page afterwards.
- `hub/src/api/contract.js`: `returnUrl` and `siteSignIn`, with the rest of the requests
  (`hub/README.md`).
- Tests: the unit tests check the return rule. The browser tests sign in from a game's website
  and land back on it, signed in, with the name in the header.

## For the admin to decide

The hub design (hub.md 6.3, 7 November) kept each game's own player accounts ("Nothing about
players moves to the hub"), with the hub as an *optional* provider for players. The owner's rule
of 11 November makes the hub account *the* account. What that changes, to review:

- **Hosted games:** turn the `kichicreator` provider on for players by default (not only for
  staff and the launcher), and make it the first button on the game's sign-in.
- **The game's own accounts** (e-mail and password, Google, Discord in modules/accounts): keep
  them for builds that do not use the hub (the engine run from the repository, a game not
  hosted by the hub)? On hosted games, hide them, or keep them as "Other ways to sign in" for
  players who already have one?
- **Players who already have a game account** before the hub: link it to their hub account at
  their first hub sign-in (by e-mail, with a confirmation mail).
- **Self-hosted (Studio+) games:** decided (owner, 11 November). Their player accounts are not
  connected to ours, so the `kichicreator` provider is not for their players. Makers and their
  team still sign in to the editor with their Kichi Accounts (hub.md 6.2), unless the owner
  says otherwise.
- **The approved plan table** (hub-plans.md 3.1) gives Studio+ hosting numbers (250 GB,
  10 domains, test servers). With Studio+ not hosted, those do not apply. The cards no longer
  show them, and the numbers are left in `src/pricing.js` until the owner updates hub-plans.md.

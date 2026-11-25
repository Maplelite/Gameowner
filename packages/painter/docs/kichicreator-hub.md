# The KichiCreator hub: what it consists of

A summary of "the hub" as the `mmorpgmaker` repository describes and builds it, read on
11 November 2026 at its latest commit (`000ff15d`, branch `claude/new-session-wqq51f`). Nothing
in `mmorpgmaker` was changed. The sources are listed at the end; where this summary and those
files differ, the files are right.

## In one paragraph

The hub is KichiCreator's own website and service for people who make games with the engine.
On it they sign up, pick a plan (hosting included), create a game in a few clicks, and run it
from a game panel: start, stop, restart, announcements, live logs, players online, backups,
domains, updates and their team. It signs editors in to their games, gives out licences for
running a game on your own machine (Studio+ only), and will handle payments, gifts, a games
list, game websites, Lumens (a currency for games' cash shops) and payouts to game makers. Games
keep running when the hub is down; only new work that needs the hub waits.

## The parts

| Part | Where it runs | What it is |
| --- | --- | --- |
| **hub-web** | the hub machine | The website (pages, sign-up, prices, docs) and the **game panel**. One React and Vite app. |
| **Staff console** | the hub machine, its own origin, reachable only over the VPN | Separate staff accounts (passkeys only) for support, ops, billing, security and admin work. |
| **Hub API** | the hub machine | People, customers, plans and billing, machines, installs, licences, domains, the audit log, the sign-in provider (OpenID Connect), the release catalogue, and the **agent gateway** (the WebSocket every machine connects to). |
| **Hub database** | the hub machine | One Postgres 16. |
| **Signer** | the hub machine, its own process | Holds the online keys (in a KMS or HSM) and signs commands, licences and ID tokens only within its own rules, with its own chained log. The API never holds a private key. |
| **Object storage** | another company | Backups of games and of the hub, release files, exports. |
| **Root key** | offline, split 2 of 3 | Certifies the online keys, the revocation list and the release floor. |
| **Host agent** | every game machine | One per machine (ours or a customer's). Creates, starts, stops, updates and backs up the installs, and is the only thing on the machine that talks to the hub. |
| **Installs** | game machines | One game server each, with its own database, data folder, port and domains; a game has a live install and may have a test install. |
| **Caddy** | each game machine | HTTPS for every domain on the machine, one route per domain. |
| **Editor and player client** | served by each install | `/editor/` and `/`, as today; the editor signs in through the hub. |
| **Launcher** | web, Android and PC | Lists hosted games and opens them, with one hub sign-in for players. Built after the hub. |

Built with the repository's own stack: Node 22, TypeScript, Fastify 5, Postgres 16, zod, React 18
and Vite, in the same pnpm monorepo. It is its own app, not a game install.

## How the hub talks to machines

- **The link.** The agent opens `wss://agents.<hub domain>/v1` and keeps it open. Nothing on
  the machine listens for the hub, so a home computer behind a router works and no port is opened.
- **Who a machine is.** On enrolment the machine makes its own Ed25519 key, and the hub pins it
  using a one-time code (`KC-XXXX-…`, valid 30 minutes) made in the panel. Two live copies of one
  key freeze the machine.
- **Commands.** These come from a closed list:
  - the groups are machine, install, backups, game, domains and licence;
  - each command is signed for one machine and expires in 2 minutes;
  - a command is never replayed and never runs late.
- **What the hub cannot do.** There is no shell, no file copy and no "run this image". A broken
  hub could stop or restart games, but it could not run code on a machine or send a game's data
  anywhere but our storage. On a customer's machine, the owner chooses which command groups the
  hub may send.
- **Reports from the agent:**
  - a hello when it connects;
  - a heartbeat every 30 seconds: state, players online, tick health, CPU, memory, disk and backups;
  - events: crashes, quota warnings, update results, licences ending;
  - hourly usage;
  - logs, only on request.
- **If the hub is down:**
  - Keeps working: games keep running, saving and backing up, and players play.
  - Waits for the hub: new installs, updates, licence renewals and editor sign-ins.

## Licences (running a game on your own machine)

- A licence is a short signed JSON document for one install. It is bound to:
  - the install's id;
  - its database's Postgres identifier;
  - the machine.

  It carries the plan's features and limits (for example players online).
- It lasts **14 days** and renews **daily** while online, so a machine can be offline about 13
  days. Each renewal presents the last licence's nonce, so a copied install is caught.
- **Where it is checked:**
  - by the agent, before it starts the game;
  - by the game server, at start and every hour;
  - by the editor, before a session and each publish;
  - by the hub, before any of its services.
- **When a licence lapses**, the game goes into **lapsed mode**:
  - Stops: new logins to play, and the editor.
  - Keeps working: the local panel, backups, restore, export, and players' own data rights.
    Nothing is deleted or held hostage.
- **Hosted games carry licences too**, so the engine has one path. Theirs do not lapse by date,
  only when the hub revokes them.
- Builds from the repository (the owner's own server app) need no licence. Builds that customers
  download do.

## Hosting games on our machines

- **Isolation.** Each install is three containers: the game, its own Postgres, and a backup
  sidecar.
  - Each install has its own networks and limits: CPU, memory, processes, disk space by quota.
  - It can reach the internet on 443, 465 and 587 only, runs on a read-only filesystem with no
    capabilities, and customers get no shell.
- **One Postgres per game**, so a game can be restored to a point in time, kept within its own
  limits, and moved as one.
- **Backups.** Continuous WAL plus a nightly base backup, encrypted, sent off the machine, kept
  30 days under object lock, and restore-tested weekly.
- **Domains.** Every game gets `<name>.<games domain>`, and custom domains are proven with a
  CNAME and a TXT record. Caddy gets the certificates.
- **Updates.** Signed releases, game by game, with an instant rollback point and automatic
  rollback if health checks fail. Agents update in waves.
- **Moves.** A game can be moved between machines from the console.

## People, roles and security

- **Customer roles:** owner, admin, developer, editor, viewer and billing.
  - The People screen gives each member editor and GM roles per install.
  - Staff accounts are separate and can never be members of a customer.
- **Two-step sign-in** for every member: TOTP with recovery codes now, passkeys later. Dangerous
  actions ask for a fresh code (restore, delete, downloads, adding machines, changing members or
  domains).
- **Support access** to a game's editor needs a grant from the customer: one install, chosen
  roles, at most 72 hours, every use logged and shown to the customer.
- **Audit log.** Every sign-in, action, command, licence and key change goes in a hash-chained
  audit log, copied off-site within a minute and kept 2 years. The signer keeps its own
  separate log.
- **Secrets** are kept out of the repository, secret columns are encrypted (AES-256-GCM), and
  private keys stay in the KMS or HSM.

## Signing in to the editor (and players)

- **The hub is an OpenID Connect provider.** Each install is a client, and the engine gets a
  built-in `kichicreator` provider.
- **Staff on a hub-managed install:**
  - They sign in only through the hub; roles come from the ID token's `kc_roles`.
  - Publish and GM roles also need the hub's second factor.
  - Roles refresh every 15 minutes and drop if the hub cannot be reached; play goes on.
- **Self-hosted editors** use the same flow. The **editor app** signs in through the system
  browser.
- **Players** keep the game's own accounts. The hub is an optional extra provider for the
  launcher, with a different identifier for each game, so games cannot match players across games.

## Plans and prices (approved 8 November, version 3)

- **Every plan includes hosting.** Only **Studio+** may also run the game on your own machine.
- **6 months** at once is 10% off, and **a year** is 25% off.
- **Upgrades** apply at once; **downgrades** apply at the next billing date, after a check that
  the game fits.

| | Starter | Plus | Pro | Studio | Studio+ |
| --- | --- | --- | --- | --- | --- |
| Players online | 100 | 300 | 800 | Unlimited | Unlimited |
| Team members | 3 | 5 | 10 | 25 | 50 |
| Storage | 5 GB | 15 GB | 40 GB | 100 GB | 250 GB (none on your own machine) |
| Test servers | 1 | 1 | 2 | 3 | 5 |
| Custom domains | 1 | 2 | 3 | 5 | 10 |
| Price a month | $6 | $12 | $29 | $69 | $139 |

- **Plan builder.** Sliders for players, team, storage, test servers and domains, with a live
  price. The ready-made plans are 5 to 10% cheaper than the same plan built by hand.
- **Gifts.** Staff give any plan to any account until a date or forever. Staff make gift codes,
  and anyone can buy one (how a parent pays).
- **Zero coding.** Sign up, pay or redeem a code, name the game: it is built with a small starter
  world, and two buttons appear, **Open the editor** and **Play**. Studio+ downloads a server app
  that signs in with the hub account.
- **Ages.** Hub accounts are for 13 and over; buying needs an adult card holder. Marked for a
  lawyer.
- **Payments: Stripe.**
  - Stripe Checkout, the Customer Portal, proration and schedules, and signed webhooks.
  - Stripe Tax is on; the owner is the seller.
  - Before money is taken: an accountant's check, and the load test (B8.10) to confirm player
    numbers.
- **Machines.** Rented bare-metal servers (OVHcloud Rise, Virginia) are recommended. The hub runs
  on a small cloud server.

### Changes from 9 November, to fold into version 4

- **A small free plan**, which replaces "no free plan"; its limits are still to be proposed.
- **Lumens.**
  - Lumens are the hub's own currency for games' cash shops on every plan except Studio+.
  - Players buy Lumens from the hub, and game makers are paid out from them.
  - Studio+ uses its own payments and is the only plan that may build an Android app (APK) and
    connect Google.
- **Payouts to game makers:**
  - withdrawals from $100, on a schedule if the maker wants;
  - a waiting period against refunds and fraud, and an identity check before the first payout;
  - a profit share starting 50/50 and rising in the maker's favour;
  - the balance can be spent on Lumens or licences instead of paid out.

  The owner's 30-day expiry of balances is flagged for the lawyer.
- **Game websites** (H7x): every hosted game gets its own site, with an admin suite and an
  editor, the usual pages, and an optional wiki and rankings.
- **A shop of premade games** (H7z), for example an "Easy idle RPG beginner pack".

## Domains and the first production setup

- **Domains (8 November):**
  - the public website is **pocketms.com**;
  - the test game is **play.pocketms.com**;
  - the hub and game panel default to **hub.pocketms.com**.
- **Games domain.** A separate games domain (for example `kichi.games`, on the Public Suffix
  List) is planned. Until then games are named `<name>.pocketms.com`.
- **First production target.** The owner's VPS and domain, about 17 November. On it:
  - the hub;
  - an agent with the process runner;
  - the owner's test game;
  - the game panel, with automatic HTTPS.

## What exists today, and what is still a plan

The design has 35 blocks (H5 to H8), plus later additions (H7p, H7q, H7u, H7v, H7w, H7x, H7y,
H7z and the website blocks W1, W1a and W2).

**Built and merged** (in `packages/`):

| Block | Package | What it does now |
| --- | --- | --- |
| H5a | `packages/agent` | The host agent as a process runner: many installs on one machine, each with its own folder, Postgres, port, backups and (on Linux) its own user. No hub link yet. The server app is now this agent with one install and its local panel. |
| H7a0 | `packages/auth-kit` | The pure sign-in code moved out of modules/accounts: tokens, TOTP, password hashing, the lockout rule, the OpenID Connect client and the age check. |
| H8a | `packages/licence` | Licences, key certificates with purposes, revocation lists, the release floor, canonical JSON and every check. Test keys only. |
| H7s | `packages/signer` | The signer's rules for commands, licences, ID tokens and escrow, with its own log. Test keys only; no KMS yet. |

**Not built yet:**

- No hub app: `packages/hub`, `hub-web`, `hub-staff` and `hub-protocol` do not exist, so there
  is no website sign-up, panel or gateway yet.
- Not done: the game door's new calls (H5i), the agent's hub link and signed commands (H5b and
  H5c), the panel (H6a to H6d), and plans and Stripe (H7c and H7p).
- Also not done: containers and off-machine backups (H5d and H5e), provisioning (H7d), editor
  sign-in through the hub (H7e), updates and domains (H5f and H5g), licence activation and the
  engine's checks (H8b and H8c), and the staff console and passkeys (H7g).
- Not done either: the newer additions, the free plan, Lumens, payouts, game websites and the
  premade-game shop.

**Order:**

- **The first milestone** is the "VPS panel line", one block per wave:
  1. H7a0
  2. H5a
  3. H7a
  4. H7s
  5. H5i
  6. H7b
  7. H5b
  8. H5c
  9. H6a

  With it, the owner's own server app is controlled from the website. Planned for about
  14 to 15 November.
- **The hub's own safety comes next:** alerts (H7i), backups (H7h) and the passkey staff console
  (H7g).
- **Hosting customers and self-host licences come after those.** Until then, hub sign-up stays
  invite-only.

## Open questions for the owner

Each has a default, and work goes ahead on the default:

1. **The hosting company.** Hetzner Ashburn in the hub design; OVHcloud recommended in the plans.
2. **Backup storage.** Backblaze B2.
3. **Domain names.**
4. **Billing.** Now Stripe.
5. **Plans and limits.** Now the five plans above.
6. **Self-host offline rules.** 14-day licences.
7. **A hosted game after its plan ends.** Kept 30 days with export, then deleted.
8. **Who holds the root and release keys, and who is the second person.**
9. **Mail for the hub.** Postmark.
10. **Protection against attacks.** The hosting company's filtering, with Cloudflare proxy when
    attacked.
11. **Who is on call.** The owner at first.
12. **Accounts and a test machine for the builders.**
13. **The copyright (DMCA) agent.** The owner.

## What it means for KichiCreator Painter

Nothing here changes Painter. Points to keep in mind, for the admin's list
(`docs/kichicreator-integration.md`):

- **Sign-in.** Painter signs in with the editor's own cookie (request R1: serve Painter from the
  KichiCreator site). On a hub-managed install, editor sign-in goes through the hub. If Painter
  is served from the install's `/editor/` origin, as R1 suggests, it uses that session and needs
  no hub code of its own.
- **Role checks.** Painter writes drafts through the editor's API, so the hub's role checks (and
  a lapsed licence stopping the editor) apply to Painter automatically.
- **Premade games and game websites** (H7z, H7x) will need art. Painter's exports (tilesets,
  objects, item icons, character parts) are the way that art reaches a game.

## The pages, built here

`hub/` in this repository holds the website, game panel and server pages of this design (a games
hub front page with sections that fill themselves, game pages with ratings, My page, KichiCreator's
Create page, pricing with the plan builder and a proposed Free plan, games, downloads, sign-up with two-step, the first game in two
minutes, the game panel with its commands, team, plan, machines, licences, downloads,
activity, account), and each game's own website (H7x: `hub/game.html`, with the console's
Website tab as its admin suite: theme, sections, pages, news with imports and review, wiki,
rankings, newsletter, draft, preview and publish). The pages run only against our server, and the API
they need is written down in `packages/website/README.md`.

One account works across every app (owner, 11 November): see `docs/accounts.md`. The Kichi Game Hub and the Kichi Creator Hub: `docs/hubs.md`.

## Sources in `mmorpgmaker` (read only)

- `docs/design/hub.md`: the hub design, version 2, 7 November, with the 8 November additions.
- `docs/design/hub-plans.md`: plans, prices and licences, version 3, approved 8 November, with
  the 9 November changes for version 4.
- `docs/PLAN.md`: the hub blocks and their status, the build waves, and W1, W1a, W2 and H7x to
  H7z.
- `docs/admin-handover.md`: status notes and the owner's hub questions.
- `packages/agent`, `packages/signer`, `packages/licence`, `packages/auth-kit`,
  `packages/server-app`: their READMEs and code.

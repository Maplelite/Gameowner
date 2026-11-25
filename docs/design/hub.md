# The KichiCreator hub (H5 to H8)

**Accounts (owner, 11 November, 11:59 am PST: "You understand how exactly accounts work? You have your Kichi Account- that is used for Kichi Game Hub, Kichi Creator Hub, all games and apps. The same account. When playing a game made by any creator, you sign in with kichi account and use data specific to that game - data is not shared in between games. Game creators can alter their own games data for users within kichi account tables but only their own games data table for the account. Does that make sense?").** One **Kichi Account** (the sign-in: e-mail, password, two-step, profile) is used for the Kichi Game Hub, the Kichi Creator Hub, every hosted game and every app. Playing a game, the player signs in with it, and the game keeps **its own data** for that account (characters, items, progress, roles, bans) that no other game sees. A creator's tools (editor, GM and server tools) reach only their own game's data for its players, never the account itself or another game's data. A game gets the player's name and an id of its own, and the e-mail only if the player agrees (pixeleditor docs/accounts.md). Exception, confirmed by the owner ("Other than studio +"): a Studio+ game runs on the maker's own machines and its players use that game's own accounts. This replaces hub.md 6.3 ("the game's own accounts, as today"). Engine path: today one server with one game (play.pocketms.com) keeps the account and the game's data in one database, which is this rule with one game; for more games the Kichi Account is held once on our server and each game signs players in through it (the accounts module already takes sign-in providers, B3.1c) and keeps only its own data.

**Words (owner, 11 November, 8:55 am PST: "Our website will be hosted on our server with game website- the creator hubs access tools to their own specific games. The hub refers to 2 things ( the game hub) our front page and (creator hub) the mack end for creators to access server tools, editor and painter.").** "The hub" means two things, both on our server with the game websites: the **game hub**, our front page for players; and the **creator hub**, the back end where each creator reaches the server tools, the editor and Painter of their own games. Older text in this plan and in docs/design/hub.md that says "the hub" for a separate hub server means the server side behind these two.

[Design contents](design.md) · [PLAN.md](../PLAN.md), "After the engine and the test game"

Version 2, 7 November 2026, after a security review and an operations review (the few points
not taken as given are answered at the end). How the hub, the host agent, hosted games and
self-hosting fit together, and the blocks that build them. The engine's design (design.md, v1.4)
is unchanged except where a section says **engine change**.

What the owner asked:

- 31 October: a website and hub with accounts, subscription plans and billing, a dashboard per
  game, hosting one game per install on servers we rent, custom domains with automatic HTTPS, the
  full editor for each customer behind the hub sign-in ("has to sign in, cant be cracked"), a
  launcher app that opens every hosted game, exports for creators.
- 7 November: "We are building for production use. We will launch these servers on servers we
  rent and the user will have an access panel on their game panel via website/app."
- 7 November: "Not limited to rented server. Users can pay for the full suite and self host,
  still requiring login/authentication from us."
- 7 November: "We don't need billing or payments for quite awhile." So **H7c is built without a
  billing provider**: staff give, change and take away plans and licences by hand in the staff
  console, and the plan's state and cover come from that (the signer checks the same fields).
  The checkout, the customer portal, the provider's webhooks, `billing_events` and question 4
  wait until the owner asks for payments; everything else in this document works the same
  without them.
- 7 November: "That also means website. I am getting VPS and domain in 1.5 weeks" (about 17
  November). The first production setup goes on that one VPS and domain: the hub (H7a0, H7a,
  H7s, H7b), an agent with the process runner (H5a, H5i, H5b, H5c) and the owner's test game,
  with the panel (H6a) and automatic HTTPS. That chain is built and tested here first, with a
  deploy guide. The container runner (H5d) and off-machine backups (H5e) follow on rented game
  machines; the VPS can be the test machine of question 12 until then.

## Decisions at a glance

| Question                     | Decision                                                                                                                                     | Section  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| The hub's stack              | The repository's own: Node 22, TypeScript, Fastify, Postgres 16, zod, React and Vite. A separate app, not a game                             | 5.1      |
| How machines reach the hub   | The agent connects out over WebSocket and TLS; no port to open                                                                               | 2.1      |
| Who a machine is             | Its own Ed25519 key pair, made on the machine, pinned by the hub at enrolment with a one-time code; two live copies freeze it                | 2.2      |
| What the hub may ask         | A closed list of commands, each signed, for one machine, expiring in 2 minutes, never replayed; no shell; files go only to our storage       | 2.3      |
| What code a machine runs     | Only releases signed by the release key and not below the signed floor; the command key alone cannot run code on a machine                   | 2.3, 7.2 |
| What the signer signs        | Only what its own rules allow (licence lengths, hourly caps, second approvals), with its own log; it does not trust the API                  | 5.5      |
| Isolation on our machines    | Containers per install (game, database, backup sidecar) on their own networks, with cgroup limits and a disk quota; Caddy on the host        | 4.1      |
| Databases                    | One Postgres per game: restore to a time per game, limits per game, a game moves as one                                                      | 4.2      |
| Backups                      | WAL spooled on the machine and sent by a per-install sidecar with its own credential; nightly base; encrypted; 30 days, locked, hashed       | 4.4      |
| Domains                      | `<slug>.<games domain>` for every game; custom domains by CNAME and a TXT proof; certificates by Caddy per machine                           | 4.3      |
| Self-hosting                 | A licence that lasts 14 days, renewed daily while online, bound to install, database and machine, signed by a key the offline root certifies | 3        |
| Editor sign-in               | The hub is an OpenID Connect provider; staff roles on a hub-managed install come only from it and are refreshed every 15 minutes             | 6.1      |
| Player sign-in               | The game's own accounts, as today; the hub is one more optional provider, for the launcher                                                   | 6.3      |
| The server app (H1, H2)      | Becomes the agent's first form: the agent with one install and its local panel                                                               | 8.1      |
| Engine work that comes first | None, except H4 (releases) before updates (H5f); H5 to H8 run alongside engine blocks, and four blocks queue on the engine files they touch  | 8.3      |

## 1. Parts and where they run

### 1.1 The parts

- **The hub** (ours, on our own machines: one at first, two before paying customers, 7.1):
  - **hub-web**: the website (pages, sign-up, prices, docs) and the game panel (H6). One React
    and Vite app; the marketing pages are also built as static files served from a CDN.
  - **staff console**: a separate small app on its own origin, served by its own listener bound
    to the VPN interface, with its own cookie and separate staff accounts (5.3).
  - **hub API**: people, customers, plans and billing, machines, installs, licences, domains,
    the audit log, the sign-in provider for editors and the launcher (OpenID Connect), the
    release catalogue, and the agent gateway (the WebSocket every agent connects to, on an
    address of its own).
  - **hub database**: one Postgres 16.
  - **signer**: a small separate process that holds the online keys (commands, licences, the
    OpenID Connect keys) in a KMS or an HSM. It signs only within its own rules and keeps its own
    log (5.5). The API process never holds a private key.
  - **object storage** (at another company): games' backups, the hub's backups, release files,
    exports.
- **The root key** (ours, offline): an Ed25519 key that never touches a networked machine,
  split into shares, any two of three (question 8). It certifies the online keys (3.2).
- **A game machine**: a Linux server we rent, or a customer's own computer (Linux or Windows).
  It runs:
  - **the host agent** (H5): one per machine. It creates, starts, stops, updates and backs up
    the installs on the machine, and it is the only thing there that talks to the hub.
  - **installs**: one game server each (packages/core with its modules), with its own database,
    data folder, port and domains. A game has a live install and may have a test install
    (B4.8b), usually on the same machine.
  - **a reverse proxy** (Caddy) on 443, on our machines as a service of the machine itself: TLS
    for every domain on the machine, one route per domain to its install.
- **The editor**: served by each install at `/editor/` as today, in the customer's browser, or
  inside the editor app (H3). It signs in through the hub (6.1).
- **The player client**: served by each install at `/` as today, in a browser or in the game's
  own apps (B10.1, B11.1).
- **The launcher**: the website plus Android and PC apps, a thin shell around the web client
  (PLAN). It lists hosted games and opens them; players sign in once with a hub account (6.3).
  Built after H5 to H8.

### 1.2 The picture

```text
                 players (browser, game apps, launcher)
                          | HTTPS and WSS to a game's domain
                          v
+---------------- a game machine (ours, or a customer's) ----------------+
|  Caddy :443   certificates; one route per domain                        |
|     |                    |                                              |
|  install A            install B           a container or a process each |
|   game server          game server                                      |
|   + client + editor    + client + editor                                |
|     |                    |                                              |
|  Postgres A           Postgres B          one per install               |
|  backup sidecar A     backup sidecar B -- WAL, base (encrypted) --> object storage
|                                                                         |
|  host agent                                                             |
+------|------------------------------------------------------------------+
       | WSS, opened by the agent: reports up, signed commands down
       v
+------------------------------ the hub ---------------------------------+
|  hub-web: website, game panel       staff console (own origin, VPN)    |
|  hub API: people, customers, billing, machines, installs, licences,     |
|           domains, audit, OpenID Connect provider, agent gateway        |
|  hub Postgres          signer (online keys, its own rules and log)      |
+------^-------------------^----------------------^-----------------------+
       |                   |                      |
  customers' browsers   billing provider     editors and the launcher
  (the panel)           (webhooks)           sign in (OpenID Connect)

  offline: the root key (2 of 3 shares), which certifies the signer's keys and the release key
```

### 1.3 Who trusts what

- The hub knows a machine only by its pinned key, and believes what a machine reports only
  about itself.
- A machine trusts the hub only through signatures it checks against the root key built into
  the agent: commands signed by the command key, licences by the licence key, releases by the
  release key. Each check requires the key's certificate to name that purpose, and every signed
  payload starts with its type, so one key's signature is never taken for another's. TLS keeps
  the link private; it is not what makes a command real.
- A machine also limits the hub: it sends files only to our storage under its own installs'
  prefixes, runs no release below the signed floor, and, on a customer's machine, the owner
  chooses which commands the hub may send (2.3). The hub can never run arbitrary code there.
- The game's own data stays with the install. The hub sees counts and, on request, lists
  (players online, logs); it keeps none of the game's rows. For hosted games it holds a copy of
  the backup keys (4.4), which only the signer can open, only to one of our machines, for a move,
  a rebuild or a restore test; customers are told so and see each use. On a customer's machine
  that copy exists only if the customer turns it on.

## 2. Agent and hub

### 2.1 The link

- The agent opens `wss://agents.<hub domain>/v1` and keeps it open, TLS 1.3 with the hub's
  public certificate. Nothing on the machine listens for the hub, so a customer opens no port,
  and a machine behind a home router works.
- One link per machine. A ping every 20 seconds; the hub marks a machine offline after 90
  seconds without a heartbeat. The agent reconnects with backoff and jitter (1 second, doubling
  up to 5 minutes), as the game client does (B3.10b).
- **A second link with the same key.** When a new link passes the challenge while an old one is
  open, the hub pings the old one. No answer within 5 seconds: the old link is dead (a dropped
  Wi-Fi, a home router's NAT timeout), so it is closed and the new one kept, with no alert. Both
  answer: two live agents share one key, so the hub drops both and freezes the machine (2.2).
  Each gateway holds its links as a lease it renews every 10 seconds, so a dead gateway's links
  lapse at once.
- On connect the hub sends a challenge (32 random bytes and its time). The agent answers with
  its machine id and an Ed25519 signature over a fixed label, the challenge and the TLS
  session's exported keying material, so the answer is good on this connection only. The
  gateway ends TLS itself (no proxy in front that ends TLS), so both sides see the same
  material.
- Messages are JSON, checked with zod on both sides, 1 MB at most; logs stream in chunks.
  Files (exports, backups, releases) never travel on the link: they go to and from object
  storage through short-lived pre-signed addresses, and the agent takes an address only for its
  configured storage endpoint and bucket and its own installs' prefixes.
- The first message carries the protocol version. The hub speaks the current and the previous
  one, so agents can be updated after the hub.
- With two hub machines (7.1) an agent connects to either. Commands are rows in the hub's
  database; the gateway that holds a machine's link picks up its commands (`LISTEN` and
  `NOTIFY`, with a poll every 5 seconds behind it).

### 2.2 Enrolment

How a machine comes to belong to a customer, or to us:

1. In the panel (a member with the owner or admin role and a fresh two-step code) or in the
   staff console (the ops role), someone presses **Add a machine**. The hub makes a one-time
   enrolment code: 128 random bits shown once (`KC-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`), stored as a
   hash, single use, valid for 30 minutes, bound to the customer (or to us) and to the machine's
   kind (hosted or customer).
2. On the machine: `kichicreator-agent enrol <code>`, or the code typed into the server app's
   Settings under **Connect to KichiCreator**. Our own machines get the code in the hosting
   company's first-boot data.
3. The agent makes its key pairs on the machine: Ed25519 to sign, X25519 to receive sealed
   secrets. The private keys never leave it: a file only the agent's user can read on Linux
   (games run as other users, 8.1), protected with the user's DPAPI on Windows.
4. It sends the code, both public keys, a signature over the code with the new key, and the
   machine's facts (OS, CPU, memory, disk, agent version) to `POST /v1/enrol`.
5. The hub checks the code (its hash, unused, not expired; 5 tries per address per 10
   minutes), records the machine with its public keys (pinned: from now on only that key is
   that machine), marks the code used and answers with the machine id. For our own machines it
   also checks that the request came from the address the hosting company's API lists for the
   new server, and the signer adds the key to its own list of our machines (5.5).
6. The agent connects (2.1). The hub's public keys are built into the agent; the enrolment
   answer cannot change them.

Afterwards:

- **Key rotation**: over a link that is already up, the agent makes a new pair and sends the new
  public key signed with the old one. The hub accepts both for a day, then only the new one. It
  mails every owner and admin (ops, for our machines), and the panel can undo the rotation for
  24 hours. Yearly, and on request.
- **Frozen**: a machine with two live links on one key (2.1) gets no commands carrying secrets,
  no licence renewals and no pre-signed addresses until an owner or admin confirms it in the
  panel with a fresh code (ops for our machines), and is then enrolled again. A machine frozen
  in the last 7 days gets no move-in secrets.
- **Removal**: removing a machine in the panel revokes its key, and its next connect is
  refused. On a customer's machine the agent keeps running its installs locally; ours are
  wiped. The hub refuses a revoked key with `revoked`, which is not "unreachable": a hosted
  machine's agent that hears it stops and parks its installs and never archives again (the
  fence of 7.4).
- **A lost or stolen key**: revoke it and enrol again with a new code. Licences of the old
  machine's installs stop renewing (3.4).

### 2.3 Commands

The hub asks; the agent checks, does and answers. Every command is an envelope, signed with the
hub's command key (Ed25519, in the signer) over the type label `kc-command-1` followed by its
canonical JSON (RFC 8785):

```json
{
  "v": 1,
  "id": "cmd_7Q2...",
  "machine": "m_...",
  "install": "i_...",
  "cmd": "install.restart",
  "args": { "countdownSeconds": 60, "reason": "settings" },
  "actor": "person:p_...",
  "audit": "a_...",
  "issuedAt": "2026-11-07T14:00:00Z",
  "expiresAt": "2026-11-07T14:02:00Z",
  "keyId": "cmd-2026-11"
}
```

The agent runs a command only when:

- the signature checks with a command key whose certificate the root signed for the purpose
  `command` and that is not revoked. The agent carries the root's public key and the revocation
  list; lists are numbered, and the agent keeps the highest it has seen and ignores a lower one.
  The hub sends the key's certificate in its hello;
- `machine` is this machine and `install` is one of its installs, so a command for another
  machine cannot be replayed here;
- by the agent's clock, give or take 30 seconds, now is between `issuedAt` and `expiresAt`. The
  agent reports its clock on connect, and the hub alerts on a difference over 30 seconds;
- `id` was not seen before. Seen ids are kept in a file until their expiry has passed, so a
  restart of the agent opens no replay window;
- `cmd` is in the list below, `args` pass its schema, and, on a customer's machine, the owner's
  local policy allows it;
- every address in `args` is for the agent's own storage endpoint, bucket and that install's
  prefix; a release is not below the floor (7.2), and on a customer's machine a move to a lower
  version also needs a yes in the local panel.

Commands for one install run one at a time, in order (the server app's rule today). Answers:
`accepted`, then `progress` (a step and a percent, for long work), then `done` with a result or
`failed` with a reason. A refused command is answered `refused` with why, and logged on the
machine and at the hub. A command not delivered before it expires is never sent late; the panel
says "the machine did not answer".

Secrets in a command (a sign-in client secret, the keys of a game being moved) are sealed to
the machine's X25519 key inside `args`, so neither the hub's logs nor a broken TLS link show
them.

The commands, a closed list (a new one needs an agent release):

| Group   | Commands                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Machine | `machine.info`, `machine.update-agent` (to a signed agent release), `machine.rotate-key`, `machine.drain` (no new installs), `machine.forget`                                                                                                                                                                                                                                                                                                    |
| Install | `install.create`, `install.start`, `install.stop` (a countdown and a message), `install.restart`, `install.update` and `install.rollback` (to a signed release), `install.settings` (public address, player limit, the sign-in client's id and sealed secret), `install.limits`, `install.delete` (a last backup first; the data is kept for the plan's time unless the hub says purge), `install.export`, `install.move-out`, `install.move-in` |
| Backups | `backup.now`, `backup.list`, `backup.restore` (a backup or a time, fetched by version id and hash; the current state is saved first), `backup.verify` (a test restore)                                                                                                                                                                                                                                                                           |
| Game    | `game.announce`, `game.players`, `game.kick`, `game.sign-out` (a hub person's sessions on this install), `game.maintenance` (on or off; for an abuse suspension Caddy serves a notice page instead), `game.logs` (the last lines, or follow for up to 10 minutes)                                                                                                                                                                                |
| Domains | `domain.add`, `domain.remove`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Licence | `licence.deliver`, `licence.revoke` (3.4)                                                                                                                                                                                                                                                                                                                                                                                                        |

There is no shell, no file copy and no "run this image". An install's release is a version from
a release manifest, and the agent runs only manifests signed by the release key and not below
the floor (7.2). The `kichicreator` sign-in provider's issuer and key address are built into the
build, so a command can set only the client id and its secret (6.1). So a stolen command key,
or a hub that is broken into, could stop, restart or delete games, which backups and the kept
data repair, and the signer caps how many in an hour (5.5). It cannot run code on a machine,
send a game's data anywhere but our storage, point a game at another sign-in issuer, or bring
back an old release.

**Local policy on a customer's machine.** The machine's owner chooses, in the agent's settings,
which groups the hub may send. Default: everything the panel uses (Install, Backups, Game,
Domains, Licence), except that `install.delete` also needs a yes in the local panel. The Licence
group cannot be switched off, and the answer to every renewal also carries any revocation.
`machine.update-agent` follows the owner's automatic-update choice.

**The agent and the game.** The agent reaches a running game through the token-guarded local
admin door (packages/core/src/local-admin.ts). On the process runner that is a loopback address
with no proxy header and the per-run token, as now, and the stop goes over the child's IPC
channel. In a container the agent is outside the game's network, so loopback does not reach
it, and the door is never bound to a container network. **Engine change** (H5i): the door can
also listen on a Unix socket (`ADMIN_SOCKET`) in a per-install folder on the machine that is
mounted only into that game's container and that only the game's user and the agent can open;
the token is still asked. A container is stopped with SIGTERM and a stop timeout from the
measured save time (60 seconds to start), so the save-everyone shutdown is not cut short. The
door grows `GET /local-admin/status` (with the tick health `/metrics` shows),
`GET /local-admin/players`, `POST /local-admin/kick`, `POST /local-admin/sign-out`,
`POST /local-admin/maintenance` and `POST /local-admin/licence` (read the renewed licence file).
(H4b, 8 November, already added `POST /local-admin/save-game` and `POST /local-admin/game-zip`, and made `registerLocalAdmin` take an object of actions; H5i adds its calls to that object. Same rules: loopback, no proxy header, bearer token, otherwise 404.)

On our machines the agent runs as its own user with access to Docker, which is as good as root
there. That is why it listens on nothing reachable from outside (only a loopback address for
Caddy's question, 4.3) and acts only on the closed list. Containers do not depend on the agent's
process (Docker's live restore is on), so an agent restart or update touches no game.

### 2.4 What the agent reports, and the state the hub keeps sending

- **Hello**, on connect: agent version, OS, CPU, memory, disk, its clock, the highest
  revocation list and release floor it holds, the installs (id, release, role, state, the
  database's system identifier) and the licences it holds.
- **The hub's answer to the hello** carries the state the machine must hold, repeated until the
  agent confirms it: the latest revocation list and floor, and per install the staff revocations
  ("person P's staff sessions are not valid before T", 6.1) and the hub people whose accounts
  were deleted (6.3). A machine that was offline gets them when it comes back.
- **Heartbeat**, every 30 seconds, per install: state (stopped, starting, running, stopping,
  crashed, lapsed), players online, uptime, tick health (from the door's status), CPU, memory,
  disk and network use, the last backup, how far WAL archiving lags and the spool's size, and
  when each domain's certificate ends. Per machine: the totals and the room left.
- **Events**, as they happen: a crash and the restart after it (the server app's rule: three in
  ten minutes, then it waits), a failed backup, a broken WAL chain, an install's quota at 80 and
  95 percent, the machine's disk at 80 and 90 percent, an update's result, a rollback, a licence
  that ends within 3 days.
- **Usage**, every hour, for the plan's limits and for billing: peak and average players, player
  hours, storage, network out.
- **Backup files**, as the sidecar uploads them: each file's name, version id and hash (4.4).
- **Logs only on request** (`game.logs`), for the owner, admin and developer roles. They can
  hold players' emails and addresses, so they are not copied to the hub: the hub passes them to
  the panel and keeps nothing. Our own machines send the agent's and the system's logs, and game
  logs with emails and addresses removed by the agent, to our log store for 14 days. Reading a
  game's lines there needs the security role, or support with the customer's yes, and each read
  is in the audit log.
- **Players online on request** (`game.players`): character name, level, map, signed in since.
  Addresses only for a role with the GM view.

### 2.5 When the hub cannot be reached

The rule: the games keep running, and nothing new that needs the hub is allowed.

Keeps working:

- every running install keeps running, restarts after a crash and saves;
- backups on our machines (each install's sidecar holds its own storage credential, 4.4); on a
  customer's machine, the local dumps, while uploads to our storage wait on its disk;
- the server app's local panel on a customer's machine (start, stop, backups, restore,
  announcements);
- players sign in with the game's own accounts and play;
- a self-hosted install stays live until its licence ends (up to 14 days, 3.4); a hosted
  install does not lapse by date (3.1).

Waits for the hub:

- new installs, moves, updates, new domains, licence renewal;
- editing and GM work: new editor sign-ins (6.1), and staff roles in open sessions drop 15
  minutes after the hub was last reached; player sign-ins with the hub provider (6.3);
- the panel itself, which is on the hub.

Commands expire rather than run late, so nothing surprising happens when the link comes back.
On reconnect the agent sends a hello with its state, and the hub sets its view from it.

## 3. Licences for self-hosting (H8)

### 3.1 What a licence is

A short signed document the hub gives one install, JSON signed with Ed25519 over the type label
`kc-licence-1` and its canonical JSON:

```json
{
  "v": 1,
  "licence": "l_...",
  "customer": "c_...",
  "customerName": "Example Games",
  "plan": "suite",
  "install": "i_...",
  "database": "7301234567890123456",
  "machine": "m_...",
  "role": "live",
  "hosted": false,
  "features": ["live", "editor", "updates", "hubSignIn", "launcher", "hubBackups"],
  "limits": { "playersOnline": 500 },
  "nonce": "n_...",
  "issuedAt": "2026-11-07T00:00:00Z",
  "renewAfter": "2026-11-08T00:00:00Z",
  "expiresAt": "2026-11-21T00:00:00Z",
  "keyId": "lic-2026-11"
}
```

with the licence key's certificate beside it (3.2).

- `install` is the install's own id. The agent makes it when it creates the install, and the
  game writes it into its database at the first start (**engine change**: a `core_install`
  row). A licence copied to another install, or a database copied into one, does not fit.
- `database` is the Postgres system identifier of the install's database, recorded at
  activation, and the game checks it, so a fresh database started under the same install id does
  not fit. A database rebuilt from a dump has a new identifier and is activated again online,
  with no staff needed.
- `machine` is the agent's machine id; moving an install to new hardware goes through the panel
  (3.4).
- `nonce`: each renewal presents the previous licence's nonce. Two renewals from one nonce mean
  two copies of one install (3.4).
- **Hosted installs carry licences too**, issued by the hub without being asked, so the engine
  has one path. They are marked `hosted` and do not lapse by their date: only an explicit
  `licence.revoke` or the plan's end sent by the hub lapses them, so a late key ceremony or a
  fault on the hub cannot stop paying hosted games. The signer issues `hosted` only for our own
  machines (5.5), and a licensed build refuses a `hosted` licence.

**Which builds ask for one.** Builds from the repository (development, the owner's own server
app, the Railway deployment) run without a licence, as today. The builds customers download
(H8d) are licensed builds: they need a licence for every install, test ones too. A test licence
lets in 10 players and counts against the plan's test installs; to try the suite before buying,
a signed-up person gets a trial licence for one test install for 14 days. In a licensed build,
the role, the staff rules and whether the install is hub-managed come from the licence, not from
the environment or the agent's settings: with `hubSignIn` it is always hub-managed, and
`STAFF_EMAIL` and staff roles granted inside the game do not count (6.1). The repository and its
GitHub releases stay private, so unlicensed builds are not handed out.

### 3.2 Keys

- **Root** (offline, Ed25519, 2 of 3 shares, question 8): signs a certificate for each online
  key (its purpose, public key, key id, and the dates it is good from and until), the numbered
  revocation list, and the release floor (7.2). Used a few times a year, on an offline machine,
  by a written ceremony.
- **Licence key** (in the signer's KMS or HSM): signs licences. Certified for 90 days at a time.
  The next key is certified at least 30 days before the current one ends and used from then, so
  every licence signed by the old key (14 days at most) has ended before the old certificate
  does. A leaked key stops being believed at once on every agent that is online (the revocation
  list goes out in the hello and in every release), and after 90 days at worst.
- **Command key** (in the signer): signs commands (2.3). The same rules.
- **Release key**: on the owner's hardware key, a touch to sign, with a spare in the second
  place (7.2, question 8). Signs release manifests and may sign the floor.
- **OpenID Connect keys** (in the signer too): ES256, published at the hub's JWKS address,
  because the accounts module checks ID tokens with RS256 or ES256 only.
- Every agent, game server and editor build carries the root's public key and the current
  revocation list. A signature checks when its key's certificate checks against the root, names
  the purpose being checked (command, licence, release or revocation), is within its dates and
  is not revoked, and the signature is over that purpose's type label and the canonical JSON. A
  licence must also last at most 14 days and lie within its key certificate's dates, unless it
  is `hosted`.
- **As built (H8a, `packages/licence`).** The signed bytes are the label, a newline, then the
  canonical JSON. The floor is numbered like the revocation lists, and a new floor may not lower
  the minimum sequence or drop a withdrawn release above it. A `hosted` licence has no 14-day
  limit and no end date check; its key must have been certified on its issue day, and a revoked
  key or licence still refuses it. A build takes `hosted` licences only when told to. Review
  additions: JSON text with a member name used twice is refused; numbers that order things are
  safe integers; a root-signed floor replaces one the release key signed (so a bad release-key
  floor can be repaired); a command lasts at most 10 minutes and an install command names its
  install; the revocation list and the floor are required inputs of every check.

- **As built (H7s, `packages/signer`).** Rules as in 5.5, with these additions: the 14-day and
  cover rules also apply to `hosted` licences; a licence holds every limit the plan has, each
  within the plan's value; a command must be issued within a minute of the signer's clock, be on
  the closed list (2.3) and have an id the signer has not signed; the signer binds an install to
  the customer that first named it and refuses another; the signer takes the billing provider's
  webhook as it arrived (the raw body and the signature header) and checks the HMAC, the time, the
  event id and the order itself, and takes features and limits from its own plan catalogue, not
  from the event (the staff-signed `kc-plan-1` event stays as the source before billing); an
  escrow opening must point to a command the signer signed for that install and machine
  (`install.move-in` for a move, `install.create` for a rebuild, `backup.verify` for a restore
  test); a machine added with no approver registered (before H7g) is on the list but is not
  trusted: it gets no hosted licence and no escrowed key until it was added with a second
  approval; a staff member who asks for a purge, bulk action or escrow opening also signs it;
  the numbers of 5.5 are constants the configuration can only tighten; entries are written to the
  signer's disk before a signature is released, sent to object storage by the signer's own timer,
  and signing stops if they have waited over 2 minutes. See packages/signer/README.md.

### 3.3 Where it is checked

- **The agent**, before it starts an install: a licence for this install, this database and
  this machine, not expired, with the install's role. It renews once a day while online and
  hands the new licence to the game (`licence.deliver` writes a file in the install's data
  folder, then the door's `POST /local-admin/licence`).
- **The game server at start** (**engine change** in packages/core): reads the licence file
  named in its environment, checks it with its own copy of the root key, compares `install` with
  `core_install` and `database` with its database's system identifier, and refuses to start
  without a good one. A test licence lets in 10 players at most.
- **The game server while it runs**: checks again every hour and when the door says the file
  changed. It keeps the latest time it has seen in its database and treats a clock set back by
  more than a day as expired.
- **The editor**: the editor module asks the kernel (`ctx.licence.has('editor')`, through the
  SDK) before it opens a session and before each publish. The hub also refuses an editor
  sign-in for an install whose licence is not active (6.1); that check is on our side, and
  nothing in the customer's copy can remove it, since a licensed build with `hubSignIn` takes
  staff only from the hub.
- **The hub's services**, all on our side: updates, the panel, backups to our storage, the
  launcher listing, hub sign-in for players, support. Each needs an active plan and, for an
  install, an active licence.

### 3.4 Renewal, grace, limits and revocation

- **Renewal.** While online the agent asks for a new licence once a day (`renewAfter`),
  presenting the previous licence's nonce. The hub issues one only when the customer's plan is
  covered (paid, or in the billing provider's retry period, set to 14 days), the install is one
  of the plan's activated installs, the machine's key is current and not frozen, and no other
  machine or copy renewed the same install (below).
- **Grace offline.** A licence lasts 14 days from issue. Renewed daily, a machine can be offline
  for up to 13 days and keep running. From 3 days before the end, the local panel, the editor
  and the game's staff see "the licence ends on <date>: connect this machine to the internet".
- **Install limits.** The plan says how many live and test installs a customer may activate
  (question 5). Activating one more asks to deactivate another first. A deactivated install's
  licence is not renewed: it runs until its licence ends, so moving to new hardware has no gap.
  A live install may move 3 times in 30 days; more needs staff.
- **Two copies of one install.** When two machines renew the same install within 7 days, or two
  renewals present the same nonce (a copied folder carries the same machine key), the hub stops
  renewing it, alerts the security staff and tells the customer. Moves and rebuilds made through
  the panel or by staff are recorded first and do not raise it. A copy is seen at its first
  renewal; one that never renews stops when its licence ends.
- **Revocation** (fraud, a reversed payment, a breach of the terms): the hub stops renewing,
  sends `licence.revoke` to an online agent, which passes it to the game at once, and puts it in
  the answer to the next renewal. An offline machine finds out when its licence ends, 14 days at
  most.
- **Plan end.** No licence runs past the end of the plan's cover plus 3 days: the paid-until
  date, or, after a failed payment, the end of the 14-day retry period. The customer is mailed
  at each failed payment and 14, 7 and 1 day before the end.

### 3.5 What stops when a licence lapses

A lapsed install runs in **lapsed mode** (**engine change**, beside maintenance mode):

- Stops: new logins to play (players online get a 10-minute notice, then are saved and signed
  out), the editor (no sign-in, no publish), updates, and the hub's services.
- Keeps working, always: the local panel's start, stop, backups, restore and **export**; the
  players' own account pages (export my data, delete my account) and the legal pages, so the
  customer can still answer players' data requests; and the staff export of the whole game (the
  game file of B4.8b, its assets, and a plain SQL dump of the database that psql loads into a
  stock Postgres 16). The process runner has no `pg_dump`, so src/dump.ts gains a plain-SQL
  writer (the CREATE statements and `COPY ... FROM stdin` blocks) in H8c.
- Nothing on the machine is deleted, encrypted or sent anywhere by us. A renewed plan brings
  the install back at the next renewal, with nothing lost.

Players' data is never held hostage: the export works in lapsed mode, offline, and with no plan
at all.

### 3.6 Cracking: what can be protected and what cannot

Plainly: software on a customer's machine can be changed by its owner. Today the game server
runs as TypeScript source through tsx, so a check can be deleted in a text editor. Signing does
not stop that either, since they can replace the root public key in their copy. Nothing here
pretends otherwise. What it does make sure is that settings alone (an environment value, the
agent's policy) get past no check (3.1, 2.3).

What cannot be cracked, because it never leaves our machines:

- **Hosted games.** The customer never gets the server, its keys or the machine. They use the
  panel and the editor over the web, and every edit and publish is checked on our server (B4.1).
  There is nothing on their side to change.
- **Everything the hub serves**: editor and player sign-in through the hub, the panel, updates
  and security fixes, backups to our storage, the launcher listing, support, and later the app
  export builds. A cracked install gets none of them and stays on the version it was cracked at.

What makes cracking a self-hosted copy not worth it:

- **The value is on the hub.** Updates, fixes and the launcher's players come only with an
  active plan; a cracked server is on its own and ages.
- **Built code, not source.** Self-host downloads carry the server bundled and minified inside
  the single executable the server app already uses (Node's single-executable feature), so a
  patch is real work that must be redone at every release. No obfuscation beyond that: it would
  cost us more than it costs a cracker.
- **Checks in several places, written separately**: the agent, the game server at start and
  every hour, the editor module, the publish path. One patch does not remove them all.
- **Tied to one install, one database and one machine**: a copied licence does not fit another
  install or database. A copied folder carries the machine key (a plain file on Linux), so it is
  not stopped at once; it is seen at its first renewal (3.4) and stops within 14 days without
  one.
- **Each download is marked** with the customer's id inside its signed manifest, so a cracked
  copy found in public says whose it was.
- **The terms** forbid it, and a cracked copy can be taken down.

What we will not do: stop a game in a way that loses data, hide or hold players' data, or use
kernel drivers or anti-debugging tricks.

## 4. Hosted games on our servers

### 4.1 Isolation between games on one machine

On our machines each install is three containers under Docker Engine: the game server (the
engine image, 7.2), its Postgres and its backup sidecar (4.4). For each install:

- **Its own networks.** The game sits on a bridge network of its own, and its Postgres and
  sidecar on an internal network (`--internal`) with the game. Docker keeps separate bridges
  apart, so no game can reach another game's port, database or door. Caddy runs on the machine
  itself and reaches each game on its bridge, and the game trusts only that bridge's gateway
  address as its proxy (**engine change** in H5i: `TRUST_PROXY` also takes an address, where it
  is a count of proxies today). The daemon's address pools are small (`default-address-pools`,
  base 10.64.0.0/10, size 28), so a machine holds hundreds of networks. Containers publish no
  ports.
- **The database role.** The game connects as a role that owns only its database: no superuser,
  no `pg_execute_server_program`, so a break-in through SQL cannot run programs in the database's
  container.
- **Limits through cgroups v2**, set from the plan (question 5): CPU (`--cpus`, a share of the
  machine), memory (below), processes (`--pids-limit`), disk reads and writes, and disk space
  (each install's data in its own folder on an XFS volume with project quotas; the database, the
  WAL spool at its cap and the backup staging count toward it). At 80 percent of the quota the
  customer is told in the panel and by mail, with an upgrade button; at 95 percent the game goes
  into maintenance and saves before Postgres runs out of room.
- **Memory never goes over: it is throttled, then the game shuts down cleanly first** (owner,
  11 November, about 3:40 pm PST: "Don't let memory go over- throttle it and shut down before
  hand."). A game is never killed for memory. Each container has three marks under its plan's
  memory: the engine's own heap limit (`--max-old-space-size`) well under it, so the game
  collects garbage harder before anything else happens; `memory.high` at 85 percent, where the
  kernel throttles the game (slows its new allocations and reclaims) instead of letting it grow;
  and the agent's watch (`memory.current` and memory pressure, every few seconds): at 90 percent
  the owner is told in the panel and by mail, with an upgrade button, and players get a notice;
  at 95 percent the game goes into maintenance, saves every player and the world, tells players,
  and shuts down cleanly. `memory.max` sits above all of these with swap off, as a last guard the
  game never reaches. After a memory shutdown the game starts again once by itself (a clean start
  frees what grew); a second memory shutdown within the hour leaves it stopped and tells the
  owner why, with the upgrade button. Its Postgres is sized to its own limit the same way
  (`shared_buffers`, `work_mem`, connections), so the database never reaches its mark either.
- **Network out**: a game may reach the internet on ports 443, 465 and 587 only (sign-in
  providers, the hub, mail, push), never the hosting company's metadata address, the machine's
  private network or another install. The database reaches nothing; the sidecar reaches only
  the storage host. Traffic per install is counted (nftables counters) and shaped with `tc`
  where a plan sets a limit.
- **Hardening**: the game runs as the `node` user, on a read-only root filesystem with a small
  temporary folder, all Linux capabilities dropped, no new privileges, Docker's default seccomp
  profile, and user namespaces on, so root inside a container is nobody on the machine.
- **No shell for customers.** A hosted customer gets the panel, the editor and exports, never
  SSH or direct access to the database.
- **What the quotas do not cover** (Docker's images and logs, restores and rollback points in
  progress) sits in a fixed reserve on each machine: log rotation is on (`max-size` and
  `max-file`), images no install uses are pruned, and placement counts the reserve (4.7).

Why containers and not an OS user with a systemd unit per game: the image is already the unit
of release (one signed digest per version, and rollback is the previous image), network
namespaces and limits come with it, and the same image runs on any Linux. OS processes stay in
use on customers' machines without Docker (the process runner, 8.1).

If customers may one day upload their own code (modules; an open question in PLAN), the game
containers move to a stronger sandbox runtime (gVisor) first. Content-only games do not need
it.

### 4.2 One database per game

**A Postgres per install**, in its own container, with small settings (128 MB of shared
buffers, 50 connections, 1 MB WAL segments, 4.4) and its data on the install's quota.

Why not one Postgres server with a database and a role per game:

- **Restore to a time is per server in Postgres.** WAL is shared by every database in a server,
  so taking one game back 20 minutes in a shared server means restoring the whole server
  elsewhere and copying one database out: slow, and easy to get wrong. With a server per game,
  the panel's restore to a time is an ordinary point-in-time restore.
- **Limits and faults stay in one game.** A runaway query, a full disk or a crash in one game's
  database does not touch the others, and its memory counts against its own limit.
- **A game moves as one** (4.6): its server and its WAL.
- **The same shape as the server app**, which runs one Postgres per install today.

The cost is about 100 to 150 MB of memory per idle game. If we ever host many very small games,
a shared server for those, with nightly dumps only, is the way out; not now.

### 4.3 Ports, TLS and domains

- **Caddy on each machine**, as a service of the machine and not in a container, listens on 80
  and 443, the only open ports besides SSH from our VPN. One route per domain to its install's
  game, WebSockets included, with a rate limit per domain. Every route answers 404 for
  `/metrics` and `/local-admin/*`, and the game's public `/healthz` says only whether it is up
  (**engine change** in H5i: the details move to the door's status).
- **Every game gets a name** `<slug>.<games domain>`, for example `oakvale.kichi.games`. The
  games domain is not the hub's domain, so a game can never set a cookie the hub reads. It goes
  on the Public Suffix List, applied for as soon as the domain is bought (the review takes
  weeks), so games cannot set cookies for each other and Let's Encrypt counts each game's
  certificates on their own.
- **Certificates**: Caddy gets them from Let's Encrypt (ZeroSSL as its second issuer) by the
  HTTP or TLS-ALPN challenge, on demand. Before it asks for one, Caddy asks the agent on a
  loopback address, and the agent says yes only for domains the hub has sent it, so a stranger
  cannot make the machine request certificates for random names. No DNS keys sit on game
  machines. We ask Let's Encrypt for a hosting provider's rate limits. Each install's
  certificates are saved with its backups, encrypted with its key, so a move or a rebuild brings
  them along before the name switches.
- **Custom domains** (H5g, H6c): the customer types `play.theirgame.com` in the panel. The hub
  shows two records to add: a CNAME to `<slug>.<games domain>` and a TXT record
  `_kichicreator.play.theirgame.com` with a token that proves the domain is theirs. The hub
  checks both (every minute for an hour, then hourly for a day), then sends `domain.add`; the
  first visit gets the certificate. The hub checks the records again every day and stops serving
  a domain that no longer points to us. The game's public address (`PUBLIC_URL`) becomes the
  custom domain at the next restart, which the panel offers.
- A bare domain (`theirgame.com`) cannot be a CNAME. The panel advises `play.` or `www.`, or an
  ALIAS or flattened CNAME where the customer's DNS offers one, and otherwise gives the machine's
  address for an A record and warns that a move (4.6) will need it changed.
- The hub owns the DNS of the games domain, through the DNS company's API, with a key only the
  hub holds. Moving a game changes one A record with a 60-second lifetime.
- **Attacks on one game** (DDoS, question 10): the hosting company's filtering, the per-domain
  limits in Caddy, a spare address per machine to move an attacked game onto, and
  `<slug>.<games domain>` can be put behind the DNS company's proxy at once (WebSockets pass on
  443), which also hides the machine's address.

### 4.4 Backups off the machine

Owner, backups-and-retention: at most "a few minutes" of play lost, kept 30 days, continuous
backup plus a full copy every night.

- **Continuous**: each install's Postgres archives its WAL into a spool folder on its own
  volume (`archive_command` compresses and copies each segment; segments are 1 MB, set at
  initdb, so the 60-second `archive_timeout` costs little). The install's backup sidecar, a small
  WAL-G container, encrypts and uploads each segment, so about a minute is lost at most if a
  machine disappears. Postgres has no route out and holds no credential.
- **When storage cannot be reached**, the spool grows up to its cap (2 GB, or 10 percent of the
  install's quota if that is less). Past the cap, `archive_command` still reports success, marks
  the chain broken and raises an alert, so Postgres never fills its disk and stops. The sidecar
  takes a fresh base backup as soon as storage is back, and the panel says that restore to a
  time has a gap.
- **Nightly**: a base backup at the game's quietest hour (from its player counts), by the
  sidecar; at most 2 base backups or updates run at once on one machine.
- **Credentials**: one per install, limited to its own `<install>/` prefix, allowed to write and
  read but not to delete (the lifecycle rule deletes). It sits only in that install's sidecar,
  never in the game's or the database's container. When a game is moved or rebuilt, the old
  copy's credential is deleted and the new copy writes under a new generation of the prefix.
- **Kept 30 days**, then deleted by the bucket's own lifecycle rule. The bucket's object lock
  holds every file for those 30 days, so a machine, or a stolen credential, cannot delete a
  backup early. Deleted players are gone from backups within 60 days, as the engine promises
  (design 2.26.7).
- **Checked by hash**: the agent reports each uploaded file's name, version id and hash to the
  hub. Restores, moves, the weekly test and rebuilds fetch by version id and check the hash, so
  a machine that writes a new version over an old name cannot slip it into a restore. The hub's
  daily listing of the bucket alerts on a second version of any name.
- **Encrypted on the machine** before upload (WAL-G's libsodium encryption) with the install's
  backup key. The agent makes the key and sends the hub two sealed copies: one to the escrow key
  in the KMS, and one to an offline escrow key kept with the root shares, so losing the KMS
  loses nothing. The game's `SECRETS_KEY` is escrowed the same way, so its stored secrets survive
  a move.
- **Who may open an escrowed key**: only the signer. It reseals the key only to the X25519 key
  of one of our machines (enrolled with the hosting company's address check), for a move, a
  rebuild or a restore test that the hub recorded for that game. Anything but the automatic
  weekly test needs a second staff approval (5.5). Each opening is in the signer's log and in
  the customer's audit view.
- **At another company** than the machines (question 2), in the same region for speed, so one
  company's outage or a closed account does not take both.
- **Tested**: once a week each game's latest backup is restored on the region's spare machine
  (4.7), one game at a time; that machine takes nothing inbound and is wiped after each. The
  game's migration check runs on it and the result is reported. A failed test is an alert.
- **Back up now** in the panel makes a named restore point. **Download** makes a plain SQL dump
  from it when asked: owner or admin with a fresh code, audited and mailed to the owners. The
  dump goes to a prefix that is emptied after a day, and the panel gives an address that lasts 5
  minutes. The developer role may make restore points but not download them. `install.export`
  follows the same rules.
- **Restore** (`backup.restore`): the panel lists the nightly backups and lets the customer pick
  any time in the last 30 days. The agent saves everyone and stops the game, restores the base
  backup into a new folder in the machine's reserve (outside the install's quota), replays WAL
  to the chosen time, swaps the folders, starts the game and removes the old folder. To undo,
  restore again to just before the first restore: the WAL archive holds that state. Owner and
  admin roles only, with a fresh two-step code.

On a customer's machine the server app's way stays (15-minute dumps in the `backups` folder,
src/dump.ts and src/rotation.ts), and the agent can also send dumps off the machine:

- to the customer's own S3-compatible storage (their credentials, kept on their machine);
- or, with the `hubBackups` feature, to ours. Each upload gets its own pre-signed address from
  the hub, with a size limit, under a storage quota per customer; the machine holds no standing
  credential, and files wait on its disk while the hub is down. The latest dump of each hour
  goes to a prefix kept 2 days, and one a day to the prefix kept 30 days under the lock (about
  78 copies, not 2,900). `hubBackups` is priced by stored size.
- Dumps sent off the machine are encrypted with a key the customer's agent holds. Escrow of that
  key to us is the customer's choice, off by default, and the panel says plainly that without it
  we cannot open their backups if the machine is lost with its key.
- At most 15 minutes are lost while the machine's disk survives, an hour if it does not.

### 4.5 Updates game by game, with rollback

- A release (7.2) is a signed manifest: the version and its sequence number, the engine image's
  digest, the Postgres and sidecar image's digest, the self-host builds and their hashes, the
  lowest agent version that runs it, and notes.
- **Images travel as files**: the agent downloads an image's tarball from object storage
  through a pre-signed address, checks it against the manifest's digest and loads it, so
  machines need no registry credentials.
- `install.update`: the agent checks the manifest's signature and that its sequence is not
  below the floor, has the images on disk, and refuses to start while the install's WAL upload
  is behind. It tells the players (a countdown, 5 minutes by default), stops the game (it saves
  everyone) and its Postgres cleanly, takes the rollback point as a reflink copy of the stopped
  data folder (instant on XFS, kept in the machine's reserve), starts the new images while the
  sidecar pushes a base backup in the background, and watches: `/healthz` up within 5 minutes
  and no crash for 10.
- **Automatic rollback** within that window: stop, swap the data folder back to the rollback
  point (migrations only go forward, so the old version needs the old data), start the old
  images. No network is needed. Play in those few minutes is lost; the window is short and falls
  in the game's quiet hour.
- **Rollback later** (a version down in the panel): the kernel refuses a database newer than
  its version (core_module_versions), so the panel offers "restore to before the update"
  instead, and says what would be lost.
- Customers pick an update window (by default the game's quietest hour) and may put off a
  release for up to 14 days. A security release may be forced, with 24 hours' notice. The
  windows on one machine are spread over its quiet hours.
- Postgres's minor releases come in the manifest like the game's. A major version (16 to 17) is
  a staff-run flow: `pg_upgrade` per install, a fresh base backup and a restore test.
- The previous images stay on the machine until the next update.

### 4.6 Moving a game between machines

For a full machine, a machine being retired, or a customer changing region (H5h, H7f):

1. The hub picks a target with room and sends it `install.move-in`: the target makes the
   install (same release, same install id), fetches its certificates, restores the latest base
   backup (by version id) and replays WAL while the game still runs on the source.
2. At the chosen time, after a 10-minute notice to players, `install.move-out`: the source saves
   everyone, stops the game and archives its last WAL.
3. The target replays to the end, starts the game and takes its domains. The source's storage
   credential for the install is deleted.
4. The hub changes the A record of `<slug>.<games domain>` (60 seconds); custom domains follow
   through their CNAME. For a few minutes the source's Caddy forwards the game's traffic to the
   target.
5. The source keeps its copy 7 days, then deletes it.

Players see "The server is restarting" for a few minutes. The install keeps its id, so its
sign-in client and its licence stay.

### 4.7 Our machines

- Rented Linux servers (question 1), Ubuntu LTS, set up by one script from the first-boot data
  (H5j): Docker Engine (live restore, small address pools, log limits), Caddy, the agent, an XFS
  volume with project quotas for the installs, nftables, WireGuard to our VPN, SSH only from the
  VPN with short-lived certificates per session (each session an audit entry, auditd's record
  sent off the machine), automatic security updates with Docker, containerd, Caddy and the kernel
  held back for machine maintenance, and the enrolment code.
- **Placement** (H7d): the hub puts a new game in the chosen region on the machine with the most
  room in memory, CPU and disk together: against what each plan reserves at first, then against
  each game's measured prime-time use (p95), never past 85 percent, after the machine's fixed
  reserve. Every game serves the same evening peak, so CPU is not promised twice over. Each
  region keeps spare room at least as large as its biggest machine (N+1) for a lost machine's
  games; the weekly restore-test machine is that spare.
- **Test installs are small**: 0.5 CPU and 512 MB, a nightly dump instead of WAL archiving, and
  stopped after 6 idle hours; Play from here or the panel starts them again.
- **Capacity and cost**, the table H5d fills in before prices are set (question 5): for each
  machine type, the containers per plan (a Starter game is five: game, Postgres and sidecar for
  the live install, game and Postgres for the test one), the measured idle and prime-time memory
  and CPU of a game server and of its Postgres, games per machine, and our cost per game per
  month (the machine's share, backups and traffic). By plan ceilings alone an 8-CPU, 32 GB
  machine holds about 10 Starter games; that is the floor.
- **Machine maintenance** (H7f, staff-run): drain the machine; tell its customers in the panel;
  move its games (4.6) or restart each in its window; upgrade Docker, containerd, Caddy or the
  kernel and reboot; check; undrain. The hosting company's own maintenance notices start the
  same flow.
- Every heartbeat says the room left; staff see every machine and game in the console (H7d).

## 5. The hub's data and security

### 5.1 Built with

The repository's stack: Node 22, TypeScript, Fastify 5, `pg`, zod, React 18 and Vite, Vitest
and Playwright, in the same pnpm monorepo:

| Package                 | What                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `packages/hub`          | the hub API, the agent gateway and the OpenID Connect provider                                |
| `packages/hub-web`      | the website and the game panel                                                                |
| `packages/hub-staff`    | the staff console, on its own origin                                                          |
| `packages/signer`       | the signer: its rules, the KMS or HSM, its own log                                            |
| `packages/hub-protocol` | the link's messages (zod), the signed envelope, canonical JSON; used by the hub and the agent |
| `packages/licence`      | licences, key certificates, the revocation list and their checks; used by hub, agent and core |
| `packages/auth-kit`     | the pure parts of modules/accounts, moved out (below)                                         |
| `packages/agent`        | the host agent (8.1)                                                                          |

The hub is its own app, not a game install with modules. The kernel is a game server (a tick
loop, a world, content versions, one game per install); the hub should carry none of that,
release on its own schedule, and keep what can be attacked small.

What it reuses from modules/accounts. The pure parts move into `packages/auth-kit`; the SDK
re-exports them, so modules still import only `@mmorpg/sdk` and the lint rule holds, and the
accounts tests must pass unchanged after the move:

- tokens and their hashes (only hashes are stored), TOTP (RFC 6238, one step of drift either
  way), argon2 password hashes and the 10-character minimum;
- the login lockout with growing delays per account and per address, and the shape of the rate
  limits (a burst, then a sustained rate);
- the OpenID Connect and OAuth client: PKCE, single-use state and nonce tied to the browser,
  ID-token checks (for signing in to the hub with Google or Discord);
- the age check and consent rules (for players who sign up at the hub for the launcher).

**As built (H7a0, 8 November).** Moved: tokens and hashes, base32 and TOTP, password hashing
(`hashPassword`, `verifyPassword`, and a check for a missing account), the lockout delay rule
(`lockSeconds`) and the OpenID Connect client. Not moved, and why: accounts has no recovery codes
yet (H7a adds them to auth-kit); the burst-then-rate limits are already pure in the SDK
(`TokenBucket`, `Limiter`); the age check (`ageCheck`, `COUNTRIES`) moved in the review. Single-use
state and nonce and the consent rules need cookies or tables, so the hub writes its own to the same
design.

And its patterns, as design rather than code: sessions that rotate, a confirmed email before
anything that matters, the rules for an address someone else registered first, export of one's
data, deletion with a recovery window and then a purge.

### 5.2 Data model

One Postgres database. The main tables (ids are random and start with their kind):

| Table               | Holds                                                                                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `people`            | a person: email, confirmed at, password hash, TOTP secret (encrypted), recovery code hashes, passkeys (H7g), locked until, deleted at                                      |
| `identities`        | linked sign-ins (Google, Discord): provider, the provider's subject, email; never keyed by email                                                                           |
| `sessions`          | token hash, person, device, address, created, last seen, two-step done, expires                                                                                            |
| `customers`         | who pays: name, kind (person or company), country, tax id, billing provider id, state (active, past due, suspended, closed)                                                |
| `memberships`       | person, customer, role (owner, admin, developer, editor, viewer, billing)                                                                                                  |
| `install_roles`     | person, install, the editor and GM roles they get there (content.edit, content.publish, content.rollback, GM roles)                                                        |
| `staff_accounts`    | a staff account, separate from `people` and never a member of a customer: email, passkeys, staff role (support, ops, billing, security, admin), its own sessions           |
| `support_grants`    | install, staff account, roles, granted by, until, uses                                                                                                                     |
| `plans`             | name, kind (hosted or suite), prices, limits (installs, players online, CPU, memory, disk, domains, backup days), features                                                 |
| `subscriptions`     | customer, plan, the provider's subscription id, state, paid until, retry ends, ends at                                                                                     |
| `billing_events`    | the provider's event id, type, received, processed (each webhook handled once)                                                                                             |
| `machines`          | kind (hosted or customer), customer (none for ours), name, Ed25519 and X25519 public keys, provider, region, address, capacity, agent version, state, frozen at, last seen |
| `enrolment_codes`   | code hash, customer, kind, made by, expires, used                                                                                                                          |
| `games`             | customer, name, slug                                                                                                                                                       |
| `installs`          | game, machine, role (live or test), release, pinned release, update window, limits, state, deleted at, data kept until                                                     |
| `releases`          | version, sequence, channel, manifest, signature, published, rollout wave                                                                                                   |
| `licences`          | install, database id, nonce, previous nonce, issued, expires, revoked and why, key id: every licence ever issued                                                           |
| `domains`           | install, hostname, kind (ours or custom), proof token hash, last checked, verified, certificate state                                                                      |
| `commands`          | machine, install, command, arguments without secrets, actor, issued, expires, state, result                                                                                |
| `staff_revocations` | install, person, sessions not valid before, confirmed by the agent at                                                                                                      |
| `backup_objects`    | install, generation, name, version id, hash, kind (WAL, base, dump, certificates), uploaded                                                                                |
| `escrowed_keys`     | install, purpose (backup, secrets), the key sealed to the KMS escrow key and to the offline one, escrow key ids                                                            |
| `oidc_clients`      | install (the client id), secret hash, redirect addresses, what it may ask (editor, players)                                                                                |
| `usage_hourly`      | install, hour, peak and average players, player hours, storage, network out                                                                                                |
| `abuse_cases`       | game, report, reporter, state, actions, deadlines                                                                                                                          |
| `audit_log`         | when, who (person, staff, agent, system), customer, action, target, address, details, the previous entry's hash                                                            |

Roles in a customer:

| Role      | May                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| owner     | everything, including billing, deleting a game and changing owners                                                |
| admin     | everything but billing and owners                                                                                 |
| developer | panel actions (start, stop, restart, updates, restore points, domains, logs) except restore, delete and downloads |
| editor    | the editor, with the install roles the People screen gives; status                                                |
| viewer    | status, players online                                                                                            |
| billing   | plans, invoices, the payment method                                                                               |

The People screen of the panel sets each member's install roles per install; they reach the
game in the sign-in (6.1).

### 5.3 Security

- **Two-step sign-in**: required for every member, whatever the role, and for publish and GM
  roles in the editor (design 2.26.7 already asks it of staff). TOTP from auth-kit first, with
  ten recovery codes at enrolment; passkeys (WebAuthn) come in H7g. A Google or Discord sign-in
  never counts as the hub's two-step: the `amr` sent to games holds `otp` only after the hub's
  own factor. Dangerous actions ask for a fresh code (within 5 minutes): restore, delete, move,
  downloads of dumps and exports, adding a machine, showing an enrolment code, confirming a
  frozen machine, inviting or changing members, changing domains, the email or two-step,
  cancelling or downgrading the plan, and changing the payment method.
- **A lost second factor**: recovery codes first. Otherwise only the security role may reset
  it, after a 72-hour wait, with mails to every owner and admin of the person's customers, any of
  whom can stop it.
- **Staff**: separate staff accounts with passkeys only, so the staff console is used for real
  only after H7g; it runs on its own origin and its own listener on the VPN interface (it reads
  the address from the socket, never from a header). A staff account can never hold a membership
  or install roles. Staff roles: support (reads customers, games and machine state; logs only
  with the customer's yes), ops (machines, installs, updates, moves), billing (plans, refunds),
  security (revokes licences and keys, locks people, reads the audit log), admin (staff, with a
  second admin approving). "View as customer" is read-only, logged, and shown to the customer.
- **Support access** to a game's editor is a grant the customer gives in the panel: one
  install, chosen roles, for a set time (72 hours at most). The hub puts those roles in that
  staff account's ID token for that install, logs every use, shows it to the customer and ends
  it by itself.
- **Rate limits** on every route, in the accounts shapes: per address on public routes, per
  person on signed-in ones; enrolment codes 5 tries per address per 10 minutes; agent connects
  per address and per machine.
- **The web side**: SameSite cookies, CSRF tokens, an allowed-origin list, a strict content
  security policy and HSTS, as the editor does. The panel and the hub API share one origin; the
  staff console has its own.
- **Secrets**: none in the repository or in files others can read. The hub gets its environment
  from the machine's credential store (systemd credentials). Columns holding secrets (TOTP
  secrets, sign-in client secrets, the DNS and hosting API keys) are encrypted with AES-256-GCM,
  as `core_secrets` does. Private signing keys stay in the KMS or HSM; the root key is offline.
- **Billing**: the provider holds card data and we never see it; webhooks are signature-checked
  and handled once (`billing_events`).
- **Audit log**: every sign-in and failure, every member and staff action, every command and its
  result, every licence issued or revoked, every key change. The API's database role can only
  insert into it. Each entry holds the hash of the one before; entries go to object storage
  under the lock within a minute, and a daily job checks the chain and alerts on a gap or a
  mismatch. Kept 2 years. Customers see their own entries in the panel.

### 5.4 How the panel reaches an agent

1. The panel calls the hub API, for example `POST /api/installs/i_.../restart` with
   `{ countdownSeconds }`.
2. The hub checks the session, the member's role, a fresh two-step code where needed, the plan's
   state and the rate limit, and writes the audit entry.
3. It writes a `commands` row and asks the signer, which applies its own rules (5.5) and signs.
4. The gateway holding the machine's link sends it; the agent checks it (2.3), does it and
   answers.
5. A short command answers the panel within 10 seconds. A long one answers `202` with the
   command id, and the panel follows its progress on the hub's event stream (server-sent
   events), which also carries the heartbeats, so status and players online update live.
6. Logs: the panel opens a stream, the hub sends `game.logs` with follow, the lines go from the
   agent through the hub to the panel and are not kept. The stream ends when the panel closes,
   or after 10 minutes.

The server app's local panel stays, for self-hosters and for working offline. The hub's panel
shows the same screens (PLAN H6); once hub-web exists the two share their components.

### 5.5 The signer's rules

The signer does not trust the API: a broken-into API can do only what these rules allow, and the
signer's own log, not the API's, says what was signed.

- **Licences**: `expiresAt` at most 14 days after `issuedAt` and at most 3 days after the plan's
  cover ends; features and limits within the plan's; `hosted` only for a machine on the signer's
  own list of our machines (added at enrolment, 2.2). The signer keeps each customer's plan and
  cover from the billing provider's signed events, which the API passes on and the signer checks
  itself.
- **Commands**: `expiresAt` after `issuedAt` and at most 10 minutes later (the agent refuses
  longer ones); an install command names its install and a `machine.*` command names none.
- **Destructive commands** (`install.delete` with purge, `machine.forget`, `backup.restore`,
  `install.move-out`, `install.export`, `licence.revoke`): capped per hour, for the whole fleet
  and per customer. A purge, a bulk action or an escrow opening that a person asks for needs a
  second staff approval that the signer checks itself: a WebAuthn assertion over the command's
  hash (H7g; until then these are off in production). Purges at the end of a kept time are
  automatic and capped.
- **ID tokens**: only for a client on its list, at a capped rate.
- **Its log**: every signature and every escrow opening, each entry signed and holding the
  previous one's hash, sent to object storage under the lock within a minute, outside the hub's
  database.

## 6. The editor and sign-in

### Play first on the hub, and the check for sensitive things (L16, 13 November)

Owner, 13 November: "the game and hub use same login"; "Email confirmation should be sent- but users should still login and
be able to play before confirming. Just not able to purchase or do sensitive stuff- including posting or rating".
The hub is play first, as the games are: the confirmation mail goes out at sign-up, and an account that has not confirmed signs in
to the hub and plays any hosted game with Kichi at once (`email_verified` is only a claim the game may read, never a gate on
signing in). Its Account page says the email is not confirmed and offers **Send the confirmation again**. What waits for a
confirmed email: the hub team roles (as before: a role counts only for a confirmed email), and everything that is sensitive. Those
blocks (purchases, posting, rating) call one named check first, `requireConfirmedEmail(door, req)` in
`packages/core/src/net/website-accounts.ts`: it answers the words to refuse with, or `null` to go on; where a server does not ask
for confirmation every account counts as confirmed. Nothing else is gated. The mails say KichiCreator on the hub front and link
to the hub website's own account pages (`/#/account/<kind>?token=`), the same pages a game with a website has
(`packages/website/src/pages/account-pages.js`).

### Sign in with Kichi in every hosted game (K6, 13 November)

Owner, 13 November, at the beta install: "When going to game from website I have to sign in again?" then "what the
fuck is the point in releasing it like this then? That is clearly needed". One Kichi account for the hub and every
game on it, built on the games' existing OpenID Connect sign-in (modules/accounts, B3.1c).

- **The hub is the provider** (packages/core/src/net/hub-oidc.ts, only on the Kichi hub, `HUB_FRONT`):
  `/.well-known/openid-configuration`, `/hub/oidc/authorize` (the hub's own session; a signed-out player is sent
  to the hub's sign-in or sign-up in the game's page, `#/join/<slug>`, and comes back to the same request),
  `/hub/oidc/token` (authorization code, PKCE S256 always required, client secret in the form or a Basic header,
  codes single use for 60 seconds), `/hub/oidc/jwks` (the ES256 key, kept in the hub's secrets store under
  `core/hub.oidc-key`, made at the first use) and `/hub/oidc/userinfo`. ID tokens carry `sub` (the Kichi account
  id), `email`, `email_verified`, `name` and `kichi_admin`.
- **Clients are registered by the hub itself, no forms.** A hosted game's client id is its install id. The server
  app makes one key at each start (`KICHI_LINK_KEY`, given to the hub's front only); a game's secret is
  HMAC(key, install id), and the server app gives the game `KICHI_URL`, `KICHI_CLIENT_ID` and `KICHI_CLIENT_SECRET`
  in its environment at every start, the owner's game (`main`) included, so an update brings it with no manual
  step. The redirect address is exactly the game's own: `<scheme>://<slug>.<games domain>[:port]/api/accounts/oauth/kichi/callback`,
  made by the hub from its own game row; any other address, a client that is not an active hosted game, a missing
  PKCE challenge, a wrong secret, a wrong verifier or a used code is refused (an address that is not the game's is
  never redirected to).
- **In each game** the built-in provider "Kichi" is on by itself (`signIn.kichi.enabled`), first and largest on the
  game client's sign-in and sign-up, the editor's login and the game website's sign-in and sign-up. The hub's Play
  button opens `/api/accounts/oauth/kichi/play`: no tap. A new Kichi player gets the game account at once (the hub
  asked the age and had the terms accepted; `askQuestions` brings the game's own questions back); it is linked by
  the Kichi id. A game account that holds the same email (confirmed or not) is linked only after its password is typed once; the creator's own account, made by the hub, is entered as it stands.
- **The creator is the game's admin by Kichi id**: `kichi_admin` is true only for the licence holder of that game, and
  the game gives that account the `admin` role (its two-step rules still apply). The hub's owner and admins are not
  made game admins. Game teams (W0g) will add to the claim later.
- **The game's own email and password** stay (`emailSignIn`, default on); the creator can turn them off, never while
  nothing else lets players in.
- Not built here: single sign-out across games (signing out of the hub does not sign out games already open),
  Google on the website, passkeys.

### 6.1 The hub as a sign-in provider

The hub is an OpenID Connect provider at `https://<hub domain>`: discovery, JWKS, the
authorization code flow with PKCE. Each install is a client: the client id is the install id,
the client secret reaches the agent sealed (2.3) and the agent gives it to the game as a secret,
and the redirect addresses are the install's domains (for a self-hosted install, its public
address or a loopback address).

**Engine change** (H7e) in modules/accounts: a built-in provider `kichicreator` beside Google
and Discord, whose issuer and JWKS address are built into the build (only the client id and
secret are set, by the agent), turned on by the agent for a hub-managed install, and these
rules:

- **Staff sign in through the hub.** On a hub-managed install, staff roles (content.edit,
  content.publish, content.rollback, the GM roles, admin) count only in a session signed in
  through the hub, and they come from the ID token's `kc_roles` claim (the person's install
  roles, or a support grant's). Publish and GM roles also need `amr` to include `otp` (the hub's
  own second factor), so the game does not ask for its own code. `STAFF_EMAIL` and roles granted
  inside the game do not count there.
- **Staff roles are refreshed every 15 minutes**: the game server refreshes the session at the
  hub (it needs only outbound HTTPS). Changed roles apply at once; when the hub cannot be
  reached, staff roles drop while play goes on. Sessions with staff roles last 12 hours at most.
- **Revocation is state, not a single message.** Removing a member or changing their install
  roles sends `game.sign-out` at once and also records "person P's staff sessions on this
  install are not valid before T", which the hub sends with every hello until the agent confirms
  (2.4). A machine that was offline gets it when it comes back; a back-channel call from the hub
  would not reach a self-hosted game behind a home router.

What the hub checks before it signs an editor in, on our side, where it cannot be patched out:
the person is a member of the customer that owns the install and has install roles there, or
holds a live support grant for it; two-step is done; the customer's plan is active; for a
self-hosted install, its licence is active; the install is not lapsed.

### 6.2 Hosted and self-hosted editors

- **Hosted**: the customer opens `https://<their game>/editor/`, presses **Sign in with
  KichiCreator**, signs in at the hub (or is signed in already) and comes back signed in. The
  editor and its server are ours; there is nothing on the customer's side to crack.
- **Self-hosted**: the same flow, with the install on their machine. Editing needs the hub:
  staff roles last 15 minutes past the last refresh. The editor's own checks (3.3) back it up.
- **The editor app (H3)**: signs in at the hub through the system browser (PKCE and a loopback
  redirect), lists the customer's installs and opens the chosen one; that install's sign-in
  completes without typing, since the hub session exists.
- **Not hub-managed** (builds from the repository: the owner's own server app today, and the
  engine run without the hub): nothing changes. The game's own accounts and `STAFF_EMAIL` work
  as now.

### 6.3 Players

- The game's own accounts stay as they are: email and password, play first, Google, Discord and
  the rest (B3.1c), the second password, deletion. Nothing about players moves to the hub.
- **The hub as an optional player provider**, for the launcher: the same `kichicreator`
  provider, turned on for players by the game's owner in the editor's settings. A player's hub
  account is a `people` row with no customer, made with the same age check and consent rules
  as accounts, with the same export and deletion. At a game's first sign-in, that game's own
  first-sign-in step runs, as for any provider (its terms, its age question).
- **Privacy between games**: the hub gives each game a different subject for the same player
  (pairwise identifiers), and the email only when the player agrees at that game's first
  sign-in, so games cannot match players across games.
- **A deleted hub account**: the games that hold the player's pairwise subject are told (2.4),
  so they unlink it. The player's account at each game is that game's to delete, and the hub
  says so when the player deletes their hub account.
- **The launcher** signs in to the hub once (a public client with PKCE), lists the games that
  chose to be listed and whose plan includes it, and opens each game's web client, where the
  sign-in with the hub completes without typing.

## 7. Operations

### 7.1 Running the hub

- **At first** (while building, with our own test game only): **one machine** runs the hub API,
  hub-web, the staff console, its Postgres and the signer, with WAL archived to object storage
  at the other company, a nightly base backup, and a script that builds a new hub machine from
  nothing and restores it (H7h). Games do not stop when the hub does (2.5), so one machine is
  safe while no one pays.
- **Before the first paying customer: two machines**, the second at the second hosting company
  (7.4), holding a streaming replica and a second gateway; agents connect to either. Failover
  is by hand at first (promote the replica, move the hub's addresses), written down and
  practised every month, so the company-outage path is used all the time.
- **Hub releases** (H7j): database migrations expand first and contract a release later, so two
  versions run on one schema; one machine at a time, its agents moving to the other gateway; a
  health check after each, and the previous version back by itself if it fails.
- **Separate addresses**: the marketing pages are static files on a CDN, and
  `agents.<hub domain>` has an address of its own, so a flood at the website does not reach the
  agent gateway.
- **The hub's backups**: as a game's (WAL, nightly base, locked), encrypted with a key held both
  in the KMS and offline with the root shares, kept 30 days. A monthly copy kept 12 months holds
  only the billing and audit tables, so deleted people are gone from every backup within 60
  days. Invoices live at the billing provider; a monthly export is kept for as many years as the
  owner's tax rules ask.
- **Availability target** at first: 99.5 percent for the hub (about 3.5 hours a month). The
  games' availability does not depend on it.
- **A status page** on another host, fed by the outside probe per region and per hub service,
  with an incident template; the panel shows a notice to the customers of an affected machine.

### 7.2 Rolling out engine updates

1. Every push runs the checks and tests, as today. A release is cut only from a signed version
   tag on the protected main branch (H4); changes to the workflow files need the owner's review.
2. The release job builds the **engine image** (the server's production code only: no
   modules/opening, none of the test game's art, `GAME_WORLD` empty, so a new game starts from
   the starter field), the Postgres and sidecar image, the self-host builds and the agent, and
   writes their digests in a manifest with the next sequence number. The test game keeps the
   current image of its own.
3. **Signing is a separate step**: the owner's signing tool fetches the manifest, checks that the
   tag is signed and its commit is on main, shows the digests, and signs with the release key
   (a touch on the owner's hardware key). Each signed manifest is added to an append-only list
   in object storage. The **floor**, signed by the release key or the root, names the lowest
   allowed sequence and any withdrawn release; agents refuse below it.
4. **Beta**: a canary install (a copy of the test game restored from its backup, played by
   bots) and the customers who chose beta get it first, for at least 48 hours.
5. **Stable, in waves**: 5 percent of hosted games (the owner's live game among them), then 25,
   then all, a day apart, each game in its own update window. A wave stops by itself when its
   crashes or rollbacks are more than twice the usual, and staff decide whether to go on.
6. Self-hosted agents follow the same channels: each installs in its window if its owner turned
   on automatic updates, otherwise the panel offers the update.
7. **Agent releases** roll out the same way: our machines first, then 5, 25 and 100 percent of
   the rest, halting by itself when agents fail to come back. The previous agent stays on the
   machine, and a small supervisor (the systemd unit, or the server app's launcher) switches back
   to it if the new one has not completed a hello within 5 minutes. On the process runner the
   games are the agent's children, so an agent update waits for the update window and gives the
   players the countdown; an agent crash restarts its games, as the server app does today.
8. The hub keeps the last 10 stable releases, so a game can move down among them (4.5).

### 7.3 What we watch and alert on

The agents' heartbeats and the hub's own metrics go to a small metrics and alerting stack on an
ops machine (Prometheus or VictoriaMetrics, Grafana, an alert manager). Our machines' logs go to
a log store, kept 14 days (2.4). An outside probe opens every hosted game's `/healthz` through
its public name each minute. Alerts go through a paging service with an on-call rota that
escalates to a second person (question 11), and the alert manager sends a heartbeat to an
outside dead-man's switch, which pages when it stops.

| Where    | Alert when                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hub      | API errors over 1 percent for 5 minutes; slow answers; replica lag over 1 minute; WAL archive older than 5 minutes or base backup older than 26 hours; the signer failing or at its caps; billing webhooks failing; agent links down by over 20 percent in 5 minutes; a TLS certificate ending within 14 days; an online key's certificate ending within 45, 30, 14 and 7 days |
| Machines | one of ours offline over 2 minutes; disk over 80 percent (warning) or 90 (page); memory pressure; CPU taken by the hosting company's other tenants; a frozen machine; the hosting company's maintenance notice                                                                                                                                                                 |
| Games    | a crash loop (three restarts in ten minutes); WAL older than 10 minutes, a spool over half its cap or a broken chain; no base backup in 26 hours; a failed restore test; an install's quota at 80 or 95 percent; slow ticks that last (over 100 ms for 10 seconds, design 2.26.3); the outside probe failing for 3 minutes; an update rolled back                              |
| Security | many failed sign-ins for one person or from one address; enrolment code guesses; two copies renewing one install; two live links on one key; a second version of a backup file; an escrowed key opened; a broken audit or signer log chain; a staff action from outside the VPN; a refused command (bad signature, replay)                                                     |

Customers get their own alerts in the panel and by mail (by push later, H6d): their game
crashed, a backup failed, the quota is nearly full, the licence ends soon, an update was rolled
back.

### 7.4 Disaster recovery

| What fails                                        | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Target                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| A game machine                                    | after 10 minutes offline, with the hosting company's API agreeing, staff press **Rebuild elsewhere** (automatic later). First the fence: the machine is powered off through the hosting company's API, and its key and storage credentials are revoked. Then each install is made on the region's spare room from its backup (by version id) and its certificates, and its name is moved. If the old machine was only cut off, it comes back to `revoked`, parks its installs and never archives again | each game back within 1 hour, about a minute of play lost |
| The hub                                           | games keep running; the replica is promoted, or a new hub machine is built and restored from backups                                                                                                                                                                                                                                                                                                                                                                                                   | 4 hours at first, 1 hour with two machines                |
| Object storage                                    | games keep running; WAL waits in each install's spool up to its cap, then the chain is marked broken and a fresh base backup follows when storage is back; an alert                                                                                                                                                                                                                                                                                                                                    | back when the storage is, with a gap past the cap         |
| The hosting company (an outage, a closed account) | the setup script and the backups do not depend on it: the games are rebuilt at a second company from their backups                                                                                                                                                                                                                                                                                                                                                                                     | 1 day                                                     |
| The KMS (a closed account, a deleted key)         | the offline escrow key, with the root shares, opens the games' backup keys and the hub's backup key; they are sealed again to a new KMS key                                                                                                                                                                                                                                                                                                                                                            | 1 day                                                     |
| An online key leaks                               | revoke it (a root-signed, numbered list reaches every online agent at once), certify a new one, and look in the signer's log for what it signed                                                                                                                                                                                                                                                                                                                                                        | hours                                                     |
| A key ceremony is late                            | nothing stops: the next keys were certified 30 days early, alerts start at 45 days, hosted licences do not lapse by date, and any two of the three root shares can hold the ceremony                                                                                                                                                                                                                                                                                                                   | none                                                      |
| The root key leaks                                | a new root in a forced agent and game release, and every machine enrolled again                                                                                                                                                                                                                                                                                                                                                                                                                        | days, which is why the root stays offline in shares       |

Drill every three months: rebuild the hub and one machine's games at the second company, and
open one game's backup with the offline escrow key.

### 7.5 Abuse and takedowns

Hosted games serve their customers' art, chat and pages under our games domain, and the hosting
company acts against its own customer, which is us. So, before the first hosted customer (H7l):

- an `abuse@` address and a form on the website; a registered copyright (DMCA) agent and a
  written notice, takedown and counter-notice process (question 13); acceptable-use rules in the
  terms;
- **suspend a game for abuse** (support or security staff): the game goes into maintenance and
  Caddy serves a notice page on its domains; no data is removed; it is in the audit log and shown
  to the customer, who can answer;
- tickets from a hosting company go to on-call at once and are answered within their deadline
  (often 24 hours). Before choosing a hosting company (question 1), check its rules for resellers
  of game hosting.

## 8. Build order

Each block is sized for one builder in a few hours.

### 8.1 What the server app becomes

The H1 and H2 manager is the agent's first form:

- **`packages/agent`** takes the manager. `manager.ts` becomes one install's lifecycle
  (`install.ts`), and a new `agent.ts` holds many installs and the hub link. `state.ts` (the
  status and the restart-after-crash rule) stays as it is.
- **The process runner** (customers' machines, Windows, Linux without Docker): `postgres.ts`
  (embedded Postgres), `game.ts` (the game as a child process, its environment, the stop over
  IPC), `dump.ts` and `rotation.ts` (the 15-minute dumps and their thinning), `lock.ts` (one
  agent per folder). These move almost unchanged, with two changes. The game's environment is
  built from a list of allowed names, where `gameEnv` starts from the manager's own environment
  today. On Linux, when the agent runs as a service, each install runs as its own user (systemd
  `DynamicUser` or an account per install), so a game cannot read the agent's keys or another
  install's settings. On Windows the games run as the agent's user, and the self-host docs say
  plainly what that means.
- **The container runner** (our machines, and Linux customers with Docker) is new (H5d): the
  same lifecycle with containers, the WAL spool and the backup sidecar in place of the dumps.
- **`settings.ts` splits** into `agent.json` (machine id, where the keys are, the hub's address,
  the local policy) and one `install.json` per install (today's `app.json`).
- **`panel.ts` and `page.ts`** stay as the local panel. It adds the hub link's state, the
  licence's end date and **Connect to KichiCreator**.
- **`versions.ts`** (the H4 hook) is filled by H5f with signed releases from the hub, and by
  H4's GitHub releases for the owner's own use.
- **The server app** (the Windows and Linux zips) is the agent with the process runner, one
  install by default and the local panel, as today.

**Built as H5a (8 November)** (`packages/agent`, its README has the detail). Where the build differs
from the text above, or the text was silent:

- `agent.json` holds the list of installs for now (id and folder); the machine id, key location, hub
  address and local policy are added by H5b. The per-install file stays `data/app.json` (not renamed
  to `install.json`) so a server app folder keeps working as it is.
- The game's allowed environment names are `PATH`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ`, `TMPDIR`,
  `TEMP`, `TMP`, the Windows `SYSTEMROOT`, `WINDIR`, `COMSPEC`, `PATHEXT`, and `TWO_STEP` (the owner's
  documented switch). Other names from the agent's environment (for example `LOG_LEVEL`) no longer
  reach a game; a per-install list of extra names can come when an owner asks for one.
- The user per install is a `useradd` system account `kc-<id>`, not systemd `DynamicUser`, and it
  runs the install's Postgres as well as its game (so one install's database files are closed to
  another's). The install's `app.json` and backups stay the agent's (`0600`, `0700`): the game
  gets its secrets key and database address in its environment and does not need to read them, and
  the release token in `app.json` must not be readable by it. The server app turns the split off
  (`users: 'off'`) and runs as before.

### 8.2 The blocks

In build order. Every block can run alongside engine blocks; the four marked **engine files**
wait for any engine block in flight on the same files (8.3).

| Block                                          | What                                                                                                                                                                                                                                                   | Needs                                               | Done when                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **H5a** Agent package                          | `packages/agent` from the server app's manager; many installs, each with its own folder, Postgres and port; the game's environment from an allowed list; a user per install on Linux; the server app built on it                                       | nothing                                             | Two installs run side by side under one agent with their own databases and ports; a game sees none of the agent's environment and, on Linux, cannot read the agent's key or the other install's settings; the server app's tests pass unchanged; the Windows zip still builds and starts                                                                                                        |
| **H5i** Game door (engine files)               | the door grows status (with tick health), players, kick, sign-out, maintenance and licence reload, and a Unix socket; the public `/healthz` says only up; `TRUST_PROXY` takes an address; the server app's panel shows players and kicks               | nothing                                             | The server app lists players online and kicks one; the same calls work over the socket; the door still answers 404 to another address, to a proxy header and to a wrong token; the public `/healthz` shows only its status; a trusted address is believed and another is not                                                                                                                    |
| **H7a0** Auth-kit (engine files)               | the pure parts of modules/accounts moved into `packages/auth-kit` and re-exported from the SDK                                                                                                                                                         | nothing                                             | The accounts tests pass unchanged; modules still import only `@mmorpg/sdk` and the lint rule holds                                                                                                                                                                                                                                                                                              |
| **H8a** Licence library                        | `packages/licence`: key certificates with purposes, type labels, licences (with database, nonce and `hosted`), numbered revocation lists, the release floor, canonical JSON, the checks; test keys only                                                | nothing                                             | A good licence checks; one changed byte, an expired licence, one lasting over 14 days or outside its key's dates, another install's or database's, an uncertified or revoked key, a lower-numbered list, a licence signed by the command key (and a command by the licence key), and a root not ours are each refused                                                                           |
| **H5j** Machine setup and staging              | the machine script (Docker settings, XFS quota volume, nftables, WireGuard, SSH certificates, auditd, upgrade holds); a rented test machine as the repository's CI runner, with MinIO (object lock) and Pebble (a test Let's Encrypt)                  | the owner's accounts and test machine (question 12) | A fresh rented machine runs the script and comes up with live restore, small address pools, log limits, a project quota that stops a folder at its limit, and SSH only from the VPN by certificate; a CI job runs on it against MinIO and Pebble                                                                                                                                                |
| **H7a** Hub skeleton                           | `packages/hub`, `packages/hub-web`; sign-up with a confirmed email, sign-in, TOTP two-step with recovery codes, sessions, rate limits, the chained audit log                                                                                           | H7a0                                                | A person signs up, confirms the email, turns on two-step and signs in; a Google sign-in still asks for the hub's code; wrong passwords lock as in accounts; every action is in the audit log, and a changed or deleted entry is found by the daily check                                                                                                                                        |
| **H7s** Signer                                 | `packages/signer` with test keys: commands, licences and ID tokens under its rules (5.5); escrow opening; its own chained log                                                                                                                          | H8a                                                 | It refuses a licence over 14 days or past the cover, features beyond the plan, `hosted` for a machine not ours, a destructive command past its hourly cap, and a purge without a second approval; every signature is in its log, and a changed entry is found                                                                                                                                   |
| **H7b** Machines and enrolment                 | customers, memberships and roles; enrolment codes; the agent gateway (challenge, link leases, the old-link ping, freezing, the commands table); `packages/hub-protocol`                                                                                | H7a, H7s                                            | A machine enrols with a one-time code; a reused, expired or guessed code is refused; a reconnect after a silent drop is taken with no alert; two live agents on one key freeze the machine until an owner confirms; the hub lists machines online                                                                                                                                               |
| **H5b** Agent connects and reports             | key pairs, enrol, the link with backoff, hello and the state the hub sends back, heartbeat, events, usage                                                                                                                                              | H5a, H7b                                            | The owner's server app shows up in the hub with its install, state and players online, comes back by itself after the hub restarts, and after the network is cut without a close is back within a minute with no alert                                                                                                                                                                          |
| **H5c** Signed commands                        | the envelope checks and the seen-ids file, results and progress; lifecycle, announce, logs, backup now and restore on the process runner; the local policy                                                                                             | H5b, H5i                                            | Each command works from the hub; a replayed, expired, wrong-machine, badly signed, wrong-purpose or policy-refused command, an address outside the install's prefix and a sign-in setting naming an issuer are refused and logged on both sides; the Licence group cannot be switched off                                                                                                       |
| **H6a** Panel I: status and control            | hub-web's game panel: status, players online, start, stop, restart, announcements, live logs; fresh codes for dangerous actions                                                                                                                        | H5c                                                 | From the website the owner restarts their own server app, sends an announcement and watches the log live; a viewer can neither restart nor read logs                                                                                                                                                                                                                                            |
| **H7c** Plans (billing later)                  | plans and limits; the billing provider's checkout and customer portal; signed webhooks handled once and passed to the signer; the subscription's state and cover decide what is allowed; mails before an end                                           | H7a, H7s                                            | A test customer subscribes in the provider's test mode and the plan's limits apply; a failed payment goes to past due, then suspended at the end of the 14-day retry; a replayed webhook changes nothing; a cancel asks for a fresh code                                                                                                                                                        |
| **H7i** Metrics and alerts                     | the metrics stack, the alert rules of 7.3 that exist so far (each later block adds its own and their test), the log store with stripped game logs                                                                                                      | H5b                                                 | Each alert so far fires once in a test; a game log line with an email reaches the log store without it                                                                                                                                                                                                                                                                                          |
| **H5d** Container runner                       | game, Postgres and sidecar containers per install, their networks, the database role, cgroup limits, the disk quota and its warnings, the egress rules, Caddy on the host with its routes and the agent's yes for certificates                         | H5a, H5i, H5j                                       | On the test machine: 100 small installs run; no game can reach another's port, database or door; a kick and a sign-out reach a game through its socket; one over its memory is restarted alone while the others keep their tick; a stop saves everyone; a name not on the (stubbed) hub's list gets no certificate; `/metrics` is 404 through Caddy; the capacity table is filled               |
| **H5e** Off-machine backups                    | the WAL spool and the sidecar, encryption and both escrow copies, the nightly base, 30 days under object lock, hashes and version ids, restore to a time with undo, the weekly restore test; the process runner's uploads by pre-signed address        | H5d, H5c, H7s                                       | A restore to a time on another machine brings back the rows written before it and none after; archiving and restore work with all egress from the database container blocked; one install's credential cannot list, read or delete another's prefix; a file written over an old name is refused at restore and alerted; with storage cut, the spool stops at its cap and the game keeps running |
| **H7n** Hosting and DNS adapters               | the hosting company's API (create a server with first-boot data, the address check at enrolment, power off) and the DNS company's API, each with a fake for tests                                                                                      | H7b                                                 | Against the fakes, a server is created, enrols with its first-boot code, is refused from a wrong address, and is powered off; a record is set and changed; one real run against the test account                                                                                                                                                                                                |
| **H7d** Provisioning                           | placement by memory, CPU and disk with the reserve and the region's spare; create a game (slug name, DNS, install, sign-in client); small test installs that stop when idle; delete with a last backup, data kept 30 days; staff view                  | H5c, H5d, H5e, H7c, H7n                             | A customer on a hosted plan presses Create and plays at `<slug>.<games domain>` within 5 minutes; a machine without room in memory, CPU or disk, or the region's spare, is not chosen; a deleted game's last backup restores; an idle test install stops and Play from here starts it                                                                                                           |
| **H6b** Panel II: backups and players          | the backups list, back up now, downloads, restore to a time with undo, kick, maintenance mode                                                                                                                                                          | H6a, H5e                                            | From the website a customer takes the game back 20 minutes, then undoes it; a developer makes a restore point but cannot download it; a download asks for a fresh code and mails the owners; in maintenance only staff get in                                                                                                                                                                   |
| **H7e** Editor sign-in (engine files)          | the hub as an OpenID Connect provider (ES256 keys in the signer, discovery, a client per install, `kc_roles`, `amr`, pairwise subjects, the 15-minute refresh, staff revocations as state); the `kichicreator` provider and the staff rule in accounts | H5c, H7s                                            | On a hub-managed install the editor opens only through the hub with two-step; a member removed in the panel loses the editor at once, and one removed while the machine was offline loses it at its next hello; staff roles drop within 15 minutes of the hub being cut off while play goes on; a password-only staff sign-in gets no editor role there                                         |
| **H5f** Updates and rollback                   | the engine image; signed manifests with sequence numbers, the floor and the signing step; images as files; the update with a reflink rollback point and the health watch; automatic rollback; update windows; Postgres minor releases                  | H5d, H5e, H4                                        | An update that fails its health check rolls back by itself, with no network, to the data as it was at the stop; an unsigned or changed manifest and one below the floor are refused; a move down on a customer's machine waits for a local yes; the engine image holds none of the opening                                                                                                      |
| **H5k** Agent releases                         | agent releases in waves; the previous agent kept and the supervisor's switch back; on the process runner, agent updates in the update window                                                                                                           | H5f                                                 | An agent release that cannot reach the hub is switched back by itself within 5 minutes; a wave halts when agents fail to come back; on the container runner an agent restart touches no game                                                                                                                                                                                                    |
| **H5g** Domains                                | `domain.add` and `domain.remove`, the DNS proof check at the hub, Caddy's certificates on demand, the daily recheck, `PUBLIC_URL` at the next restart                                                                                                  | H5d, H7d                                            | A proven custom domain gets its certificate on the first visit; one without its TXT proof is refused; a removed domain gets no more certificates                                                                                                                                                                                                                                                |
| **H6c** Panel III: versions, settings, domains | version up or down, the update window, settings (public address, player limit), custom domains with the DNS check                                                                                                                                      | H6a, H5f, H5g                                       | A customer adds `play.example.com`, sees it checked and plays on it over HTTPS; a version down warns and offers the restore                                                                                                                                                                                                                                                                     |
| **H8b** Activation and renewal                 | install registration with the database id, licence issue, daily renewal with the nonce chain, install limits, the two-copies check, revocation in the renewal answer, test and trial licences, mails before the end                                    | H8a, H7c, H5c, H7s                                  | An install activates within the plan's limit and one over it is refused; a machine offline 13 days still runs; a revoked licence reaches an online game within a minute; two renewals from one nonce stop renewals and alert; a fresh database under the same install id does not fit                                                                                                           |
| **H8c** Checks in the engine (engine files)    | `core_install` and the database id; the game's checks at start and every hour; lapsed mode; `ctx.licence` for the editor module; licensed builds take role and staff rules from the licence; the plain-SQL export                                      | H8a                                                 | A lapsed live install lets nobody play or edit, still exports the whole game, and the SQL export loads into a stock postgres:16 with psql; a player can export and delete their account; a test licence lets in 10 players; a licensed build with no licence does not start and ignores `STAFF_EMAIL`; a hosted licence does not lapse by date and a licensed build refuses it                  |
| **H5h** Move a game                            | `install.move-in` and `install.move-out` with certificates, the name switch, the source's short forward, the old credential deleted                                                                                                                    | H5e, H5g                                            | A game moves between two machines; players see under 5 minutes of restart, no rows are lost, the certificate comes along, and the source can no longer write the install's prefix                                                                                                                                                                                                               |
| **H7f** Staff operations                       | move from the console, drain a machine, machine maintenance, rebuild a lost machine's games elsewhere with the fence                                                                                                                                   | H5h, H7n                                            | Turning a machine off for good brings its games back on the region's spare within an hour; a cut-off machine that comes back parks its installs and does not archive; staff moves raise no licence alarm; a maintenance run drains, notifies, moves or restarts, reboots and undrains                                                                                                           |
| **H7g** Passkeys and the staff console         | WebAuthn for the hub; `packages/hub-staff` on its own origin and VPN listener with separate staff accounts; second approvals checked by the signer                                                                                                     | H7a, H7s                                            | Staff cannot reach the console without a security key, and it does not answer on the public listener; a staff account cannot be made a member; a purge goes through only with a second staff's assertion; a customer can use a passkey instead of TOTP                                                                                                                                          |
| **H7m** Support access                         | the customer's support grant: one install, chosen roles, a set time; the roles in the staff account's ID token; every use logged and shown                                                                                                             | H7e, H7g                                            | A customer grants support one install for 72 hours; support opens its editor with those roles; the customer sees each use; the grant ends by itself                                                                                                                                                                                                                                             |
| **H7l** Abuse and takedowns                    | the abuse address and form, the takedown process, suspend a game for abuse with a notice page, hosting-company tickets to on-call                                                                                                                      | H7d, H7g, H7i                                       | A report from the form reaches on-call; staff suspend a game and its domains show the notice page, with no data removed and an entry the customer sees; lifting it brings the game back                                                                                                                                                                                                         |
| **H7h** Hub backups and rebuild                | the hub's WAL and nightly backups, the key in the KMS and offline, the monthly billing-and-audit copy, the script that builds a hub machine from nothing                                                                                               | H7a                                                 | A new hub machine built by the script restores the hub with under a minute lost; the monthly copy holds only billing and audit tables; a backup opens with the offline key                                                                                                                                                                                                                      |
| **H7j** Replica, failover and hub releases     | the second machine at the second company with the replica and a gateway; the written failover; the hub release procedure                                                                                                                               | H7h, H7b                                            | A failover drill moves the hub to the second machine and the agents reconnect by themselves; a hub release that fails its health check goes back by itself; a migration runs while the old version still serves                                                                                                                                                                                 |
| **H7k** Status page, probe and paging          | the outside probe, the status page with its template, panel notices per machine, the paging service, the dead-man's switch                                                                                                                             | H7i                                                 | Stopping the alert manager pages through the dead-man's switch; an alert not acknowledged reaches the second person; a game's probe failing shows on the status page and in that machine's customers' panels                                                                                                                                                                                    |
| **H8d** Self-host builds                       | the server bundled and minified in the single executable; downloads only for licensed customers, marked with the customer; the agent's automatic update                                                                                                | H8b, H8c, H5f                                       | A customer with the suite downloads, enrols and runs a live install; the same download with no licence does not start, and with a trial licence runs one test install                                                                                                                                                                                                                           |
| **H6d** Panel in the app                       | the panel inside the launcher's shell; push for customers' alerts                                                                                                                                                                                      | H6c, the launcher shell (B10.1, B11.1)              | A customer restarts the game from the Android app and gets a push when a backup fails                                                                                                                                                                                                                                                                                                           |

### 8.3 Order, and what runs alongside engine blocks

No engine block has to be done first. H5 to H8 live almost entirely in new packages
(`packages/agent`, `packages/hub`, `packages/hub-web`, `packages/hub-staff`, `packages/signer`,
`packages/hub-protocol`, `packages/licence`, `packages/auth-kit`) and in packages/server-app, so
they run alongside the engine blocks. Three things do wait:

- **H5f needs H4** (releases tagged on GitHub): an update needs a release to update to.
- **Blocks that change engine files** wait for any engine block in flight on the same files:
  H5i (packages/core: local-admin.ts, server.ts's `/healthz`, config.ts's `TRUST_PROXY`), H7a0
  (modules/accounts and the SDK), H7e (modules/accounts), H8c (packages/core, modules/editor).
  H7a0 is small and early, since H7a and so the first milestone wait on it.
- **The owner's accounts and a test machine** (question 12) come before H5j, and so before
  H5d: the builders' own sessions have no Docker, no cgroups v2 and no quota filesystem.

```text
start now:            H5a   H5i   H7a0   H8a   H5j (once the owner has the test machine)
first milestone:      H7a0 -> H7a -> H7b (with H7s) -> H5b (with H5a) -> H5c (with H5i) -> H6a
                      the owner's own server app is started, stopped and watched from the website
signer:               H8a -> H7s
hub side:             H7a -> H7c (with H7s)    H7a -> H7g (with H7s)    H7a -> H7h -> H7j (with H7b)
watching:             H5b -> H7i -> H7k
hosting:              H5a + H5i + H5j -> H5d -> H5e (with H5c, H7s) -> H7d (with H7c, H7n)
                      H7d -> H5g -> H5h -> H7f (with H7n)
                      H7b -> H7n          H5e -> H6b (with H6a)
updates:              H4 + H5d + H5e -> H5f -> H5k          H5f -> H6c (with H6a, H5g)
editor sign-in:       H5c + H7s -> H7e -> H7m (with H7g)
self-hosting:         H8a -> H8b (with H7c, H5c, H7s) -> H8d (with H8c, H5f)
                      H8a -> H8c
abuse:                H7d + H7g + H7i -> H7l
before paying customers: H7g, H7h, H7i, H7j, H7k, H7l, H5k, and the legal work below
```

The first milestone is useful on its own: the owner's game, running in the server app, is
controlled from the website. The test game moves from Railway to our machines after H7d, H7h
and H7i (the hub's backups and the alerts in place). It goes in the first stable wave; a canary
copy, not the live game, takes beta releases first (7.2).

Not in these blocks, for later: the launcher and its listing (with Google Play's rules, PLAN),
app exports built on the hub, customers' own modules (they need a sandbox first), the data
processing agreement and the terms for customers (legal work waits, owner), a tunnel or relay
for self-hosters behind home routers, a machine key held in a TPM (the review answers below).

## 8b. Additions, 8 November (owner: production)

- **Domains.** The public website is pocketms.com (W1 in PLAN: capabilities, documentation, a pricing page, a games page and a "Play the test game" button); the test game is play.pocketms.com; the hub and the game panel default to hub.pocketms.com. The website links into the hub for sign-in, applying and the panel.
- **Self-host licence applications (H7q).** Before launch, people apply on the hub for a self-host licence, permanent or timed (30, 60 or 90 days or a date). Staff approve or refuse in the staff pages; an approval gives a plan (H7c: self-host test, one live and one test install, a player limit) with no end or an end date, and the install then activates through H8b with the usual 14-day licences renewed until the plan's cover ends (a permanent plan has no end). An approved game is listed on the hub and on pocketms.com as a Test game with its Play link, from the public address its install reports; staff can hide it; a lapsed licence takes it off the list.
- **Payments with Stripe (H7p).** Billing no longer waits (owner: "Have a pricing page and create integration to stripe for setting up subscription or purchases"). The hub uses Stripe Checkout for subscriptions and one-time purchases (a permanent self-host licence), the Customer Portal for changes, and signed webhooks that drive the `subscriptions` table and the plan; the signer still checks the plan's state and cover (3, 5.5), so a payment never issues a licence by itself. Stripe Tax is on; Stripe is not a merchant of record, so sales tax and EU VAT registration are the seller's (the owner, personally); a lawyer or accountant should confirm before taking money. The game's cash shop keeps Xsolla (owner, web-payments).

## 9. Questions for the owner

Only what blocks a block. Each has a default, and work starts on the default until the owner
says otherwise.

1. **Which hosting company, for game machines and the hub?** (H5d, H5j, H7d) Default: Hetzner
   Cloud in Ashburn, US East, to match the launch markets (owner: the server on the US East
   coast), with dedicated-CPU servers for games, after checking its rules for resellers of game
   hosting and how it handles abuse reports. The hub's second machine at a second company.
2. **Where do backups live?** (H5e) Default: Backblaze B2, US East: S3-compatible, with object
   lock and keys limited to one prefix, and a different company from the machines.
3. **Domain names?** (H7a, H5g, H7d) Default: `kichicreator.com` for the hub and a separate
   games domain such as `kichi.games`, with DNS at Cloudflare (DNS only), and the games domain's
   Public Suffix List request sent the day it is bought. Until then, subdomains of a domain the
   owner already has.
4. **Billing provider?** (H7c; not needed until the owner asks for payments) Default: Paddle, a merchant of record: it is the seller to the
   customer and handles VAT and sales tax in every country, which fits selling as a person
   (owner, legal-entity). Its retry period after a failed payment set to 14 days. Stripe Billing
   if the owner would rather register for taxes and be the seller.
5. **Plans and their limits?** (H7c, H7d, H8b) Default, prices for the owner to set once H5d
   has filled the capacity and cost table (4.7):
   - Hosted Starter: 1 game (a live and a small test install), 100 players online, 2 CPU, 2 GB
     of memory, 20 GB of disk, 1 custom domain;
   - Hosted Pro: 1 game, 500 players online, 4 CPU, 8 GB, 100 GB, 3 custom domains;
   - Full Suite (self-host): 2 live and 3 test installs, the editor, updates, hub sign-in;
     backups to our storage as an add-on priced by stored size;
   - backups kept 30 days on every plan; a 14-day trial of Starter, a 14-day trial licence for
     one self-hosted test install, and no free plan.
6. **Self-hosting offline, and what a lapse stops?** (H8b, H8c, H7e) Default: licences last 14
   days and renew daily, so up to 13 days offline for play; editing needs the hub, and staff
   roles drop 15 minutes after it was last reached; every install of a licensed build needs a
   licence, test ones too; on a lapse, play and the editor stop, and the panel, backups, export
   and players' data rights keep working; we hold no copy of a self-hoster's backup key unless
   they turn escrow on.
7. **A hosted game after its plan ends?** (H7d) Default: lapsed mode for 30 days with export
   from the panel, then deleted; its backups are gone 30 days after that.
8. **Who holds the root key and the release key, and who is the second person?** (H8a with real
   keys, H5c and H5f in production) Default: the root split 2 of 3, two shares with the owner in
   two places and one with a second named person the owner trusts; the release key on the
   owner's hardware key with a spare in the second place, and the owner alone approves releases;
   test keys until then.
9. **Mail for the hub?** (H7a in production) Default: a transactional mail service (Postmark)
   on a `mail.` subdomain of the hub's domain; until then mail goes to the log, as the game
   does.
10. **How do we meet an attack on one game (DDoS)?** (H5d, H7d) Default: the hosting company's
    filtering, per-domain limits in Caddy and a spare address per machine, and an attacked
    game's `<slug>.<games domain>` put behind Cloudflare's proxy when it happens. The other
    choice is every game's name behind the proxy from launch, which also hides machine addresses
    but needs Cloudflare's paid custom-hostname product for custom domains.
11. **Who is on call besides the owner?** (H7k) Default: nobody at first: the paging service
    calls the owner and repeats; a second person on the rota before the first paying customer.
12. **Accounts and a test machine for the builders** (H5j, before H5d) Default: the owner opens
    the Hetzner, Backblaze and Cloudflare accounts and rents one test machine, which is
    registered as a CI runner of the private repository; the container runner's checks run
    there in CI, and no keys go into the builders' sessions.
13. **Who is the copyright (DMCA) agent?** (H7l, before the first hosted customer) Default: the
    owner, registered with the US Copyright Office using a mail-forwarding address so that a
    home address is not published.

## Review answers

Every finding of both reviews was taken into the document, most as given. Where the document
does something other than the suggested fix, here is why:

- **The machine key in a TPM** (licence binding): not in H8b. It needs native code on Linux and
  on Windows for a case the nonce chain and the database id now catch at a copy's first renewal.
  The hello can report hardware facts later if copies are seen.
- **A test mode that serves only the local network**: not used. A proxy on the same machine
  makes public traffic look local, which is again a setting and not a code change. Every install
  of a licensed build needs a licence instead, and a trial licence covers trying it out.
- **Download links that work once**: a pre-signed storage address cannot be limited to one
  use. Each click gets a new address that lasts 5 minutes, and the dump is removed after a day.
- **The rollback point as a plain copy of the data folder**: a reflink copy instead. It is
  instant whatever the database's size, where a plain copy is quick only for small ones.
- **One uploader per machine with the machine's credential**: a sidecar per install with a
  credential per install instead, so that no machine-wide credential exists and a fence or a
  move can revoke one install's access alone.
- **The agent reading `/metrics` on the container network**: the agent is not on that network.
  It reads the tick health through the door's socket.
- **Games that outlive the agent on the process runner**: not done. Agent updates wait for the
  update window instead, and a crash restarts the games, as the server app does today.
- **A separate user per install on Windows**: not done, because the server app runs without
  administrator rights there. The risk is stated in the self-host docs.
- **A capacity table with measured numbers now**: nothing has been measured yet. The table is
  laid out with its floor, and H5d fills it in before prices are set.
- **Every game behind the DNS company's proxy from launch**: left to the owner as question 10,
  because custom domains would then need a paid product.

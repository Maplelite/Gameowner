# Part 5: Operations (2.26)

[Contents](../design.md)

## 2.26.1 Channel-ready hooks (scaling decision)

v1 runs as one process. These hooks cost almost nothing now and let channels and a world
service be added later without a redesign.

- `world_id` and `channel_id` exist in config and in every session, default 1 and 1. friends and
  chat show the channel from the session.
- Simulation space ids are globally unique (uuid), never process-local counters.
- The event bus has two scopes, local and global. In v1 both are in-process. A module marks which
  events are global (party, guild, presence, whisper, auction, mail, `faction.changed`).
- A manifest flag `sharedState` marks modules whose data needs one writer across processes
  (parties, guilds, auction, mail, chat whispers, friend presence). In v1 they run in the same
  process.
- The session registry table `character_sessions` (character_id unique, world_id, channel_id,
  process_id, heartbeat) enforces one live session per character with a database constraint, so
  a second login anywhere is caught.
- No module caches shared rows without an invalidation event.
- Not in v1: cross-process interest management, player hand-off between processes, load
  balancing.
- **Acceptance:** two server processes on one database refuse a second login for the same
  character, and party membership changes stay transactional.

## 2.26.2 Sessions and disconnects

- A login on a second device ends the first session after it saves.
- **Reconnect token.** A dropped client can resume within a grace window (default 30 seconds)
  with the same state.
- **Combat logout.** If the character dealt or took damage in the last 10 seconds (the
  `combat.in-combat` condition), it stays in the world for those seconds, then saves and leaves.
  Otherwise it leaves immediately after a save. Both values are config.
- Idle timeout is configurable (default 30 minutes without input).
- Reconnecting clients back off with jitter. Mobile backgrounding counts as a disconnect and
  resumes by token.

## 2.26.3 Tick load and shutdown

- **Tick budget.** A tick has 50 ms. Slow ticks raise a metric. Under sustained overload (default
  over 100 ms for 10 seconds) the server sheds non-critical work in a configured order (fx,
  cosmetic regen, AI tick rate) and stops accepting logins. Input, simulate and replicate are
  never skipped.
- **Graceful shutdown.** Announce with a countdown, stop logins, flush write-behind, save every
  character in transactions, close connections with a restart reason code, then release
  sessions. Crash recovery clears sessions with stale heartbeats. A boot that fails part way
  undoes exactly what it started (Review C2).
- **Maintenance mode** lets only configured roles log in.

## 2.26.4 Client and content delivery

- The handshake carries protocol version, client build and content version. A configured
  minimum client build refuses old clients with an update message.
- Content bundles (map chunks, atlases, audio) are served over HTTP at content-hash URLs with
  long cache lifetimes. Clients download only changed hashes.
- A publish sends `content.updated`. Clients fetch what changed and apply it at the next map
  change, or at once for safe data such as strings. Field maps switch versions as in 2.7.

## 2.26.5 Content schema migrations and hot reload

- Every module content schema has a `schemaVersion` and ships pure migration functions. Published
  content versions are immutable. On load the server upgrades older content in memory through
  the migrations and never rewrites the stored version, so rolling back to any of the last 20
  versions works.
- Rollback to a version made with a newer schema than the running module is refused with an
  error naming the module.
- **Hot reload.** A module declares `serialize` and `restore` hooks for its runtime state, and a
  `stateVersion`. If its state version is unchanged, entities survive the reload. If not, it
  restarts and rebuilds state from persistence. A module can declare `requiresRestart`. A reload
  that fails puts the previous version back.

## 2.26.6 Localization

- Every player-visible string in content is a localized string type (key plus default text).
  Translations are rows in the core string table (key, locale, text), edited in the editor.
  Server messages send keys and parameters, never built English sentences. The client picks the
  locale, formats numbers and dates with `Intl`, and falls back to the default locale.
- The editor shows missing translations per locale. Publish can warn or block on missing strings,
  per config.
- English ships first (questionnaire).

## 2.26.7 Account security and privacy

- **Accounts.** Email verification and password reset use single-use expiring tokens sent through
  the mailer interface (logged to the console in development). The email need not be confirmed
  to play (B3.1c, owner: "Play first, plus Google"): until it is, the account cannot trade, send
  mail, use the auction house or the cash shop, reset its password or turn on an authenticator
  app, and staff roles do not count. The address's owner makes an account someone else
  registered theirs with a password reset, which removes what was set up before the email was
  confirmed. Login has per-account and per-IP rate limits with growing delays. Passwords need at least 10 characters. Session tokens rotate.
  Terms acceptance is stored with its version. Only hashes of tokens are stored.
- **Editor and GM access.** Roles come from platform roles: `content.edit`, `content.publish`,
  `content.rollback` and the GM roles. HTTP requests are authenticated through the kernel auth
  hook, and routes declare the permission they need (Review D17). Two-factor sign-in (TOTP) is
  required for publish and GM roles in production and off in development (questionnaire). The
  editor API uses SameSite cookies, CSRF tokens, an allowed-origin list and standard security
  headers.
- **Data rights.** An export endpoint returns an account and its characters as JSON. Account
  deletion soft-deletes, then a purge job after a configurable period (default 30 days) removes
  personal data, anonymizes logs and releases names. Chat and whisper logs follow a retention
  limit (default 30 days). Reports are kept until resolved plus 90 days. These are defaults for
  the operator to review against local law.
- **Deletion, as built (B3.2b).** A player deletes the account in the game with the password,
  or from a web page through a mailed link (Google Play asks for both). The account is signed
  out everywhere and cannot play; inside the window it can sign in only to keep the account
  (its session reaches nothing else, staff roles included), and its email stays taken so it
  can always be kept. The purge marks the account (no sign-in from then on), replaces its
  email with `[deleted]` in the logs, and runs `account.purged` with every module's purge
  awaited (characters purges every character with `character.purged`, taking each one's
  names out of the log entries about it; security drops its logins and flags; the editor its
  leases and its name on assets). The account row goes last, so a purge that fails or is cut
  short runs again. A mention is replaced only as a whole value, and names only in the
  entries about the account and its characters, so other players' entries stay whole. With
  backups kept 30 days, deleted data is gone from them within 60 (owner,
  backups-and-retention).
- **Sign-in providers (B3.1c).** Google, Discord, Apple, Twitch, Facebook or any OpenID Connect
  or OAuth 2 service, turned on in the editor's settings screen with the owner's own app (client
  secrets are secrets there). The authorization code flow with PKCE, a single-use state and
  nonce bound to the browser, and ID tokens checked against the provider's keys. A sign-in is
  keyed by the provider's id for the person, never the email; a provider's email reaches an
  existing account only when both sides confirmed it, and an account that never confirmed it
  is taken over. A first sign-in is a sign-up (the age check and consent below); an account
  with an authenticator app types its code. Provider tokens are not kept. Apps hand the
  server an ID token (B11.1).
- **Sign-up (B3.2b).** The player accepts the terms and the privacy policy, each stored with
  its version, and accepts again before playing when either changes (owner, launch-markets: a
  consent step from day one). A neutral birth-date question with the player's country turns
  away players under 13, or under the country's own age for online services (GDPR article 8,
  up to 16), and only that the check passed is stored (owner, minimum-age). The policies are
  pages the game server serves, filled in from settings with the game's and the operator's
  names; the Play data-safety answers are in `docs/legal/play-data-safety.md`.

## 2.26.8 Editor roles, drafts and GM support

- **Drafts.** Each content row carries a revision. Saves use optimistic concurrency, and a
  conflict shows both versions at row level. Maps get a lease lock (5 minutes, renewed while
  open) with the editor's name visible. Publishes are serialized by a database advisory lock, and
  the diff shows author and time per change. The content audit table records every edit with its
  author (Review C3).
- **GM support.** admin reads `inventory_ledger` to trace any item instance. A restore is a normal
  give command with a reason and an audit entry. Character restore (5.2.5) and nightly database
  backups cover the rest.
- **Auto-hunt.** The client marks auto-hunt inputs with an action bit. The server treats them as
  normal input for validation and rate limits, can disable auto-hunt per region or in PvP zones,
  and never treats the mark as proof of botting.

# accounts

Login, sessions, email verification, password reset, two-factor sign-in for staff, the
second password at character select (design 2.7, 2.26.7, B3.1b), the legal and store
rules (B3.2b): the privacy policy and terms pages, the age check and consent at sign-up,
and deleting the account; and (B3.1c) playing first and confirming the email later, and
signing in with Google, Discord and other providers. Foundation layer; no module
dependencies. Implements the kernel auth hook for WebSocket connections (single-use
tickets) and HTTP requests (session cookie).

## HTTP routes (under `/api/accounts`)

| Route                                                                       | Access    | Limit             | Does                                                                                                                                                                                      |
| --------------------------------------------------------------------------- | --------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /terms`                                                                | public    |                   | Current terms and privacy policy versions                                                                                                                                                 |
| `GET /sign-up`                                                              | public    |                   | The game's name, both versions with their page links, and the countries                                                                                                                   |
| `GET /legal/privacy`, `/legal/terms`, `/legal/delete`                       | public    |                   | The privacy policy, the terms and the deletion page, as HTML                                                                                                                              |
| `POST /register` (see below)                                                | public    | 10, 1/5 s         | Creates an account and mails a verification link                                                                                                                                          |
| `POST /consent` `{ terms, privacy }`                                        | signed in | 5, 1/2 s          | Accepts the current versions again after they changed                                                                                                                                     |
| `POST /delete` `{ password, totp? }`                                        | signed in | 5, 1/5 s          | Deletes the account: signed out everywhere, purged after the window; with no password, 202 and a mailed link                                                                              |
| `POST /delete/cancel`                                                       | signed in | 5, 1/2 s          | Keeps an account being deleted                                                                                                                                                            |
| `POST /delete/request` `{ email }`                                          | public    | 3, 1/20 s         | The web page: mails a deletion link; always answers 202                                                                                                                                   |
| `POST /delete/confirm` `{ token }`                                          | public    | 10, 1/s           | The link deletes the account, as from the game (single use)                                                                                                                               |
| `POST /verify` `{ token }`                                                  | public    | 10, 1/s           | Confirms the email (single use)                                                                                                                                                           |
| `POST /verify/resend`                                                       | signed in | 3, 1/50 s         | Mails a fresh confirmation link while the email is not confirmed; always 202                                                                                                              |
| `POST /login` `{ email, password, totp?, trustDevice? }`                    | public    | 30, 2/s           | Sets the `mmorpg_session` cookie, `mmorpg_device` when it is missing, and `mmorpg_trust` when `trustDevice` came with a correct code (B3.1e)                                              |
| `POST /logout`                                                              | public    | 20, 2/s           | Revokes the session and clears the cookie                                                                                                                                                 |
| `POST /rotate`                                                              | signed in | 10, 1/s           | Replaces a session token older than the rotation age                                                                                                                                      |
| `POST /password/forgot` `{ email }`                                         | public    | 5, 1/10 s         | Mails a reset link to a confirmed email only (any email where confirmation is not asked for); always answers 202                                                                          |
| `POST /password/reset` `{ token, password }`                                | public    | 10, 1/s           | Sets the password, signs out every session and game connection; `removed` says what went (see play first)                                                                                 |
| `GET /me`                                                                   | signed in | 200, 50/s         | Account, roles, `mfa`, `verified`, `password` (has one), linked `identities`, second password, consent, `purgeAfter`                                                                      |
| `POST /ticket`                                                              | signed in | 10, 1/s           | A one-minute, single-use ticket for `core.hello`                                                                                                                                          |
| `POST /totp/setup`, `POST /totp/enable` `{ code }`                          | signed in | 5, 1/2 s          | Two-factor enrolment, once the email is confirmed (403 `email_unconfirmed` before)                                                                                                        |
| `POST /totp/verify` `{ code, trustDevice? }`                                | signed in | 5, 1/2 s          | The authenticator code typed in a session already signed in (the editor's two-step prompt); the session then counts as one that used a code. `trustDevice` trusts the browser too (B3.1e) |
| `GET /trusted-devices`                                                      | signed in | 20, 2/s           | The account's trusted browsers: browser name, rough network, first and last use, whether it is this one (B3.1e)                                                                           |
| `POST /trusted-devices/remove` `{ id }`, `POST /trusted-devices/remove-all` | signed in | 10, 1/s; 5, 1/2 s | Remove one or all; their trust cookie is cleared on this browser (B3.1e)                                                                                                                  |
| `POST /second-password` `{ secondPassword, current? }`                      | signed in | 5, 1/2 s          | Sets the second password, or changes it with the current one                                                                                                                              |
| `POST /second-password/verify` `{ secondPassword }`                         | signed in | 10, 1/s           | This session has typed it                                                                                                                                                                 |
| `POST /second-password/remove` `{ current }`                                | signed in | 5, 1/2 s          | Removes it, where the game does not require one                                                                                                                                           |
| `POST /second-password/forgot`                                              | signed in | 3, 1/20 s         | Mails a link that replaces it                                                                                                                                                             |
| `POST /second-password/reset` `{ token, secondPassword }`                   | public    | 10, 1/s           | The link sets the new one (single use); every session types it                                                                                                                            |

The sign-in routes (B3.1c) are under `/api/accounts/oauth`; `:provider` is `google`,
`discord`, `apple`, `twitch`, `facebook` or `other`. A provider that is not turned on does
not exist: its routes answer 404. Every answer says `cache-control: no-store`.

| Route                                       | Access    | Limit    | Does                                                                                                                     |
| ------------------------------------------- | --------- | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /oauth/providers`                      | public    | 30, 5/s  | The turned-on providers, `{ id, label }` only, for the buttons                                                           |
| `GET /oauth/:provider/start`                | public    | 20, 1/s  | Sends the browser to the provider's page; sets the short `mmorpg_oauth` cookie                                           |
| `GET /oauth/:provider/callback`             | public    | 30, 2/s  | The redirect address: signs in, and sends the browser on to the client's `/account/sign-in`                              |
| `POST /oauth/:provider/link`                | signed in | 5, 1/5 s | `{ url }` of the provider's page, to link it to this account                                                             |
| `POST /oauth/:provider/unlink`              | signed in | 5, 1/2 s | Removes a linked sign-in, unless it is the last way in                                                                   |
| `POST /oauth/:provider/delete` `{ totp? }`  | signed in | 5, 1/5 s | `{ url }`: signing in there again deletes the account (no password to type)                                              |
| `GET /oauth/pending`                        | public    | 20, 1/s  | What the last step asks (the cookie names it)                                                                            |
| `POST /oauth/finish` (see below)            | public    | 20, 1/s  | The last step: the sign-up answers, or the authenticator code (with `trustDevice`, the browser is trusted too); signs in |
| `POST /oauth/:provider/nonce`               | public    | 30, 2/s  | A single-use nonce for an app's own sign-in                                                                              |
| `POST /oauth/:provider/token` `{ idToken }` | public    | 30, 2/s  | An app's own sign-in: the provider's ID token; signs in as `/login` does, or 202 with the last step                      |

Limits are the kernel's per-route rate limit (a burst, then the sustained rate), counted
per address on public routes and per account on signed-in ones (tries without a session
count per address); over it the answer is 429 `rate_limited`. The server config
`routeRateLimits` can replace any of them. Errors answer `{ error, messageKey, params? }`;
a lockout adds `Retry-After`.

## Legal pages (B3.2b)

`GET /api/accounts/legal/privacy`, `/legal/terms` and `/legal/delete` serve the privacy
policy, the terms of service and how to delete an account, to anyone: the store listing
and the sign-up form link to them. Claude drafted the text with no legal review (owner,
privacy-terms-authorship); it says what the engine does, and its retention numbers are
the design's defaults for the operator to review against local law (design 2.26.7). The
Play data-safety answers that match it are in
[docs/legal/play-data-safety.md](../../docs/legal/play-data-safety.md).

- The text is string keys (`accounts.legal.<page>.<section>.heading` and `.body`), so the
  editor's Text tab can change or translate it. A body is paragraphs split by a blank line;
  lines starting with `- ` make a list; links and email addresses become links.
- Nothing names the game or the operator but the `legal` settings: `gameName` (the working
  title "Sample Realm" until the lore names the game), `operatorName` (the owner's own legal
  name, owner legal-entity), `contactEmail`, `address`, `effectiveDate`, `backupDays` (30)
  and `characterDays` (7, as characters' `recoveryDays`), and `siteUrl` for links (empty: the
  same server). Unset names show "(not filled in yet)", and a production server warns at
  start. Emails and the two-factor label name the game from `gameName` too.
- Each page shows its version. Raise `termsVersion` or `privacyVersion` when its text
  changes: every player accepts it again before playing.

## Sign-up: age check and consent (B3.2b)

`POST /register` takes `{ email, password, acceptTerms, acceptPrivacy, birthDate, country }`.

- **Consent** (owner, launch-markets: a consent step from day one). `acceptTerms` and
  `acceptPrivacy` are the versions the form showed (`GET /sign-up`); both are stored with
  when they were accepted. When either version changes, `GET /me` says `consent.needed`, the
  game ticket answers 403 `consent_required`, and `POST /consent` accepts the new ones. The
  only cookies are the session and device cookies, both needed, so there is no cookie banner;
  optional push notifications ask for their own consent (B8.21).
- **Age** (owner, minimum-age: 13 and up, simple check). A neutral question: the form asks a
  birth date (`YYYY-MM-DD`) and a country (ISO code; clients name them in the player's
  language) and never says an age. Under `minimumAge` (13), or under the country's higher
  age (`minimumAgeByCountry`, the GDPR article 8 ages from 14 to 16, defaults to review; a
  country only ever raises the general age), counted on today's UTC date, the answer is
  403 `age_refused`, no account is made, and the `mmorpg_signup` cookie turns that
  browser away for `ageRetryHours` (24) whatever date it tries next. Only that the check
  passed is stored (`age_checked_at`): no birth date, no country. Accounts made before B3.2b
  have no check (the open beta is wiped at launch). Every way to make an account calls
  `service.checkAge` (B3.1c's sign-in with Google and Discord too). Nothing else is limited.

## Deleting an account (B3.2b)

Google Play asks for deletion inside the game and from a web page; design 2.26.7 for a soft
delete, then a purge after a configurable window.

- **In the game:** `POST /delete` with the password (and the two-factor code, and the second
  password once per session when the account has one). **On the web:** `GET /legal/delete`
  explains it and points at the client's `/account/delete` page, which posts the email to
  `POST /delete/request`; the mailed single-use link (`deletionLinkMinutes`, 60) confirms with
  `POST /delete/confirm`. Accounts that sign in only with Google or Discord (B3.1c) use the
  link, or sign in with that provider again (below).
- Either way the account is marked (`deletion_requested_at`), every session and game ticket
  ends, its game connections close (`accounts.disconnect.deleted`), the player is mailed the
  date, `account.deletion-requested` is emitted and the audit log notes it.
- **The recovery window** (`deletionDays`, 30): the account can still sign in, only to keep it
  (`POST /delete/cancel`, which emits `account.deletion-cancelled`) or sign out. Its session
  reaches only `GET /me` and `POST /delete/cancel` (the auth hook sees the route): every other
  signed-in route of every module answers 401, so it cannot play, change its characters or
  security, or use staff roles. Its email stays taken meanwhile, so it can always be kept. With
  backups kept 30 days (owner, backups-and-retention), deleted data is gone from them within
  60 days; a longer window breaks that promise.
- **The purge** (the `purge-deleted` job every hour; `accounts.purge` from the console):
  first the account is marked (`deleted_at`): it can no longer sign in or be kept, and its
  email is free to sign up with. Its email leaves the logs (`audit.anonymize`: as a whole
  value, in the audit log and as the author of content versions and edits). Then
  `account.purged`, with `events.emitAndWait`: characters purges every character of the
  account (each with `character.purged`, so every module drops its rows) and its slots and
  dice; security its logins and flags; the editor its leases and its name on assets. Only
  when every module succeeded does the row go, with its sessions, tickets, tokens, roles and
  failed sign-in counts. A purge that fails, or a server that stops part way, leaves the
  account marked, and the next run tries again (each module's purge is safe to run twice).
  `tests/integration/privacy.test.ts` fails when a table that names an account or a
  character is not covered, or when a text column still holds the email or a name.

## Play first (B3.1c)

The owner's pick (30 October): "Play first, plus Google". A new player plays at once; the
confirmation link is still mailed (`verifyHours`, 48) and can be sent again from the
account (`POST /verify/resend`). Until the email is confirmed the account cannot:

- trade (B7.6), send mail (B6.4), use the auction house (B7.10) or buy in the cash shop
  (B7.11). Those modules are not built yet; they ask before an account acts, and refuse with
  the string key `accounts.error.email_unconfirmed`;
- reset its password: `POST /password/forgot` sends no reset link to an unconfirmed email (it
  may be mistyped, or someone else's): where confirmation is asked it mails a fresh
  confirmation link instead (saying a new password was asked for) and still answers 202, so it
  reveals nothing; a reset link confirms the email (it proves the mailbox) and clears what was
  set up before; nor a second-password reset (403 `email_unconfirmed`);
- use staff roles: roles in `totpRoles` count only for a confirmed email, so a role granted
  by email (`accounts.role`) never reaches whoever registered that address first;
- turn on an authenticator app (403 `email_unconfirmed`): it would lock the address's owner
  out of an account someone else registered with it.

**Only where mail is set up (B3.1f).** The setting `emailConfirmation` (Settings, accounts)
says when all this holds: `auto` (the default) asks for a confirmed email only while the
server's mail mode is `smtp`, read at the moment it matters, so setting mail up later turns
it back on; `always` asks for it; `off` never does. While it is not asked for, nothing above
waits: staff roles count without a confirmed email (the authenticator code still applies
where it is required; with `off` they still wait for it while mail is set up, so `off` lifts
only the player features there), players get every feature that waited, `GET /me` says `verified:
true` (and `confirmed` for the link really used, `confirmationRequired`, `mailSetUp`), so no
prompt asks them to confirm, and `requireVerifiedEmail` is not enforced (no one could sign
in; neither is it for a provider sign-in). **The risk:** with confirmation not asked for, whoever signs up first with the staff
email (`STAFF_EMAIL`) gets the admin role, so sign up with it before you share the address.
`STAFF_EMAIL` gets its role only once the email counts at that moment (`accounts.role`
with `whenConfirmed`), so nothing is parked on an unconfirmed account; before you turn
confirmation off or set mail to log, check who holds a staff role without a confirmed
email, as it counts at once. `GET /me` also lists `heldBack`: the staff roles that do not count yet, each with what it
waits for (`email`, `two-step`); the editor shows it instead of "no editor role".

**The address's owner.** Whoever registers an address first may not own it. The owner can
make the account theirs: by signing in with a provider that vouches for the address (see
below), or by opening the confirmation link (its mail says so) and then **Forgot your
password**. The reset signs out every session and game connection
(`accounts.disconnect.reset`) and removes what was set up before the email was confirmed:
linked sign-ins, the second password and an authenticator app (`removed` in the answer
names them; the audit log notes it). What the player set up after confirming stays. An
account made with a provider and a typed email loses that provider at its first reset too,
and links it again.

Everything else is open: characters, play, chat, parties, guilds, shops. `requireVerifiedEmail`
(off by default) still makes the first login wait for the link.

**How other modules ask.** A module that depends on accounts calls
`api.isVerified(accountId)` (`AccountsApi`), which reads the database. A module that does not
(or a condition tree in content) uses the condition `accounts.verified` with the account in
`context.data.accountId`; a game connection has it as `conn.session.accountId`:

```ts
ctx.conditions.evaluate({ condition: 'accounts.verified' }, null, { data: { accountId } });
```

Conditions answer at once, so this one reads memory, filled when the account connects to
play, uses an HTTP route, confirms or signs in (and at start, after a reload, for the
players still connected), and cleared at the purge. The `refresh-verified` job reads it
again each minute for the players in the game, so a confirmation made by another process
(`pnpm console accounts.verify`) reaches them within a minute. An account it has
not seen counts as unconfirmed, and so does every account when accounts is turned off: it
fails closed. `account.email-confirmed` tells other modules when it changes.

## Sign-in with Google, Discord and others (B3.1c)

The owner's pick (30 October): "Google, discord and popular options". The owner makes an
app in each provider's console and enters it in the editor's settings screen, under
**accounts → signIn** (owner, 31 October): for each provider `enabled`, `label` (the button
text), `clientId`, `clientSecret` (a secret box: stored encrypted, never shown again, only
replaced or cleared), `audiences` (more client ids whose ID tokens count, such as the
Android app's), and `endpoints`. The screen shows each provider's redirect address to copy
into its console: `<publicUrl>/api/accounts/oauth/<provider>/callback`. Saved, it applies
at once. Changing a provider's `clientId` or token address clears its secret, so it cannot
be sent to another server.

- **Providers.** Google, Discord, Apple, Twitch and Facebook come with their endpoints
  filled in; `other` is any OpenID Connect or OAuth 2 service. `oidc` providers (Google,
  Apple, Twitch) sign an ID token, checked against their published keys: RS256 or ES256 only,
  the issuer, one of the game's client ids, not expired, and the nonce. `oauth2` providers
  (Discord, Facebook) are asked for their user page, read through the `subject` field path.
  The `email` and `emailVerified` paths read the user page or the ID token: empty
  `emailVerified` means the provider's emails are never trusted, and a vouched email that is
  missing or not a valid address is typed instead. Apple: put the `.p8` key's text in
  `clientSecret` and fill in `teamId` and `keyId` (the settings screen will not turn Apple
  on without them); the server makes Apple's short client secret for each sign-in and never
  sends the key. Apple and Twitch give no email this way, so those players type one.
- **The flow.** The authorization code flow with PKCE (S256), a state and a nonce, all single
  use and ten minutes long, kept as hashes with the PKCE verifier, and tied to the browser by
  a short `mmorpg_oauth` cookie (so nobody can make a victim finish someone else's sign-in).
  The code is traded for tokens on the server with the client secret. The callback sends the
  browser on to the client's `/account/sign-in` with only what happened (`provider`, `step`,
  `linked` or `error`); the page cleans its address. Provider tokens are not kept.
- **Who it is.** Each linked sign-in is one row: the provider and its own id for the person
  (`sub`), never the email, and the email it gave. An account links one sign-in per
  provider, and a password or none. A sign-in already linked reaches its account. Otherwise,
  when the provider vouches for the email (Google's `email_verified`, Discord's `verified`)
  and an account confirmed the same email, the sign-in is linked to it and the account's
  email is told (`accounts.mail.linked`). An account that never confirmed that email can be
  taken over by finishing the sign-up: whoever registered the address first may not own
  it, so its password, authenticator, second password and other sign-ins go, and everyone
  signed in to it is signed out. An email the provider does not vouch for never reaches an
  account.
- **First sign-in is a sign-up.** No account is made until the player answers the sign-up
  questions (B3.2b): birth date and country for the age check (neither kept; a refusal sets
  `mmorpg_signup` and uses the step up), and the current terms and privacy policy. The last
  step waits fifteen minutes, single use. `POST /oauth/finish` takes `{ acceptTerms,
acceptPrivacy, birthDate, country, email? }` (`email` when the provider vouched for none:
  confirmed later by its link). A vouched email is confirmed at once.
- **Same as a password login.** A provider sign-in gets the same `mmorpg_session` and
  `mmorpg_device` cookies, `account.signed-in` with its address and device, the game ticket's
  second-password, consent and deletion gates, and the deletion window's keep-only session.
  An account with an authenticator app types its code after the provider (step `two-step`;
  wrong codes lock like the login's); without one, a provider session has `mfa: false`, so
  staff roles that need it stay off. Refused states and tokens count toward the address's
  login lockout, and a locked address is refused at every step. A provider that is down or
  slow, or that refuses the game's own app (a wrong secret), answers `provider_unavailable`
  and counts for nothing: the player did nothing wrong, and the log says why. A provider
  sign-in that works clears the address's count, as a login does.
- **Linking and unlinking.** Signed in, `POST /oauth/<provider>/link` gives the provider's
  page; coming back links it (`linked=<provider>`), unless that sign-in is another account's
  (`identity_taken`) or the account has one for that provider (`provider_linked`). Unlinking
  refuses the last way in that works (`last_sign_in`): a password, or a sign-in whose
  provider is on. One the owner turned off is no way in; `GET /me` lists it with
  `available: false`, and it can be removed. An account with no password sets one with
  **Forgot your password**, once its email is confirmed.
- **Deleting.** An account with no password signs in again with a linked provider instead of
  typing a password: `POST /oauth/<provider>/delete` (with `totp` when it has an
  authenticator, and after the second password, as `POST /delete`) gives the provider's page;
  coming back as the same person there deletes the account and signs out
  (`deleted=<date>`); another person there gets `not_linked`. Or `POST /delete` mails a
  deletion link (202 `{ mailed: true }`), as the web page does; either way at most one
  deletion mail per account every five minutes. The purge removes its sign-ins with the
  account, so the provider id is free again, and the emails providers gave leave the
  account's own log entries (unless another account uses that address: it is theirs too).
- **Apps (B11.1).** The Android app will use the provider's own sign-in: it asks
  `POST /oauth/<provider>/nonce`, passes the nonce to the provider, and posts the ID token to
  `POST /oauth/<provider>/token`. Google's Android tokens name the web client id or the app's,
  so list the app's client id in `audiences`. The answer is the session cookie, or 202 with
  `pending` for `/oauth/finish`. A WebView that keeps no cookies will need the session in
  the body; B11.1 decides.

## Second password (B3.1b)

The owner's pick (30 October), like MapleStory's PIC: a short second password the player
sets, asked once per session before playing or deleting a character, and reset by email.

- The `secondPassword` setting: `required` (every player sets one before playing),
  `optional` (only players who set one are asked) or `off`. Required in production and
  optional in development by default, as two-factor is for staff.
- The game ticket is the gate: `POST /ticket` answers 403 `second_password_required` (or
  `second_password_unset`) until the session has typed it, so no client connects to play
  without it. characters asks `secondPasswordRefusal` before a delete.
- It is its own argon2 hash, 6 to 16 characters by default, and never the account
  password. Wrong guesses lock with the login's growing delays, per account and per
  address. Changing it makes every other session type the new one; a token rotation keeps
  the session's pass. It is not two-factor: it never unlocks staff roles.
- A forgotten one is replaced by email: the link's page asks for the new one and sends it
  with the token, and every session must then type it. So there is never a moment without
  one: a session that knows only the account password (what this protects against) can
  neither play through the reset nor set its own. A refused value leaves the link usable.

## Devices (B3.1b)

Every browser gets a long-lived random `mmorpg_device` cookie at login (HttpOnly, about
400 days). Sessions keep a hash of it, and the game ticket hands that hash to the kernel
as `Session.deviceId`: sessions plays one character per device, and security lists
accounts that share a device. A player who clears cookies is a new device, so it is a
hint, not proof.

## Trusted devices (B3.1e)

Owner, 7 November: "For authenticator, allow devices to become trusted for users. Don't
require it if they are using from trusted device." A player or staff member who enters the
authenticator code can tick **Trust this device** (the game's login, the editor's login and
the editor's code prompt, and the provider sign-in's code step). That browser is then not
asked for the code at the login there, in the game or in the editor.

- **What is stored.** A row in `accounts_trusted_devices`: the account, the hash of the
  device cookie (`mmorpg_device`), the hash of a random trust token, the browser's user agent
  and address, first and last use and the end. The trust token lives in its own cookie,
  `mmorpg_trust` (HttpOnly, SameSite=Lax, Secure where the other cookies are), so a copied
  device id alone is not enough. Wrong token, other device, other account or an expired row:
  the code is asked as before.
- **A session that got in by trust** has `mfa` true, so the settings screen works, and
  `trusted` true (`GET /me`, `HttpSession.trusted`). Typing the code in it (`POST
/totp/verify`) makes it a session that used a code.
- **How long.** `trustedDeviceDays` (30; 0 turns the feature off and ignores existing trust).
  It ends sooner when the password changes (a reset, or a provider claiming the account), a
  new authenticator is set up (two-step reset), the delays lock the account, the account is
  deleted (or purged), or the device is removed. Remove and Remove all also sign out the
  other sessions that got in by trust on those devices, and close their game connections;
  the session and browser that ask stay. A lock from wrong **passwords** does not end trust
  (a stranger guessing at a public email must not sign the owner out); a lock from wrong
  **codes** does. Turning the feature off (0 days) ends all trust at once, and lowering the
  days applies to devices already trusted (the term counts from when each was trusted).
  The end happens inside the password reset, new-authenticator and deletion transactions.
- **Several accounts in one browser.** The browser has one trust cookie; trusting a second
  account keeps the token it already carries, so both stay trusted. Remove clears the cookie
  only when no account still trusts that browser.
- **Chosen cases.** `trustCodeRoles` (none): staff roles that always need the code; on a
  trusted device they do not count until the code is typed in that session, and the editor
  says so ("waiting for an authenticator code"). The editor setting `codeOnPublish` (off)
  asks for the code before a publish or rollback from a trusted session; the editor shows
  its code prompt and carries on. The same check guards a game file import and a save of the
  `editor` or `accounts` settings group, so a trusted session cannot turn the rule off or
  widen trust without the code.
- **Security log.** `accounts.trusted-device.added`, `.used` and `.removed` (with the reason,
  including `claimed` when a provider claims the account),
  never the token. The rough place is the first two parts of the address, as the security
  log keeps no country.
- `GET /sign-up` and the `totp_required` answer carry the days (`trustDays`) so a login
  screen shows the tick only when it works.

## Settings

Edited in the editor's settings screen (B4.2c), legal details and sign-in providers
included; they are read on each use, so a saved change applies to the next request. Every
field has a hint there. Stored per game in `core_module_settings` (client secrets apart, in
`core_secrets`): password length (10), whether email must be confirmed before the first
login (no: play first; only where confirmation is asked for), when it is asked for at all
(`emailConfirmation`: auto, always, off), terms and privacy versions (1 and 1), the `legal` names and numbers above,
the minimum age (13) and the ages per country, the age retry wait (24 hours), the deletion
window (30 days) and link life (60 minutes), session days (30), rotation age (60 minutes),
ticket life (60 s), free login failures before delays (5) and the longest delay (15
minutes), the roles that need two-factor and whether it is required, the days a device stays trusted (30) and the roles that always need the code on one (production only by
default), the second password mode (required in production, optional in development) and
its length (6 to 16), the public URL for email links and sign-in redirects, secure cookies
(production only by default), and `signIn` (above).

Each server keeps its own `publicUrl`, `legal.siteUrl`, sign-in providers, `totpRequired`,
`totpRoles`, `secureCookies`, second password mode and login lockout (`freeFailures`,
`maxLockSeconds`) (`serverLocal()`, B4.8b): a game moved from a test server to the live one
as a file leaves them as they are there, and the client secrets never move.

Careful with `secureCookies` on a plain-HTTP server and with `totpRoles`: a wrong value can
sign staff out. `pnpm console settings.reset '{"module":"accounts"}'` puts the defaults back.
HTTP sessions carry `mfa` (whether the sign-in used the authenticator code); the settings
screen needs it whatever `totpRequired` says.

## Events

| Event                        | When                                                          |
| ---------------------------- | ------------------------------------------------------------- |
| `account.signed-in`          | A sign-in, with its address and device (security listens)     |
| `account.email-confirmed`    | The email was confirmed: by its link, or a vouching provider  |
| `account.deletion-requested` | The player deleted the account; `purgeAfter` is when it goes  |
| `account.deletion-cancelled` | The player kept it inside the window                          |
| `account.purged`             | It is gone: characters and security drop what they keep of it |

## Console commands

- `accounts.role { email, role, grant }`: grant or remove a role.
- `accounts.verify { email }`: mark an email confirmed (development and support).
- `accounts.purge`: purge accounts past the deletion window now (the job runs every hour).
- `accounts.create-admin { email, password }` (K2): a confirmed account with the admin role and the given password, the owner of a game the hub made. The server's local door (`POST /local-admin/create-admin`) calls it for the hub, which shows the creator the password once.

## The website's sign-in (W0w)

With the server's website mode on, the game's own website (packages/site) signs in through these routes directly: an
account made there is the game's account, with the same cookie. The sign-in return goes to `<public address>/play/account/...`
(`gameAddress` in `src/settings.ts`; `ctx.website`); the sign-in providers' redirect addresses stay on the plain
address. **The links in account mails (L16)** (`accountPage` in `src/settings.ts`) open the website's own page,
`<public address>/#/account/verify|reset|delete|second-password?token=`; a game without a website keeps the game client's
pages. A sign-in with a provider begun on the website (`/oauth/<provider>/start?next=site`) comes back to `/#/account`.
`test/website.test.ts` covers one account on both sides.

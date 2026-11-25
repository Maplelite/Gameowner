# @mmorpg/signer

The hub's signer (docs/design/hub.md, block H7s; sections 5.5, 3.2, 4.4 and 2.3). It signs
commands, licences and ID tokens under its own rules, whatever the API asks, and keeps its own
log of every signature and every escrow opening. The API process never holds a private key; a
broken-into API can do only what these rules allow.

This is the library and its rules, with **test keys only**: no real key is anywhere in the
repository. The KMS or HSM, the process around it and the HTTP face come with H7b and the deploy
guide. Keys are reached through `KeySlot` (`sign(data)`), so a KMS is a slot that calls out and
never hands over a key. Node's `crypto`, `zod` and `@mmorpg/licence` only.

```
pnpm vitest run packages/signer     # about 2 s
```

## What it signs, and the rules

Every refusal returns `{ ok: false, reason, message }` and calls `onRefusal` (the hub alerts on a
run of them). Each reason in `src/result.ts` has a test that fails when its check is removed (the
checks were switched off one by one to see it).

| Signs                         | Rules (all checked by the signer, from its own clock)                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Licences** (`kc-licence-1`) | issued now (a minute either way); at most 14 days; at most 3 days past the plan's cover; the customer's plan exists, is the plan named, and is `active` or `past-due`; every feature within the plan's and every limit the plan has, each within the plan's value; `hosted` only for a machine on the signer's list that was added with a second approval, and for an install of the customer that first named it; inside the key certificate's dates; the result passes `verifyLicence` |
| **Commands** (`kc-command-1`) | on the closed command list; an id the signer has not signed; issued now; at most 10 minutes; an install command names its install and a `machine.*` command none; the actor is `person:`, `staff:` or `system:`; the result passes `verifyCommand`                                                                                                                                                                                                                                       |
| **Destructive commands**      | `install.delete` with a purge (any `purge` value but `false`), `machine.forget`, `backup.restore`, `install.move-out`, `install.export`, `licence.revoke`: capped per hour for the fleet and per customer (30 and 5 by default)                                                                                                                                                                                                                                                          |
| **Second approval**           | a purge a person asks for, a bulk action (more than 5 commands, or more than one destructive command, in one call) and an escrow opening need a WebAuthn assertion over the hash of what is approved, from a registered staff credential other than whoever asked for any command in the call, never used before (and, when a staff member asked, that member's own assertion over the same hash too)                                                                                    |
| **ID tokens** (ES256 JWT)     | only for a client on the signer's list; `aud` is that client alone; `iss` is the signer's own; issued now; at most 10 minutes; at most 60 a minute per client and 600 for the fleet                                                                                                                                                                                                                                                                                                      |
| **Escrow opening**            | a move, rebuild or restore test, each tied to a command **the signer itself signed** for that install and machine in the last 30 minutes (`install.move-in`, `install.create`, `backup.verify`); reseals only to the X25519 key of a machine on the list; once per command and key; capped per hour                                                                                                                                                                                      |

## The second approval

`checkApproval` (src/approval.ts) checks a WebAuthn assertion: the credential is registered, the
requester is not the approver, the challenge is the hash of the thing approved, the origin and
relying-party id match, the key was touched and unlocked (UP and UV), the ES256 signature checks,
and the signature counter is higher than the last one seen (kept in the log, so a restart forgets nothing). Authenticators that always report 0 (synced passkeys) are held to the hash of each assertion instead, also kept in the log. The hash is the command's own signing digest for one command, and has its own label for
a batch (`kc-approval-batch-1`), an escrow opening (`kc-approval-escrow-1`) and adding a machine
(`kc-approval-machine-1`), so an approval for one kind is never good for another. Every request
carries its own time, so an approval cannot be kept for later.

**Until H7g these stay off in production**: with no approver registered the signer answers
`approvals-off` for every request that needs one. Tests use `TestAuthenticator`
(`@mmorpg/signer/testing`), a software security key.

## Plans, machines and clients (what the signer believes)

The API passes these on; the signer checks and logs them.

- **Plans**: from the billing provider's webhook, **checked by the signer**:
  `acceptBillingEvent(rawBody, signatureHeader)` takes Stripe's scheme (`t=...,v1=...`,
  HMAC-SHA256 over `t.body`) with an endpoint secret only the signer holds (`config.billing`), a
  timing-safe compare, a 5-minute window, an event id never taken before (kept in the log) and an
  order by the event's own time. Features and limits come from the signer's own catalogue
  (`config.billing.catalogue`), never from the event. Before billing (H7c) a signed plan event
  (`kc-plan-1`, numbered per customer) from a configured plan source (the staff approval key) is
  also taken by `acceptPlan`; the same event again writes nothing. The API holds no secret and no
  source key, so it cannot invent a plan.
- **Our machines**: `addMachine` with the machine's X25519 key. Once approvers exist it needs a
  second approval. Before that (production before H7g) it is allowed, capped per hour (5) and
  logged, so the enrolment chain (H7b) works, but **such a machine is not trusted**: no hosted
  licence and no escrowed key goes to it (`machine-not-approved`). A machine already on the list
  cannot be added again (`machine-exists`); a key change is a rotation, which is not built.
  `approveMachine` approves one that was enrolled before approvers existed (two staff over its id,
  key and role, logged and replayed). A machine's `role` (`host` by default, or `spare`) is part of
  what is approved; only a `spare` machine gets the automatic weekly restore test.
- **Two staff, whatever the label.** Anything that needs an approval (a purge, a bulk action, an
  escrow opening, adding or approving a machine) takes two distinct registered staff assertions
  over the same hash; the actor label the API names never lowers that. A staff requester signs
  as the second.
- **Clients**: `addClient`, capped per hour (60) and logged.

## The log

Every signature and every escrow opening (and every plan, machine and client the signer takes in)
is an entry: `{ body: { seq, at, kind, prev, data }, signature }`, signed by the log key over
`kc-signer-log-1` and the canonical JSON, with `prev` the SHA-256 of the whole previous entry.

- The entry is written to the signer's own disk (`EntryStore`; `FileEntryStore` is one JSON line
  each, flushed) **before** the signature is handed out. If the write fails, nothing is signed.
- `shipLog()` sends entries to object storage (`ObjectStore`), one object each, written once and
  locked for two years (`MemoryObjectStore` is the test double with the lock's rules). The signer also does this itself every `shipEveryMs` (30 s; `close()` stops it). If entries wait over 2 minutes, the signer stops signing (`log-unshipped`); a plan, client or machine is not taken then either (a revocation list is, as it only tightens). The timer reports a failed shipment, a fork above all, through `onShipError` (or `onRefusal`); a write goes first and the object is read back only when the write fails.
- The log holds digests, ids and summaries, never a token, a command's arguments or a key.
- It also rebuilds the signer's memory on start: the caps, used approvals, plans, machines and
  clients. A restart resets nothing.
- `checkEntries` / `checkRemoteLog` / `signer.checkLog()` (which reads the disk, not memory) find a changed entry (`bad-signature`),
  a removed or reordered one (`gap`, `chain-broken`), and a log cut short (`truncated`, given the
  head someone already knew: the signer's own, or yesterday's from the daily job).
- On start the signer checks its keys (certificates by the root, purpose, dates, revocation, and
  that a test signature matches the certified key), its disk log, and the copy in storage. A
  disk that lost its tail takes the entries back from storage; a disk and storage that disagree
  are a fork and it refuses to start; unreachable storage also stops the start, so it never
  begins a second log.

The log key is pinned by whoever checks the log (a constant, like the root); the licence package
has no certificate purpose for it.

## Decisions (where the design was open or the safer way differs)

- Licence limits apply to **hosted** licences too (14 days, cover plus 3). A build ignores a
  hosted licence's date, so this costs nothing and stops a long-lived one.
- The signer accepts a command only if issued within a minute of its own clock (so none can be
  stored for later), and refuses unknown names (the closed list).
- A purge is any `purge` value that is not plainly `false`. An **automatic** purge (actor
  `system:retention`, `purge: true`) needs no approval only for an install the signer itself
  signed a delete for at least 7 days ago, and has its own, smaller cap; the actor is the API's
  word, so this limits what a lie about it can do.
- The signer binds an install to the customer that first named it (in a licence or a command, logged) and refuses another customer for it (`customer-mismatch`), so the per-customer caps and the plan's cover cannot be dodged by naming another customer. Moving an install to another customer is not built.
- `SignerConfig.limits` may only tighten the numbers of 5.5; `open` throws on a looser one. An automatic purge is keyed by install and machine, and a create, move-in or start clears it.
- Accepted revocation lists are logged and replayed at start. Requests over 64 KB are refused.
- Not built: a checkpoint entry so a start does not replay the whole log (do it with H7b).
- Escrow openings are tied to commands the signer signed, so a broken API cannot open a key
  without first getting a capped, logged move, rebuild or test command for that machine, and
  anything but the automatic weekly restore test (to the spare machine, once a week per install) still needs two staff approvals.
- The licence package opens Ed25519 certificates only, so the ES256 OpenID Connect certificate is
  checked here (`openOidcCertificate`).
- Client registration is not yet tied to an install (H7e does that); it is capped and logged.

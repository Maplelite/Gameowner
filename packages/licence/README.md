# @mmorpg/licence

The licence library of the hub (docs/design/hub.md, block H8a; sections 2.3, 3.1 to 3.4, 4.5, 5.5).
It makes and checks everything the root and the online keys sign. Node's own `crypto` (Ed25519)
and `zod`; no other dependency. Only test keys are made in the tests: no real key is anywhere in
the repository.

```
pnpm vitest run packages/licence     # about 1 s
```

## What it holds

| File                | What                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `src/canonical.ts`  | canonical JSON (RFC 8785): what every signature is over                                      |
| `src/schema.ts`     | the documents: certificate, licence, command, revocation list, floor, release                |
| `src/labels.ts`     | the type labels: `kc-cert-1`, `kc-licence-1`, `kc-command-1`, `kc-release-1`, and so on      |
| `src/keys.ts`       | key and signature text (strict base64url), new test pairs, nonces                            |
| `src/verify.ts`     | the shared check: certificate by the root, purpose, revocation, signature, key id, dates     |
| `src/licence.ts`    | `verifyLicence`: install, database, machine, role, nonce chain, 14 days, key dates, `hosted` |
| `src/command.ts`    | `verifyCommand`: command key, machine, install, the 30-second skew, 10 minutes at most       |
| `src/revocation.ts` | `acceptRevocations`: numbered lists signed by the root                                       |
| `src/floor.ts`      | `acceptFloor`, `acceptHeldFloor`, `checkFloor`, `verifyRelease`: floor and release manifests |
| `src/sign.ts`       | making each document (the root ceremony, the signer H7s, the tests); it judges nothing       |

## How a signature is made

The signed bytes are the type label, a newline, then the canonical JSON of the body. A document
is `{ body, signature, certificate }`. The certificate is `{ body, signature }` signed by the root
over `kc-cert-1`, and its body holds the key id, the purpose (`licence`, `command`, `release` or
`oidc`), the algorithm, the public key (SPKI, base64url) and the first and last day. A revocation
list and a root-signed floor have no certificate: the root signs them directly.

A check says yes only when all of this holds, and otherwise returns `{ ok: false, reason }` (it
never throws on bad input; the reasons are in `src/result.ts`, each with its own test):

- the certificate's signature is by our root (`bad-certificate` for another root, a changed
  certificate or a self-made one), for this purpose (`wrong-purpose`: a licence by the command
  key, a command by the licence key), and its key is not revoked (`key-revoked`);
- the signature is over this document type's label and the canonical JSON (`bad-signature`: one
  changed character anywhere in the text is caught, and a signature under another label is not
  good for this type); the text must be exactly what encoding the bytes gives;
- the body names the certificate's key (`key-mismatch`);
- for a licence: not revoked, for this install and database (and machine and role when asked),
  the nonce chain when a renewal is checked, started, not ended, at most 14 days, inside its key's
  dates, and `hosted` only where the caller says it takes hosted licences;
- for a command: this machine, an install on it (an install command names its install, a
  `machine.*` command none), `expiresAt` after `issuedAt` and at most 10 minutes later
  (`maxCommandMs`), and now within `issuedAt` and `expiresAt` give or take 30 seconds, with the
  key in its dates (its start gets the same skew);
- JSON text is read strictly: a member name used twice in one object is `malformed`, because
  readers disagree about which one counts. White space and number spellings are not signed, only
  the value is (the signature is over its canonical form).

## Rules for the caller

- `Trust.root` is a constant compiled into the build (the ceremony's public key), never read from
  the environment, a setting or the database.
- `Trust.revocations` and the `floor` of `verifyRelease` are required (`null` only when none has
  been seen yet), so leaving one out is a type error and not a build that believes nothing is
  revoked. The build carries the current list and floor (3.2).
- `expect.nonce` is the nonce the caller has on record for the install's current licence (the hub
  passes the last nonce it issued); the checked licence must carry exactly it.
- Keep the floor with who signed it (`HeldFloor` from `acceptHeldFloor`). A floor signed by the
  root replaces one signed by the release key whatever its number, so a leaked or mistaken
  release key cannot lock out updates for good; a root floor is held to the usual rules.

The agent (H5c) still checks what is not about signatures: that a command's `id` was not seen, the
list of commands, their `args`, the local policy and addresses.

## Where it follows the design with a decision of its own

- **Separator.** "The type label followed by the canonical JSON" is the label, `\n`, the JSON.
- **Hosted licences** do not lapse by date (3.1), so the key's dates are not checked against
  today. The safer rule used: the key must have been certified on the day the licence was issued.
  A revoked key or licence still refuses a hosted licence, and a build takes one only when asked
  (`acceptHosted`); a licensed build leaves that off.
- **Numbered floor.** The design numbers revocation lists only. The floor is numbered here too, and
  a new floor may not lower `minSequence` or drop a withdrawn release that is still above it, so
  an old floor cannot bring back a release (`lower-number`, `conflicting-number`, `floor-lowered`).
- **Safe integers.** Numbers that order things (list and floor numbers, `minSequence`, withdrawn
  and release sequences) are at most `Number.MAX_SAFE_INTEGER`.
- **Revocation lists** hold `keys` and `licences` (the second is for `licence.revoke`, 3.4).
- **The OpenID Connect key** is certified as ES256 (the accounts module reads RS256 and ES256
  only). This package certifies it and checks nothing signed with it; JWT checks stay with the
  hub and the accounts module.
- **Strict bodies.** Documents have `v: 1` and no extra fields; a new field needs a new version.
- **Not enforced here:** the 90-day certificate length and the 30-day overlap (3.2) belong to the
  root ceremony, and the signer's rules (5.5) to H7s. `sign.ts` signs what it is given, so tests
  can build every bad input; the checks are what refuse it.

# @mmorpg/auth-kit

The pure sign-in code of modules/accounts, moved out so the hub (docs/design/hub.md, block H7a0;
sections 5.1 and 6.1) can use the same code. Nothing changed in behaviour. Node's own `crypto`
and `fetch`, and `@node-rs/argon2`; no module state, no database.

```
pnpm vitest run packages/auth-kit     # under 1 s
```

Modules do not import this package: `@mmorpg/sdk` re-exports all of it, so a module still
imports only `@mmorpg/sdk` and the module lint rule holds. The hub imports `@mmorpg/auth-kit`.

| File              | What                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `src/tokens.ts`   | random tokens and their SHA-256 hashes (only hashes are stored), base32, TOTP (RFC 6238)                                     |
| `src/password.ts` | argon2 hash and check, a check that costs the same for a missing account, the 10-character minimum                           |
| `src/lockout.ts`  | `lockSeconds`: each failure past the free ones doubles the delay, up to a maximum (the first failure never waits)            |
| `src/age.ts`      | `ageCheck`: the sign-up minimum age by country, and `COUNTRIES` (`src/countries.ts`)                                         |
| `src/provider.ts` | `OidcProvider`: what the client needs to know about a provider                                                               |
| `src/oidc.ts`     | PKCE, the sign-in address, code exchange, user pages, signing keys (RS256 and ES256), ID-token checks, Apple's client secret |

## Decisions and gaps

- **No recovery codes yet.** modules/accounts has none, so there was nothing to move. The hub
  (H7a) makes them; they will be added here beside TOTP when it does.
- **Rate limits.** The "burst, then a sustained rate" shape is already pure code in the SDK
  (`TokenBucket` and `Limiter`), so it stays there.
- **The lockout rule exists twice.** modules/accounts keeps its counts in SQL (one atomic
  statement), so it still computes the delay there. `lockSeconds` is the same rule in code for the
  hub; `modules/accounts/test/lockout-rule.test.ts` drives the module's own `recordFailure` and
  `lockedFor` and checks that both give the same delay for every count.
- **State stays in the module.** Single-use state and nonce tied to the browser and the consent
  rules need cookies or the database, so they stay in modules/accounts.
  The hub writes its own with the same design.
- `modules/accounts/src/crypto.ts` and `oauth.ts` are now one-line re-exports from the SDK, so the
  accounts tests keep their old import paths unchanged.
- `Provider` in modules/accounts extends `OidcProvider`.
- **Safe in a browser bundle.** The modules' client entries import `@mmorpg/sdk`, so the SDK is
  bundled for the browser, and a static `import 'node:crypto'` or argon2 import would break that
  bundle (found by `tests/e2e/account.test.ts`). `src/node.ts` loads both on first use through
  `process.getBuiltinModule`, so only a call on the server loads them.
  `test/browser-safe.test.ts` fails if a file imports either as a value.

- **Node 22.3 or later.** `src/node.ts` loads `node:crypto` and argon2 with
  `process.getBuiltinModule` (added in 22.3), so the browser bundle never names them.
- The server app build copies this package by following `@mmorpg/*` dependencies
  (`wantedPackages` in tools/server-app/lib.mjs).

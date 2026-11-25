# Faster tests and lower usage

Repo facts: `vitest.config.ts` sets `fileParallelism: false` (one shared Postgres). `tests/support/db.ts` uses one `TEST_DATABASE_URL` (or `.test-database-url`), and `resetDatabase` runs `DROP SCHEMA public CASCADE` and re-creates it, so every file re-runs its migrations. There is already a second `_live` database helper (`ensureDatabase`). `server-app/test/app.test.ts` is self-contained: its own temp-folder Postgres, free ports found by `freePort`, and polling waits of up to 240 s. It never touches the test DB, so it can already run beside DB tests.

## 1. Faster tests (biggest win first)

1. **Per-worker databases, then let 2-3 files run in parallel.** Derive the DB name from `VITEST_POOL_ID` (`mmorpg_test_<id>`), create it with `ensureDatabase`, and offset ports by pool id. Remove `fileParallelism: false`, or use projects: a serial "shared-state" project and a parallel one. Saving: up to about 2-3x on 4 cores (e2e is CPU-bound, so not 4x). Risk: port and CPU contention causes timing flakes. Keep the 20 s timeouts, cap workers at 2-3, and keep the flock for browser files.
2. **Move the parallel-safe files out of the serial queue.** `app.test.ts` and other tests with their own temp Postgres and ports can run concurrently with DB tests today. Saving: minutes to tens of minutes. Risk: low, provided the ports are unique.
3. **Template database.** Run migrations once into `mmorpg_template`, then `CREATE DATABASE x TEMPLATE mmorpg_template` (needs no other connections to the template). This replaces the `DROP SCHEMA` plus migrate cycle with a copy of about 100 ms. Saving: seconds per file, summing to minutes. Risk: the template must be rebuilt when migrations change; hash the migration files to detect this.
4. **Related-only tests during block work.** Use `vitest related <changed files>` or `--changed origin/<branch>`, with typecheck and lint, and run the full suite only at release. Saving: most of a 1.5-2 h run per block. Risk: dynamic imports, e2e files that spawn built output, and content rows are invisible to the import graph. Keep a short hand-listed "always run" smoke set, and run the full suite at release with no exceptions.
5. **Build cache.** Skip the vite/tsc build when a hash of the inputs (src, lockfile, config) is unchanged, and share one build across e2e files. Saving: minutes per run. Risk: a stale-cache false pass, so key the hash on every input.
6. **Fail fast on prerequisites.** Use a vitest `globalSetup` that checks Postgres, the Playwright browser, the build output and free ports before anything starts, and use `--bail` in fixer stages. Saving: avoids a 30-60 min run that dies at the first file. Risk: none.
7. **Sharding** (`--shard=n/m`) across machines. Saving: near-linear with machine count, but there is only one 4-core box. Risk: needs a separate DB and ports per shard. Use it only if CI gets more machines.

## 2. Lower session and weekly usage (biggest win first)

1. **Don't re-run the full suite in every stage.** Builders run the related tests, reviewers read the diff and results, and only the release verifier runs everything once. This is the largest saving because each full run also generates large log output.
2. **Match the model to the stage.** Use a lighter model (Haiku/Sonnet) for mechanical stages such as formatting, rows, doc edits, log triage and test running, and the strongest model only for design, review and security work (combat, accounts, payments). Subagent model can be set per agent or with `CLAUDE_CODE_SUBAGENT_MODEL` (reported by blogs, not verified against official docs). Risk: weaker models miss subtle bugs, so keep the review gate strong.
3. **Fewer review rounds for small blocks.** One reviewer, one fix pass, then a verifier. Add a second reviewer only for large or risky blocks.
4. **Keep context small.** Read ranges, not whole files: `sed -n` or grep on docs/PLAN.md (about 1,300 lines), and a short per-section index in CLAUDE.md pointing to line ranges. Have subagents return summaries, not logs; pipe test output through `tail`/`grep` for failures. Use `/clear` between unrelated tasks and `/compact` at task boundaries. Check with `/context` and `/usage`.
5. **Short, focused prompts.** Give each worker its block, files and acceptance test rather than the whole plan. Keep CLAUDE.md lean, since it loads in every session and subagent.
6. **Reuse cached workflow steps.** Resume rather than restart a workflow, and don't re-run unchanged stages. Prompt caching only pays if the prefix is stable, so avoid editing the shared prompt prefix mid-run.
7. **Fewer parallel agents on the same files.** Concurrent builders duplicate reading and cause merge fix-ups. Parallelism spends the weekly limit faster even if it saves wall time.

## Do these first

1. Add a `globalSetup` prerequisite check and `--bail` for fix loops (cheap, no risk).
2. Per-worker DBs via `VITEST_POOL_ID` plus ports, with two workers; move self-contained files like `app.test.ts` into a parallel project.
3. Template DB built once, keyed on a migration hash.
4. Adopt a rule: block work runs `vitest related` plus a fixed smoke set; the full suite runs once at release.
5. Route mechanical stages to lighter models, cap review at one round for small blocks, and give agents line-range reads of PLAN.md.

Sources (third-party; official docs not fetched): [zivtech cost drivers](https://www.zivtech.com/blog/economics-of-claude-code-cost-driver-reference), [geotoolbox](https://geotoolbox.ai/blog/reduce-claude-code-token-costs), [stationx](https://app.stationx.net/articles/reduce-claude-code-token-usage), [vincentschmalbach](https://www.vincentschmalbach.com/how-to-reduce-claude-code-token-usage-with-model-choice-compaction-and-leaner-context/).

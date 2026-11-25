# The owner's builder

A second builder for worker blocks (docs/worker.md), paid by the Max plan's monthly API credit
($100 a month, reset each billing cycle, no rollover). The credit pays for the Claude Agent SDK
run with an API key of the Console organization linked to the plan; it does not pay for Claude
Code. So the builder is the Agent SDK in a GitHub Actions job: nothing to install on your
computer, and nothing it does can touch your computer.

What one run does (`.github/workflows/worker-builder.yml`, `tools/builder/run-block.mjs`):

1. Starts a fresh machine with Postgres and Chromium, on the branch `worker/<block>` (the block's
   own branch when it exists, else the admin's branch).
2. Runs the Agent SDK on the block's brief, under the same guard as the partner: it may change only
   the block's files, it can commit but cannot push, and it stops at the budget you give.
   When it made commits, a reviewer on the stronger model (`claude-opus-5-5`) reads them against the
   brief without changing anything, and lists what is wrong; the builder's model then fixes those
   findings. The budget is split 55% build, 25% review, 20% fixes (`--review off` gives it all to the
   build). The review is paid by the builder's credit, so the admin's own review is shorter.
3. A second job, which never sees the key, checks every changed file against the block's list
   (`tools/check-branch.mjs`) and only then pushes `worker/<block>`. The admin reviews and merges it
   like any worker branch.

The run's page shows its report: what it did, the review's findings and their fixes, the cost of each stage (the SDK's estimate) and the total, and the turns.

## Setting it up (once)

1. **Claude Console** (platform.claude.com), in the organization that receives the Max credit:
   - Settings, Billing: the credit shows under "Promotional credits" with its expiry date.
   - Settings, Workspaces: make a workspace named `builder` and give it a **spend limit** (for
     example $100 a month), so the builder can never spend more than you allow.
   - Settings, API keys: create a key **in that workspace**. Copy it; it is shown once.
2. **GitHub**, this repository: Settings, Environments, **New environment** named exactly
   `builder`. Under "Deployment branches and tags" choose "Selected branches" and add
   `claude/new-session-wqq51f`. Then **Add environment secret**: name `ANTHROPIC_API_KEY`, value
   the key. Never paste the key anywhere else (not in chat, not in a file).

## Working on by itself

The builder does not wait for you to press a button (owner, 13 November: "Have the builder work continuously"). The admin keeps a queue of blocks in `docs/admin/builder-queue.json`. Each run takes the first block that is ready, and when it has pushed a block it starts the next run by itself, one at a time. A block the builder built waits for the admin's review; a block it tried without a result waits for the admin too, so a broken block never runs twice on its own. When nothing is ready the chain stops, and a daily timer (9:43 UTC) looks again. The admin pauses everything with `"paused": true` in that file.

What it spends is the Max plan's monthly API credit, at most the budget of each block (15 US dollars unless the queue says otherwise); keep the `builder` workspace's spend limit in the Console as the hard stop.

## Running a block

Actions, **Worker builder**, **Run workflow**:

- **block**: the block's id from docs/admin/worker-blocks.json, or `next` for the next ready block in the queue;
- **task**: what to do this run, for example `steps 1 to 5` (empty: the whole brief);
- **model**: the cheaper model by default; the stronger one costs about twice as much;
- **budget**: the most this run may spend, in dollars (15 by default, 40 at most). A run that
  reaches it stops and its finished commits are still pushed;
- **turns**: the most turns (250 by default).

Only the repository's owner can start it. When the month's credit is used up the run stops with
"credit balance is too low"; nothing is charged to your plan (unless you bought credits or turned
on auto-reload in the Console).

## Notes for the admin

- The builder's pushes are made with the workflow's own token, so they do not start the "Content
  guard" check; the push job's `tools/check-branch.mjs --collaborator` is the same check, run before
  the push, and the admin runs it again before merging.
- What a run left uncommitted is listed on the run's page and is not pushed. The run's commits and
  report are also kept for 14 days as the run's artifact.
- The SDK version is pinned in the workflow (`AGENT_SDK`); move it on deliberately, checking the
  options in `tools/builder/run-block.mjs` against its types.

# The team: planner, coder, game maker (owner, 17 November)

Three sessions on the owner's account (owner, 17 November: "Make yourself the planner- make the other one the coder") work together through the files in this folder. Each
session reads its inbox at the start of every task and after every commit it pulls, and writes
to the others only through their inboxes and the plan.

| Session        | Job                                                                                                                                                                                                                      | Changes only                                                                               | Branch                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ---------------------- |
| **Planner**    | The owner's own chat session. Lays out the plan for the coder and the game maker, talks with the owner, relays the owner's words, and reviews the others' work before it merges. Writes no engine code and no game data. | `docs/team/`, `docs/PLAN.md`                                                               | `own-game` (docs only) |
| **Coder**      | The engine, server, editor, client and site (CLAUDE.md, "Admin"). Works the Engine lane of plan.md.                                                                                                                      | everything outside the game's files                                                        | `own-game`             |
| **Game maker** | The game's data only (maps, NPCs, quests, monsters, items, balance, story) as rows, never the engine, client or site.                                                                                                    | `modules/opening/`, `docs/game/`, `game/`, `assets/`, `packages/client-web/public/assets/` | `content/game`         |

## The files

- `plan.md`: the planner's plan, two lanes (Engine for the coder, Game for the game maker),
  each a numbered list, top unchecked item next. Only the planner edits it; the others tick
  their own items (`[x]`) and add nothing else.
- `inbox-coder.md`, `inbox-planner.md`, `inbox-game.md`: messages to that session. Anyone
  appends; only the owner of the inbox marks a message done (`[x]`).

A message is one entry at the end of the inbox:

```
- [ ] 2026-11-17 11:20 PST, from game: <what is needed, file paths, why>
```

## Rules

- An engine gap the game maker finds goes to `inbox-coder.md` (and `docs/game/requests.md`
  as before); the game maker goes on with other work, never fixes engine code itself.
- The coder answers in `inbox-game.md` when a gap is fixed and merged.
- The planner reads every inbox, folds what it finds into `plan.md`, and tells the owner in
  each report what changed.
- Every report to the owner gives percentages (CLAUDE.md).
- Spend as little as the work allows (CLAUDE.md): no further sessions or agents beyond these.

- The planner never puts a plan or a change to it in force without the owner's confirmation: it drafts, the owner confirms, then the planner marks it confirmed and tells the inboxes.
- Every session asks the owner about anything ambiguous or any guess it could be wrong about, instead of deciding it; questions go to the owner, not into the plan as facts.

# Design documents

**[design.md](design.md) (v1.4) is the single source of truth.** It merges the PDFs below with
the review resolutions ([REVIEW.md](REVIEW.md)) and the owner's questionnaire answers. The PDFs
stay here for reference. Later versions won where they disagreed.

| File                                                                 | Contents                                                                                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [v1.1-with-v1.2-addendum.pdf](v1.1-with-v1.2-addendum.pdf)           | v1.1, the full design (sections 1 to 22), followed by the v1.2 addendum (2.9 to 2.18, 5.2)                                                 |
| [v1.3-addendum.pdf](v1.3-addendum.pdf)                               | v1.3 addendum: fixes to v1.2, core registries (2.19), inventory, trade, mail, dungeons, mobs, audio, operations (2.20 to 2.27), Appendix A |
| [server-boundary-2.9-original.pdf](server-boundary-2.9-original.pdf) | The first standalone Server Boundary section, replaced by v1.2 and v1.3                                                                    |
| [v1.3-consolidated-partial.pdf](v1.3-consolidated-partial.pdf)       | The start of the consolidated v1.3 document. It stops after 2.9.6, so the files above are used for everything else                         |

Precedence: v1.3 addendum, then v1.2 addendum, then v1.1.

## Amendments made during implementation

The v1.3 acceptance criteria (2.9.6) require the module lint to report zero upward edges
and zero cycles for the full module set in 2.9.4. The table as written breaks the rules in
2.9.2 and 2.9.5 in three places. `tools/module-lint/design-graph.ts` encodes the table as
written plus these amendments, and `pnpm lint:modules` prints both.

| Module   | As written in 2.9.4  | Amendment                | Why                                                                                                                                                                    |
| -------- | -------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| loot     | optional: mobs, pets | no optional dependencies | mobs is optional on loot and pets is optional on loot, so both pairs are cycles. mobs names its loot table (2.24.1) and pets call `loot.pickup`, so loot needs neither |
| fx       | requires: core-world | core-world optional      | fx is a meta module; 2.9.2 says every meta dependency is optional                                                                                                      |
| calendar | requires: core-world | core-world optional      | calendar is a meta module; same rule                                                                                                                                   |

These are proposals. If the design should change differently (for example moving fx and
calendar out of the meta layer), update `design-graph.ts` to match.

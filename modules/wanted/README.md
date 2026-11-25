# wanted

The wanted board (B8.2c; owner, 18 November). A board NPC stands in each town (NPC role `wanted`).

- A player may post a bounty only on someone who killed them in the last 24 hours (`windowHours`),
  for at least 10,000 gold (`minGold`).
- Whoever kills the target collects it, minus the gold tax, by mail; never the poster, nor the
  target's party.
- Unclaimed after 3 days (`hours`), the gold goes back to the poster, minus the tax.

Table: `wanted_bounties`. Reads pvp's kills (`onKill`, `recentKillers`), characters' gold and tax,
and sends by mail.

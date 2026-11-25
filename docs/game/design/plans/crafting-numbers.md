# Crafting design: decisions and numbers (levels 10–100)

_Design only. Nov 18, 2026. Owner: "Come up with crafting design now"; "With catalyst it's random"; "Only crafting exp- level 20"; "Adding gem and catalyst both reduce success amount"; "Starts at 25% each- every level lowers them 1% alternatively." Completes plans/crafting.md (system, professions, tiers, drops, recipes, dismantling), plans/crafting-boosters.md (catalysts, gems), plans/crafting-consumables.md (scrolls) and plans/weapon-types.md (equipment). Every number here is a **content value the admin can tune in the editor**._

## 1. Decisions

| Question                    | Decision                                                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Quality of crafted gear** | **Without a catalyst: fixed.** A crafted piece always comes out the same: its recipe's set stats and grade, no bonus-stat roll. **With a catalyst: random** (owner): the grade and bonus stats are rolled (section 7).                      |
| **Profession levels**       | **1 to 20** (owner). **Only crafting gives profession EXP** (owner); processing and dismantling give none. Level **1, 5, 9, 13, 17** opens the **20, 40, 60, 80, 100** gear recipes.                                                        |
| **Failure**                 | A plain craft (no gem, no catalyst) **always succeeds**. **A gem and a catalyst each lower the success chance by 25%**, and **each profession level takes 1% off one of them, alternately** (owner; section 8). Processing always succeeds. |

## 2. Profession EXP (crafting only)

| Profession level | EXP to next | Opens          |
| ---------------- | ----------- | -------------- |
| 1                | 150         | level-20 gear  |
| 2                | 250         |                |
| 3                | 400         |                |
| 4                | 600         |                |
| 5                | 850         | level-40 gear  |
| 6                | 1,150       |                |
| 7                | 1,500       |                |
| 8                | 1,900       |                |
| 9                | 2,400       | level-60 gear  |
| 10               | 3,000       |                |
| 11               | 3,700       |                |
| 12               | 4,500       |                |
| 13               | 5,400       | level-80 gear  |
| 14               | 6,400       |                |
| 15               | 7,500       |                |
| 16               | 8,700       |                |
| 17               | 10,000      | level-100 gear |
| 18               | 11,500      |                |
| 19               | 13,000      |                |
| 20               | max         |                |

| Craft                   | EXP                                                    |
| ----------------------- | ------------------------------------------------------ |
| Gear                    | 30 × crafted tier (level-20 craft: 60; level-100: 300) |
| Scroll or ammo stack    | 10 × tier                                              |
| A failed craft          | half the EXP                                           |
| Processing, dismantling | **none**                                               |

About 8–12 gear crafts (or more scrolls and ammo) per profession level at its tier. Levels 18–20 leave room for Part Two's recipes.

## 3. Processing recipes (no EXP)

| Refined                                                          | Input                          | Gold        |
| ---------------------------------------------------------------- | ------------------------------ | ----------- |
| Ingot, leather, scaled leather, cloth, plank, crystal, bone dust | 10 of that tier's raw material | 50 × tier²  |
| Thread                                                           | 1 cloth → 3 thread             | 20 × tier²  |
| Cut gem                                                          | 5 rough gems                   | 200 × tier² |

Any profession level can process any tier (processing has no level gate), so players can stock materials early.

## 4. Gear recipes

**Amounts** are a **base per slot × the crafted tier's multiplier**, rounded up. Every recipe also takes **half its main amount of the tier below's main material** (so in-between drops matter).

| Crafted level | 20    | 40    | 60     | 80     | 100    |
| ------------- | ----- | ----- | ------ | ------ | ------ |
| Multiplier    | 1     | 1.5   | 2      | 2.5    | 3      |
| Gold          | 2,000 | 8,000 | 20,000 | 40,000 | 70,000 |

| Equipment               | Main       | Second                       | Part                    |
| ----------------------- | ---------- | ---------------------------- | ----------------------- |
| Two-handed weapon       | 10         | 4                            | 3                       |
| One-handed weapon       | 8          | 3                            | 2                       |
| Ranged weapon           | 9          | 3                            | 3 (Feathers)            |
| Shield                  | 8          | 2                            | 2                       |
| Top / robe              | 8          | 3                            | 2                       |
| Bottom                  | 6          | 2                            | 2                       |
| Hat, gloves, boots      | 4          | 2                            | 1                       |
| Cape                    | 6 cloth    | 2 thread                     | 1                       |
| Ring, earring, necklace | 2 cut gems | 3 ingots                     | 2                       |
| Belt                    | 5 leather  | 2 ingots                     | 2                       |
| Ammo stack (500)        | 2 planks   | 2 ingots (shot: 2 bone dust) | 4 Feathers (shot: none) |

**Example: a level-40 longsword (two-handed)** = 15 Steel Ingots, 6 Frostwood Planks, 5 parts (level 40–49 band), 8 Iron Ingots (the tier below, half of 15 rounded up), 8,000 gold.

**Set stats:** a crafted piece's fixed stats are those of a **Magic-grade** item of its type and level with no bonus lines; the recipe row holds them.

**Craft time:** 3 seconds (the engine's bar). **Count:** about **300 gear recipes**, **70 processing**, plus scrolls.

## 5. Drop rates (normal monsters)

| Drop                                  | Chance per kill | Amount |
| ------------------------------------- | --------------- | ------ |
| Raw material (its family's, its tier) | 30%             | 1–2    |
| Part                                  | 8%              | 1      |
| Rough gem (the band's gem)            | 0.5%            | 1      |
| Catalyst (the band's tier)            | 0.3%            | 1      |
| Bird Feathers (birds only)            | 40%             | 1–3    |

**Hunting time check** (6–7 kills a minute, the game's pace):

| Craft                       | Raw needed                    | Kills  | Time                            |
| --------------------------- | ----------------------------- | ------ | ------------------------------- |
| Level-20 one-handed weapon  | 8 ingots + 4 tier-1 = 120 raw | ~270   | ~40 min (shared with levelling) |
| Level-60 two-handed weapon  | 20 + 10 ingots = 300 raw      | ~670   | ~1 h 40 min                     |
| Level-100 two-handed weapon | 30 + 15 ingots = 450 raw      | ~1,000 | ~2 h 30 min                     |

Most of that hunting happens while levelling anyway, and materials are tradeable.

## 6. Gem ranges (plans/crafting-boosters.md)

One gem per craft, with or without a catalyst. The stat is fixed by the gem; the amount is random in its range, which grows with the craft's tier.

| Gem           | Adds             | Level-20 craft | 40    | 60    | 80     | 100    |
| ------------- | ---------------- | -------------- | ----- | ----- | ------ | ------ |
| Garnet        | attack           | 1–3            | 2–6   | 3–9   | 4–12   | 5–15   |
| Amethyst      | magic attack     | 1–3            | 2–6   | 3–9   | 4–12   | 5–15   |
| Aquamarine    | max MP           | 10–30          | 20–60 | 30–90 | 40–120 | 50–150 |
| Emerald       | avoid            | 1–3            | 2–6   | 3–9   | 4–12   | 5–15   |
| Opal          | accuracy         | 1–3            | 2–6   | 3–9   | 4–12   | 5–15   |
| Sapphire      | Arcana or Spirit | 1–2            | 2–4   | 3–6   | 4–8    | 5–10   |
| Topaz         | Finesse          | 1–2            | 2–4   | 3–6   | 4–8    | 5–10   |
| Diamond       | Might or Vigor   | 1–2            | 2–4   | 3–6   | 4–8    | 5–10   |
| Black Crystal | all stats        | 0–1            | 1–2   | 1–3   | 2–4    | 2–5    |
| Star Diamond  | max HP           | 10–30          | 20–60 | 30–90 | 40–120 | 50–150 |

## 7. Catalysts: the random craft

- **Without a catalyst** the piece is fixed (section 4's set stats, Magic grade, no bonus lines).
- **With a catalyst** the craft is **random** (owner): the piece rolls its **grade** (Normal to Legendary, at the drop odds of its level) and its **bonus stats** like a drop. It can come out **better or worse** than the fixed piece.
- One catalyst per craft, of the craft's tier or higher; drops only (0.3%), tradeable.

## 8. Success chance

- A **plain craft** succeeds **100%**.
- A **gem** lowers success by **25%**, and a **catalyst** by **25%** (owner); with both, both apply.
- **Each profession level above 1 takes 1% off one of the two, alternately** (owner): level 2 takes 1% off the gem's penalty, level 3 off the catalyst's, level 4 off the gem's, and so on.

| Profession level | Gem penalty (success with a gem) | Catalyst penalty (success with a catalyst) | Success with both |
| ---------------- | -------------------------------- | ------------------------------------------ | ----------------- |
| 1                | -25% (75%)                       | -25% (75%)                                 | 50%               |
| 2                | -24% (76%)                       | -25% (75%)                                 | 51%               |
| 3                | -24% (76%)                       | -24% (76%)                                 | 52%               |
| 4                | -23% (77%)                       | -24% (76%)                                 | 53%               |
| 5                | -23% (77%)                       | -23% (77%)                                 | 54%               |
| 6                | -22% (78%)                       | -23% (77%)                                 | 55%               |
| 7                | -22% (78%)                       | -22% (78%)                                 | 56%               |
| 8                | -21% (79%)                       | -22% (78%)                                 | 57%               |
| 9                | -21% (79%)                       | -21% (79%)                                 | 58%               |
| 10               | -20% (80%)                       | -21% (79%)                                 | 59%               |
| 11               | -20% (80%)                       | -20% (80%)                                 | 60%               |
| 12               | -19% (81%)                       | -20% (80%)                                 | 61%               |
| 13               | -19% (81%)                       | -19% (81%)                                 | 62%               |
| 14               | -18% (82%)                       | -19% (81%)                                 | 63%               |
| 15               | -18% (82%)                       | -18% (82%)                                 | 64%               |
| 16               | -17% (83%)                       | -18% (82%)                                 | 65%               |
| 17               | -17% (83%)                       | -17% (83%)                                 | 66%               |
| 18               | -16% (84%)                       | -17% (83%)                                 | 67%               |
| 19               | -16% (84%)                       | -16% (84%)                                 | 68%               |
| 20               | -15% (85%)                       | -16% (84%)                                 | 69%               |

- **On a failure:** the **gem and catalyst are lost**, **half of the recipe's materials (rounded up) are lost**, the other half is kept, and the gold is spent. (The engine's crafting module already has a success chance and "share of each ingredient lost on failure".)
- The craft window shows the success chance before crafting.

## 9. Dismantling (plans/crafting.md section 6)

- 20% of the recipe's materials, each rounded down: a level-40 longsword gives back 3 Steel Ingots, 1 Frostwood Plank, 1 part and 1 Iron Ingot. Gems and catalysts used in the craft are **not** returned.
- Fee: 10% of the recipe's gold. No profession EXP.

## 10. Material values (NPC sell price)

| Item             | Sells for                        |
| ---------------- | -------------------------------- |
| Raw material     | 5 × tier²                        |
| Part             | 15 × tier² of the monster's band |
| Refined material | 70 × tier²                       |
| Rough gem        | 300 × tier²                      |
| Cut gem          | 1,800 × tier²                    |
| Catalyst         | 1,000 × tier²                    |

## 11. Masters and starter quests (one per profession per kingdom)

Each master teaches the profession through a short starter quest at level 10. Gear recipes open by profession level.

| Profession | Aurenhold master                 | Solmara master                       | Starter quest                                                  |
| ---------- | -------------------------------- | ------------------------------------ | -------------------------------------------------------------- |
| Forging    | Halvard, Candlemere forge        | Oduya, Port Saffron forge            | "Hot Iron": ore from goblins, make 1 ingot                     |
| Bladecraft | Brida Holm, Pinefall             | Kiln-mistress Rhea, Ochre Well       | "An Edge Worth Having": make 1 ingot, then a practice blade    |
| Bowyery    | Fenn Larch, Pinefall             | Ysa Tellen, Ochre Well               | "Straight and True": wood from beavers, make planks and arrows |
| Hidecraft  | Agna Delve, Candlemere           | Talia Marrow, Port Saffron           | "Tanner's Start": hides, make 1 leather                        |
| Weaving    | Rosamund Reed, Candlemere        | Lio Pearlman, Port Saffron           | "First Thread": silk or wool, make cloth and thread            |
| Spellcraft | Wren (Brother Aldo's apprentice) | Tamsin (Archivist Sefa's apprentice) | "Spark in a Jar": essence from slimes, make 1 crystal          |
| Gemcraft   | jeweller Odile                   | jeweller Farid                       | "Rough to Bright": cut 1 rough gem                             |
| Scribing   | scribe Merrin                    | scribe Hosni                         | "Ink and Bone": bones to bone dust, write a Lesser scroll      |

The starter quests' crafts give the first profession EXP. Existing crafter NPCs in opening.md are reused where they fit.

## 12. Item counts (for building)

| Kind                                  | Items    |
| ------------------------------------- | -------- |
| Raw materials (9 kinds × 10 tiers)    | 90       |
| Refined materials and thread          | ~80      |
| Parts (about 25 kinds, untiered)      | ~25      |
| Rough and cut gems                    | 20       |
| Catalysts (5 kinds × 5 crafted tiers) | 25       |
| **Total material items**              | **~240** |

## 13. Build order (when content is built)

1. Tier 1–2 materials, processing, the eight masters and starter quests, the level-20 gear (about 60 recipes).
2. Tier 3–4 and the level-40 gear.
3. The rest, region by region with the world content.

## Engine needs (for the plan)

- Optional ingredients in a craft (catalyst, gem), each **lowering the success chance by its own penalty**, the penalties **shrinking with profession level** (1% per level, alternating), and both lost on failure — not in the crafting module yet (it has a recipe success chance and a loss share already).
- Fixed-stat output (no roll) by default, and a full drop-style roll when a catalyst is used.
- Profession EXP from crafts only (half on failure), with a 20-level table.
- Dismantle results worked out as "20% of the recipe, rounded down" (or generated when content is built).

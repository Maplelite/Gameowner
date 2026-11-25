# Design: Crownhold — Faction Guild War for KichiTale (PLAN row B8.3 sieges)

_Design only — not being built yet. Owner's answers of Nov 18, 2026; section 2 numbers are the planner's, all editable, and the owner approved them._

**Name:** **Crownhold** (owner approved) — KichiTale's answer to TWOM's Crown Rock: the territory, the war, and its shop. Its currency is **Crownmarks**.

**Supersedes** two earlier owner answers: guild-siege-goal (Oct 30, "a ranking only, nobody holds a castle") → now a guild **holds the territory**; same-side-fighting for sieges ("any guild can attack") → now guilds fight **only the enemy faction**.

## 1. Decided by the owner

**What it is**

- **One system: a faction-based guild war.** Registered guilds of each faction fight the other faction on one map. The winning faction's top guild (or union) holds the territory.

**Schedule**

- **Twice a week**, for **opposite time zones**, at **fixed UTC times** (no daylight-saving shift):
  - **Sunday 00:00 UTC** = Saturday 4:00 pm PST (5:00 pm in summer, PDT) — the Americas.
  - **Sunday 12:00 UTC** = Sunday 4:00 am PST (5:00 am PDT) — Europe and Asia.
- Each war lasts **60 minutes**. Times editable.

**Who can join**

- **Any guild** whose leader **registers** it before the war. Players without a guild cannot join.
- **Unions**: up to **3 guilds of the same faction** can team up (like TWOM). A union counts as one guild for scoring and holding.
- **No player cap** per faction.

**Map**

- **One large square map** (one territory), **2× the battlefield map's area** (owner, Nov 18) — the battlefield is 2.5× TWOM's battlefield, so Crownhold is **5× TWOM's battlefield area** (each side about 1.4× the battlefield's, about 2.2× TWOM's).
- The two factions enter from **opposite corners**. Each corner has a **small respawn area protected by guards** (guard NPCs attack enemy players who come in).
- The **battle area is a large circular arena** in the middle of the square.

**Objective — Hardpoint**

- The hardpoint has **15 set locations** in the arena and **switches to a random one** every **5 minutes**.
- Standard Hardpoint rules (Call of Duty): score while only your side stands in the zone; **contested** = when both sides are in it, **nobody scores** until one side is cleared out.
- The faction with the **most score at 60 minutes wins**.

**Who holds the territory**

- On the winning faction, the guild or union that **scored the most** (time in the zone) takes the territory.
- Held **until the next war**.

**Holding perks**

- **Server-wide announcement** when a guild or union takes Crownhold.
- **The holder's alliance emblem on the banner**: the Crownhold banner/flag shows the **union's emblem** (or the guild's own emblem if it holds alone), with the name, until the next war.
- **+5% EXP, +5% gold and +5% drop rate** for every member of the holding guild or union, **for as long as they hold** Crownhold.

**Respawn**

- **Personal timer, 10 seconds** (same as battlefield), in your faction's guarded corner.

**Leaving / disconnecting**

- Sent back to the village, **no penalty**; they can come back in.

**Rewards**

- **Honor**, **guild points** (for guild skills), and the war's **own currency** (like Warcrests).
- **Crownhold shop**: **consumables**, the **Crownhold Box** (like the battlefield boxes but with the best items), and Crownhold's **own title**, **chat ring** and **name tag**.
- The box has its **own special scrolls** — found nowhere else.
- **Gear is a single helmet**, found **only in the box** (not sold in the shop). **Every class** can use it, modelled on MapleStory's Zakum Helmet. **Random stats: each stat rolls 0 to +10**; **+10 in every stat is the best case**.
- **Title, chat ring and name tag**: **bought with Crownmarks**, **kept forever**, **tradeable**.

## 2. Numbers (planner's, owner approved; all editable)

**Currency name:** **Crownmarks**. Tradeable like Warcrests.

**Registration:** opens after the previous war ends and closes 10 minutes before the next one starts.

**Map details** (planner defaults)

- The arena fills most of the square; the corners outside it are the two respawn areas and the paths into the arena.
- The 15 hardpoint locations are spread around the arena (a ring near the edge plus some toward the middle), each the same size.
- Respawn-area guards are strong enough that attacking a corner isn't worth it; players inside their own corner can't be hit by enemies.

**Hardpoint details**

- **Random** from the 15 locations, never the same spot twice in a row (12 rotations in 60 min).
- The next spot is **shown 30 seconds before** it opens.
- Score: **1 point per second** the faction holds the zone uncontested.
- Guild score = seconds its own members spend in the zone while their faction holds it (union members added together).
- Tie at 60 min: the faction with the most kills wins; still tied → nobody takes the territory and the current holder keeps it.

**Holding buff details**

- Applies to members of the holding guild(s) **wherever they are**, and stacks with other EXP/drop buffs (same rule as the battlefield buff).
- Players who join a holding guild mid-week get it; players who leave lose it.
- Ends the moment another guild takes Crownhold (or nobody wins and the holder keeps it).

**Rewards per war** (players in the map at the end, dead or alive)

|                             | Winners                              | Losers |
| --------------------------- | ------------------------------------ | ------ |
| Crownmarks                  | 10                                   | 4      |
| Honor                       | 100                                  | 40     |
| Guild points (per guild)    | 1 per 60 s its members held the zone | same   |
| Extra for the holding guild | +10 Crownmarks each member present   | —      |

- Plus during the war: **10 honor per kill**, no honor lost on death (same as battlefield).

**Crownhold shop** (in each capital)

| Item                                                 | Crownmarks | ≈ wins at 10 each |
| ---------------------------------------------------- | ---------- | ----------------- |
| Consumables (potions, buff scrolls)                  | 1–5        | —                 |
| Crownhold Box                                        | 40         | 4                 |
| **Crownhold title — "Crownbearer"**                  | 500        | 50                |
| **Crownhold chat ring** (Crownhold chat bubble look) | 1,000      | 100               |
| **Crownhold name tag**                               | 2,000      | 200               |

- Title, ring and name tag are **tradeable items**: using one unlocks the look on that character **forever** and the item is used up; until used, it can be traded or sold.
- Art for the chat bubble and name tag from credited packs.

**Crown Helm** (Crownhold Box only, 2%)

- **Level 30**, **every class**, tradeable.
- **Random stats, rolled once when it drops**, using KichiTale's random-stats and grade-colour system:
  - **Each class main stat** rolls on its own: **0 to +10** (0 = the helm doesn't have that stat). Average about +5.
  - **Best case: +10 in every stat** (very rare); the grade colour shows how good the roll is.
  - Defense and magic defense: **1.2× to 1.8×** a normal level-30 helmet.
- **10 upgrade slots** (more than normal helmets), so the Crown scrolls have room to work.
- About 50 boxes (2,000 Crownmarks) per helm on average; tradeable, so players can also buy one from others.

**Crown scrolls** (only from the Crownhold Box; tradeable; work on any equipment with KichiTale's MapleStory-style upgrade slots)

| Scroll                | Success | On success                                                                                                            | On failure                                                             |
| --------------------- | ------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Crown Scroll**      | 50%     | **+2 to every stat** the item's slot type can have (attack or magic attack for weapons; defenses and HP for armor)    | Uses the slot, item safe                                               |
| **Warlord's Scroll**  | 30%     | **+5 attack and +5 magic attack** (weapons) or **+5 to the main stats** (armor) — stronger than any normal 30% scroll | Uses the slot, item safe (unlike normal risky scrolls, never destroys) |
| **Banner's Blessing** | 100%    | **Protects the next scroll used on this item**: if it fails, the slot is **not** used up                              | —                                                                      |
| **Crown Restoration** | 50%     | **Gives back one used slot** (better odds than normal support scrolls)                                                | Nothing lost                                                           |
| **Crownforge Scroll** | 10%     | **+1 extra upgrade slot**, above the item's normal maximum (once per item)                                            | Item safe; scroll used up                                              |

**Crownhold Box** (40 Crownmarks; tradeable; one roll)

| Chance | Contents                                                                              |
| ------ | ------------------------------------------------------------------------------------- |
| 40%    | 30–50 top-tier potions                                                                |
| 25%    | 1 **Crown Scroll**                                                                    |
| 12%    | 1 **Banner's Blessing**                                                               |
| 10%    | 1 **Crown Restoration**                                                               |
| 6%     | 1 cash item from the rare-box list, price-weighted (same rule as the battlefield box) |
| 4%     | 1 **Warlord's Scroll**                                                                |
| 2%     | 1 **Crown Helm** (random stats)                                                       |
| 1%     | 1 **Crownforge Scroll**                                                               |

## 3. Engine pieces (for when it's built)

- `guildwars` module (or part of `sieges`): schedule (two weekly slots at fixed UTC times), registration by guild leader, unions of up to 3 same-faction guilds with a union emblem (PLAN B7.8b).
- One instanced map (2× the battlefield's area), no cap, enemy-faction-only fighting; guarded corner respawn areas (guard NPCs + safe region); 15 hardpoint locations as map regions, one picked at random every 5 min (no repeats in a row), contested rule, per-second scoring by faction and by guild.
- Holder record; banner/flag NPC showing the holder's union (or guild) emblem and name until the next war; server-wide announcement on capture.
- Holding buff: +5% EXP, gold and drop rate for holding guild members while held (status-effects or a guild-wide modifier).
- Rewards: honor (pvp), guild points (guilds), Crownmarks item; Crownhold shop with box rolls and title, chat ring and name tag items.
- **Item engine needs:** an all-class helmet whose stats roll per stat (0–10, 0 allowed) when it drops, with grade colours; scrolls that add to every stat of an item type, a "protect next scroll" status on an item, a slot-restore scroll, and a scroll that raises the item's slot maximum once (check what the items and enhancement modules already support).
- **Cosmetics engine needs** (shared with the battlefield): titles (PLAN B7.13), chat bubbles / chat rings, per-player name-tag looks, unlock-by-item.
- **Performance:** no player cap on a large map — load-test with many players early (TWOM's Crown Rock launch lagged badly).
- Client HUD: active hardpoint marker, next-spot warning, both factions' scores, contested state, top guilds.
- Acceptance: two bot factions play a full war; scoring pauses when contested; the hardpoint moves at random among the 15 spots; the top guild of the winners holds the map, the announcement goes out, the banner shows their emblem and their members get +5% EXP, gold and drops until the next war; each Crown scroll does what its row says; every class can wear the Crown Helm and its stats differ between helms, never above +10; title, ring and name tag unlock forever on use.

## 4. Open (design 100% except art)

- Art for Crownmarks, the helm, chat bubble, name tag and map (credited packs).

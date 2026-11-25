# Design: Faction Battlefield for KichiTale (PLAN row B8.3b)

_Design only — not being built yet (owner, Nov 18 2026). Decisions below are the owner's answers of Nov 18; section 2 numbers were left to the planner and are all editable._

**Scope:** the scheduled faction battlefield only. No party queue (owner, Nov 18: left out).

## 1. Decided by the owner

**Schedule & size**

- Runs **every 2 hours** (editable in editor).
- Match lasts **10 minutes maximum** (editable).
- **Up to 50 players per side**; if more sign up, **random draw**.
- **Uneven sides play as they are** — no cap, no buff for the smaller side.
- **No minimum** players to start.

**Brackets**

- Editable in the editor; KichiTale default **every 20 levels** starting at 10 (10–29, 30–49, 50–69, …). Names in section 2 (owner approved).

**Sign-up**

- **NPC in each faction's capital** (battlefield officer).
- Sign-up opens **5 minutes before** the match.

**Map** (owner: TWOM's battlefield as the model, **2.5× its total area**)

- Same shape as TWOM's: two sides at opposite ends of one map, with open ground between them.
- **Banner placement as in TWOM's egg:** each side's banner stands at its own end, and players warp in **behind their own banner**, so attackers must cross the field and get past the defenders to reach it.

**Objective**

- Each side defends a **banner** (object editable per battlefield).
- Banner HP is **fixed** and set from the bracket's damage (formula in section 2); it does not scale with player count.
- **One break wins** — destroy the enemy banner once and the match ends.
- **No repair** — banner damage is permanent for the match.
- Time runs out with both banners standing → **draw**.

**Respawn**

- **Personal timer, 10 seconds** by default (editable), at your own end behind your banner.

**Leaving / disconnecting**

- Player is **sent back to the village** and **cannot join the next battlefield**.
- Applies to **both** leaving on purpose and disconnects (including lost phone signal).

**Participants**

- A **participant** is anyone **in the battlefield map when the match ends**, including players who are dead and waiting to respawn. Participants get the end-of-match Warcrests and the EXP buff.

**Fame = honor**

- Battlefield fame is the existing PvP **honor** (same ranks and badges).

**Match rewards — the same in every bracket**

- Honor for joining (including those not picked) and for actions (kills, banner damage, healing, shielding).
- **Warcrests** — the battlefield currency, a real item players can **trade**. Spent at the battlefield vendor.
- **EXP buff: +10% EXP for 2 hours** (editable) — every participant on **both sides**, plus **every online member of the winning faction**. On a draw, participants still get it. **Stacks** with other EXP buffs (coupons, etc.).

**Battlefield vendor** (in each capital, next to the officer) sells, for Warcrests:

- **Honor points.**
- **Battlefield Reward Box** — random potions and scrolls, with a chance of **level 20 Battlefield shoes** (bonus movement speed). Potions about 80%.
- **Rare Battlefield Reward Box** — **costs 10× the normal box**. Potions, scrolls, **some cash items**, and a chance of **level 40 Battlefield shoes** with better stats.
- **Bracket rewards** (below), once unlocked.

**Rare box cash items**: **dyes**, **hair coupons**, **face coupons**, **skin coupons**, **megaphones** (each kind the shop has), **safety charms**, **inventory slot expansions**, **pet snacks**. **Rarity depends on price**: the more an item costs in the cash shop, the rarer it is in the box.

**Speed stacking:** all movement-speed bonuses stack together, the shoes included.

**Camping (pays, by design)**

- **XP lock** — a **cash shop item**. Using it stops EXP gain so the player stays in a bracket. It stays on until the player **turns it off** (free, any time). **Turning it back on uses another XP lock.**
- **Per-bracket honor leaderboards** — **never reset**.
- **Bracket rewards**: each bracket has its own **title**, **chat bubble** and **name tag**.
  - Unlocked when the player's **honor reaches a set level while they are in that bracket** (their honor total, however it was earned).
  - Honor levels: **2,500 / 5,000 / 10,000**.
  - Once unlocked, bought from the vendor for **300 / 750 / 1,500 Warcrests**, **once per character**.
  - **Kept forever**, even after levelling out of the bracket.

## 2. Defaults chosen by the planner (all editable)

**Map size**

- **2.5× TWOM's battlefield area**: each side (width and height) about **1.58×** TWOM's (√2.5), keeping the same proportions.
- The game maker measures TWOM's map in tiles and sets the size in the editor; the content creator builds the map from credited packs.

**Banner HP** (owner's rule: the bracket's lowest level, minimum DPS, for 5 minutes, × 20 players)

- **Formula:** Banner HP = _minimum DPS at the bracket's lowest level_ × 300 seconds × 20.
- _Minimum DPS_ = the weakest weapon's basic attack with the class pick's minimum stats and that level's starter weapon, no crits, no skills, no buffs. In KichiTale's weapons today that's the **crystal** (k 3.2, 900 ms per hit).
- Per hit = (main stat × 3.2 + second stat) × weapon attack ÷ 100; DPS = per hit ÷ 0.9 s.
- Estimate with assumed stats (KichiTale has no level-10/30 weapon attack values yet — **recompute once weapons and stat growth are set**):

| Bracket         | Lowest level | Assumed main / second / weapon attack | Min DPS | Banner HP        |
| --------------- | ------------ | ------------------------------------- | ------- | ---------------- |
| Skirmish        | 10           | 20 / 5 / 15                           | ≈ 11.5  | **≈ 70,000**     |
| Vanguard        | 30           | 120 / 5 / 40                          | ≈ 173   | **≈ 1,040,000**  |
| Higher brackets | 50+          | (levels not in the game yet)          | —       | from the formula |

- Best built as a formula the engine works out from the game's own data, so it stays right when balance changes; a game maker can override it per bracket.

**Bracket names** (owner approved; the bracket's title is its name)

| Levels  | Bracket name | Title shown     |
| ------- | ------------ | --------------- |
| 10–29   | Skirmish     | **Skirmisher**  |
| 30–49   | Vanguard     | **Vanguard**    |
| 50–69   | Ironline     | **Ironclad**    |
| 70–89   | Warband      | **Warbringer**  |
| 90–109  | Crestguard   | **Crestwarden** |
| 110–129 | Highbanner   | **Banner Lord** |
| 130+    | Conquest     | **Warlord**     |

- KichiTale's EXP table currently goes to **level 40**, so only **Skirmish** and **Vanguard** exist today; the rest switch on when the level cap rises.

**Honor in a match** (existing open-world default is 10 honor per kill)

| Action                             | Honor                                                                |
| ---------------------------------- | -------------------------------------------------------------------- |
| Joining (signed up, picked or not) | 10                                                                   |
| Kill                               | 10                                                                   |
| Banner damage                      | 1 per 1% of enemy banner HP dealt (max 50 per match)                 |
| Healing / shielding allies         | 1 per 2% of an ally's max HP restored or shielded (max 50 per match) |
| Being killed                       | **no honor lost** inside the battlefield                             |

**Warcrests per match** (participants, every bracket)

| Result                   | Warcrests      |
| ------------------------ | -------------- |
| Win                      | 3              |
| Draw                     | 2              |
| Loss                     | 1              |
| Signed up but not picked | 0 (honor only) |
| Left / disconnected      | 0, and no buff |

**Vendor prices**

- **1 Warcrest → 20 honor**, buying stops at a middle rank (existing owner rule; rank set in Settings).
- **5 Warcrests → Battlefield Reward Box.**
- **50 Warcrests → Rare Battlefield Reward Box.**

**Battlefield Reward Box** (tradeable; one roll; same contents for everyone)

| Chance | Contents                                                                  |
| ------ | ------------------------------------------------------------------------- |
| 80%    | 5–10 random potions from a fixed list                                     |
| 18%    | 1–3 random upgrade scrolls (common 60%/100%; rare chance of a 30% scroll) |
| 2%     | **Bannerrunner Boots** (level 20)                                         |

**Rare Battlefield Reward Box** (tradeable; one roll; same contents for everyone)

| Chance | Contents                                                                       |
| ------ | ------------------------------------------------------------------------------ |
| 45%    | 20–30 random potions from a fixed list (larger sizes)                          |
| 30%    | 2–4 upgrade scrolls (better odds of 30% scrolls, small chance of a 10% scroll) |
| 20%    | 1 cash item from the list above, picked by price weight (below)                |
| 5%     | **Bannerrunner Boots II** (level 40)                                           |

**Cash item roll** (inside the 20%)

- Each item's weight = **1 ÷ its cash-shop price**, read from the cash shop, so a price change updates the odds automatically. Example: an item costing 100 is drawn 10× as often as one costing 1,000.
- A game maker can override any item's weight in the editor.
- Items keep their normal tradeable rule (cash items are tradeable in KichiTale).
- Items that aren't in the cash shop yet (e.g. megaphone kinds) are left out until they exist.

**Battlefield shoes** (one pair of each — not per bracket)

|               | Bannerrunner Boots           | Bannerrunner Boots II                   |
| ------------- | ---------------------------- | --------------------------------------- |
| From          | Reward Box (2%)              | Rare Reward Box (5%)                    |
| Level to wear | **20**                       | **40**                                  |
| Speed         | +10% (stacks)                | +15% (stacks)                           |
| Other stats   | standard level-20 shoe stats | about 1.5× standard level-40 shoe stats |

- Only from the boxes — nowhere else in the game. Tradeable.

**Bracket rewards — tiers** (per bracket; the player must be in that bracket when their honor reaches the level)

| Tier | Honor level | Reward                                | Warcrests | ≈ wins at 3 each |
| ---- | ----------- | ------------------------------------- | --------- | ---------------- |
| 1    | 2,500       | Bracket **title** (e.g. "Skirmisher") | 300       | 100              |
| 2    | 5,000       | Bracket **chat bubble**               | 750       | 250              |
| 3    | 10,000      | Bracket **name tag**                  | 1,500     | 500              |

- Once a tier is unlocked it **stays unlocked** for that character, even if honor later drops or they level out of the bracket; they can still buy it.
- Each can be bought **once per character**; buying it unlocks the look on that character forever.
- Warcrests are tradeable, so players can also buy them from others to afford these.
- Looks (title text, bubble and name-tag art) are set per bracket in the editor; art from credited packs.

## 3. Engine pieces (for when it's built)

- `battlefields` module: defs (map template, schedule, sign-up lead time, duration, team cap, objective object, banner HP formula + override, respawn time, reward table, buff size/length), brackets with names and reward tiers.
- Schedule (needs B8.7 live events or its own timer), capital NPC sign-up opening 5 min before, random draw, no minimum.
- Instance per bracket, banner objective at each end, spawn behind each banner, personal respawn, leave/disconnect → village + skip-next flag; participants = everyone in the map at the end, dead or alive.
- Banner HP worked out from the game's weapon, stat and level data (weakest basic-attack DPS at the bracket's lowest level × 300 × 20).
- Contribution tracking → honor (pvp module, with "no loss in battlefield"), Warcrests, stacking EXP buff (status-effects).
- Warcrest item, vendor with honor purchase capped at a rank, two reward boxes as random-roll items, a price-weighted roll that reads cash-shop prices, two shoes with a stacking movement-speed stat.
- Bracket reward unlocks: record per character when honor reaches a tier's level while in that bracket; vendor sells it once per character.
- XP lock as a cash-shop item: on by using the item, off free at any time, back on uses another item (characters + cash-shop). Bracket leaderboards that never reset (site-rankings).
- **Cosmetics engine needs:** titles (PLAN B7.13 — currently on the "extra" list), custom **chat bubbles** (not in the engine yet), custom **name-tag looks** per player (name tags exist in B7.6b; per-player unlockable styles do not).
- **Cash items that may not exist yet:** dyes, hair/face/skin coupons, megaphones, safety charm, inventory slot expansion, pet snacks, XP lock (check the cash-shop module before building).
- Client HUD (timer, both banners' HP), scoreboard, results; editor Battlefields tab.
- Acceptance: two bot teams play a full match; honor, Warcrests and buff arrive; Warcrests buy honor and both boxes; the cash roll follows price weights; reaching a tier's honor in a bracket unlocks it and Warcrests buy it once; the XP lock turns off and needs a new item to turn on.

## 4. Open (design ~98%)

- Banner HP: recompute once level-10 and level-30 weapons and stat growth exist.
- XP lock price in the cash shop.
- Warcrest, shoe, chat bubble and name tag art: from credited packs (content creator picks).

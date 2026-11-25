# characters

Character slots, names, creation, soft delete and restore (design 5.2.1, 5.2.5), the stat
engine with resources and AP (5.2.2 to 5.2.4), and the character services of B3.3b: AP
resets and auto-assign, rolled starting stats, the hair and face salon, renames and bought
slots. Foundation layer; requires `accounts`. Only this module writes `characters`,
`character_stats` and `character_resources`.

## HTTP routes (under `/api/characters`)

| Route                                     | Access        | Does                                                                                                   |
| ----------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------ |
| `GET /`                                   | signed in     | The account's slots (`slots`, `extraSlots`, `moreSlots`) and live characters, by slot                  |
| `GET /creation`                           | public        | Name length and pattern, creation options, for the client                                              |
| `GET /roll`, `POST /roll`                 | signed in     | The dice the next character starts with, and a new roll (B3.3b)                                        |
| `POST /` `{ name, slot?, appearance? }`   | signed in     | Creates a character in the given or lowest free slot, with the last roll                               |
| `POST /:id/delete` `{ confirmName }`      | signed in     | Soft delete, after the session's second password (accounts); answers when the recovery window ends     |
| `GET /deleted`                            | signed in     | The account's deleted characters it can still restore                                                  |
| `POST /:id/restore`                       | signed in     | Restores one of them, after the second password                                                        |
| `GET /:id/auto-assign`, `PUT { weights }` | signed in     | Where new AP goes by itself                                                                            |
| `GET /:id/stats`                          | signed in     | The stats window: values, breakdowns, AP, resources                                                    |
| `POST /:id/allocate` `{ stat, points }`   | signed in     | Spends AP on a base stat                                                                               |
| `POST /:id/reset-ap`                      | signed in     | The stats window's reset (B6.12): gives every AP back for `windowResetGold`; `reset_off` when unset    |
| `POST /stats/preview` `{ level, base }`   | `editor.view` | The draft stats of a test character, or the problems that stop them compiling (the editor's Stats tab) |

The stats window (B6.12) reads `GET /:id/stats`: each stat also has `apGain` (what one AP adds,
the stat's own or the class's range) and the answer has `resetGold`, the `windowResetGold`
setting (empty: no reset in the window, only the AP reset scroll; 0: free). `POST /:id/reset-ap`
takes the gold and gives the AP back in one transaction, so a refusal for gold or for nothing
to give back changes neither. The window's strings are `STATS_STRINGS` (`characters.ui.*`).

Creating, rolling, deleting, restoring, allocating and auto-assign are rate-limited per
account (B3.1b). Errors answer
`{ error, problem?, messageKey, params }`. A name that breaks a rule gives
`name_invalid` with `problem` set to `too_short`, `too_long`, `characters`, `reserved` or
`blocked`, and the message key `characters.error.name_invalid.<problem>`.

## Content

| Type                         | Table                         | Rows                                                                                                 |
| ---------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `characters.name-rule`       | `characters_name_rules`       | One `length` and one `pattern` row; any `reserved`, `prefix`, `blocked`                              |
| `characters.creation-option` | `characters_creation_options` | Category, paper-doll part, palette, layers, body types it is offered for                             |
| `characters.starting-kit`    | `characters_starting_kit`     | Map, position, gold and items for new characters                                                     |
| `characters.stat-def`        | `characters_stat_defs`        | One row per stat: kind, default, min, max, formula, AP cost and gain                                 |
| `characters.resource-def`    | `characters_resource_defs`    | HP, MP and class bars: max stat, regen stat, colour, HUD slot, jobs, icon, start, fill rules (B5.12) |

- With no name rules, names are 3 to 12 Latin letters (A to Z) and digits (owner,
  character-names). `pnpm db:seed` writes those rules and the staff words: no name starts
  with `gm` (GMVera, GM1); `owner`, `dev`, `mod` and `system` are reserved; `admin`,
  `moderator`, `gamemaster`, `staff`, `official`, `support` and `devteam` are blocked. Short
  words stand alone only, so Devon, Model and Sigma stay fine. The operator adds offensive
  words as `blocked` rows. Existing names in other scripts keep working; the rules apply when
  a name is chosen.
- Reserved, prefix and blocked words also match with digits standing in for letters (`4dm1n`).
- Names are NFKC-normalized and compared without case.
- A reserved word blocks only that exact name, a prefix any name that starts with it
  (`problem: 'reserved'`), and a blocked word any name containing it.
- Options in the `body` category are the body types. A character picks one option for every
  category that has options.
- paperdoll builds the starting look from the chosen options: each puts its part on its
  `layers` (the layer named like its category when empty); an option with only a palette
  recolours those layers, and `{body}` in a part id is the chosen body type. paperdoll's
  seed writes the sample game's choices for the LPC art when there are none.
- `pnpm db:seed` writes the `default` starting kit, on the starter field (map 1) that
  core-world seeds, when the game has none. A kit's items can be marked `equip` (B9.0):
  inventory wears them as the character is made; `character.created` carries the mark.

## Stats (B3.3)

The engine ships no stats; a game defines them as rows, and adding one needs no code and no
migration.

- **Kinds.** A base stat holds a stored number (STR, an HP base). A derived stat comes from a
  formula: `stat(hp_base) + stat(str) * 5 + level * 10`. A rating stat changes only through
  modifiers (crit rate).
- **Order.** Base and rating stats first, then derived stats so each comes after the stats
  it reads. Each stat gets its modifiers in three stages (flat add, percent add summed,
  multiplier product), then its min and max, and integer stats round down. Stats that read
  it see the finished value.
- **Publish checks.** Formulas compile in the `characters.stat` context, read only known
  stats and form no cycle; only base stats are allocatable; resources name known stats.
- **Modifiers.** `stats.addModifier(characterId, { source, stat, stage, value, expiresAt? })`
  and `stats.removeBySource(characterId, source)`. Gear, buffs, passives and pets all use
  them, and each source reapplies its own after a load. Expired modifiers drop on the next
  read. Each change (an add, or a remove that took something) emits
  `character.stats-changed`, so walking speed follows (sessions, B5.4c). A source kept
  outside characters (passive skills) registers `stats.onLoad(loader)` (it returns the
  removal, for `stop`): each load runs the loaders and waits for them before it returns, so
  nothing reads a maximum before their modifiers are on (combat takes HP at spawn). A
  loader must not load the character again; one that fails is logged and the load goes on.
- **Shown bonuses (B5.1f).** A module whose setting adds to a stat in its own maths (combat's
  base crit chance) registers `stats.addShownBonuses(provider)` (it returns the removal, for
  `stop`). The provider returns `{ stat, source, value }` lines; the stats view (the
  character window) adds each to the stat's value and lists it as a flat modifier named by
  the string key `source`, so the window shows the number the game really uses. Shown
  bonuses never change the stored stats or what other modules read.
- **AP.** `POST /:id/allocate` or `stats.allocate(id, stat, points)`: each point costs the
  stat's `ap_cost` and adds its `ap_gain`, or a roll in the range classes sets through
  `stats.overrideApGain`. Refused without enough AP or past the stat's max.
- **Resources.** HP and MP are stored in the characters table (null means full); others in
  `character_resources`. Maximums are stats and never stored. `stats.spend` and `restore`
  change MP and the rest; HP belongs to combat, which saves it with `stats.saveHp`. Values
  save write-behind and on unload (logout). `stats.restoreOver(id, key, amount, overMs)`
  spreads a restore over time (one part a second, the parts adding up to the whole; it
  ends when the character dies or unloads). The effect `characters.restore` (`resource`, mp
  by default and never hp, `amount`, `percent` of the maximum, `over_ms`) is what MP
  potions, elixirs and food run (B6.3, design 5.1); HP is combat's `combat.heal`.
- **Any entity.** `stats.createBlock(base, level, fixed?)` gives monsters, summons and pets
  the same definitions. `fixed` names derived stats that keep the value given in `base`
  instead of their formula (a monster's written values, B5.6).
- New characters get a row for every base stat at its default; a stat added later reads its
  default until it is raised.

## Character services (B3.3b)

The owner's picks (30 October): rolled stats and the class picked at 10 (original
MapleStory), 3 free slots and 3 to buy, players restoring their own deleted characters
within 7 days, Latin names renamed with an item, and full AP and SP reset scrolls
(MapleStory Classic). Items, the cash shop and shops (B6.3, B7.11, B6.7) are not built yet:
each service is an API function, an effect those blocks will list on their items, and a GM
command. A refused service throws (`CharacterFailure`) and changes nothing, so the item that
asked is not used up. Effects take the character from `data.characterId` (and what the
player chose, such as the new name, from `data` too), as the item use passes it.

| Service         | API                                      | Effect                                            | GM command (`characters.edit`)                   |
| --------------- | ---------------------------------------- | ------------------------------------------------- | ------------------------------------------------ |
| AP reset scroll | `stats.resetAp(id)`                      | `characters.reset-ap`                             | `characters.reset-ap { id }`                     |
| Name change     | `service.rename(id, name, by)`           | `characters.rename` (`data.name`)                 | `characters.rename { id, name }`                 |
| Salon           | `service.changeAppearance(id, pick, by)` | `characters.change-look` (`data.appearance`)      | `characters.look { id, appearance }`             |
| Character slot  | `service.addSlots(accountId, n, by)`     | `characters.add-slot { slots }` (`data.key` once) | `characters.add-slot { accountId, slots, key? }` |

skills has the SP reset (`skills.reset-sp`), classes the class pick. Used from the bag
(B6.3), `characters.reset-ap` and `characters.add-slot` join the item use's transaction
(the effect context's `transaction`; `resetAp(id, { transaction })`, `addSlots(..., { transaction })`):
the scroll or coupon and what it does commit together, and memory, the event and the audit
line follow in `afterCommit`.

- **AP reset.** Every allocation records what it paid and what it added per stat
  (`character_ap_spent`), so a reset gives back exactly the AP paid, at the cost it was paid
  at then, and takes each stat down by exactly what its allocations added, class AP gain rolls
  included (rounded to nine places, so decimal gains leave no dust). The creation roll,
  level-up growth and stat scrolls stay, and so does the job. Nothing spent: `nothing_to_reset`.
  The current HP and MP are combat's and characters': they fall to the new maximum when read.
  It emits `character.stats-reset`, for gear with stat requirements (B6.1). AP spent before
  the ledger (B3.3b) cannot be given back; the open beta is wiped at launch.
- **AP auto-assign.** `PUT /:id/auto-assign { weights: { str: 4, dex: 1 } }`: up to
  `autoAssignStats` (4) allocatable stats, weights 1 to 100; empty turns it off. AP granted by
  a level or a quest (`progress.grantAp`) is then spent by weight through `allocate`, the
  remainders to the heaviest stats first, so a reset gives it back too; what a stat's maximum
  or AP cost leaves over stays free. AP a reset gives back stays free.
- **Rolled starting stats.** A base stat with a dice range (`roll_min`, `roll_max`, schema
  version 2) starts at a roll within it and its own min and max; with `rollTotal` (0: each
  stat alone) integer stats share out that total, as MapleStory's 25 over STR, DEX, INT and
  LUK. `POST /roll` rolls on the server as often as the player likes and keeps the roll for
  the account (`characters_rolls`); creating uses it, or rolls one when there is none, so a
  client never chooses its stats. Characters start classless (job 0); classes offers the class
  at level 10.
- **Slots.** `slots` (3) free, and up to `maxExtraSlots` (3) more bought or earned per account
  (`characters_slot_grants`, account scope): 6 in all (owner: "3- can buy 3 more"). Over the
  cap: `slots_maxed`. A grant with a `key` (the payment id, B7.11) acts once however often it
  is delivered. Creating, restoring and the select screen use the account's own count.
- **Restore by the player.** `GET /deleted` and `POST /:id/restore`, with the same rules as a
  GM's: the old slot or the lowest free one, and `name_taken`, `name_held` or `no_free_slot`
  (whose message points at deleting a character or getting a slot) when it cannot. Only the
  account's own characters, within `recoveryDays` (7), after the second password.
- **Rename.** The name rules apply as at creation; the old name is held for `nameHoldDays`
  (30) in `character_old_names`: nobody else can create, rename to or restore under it
  (`name_held`), and the character can take it back. Changing only the case holds nothing. A
  deleted character's holds do not count (review D27: names are free when a character is
  deleted). A rename locks both names, so a creation of the old name that runs at the same
  time waits and then finds it held. Works while the character plays; `character.renamed`
  tells modules that show names. The rows stay until the character is purged, so the purge
  can take old names out of the audit log too.
- **Salon.** Changes creation choices in the `salonCategories` setting (hair, hair colour,
  face, eyes), or in fewer for a coupon (`categories`), each an option of its category. Every
  choice, changed or not, must then be offered for the body the character ends with, so a
  coupon that changes the body cannot leave a hair that body does not have. Choices whose
  option no longer exists are kept, so a character made before a content change still
  changes its hair. Nothing changed: `appearance_unchanged`. It
  emits `character.appearance-changed`; paperdoll builds the look again, and every player
  nearby sees it within a tick, with no reload.
- Each service is in the audit log with who asked (`gm:<id>`, `account:<id>`, or what the
  item passes as `data.actor`) and why.

## Level, EXP, gold and fame (B3.4)

- **Level and EXP.** `progress.give(id, amount)` adds EXP and raises the level as far as it
  reaches, up to the level cap (setting, 200), emitting `character.leveled` once per level
  after the new level is saved, and waiting for its listeners (classes' growth, skills'
  points). Then the level's rewards run (`progress.levelRewards`, B5.9): first the refill of
  HP, MP and every other resource (owner, level-up-rewards; setting `levelUpRefill`), which
  so sees the new maximums; then inventory's gift boxes at milestone levels (its
  `levelGifts` setting, B6.3). EXP per level comes from the `expFormula` setting (a formula over `level`) until
  classes sets its EXP table with `progress.setCurve`. At the cap, EXP stays at 0.
- **EXP awards.** `progress.award({ characterId, amount, source, rate? })` applies the server
  EXP rate (setting `expRate`), then the first EXP distributor that answers shares it (parties
  splits it among members); with none, the killer gets it all. `rate` is each receiver's own
  multiplier (loot's EXP coupons), applied to every share after the split, so a coupon is its
  holder's alone.
- **Death.** On `entity.killed` for a player, the character loses `deathExpLossPercent` (10) of
  the EXP to the next level, scaled by every death penalty modifier (inventory's protection
  item, pvp's zones). It never loses a level. Then it wakes up: see below.
- **AP.** `progress.grantAp(id, points)`; classes calls it on level-up. It spends the AP as
  the character's auto-assign says.
- **Gold.** `gold.change(id, delta, reason, tx?)` and `gold.transfer(from, to, amount, reason,
tx?)` are the only way gold changes, starting gold included. Gold never goes below 0, and
  every change goes in `character_gold_log` with its reason and the balance after it. Pass
  your own transaction so gold and items move together.
- **Fame** (review D14). `fame.adjust(actor, target, +1 | -1)` once per actor and target per
  day on the reset clock, never one's own; `fame.add(target, delta, reason)` for quest rewards.
  Every change goes in `character_fame_log`.

## Death, respawn and revive (B5.9)

Design 5.2.4 and the owner's pve-death-respawn (MapleStory classic). `deaths` holds a
player's death until it wakes up or is revived. In order:

1. **The penalty.** The death penalty modifiers (`progress.deathPenalties`: 0 is no loss; the
   protection charm, inventory's `deathCharms` setting, B6.3, and pvp's zones, B8) scale the
   EXP loss. A modifier may wait (the charm is used up first); after a 0 the rest are not
   asked.
2. **The EXP loss** (`deathExpLossPercent`, 10% of the level's EXP), taken at once. The
   client hears `characters.died { expLost, place, autoMs }` and the new EXP (`place` is
   where it really wakes: `spawn` for `town` on a map with no town). Nothing drops.
3. **The wake-up.** When the player asks (the death box's button, `characters.respawn`) or
   after `autoRespawnSeconds` (0, the default, waits for the player), it wakes up after the
   loss is taken: where a respawn rule says (`deaths.rules`, pvp's zones) or the `respawnAt`
   setting (`town`: the nearest town, its map's `return_map`, at that map's spawn point;
   `spawn`: the map's own spawn point; `here`: where it fell), with `respawnHpPercent` (100)
   of its HP and the revive blink.

A dead player cannot walk, swing, cast or use a portal (combat's condition `combat.dead`). A
character that left while dead comes back dead and wakes up in town at once; a client that
takes over a dead character (combat logout) gets the death box again.

`deaths.revive(id, hpPercent, place = 'here')` is the one call skills and items use to bring
a character back; the effect `characters.revive { hp_percent, at }` (the item-use effect of
design 2.20.4, a resurrection skill) does it for its target or `data.characterId`, and the
GM command `characters.revive { id, hp_percent?, at? }` too. Only combat changes HP and
moves the entity, and combat depends on characters, so characters asks through a life
provider that combat registers (`deaths.life`, Review D40): `revive`, `refill` (the
level-up's HP), `dead` and `wakesAt` (the death box's place). Without combat nobody dies.

## Class bars (B5.12)

The owner's pick (5 November: "each class has their own"; 6 November: only where the bar is
the job's idea). A class bar is a resource row (`characters.resource-def`, schema version 2)
that belongs to jobs. Version 1 rows get the old behaviour: for everyone, full to start,
refilled by a level, no rules.

- **`jobs`**: the jobs that have the bar, and every job that grew from them (classes tells
  characters the lineage, `stats.overrideLineage`; without classes a job is only itself).
  Empty: everyone. A character without the bar does not see it, cannot spend or fill it
  (`spend` answers false; `restore` and `set` do nothing) and fails the condition
  `characters.resource { resource, min?, max?, percent? }`. A new job brings its bar to the HUD at once
  (`class.advanced`).
- **`start`**: `full` (the old way) or `empty`: a bar nobody has changed yet stands at 0.
- **`level_refill`**: whether a level gained fills it. HP and MP do; class bars say.
- **`icon`** (a content asset hash) and **`display`** (`bar`, or `pips`: one for each point of
  the maximum, up to 20): the HUD draws every bar in the one bar style, with the bar's colour.
- **`rules`, `decay` and `swing`** are run by skills (see its README, Class bars).
- `stats.set(id, key, value)` sets a bar within 0 and its maximum; `stats.has(id, key)` says
  whether the character has it; `stats.defsOf(id)` lists its bars.

## The HUD's bars (B5.9)

characters tells the player's own client what its bars show:

- `characters.resources { resources: [{ key, label, color, slot, value, max, icon, pips }] }`:
  every resource the character has, in HUD order (`hud_slot`), on entering the world (and a takeover), and at the end
  of each tick in which a resource or a maximum changed (a cast's MP, regeneration, a buff).
  HP's value also comes from combat (`combat.health`); the newest is right.
- `characters.progress { level, exp, expToNext }`: on entering, and after EXP, a level-up, a
  death's loss or a GM's level change.

MP and the other resources but HP regenerate by their `regen_stat` every `regenIntervalMs`
(10 s; after a restart), times `restBonus` (2) out of combat (combat's `combat.in-combat`),
never while dead. HP regenerates in combat.

## Registries (design 2.9.5)

Higher modules register into these; lower ones only ask. Each `register` returns a function
that unregisters, for the registering module's `stop()`.

| Registry                  | Ask                            | With nothing registered                                                                       |
| ------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------- |
| `relations`               | `relations.get(a, b)`          | Players friendly to players, monsters enemies of players, NPCs neutral (config)               |
| `groups`                  | `groups.of(id, kind)`, `same`  | No groups: party, guild and faction kinds come from their modules                             |
| `guards`                  | `guards.check(from, to, kind)` | Allowed                                                                                       |
| `equipment`               | `equipment.weapon(id)`         | Bare hands: no weapon type (Review D29); items provides the held weapon type, combat reads it |
| `progress.distributors`   | `progress.award(...)`          | The killer gets all the EXP                                                                   |
| `progress.deathPenalties` | on a player's death            | The configured EXP loss                                                                       |
| `progress.levelRewards`   | after each level's listeners   | Only the refill (`characters.refill`, registered by characters itself)                        |
| `deaths.rules`            | when a dead player wakes up    | The `respawnAt` setting                                                                       |
| `deaths.life`             | `deaths.revive`, the refill    | Nobody dies (combat registers the provider)                                                   |

A summon or pet carries its `owner`, and relations are decided for the owner.

## GM commands

`characters.exp { id, amount }`, `characters.level { id, level }`, `characters.gold { id,
amount }`, `characters.fame { id, amount }` and `characters.revive { id, hp_percent?, at? }`
need the `characters.edit` permission.

## Deletion and restore

- Deleting needs the character's name typed again, and the character must not be in the game.
  Like playing, it needs the second password once per session (B3.1b): without it the
  answer is 403 with accounts' `second_password_required` or `second_password_unset`.
- The slot and the name are free at once (review D27). The row stays for the recovery window
  (7 days by default).
- The player restores it from the character list (B3.3b). A GM finds it with
  `characters.deleted { accountId? , name? }`, then restores it with
  `characters.restore { id }`. Both need the `characters.restore` permission.
- Restore puts the character back in its old slot, or the lowest free one.
- Restore fails with a clear message if another character took the name, or if no slot is
  free.
- An hourly job purges characters past the window. `characters.purge` runs it from the console.
  Each character's names, old ones included, leave the audit entries about it
  (`audit.anonymize`, whole values only), then `character.purged` runs every module's purge
  with `events.emitAndWait`, and the row goes last. A module whose purge fails keeps the row
  for the next run.
- When an account is purged (`account.purged`, B3.2b), every character on it goes the same
  way, live or deleted (names also leave the account's own entries); so do the account's slot
  grants and its roll. accounts waits for this, and keeps the account to try again if it
  fails.
- A purged character's rows go with it (foreign keys); fame changes it made to others stay in
  their logs without who made them.

## Test play characters (B4.8b)

A test play from the editor (sessions) gives each tester a character of its own:
`service.createTest(accountId, name, at)` makes one as `create` does (the starting kit's
gold and items, rolled stats, the first look of each appearance category), standing at `at`
(a map that may exist only in the drafts). It is a row of `characters` with `test_play`
set: never listed, holding no slot and no name (the unique indexes leave it out), so the
player's own characters stay as they are whatever the test does. `removeTest(id)` purges it
as any character goes (`character.purged`, so every module drops its rows) when the test
play ends. The test play's process says every half minute that its characters are still
in use (`keepTests(ids)`, which sets `test_seen_at`), whether their players are in the
world or not. `purgeTests({ keep })` removes the ones a stopped server left behind: not
kept for 10 minutes, not online in any process, and not named by `keep` (the open test
plays of the calling process); sessions runs it at start and every 10 minutes.
`isTest(id)` tells one apart. Deleting, restoring and renaming never count a test
character.

## Events

| Event                          | When                                                  |
| ------------------------------ | ----------------------------------------------------- |
| `character.created`            | After creation, with the starting kit's items         |
| `character.deleted`            | After a soft delete                                   |
| `character.restored`           | After a restore, by the player or a GM                |
| `character.purged`             | Going for good; every module drops its rows (awaited) |
| `character.leveled`            | Once per level gained, after the level is saved       |
| `character.renamed`            | After a rename, with the new and the previous name    |
| `character.appearance-changed` | After the salon changed a creation choice             |
| `character.stats-reset`        | After an AP reset, with the AP given back             |

## Settings

Stored per game in `core_module_settings`:

- free slots (3) and the most an account can buy or earn on top (3);
- recovery days (7), name hold days (30);
- the dice total (0: each stat rolls alone), the salon's categories, how many stats
  auto-assign may use (4);
- purge interval (60 minutes);
- which starting kit new characters get (`default`);
- level cap (200), EXP formula, EXP rate (1), EXP lost on death (10%);
- where the dead wake up (`town`), with how much HP (100%), and after how long by
  themselves (0: when they ask);
- the refill on every level gained (on);
- how often MP and the other resources regenerate (10 s, after a restart) and the rest bonus
  out of combat (2);
- default relations.

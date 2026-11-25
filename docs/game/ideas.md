# Sample game, first ideas (not decided)

The owner asked on 30 October for ideas for the test game that show the engine's full
capabilities. These are first ideas, not decisions: B9.1 starts from them and the
[brief](brief.md), and the owner's answers win. Names are placeholders.

## How "full capabilities" gets checked

B9.1 writes a coverage table: every engine module and feature, the place in the game that
uses it, and how a player meets it. B9.1g's playtest walks the table, so a feature with no
place in the game shows up as a gap instead of being forgotten.

## Story spine

- **Kichi**, the magical tuxedo cat, guards the starter island and seals it behind the
  player. Kichi comes back at each job advancement (10, 30, 70, 120) as a story beat, and
  the main story slowly explains why the island had to be sealed.
- The main chain is built in the event editor (B6.9b): dialogue pages, switches, NPCs who
  appear only at certain steps (B7.1b), and job trials as small instanced dungeons.

## Regions, each showing a different part of the look

| Region                   | Levels  | What it shows                                                                                               |
| ------------------------ | ------- | ----------------------------------------------------------------------------------------------------------- |
| Starter island           | 1-10    | Bright sun and soft shadows, drifting petals, tutorial arrows (B8.19), touch controls (B5.9c)               |
| Harbour town (first hub) | 10+     | Buildings whose roofs fade when you walk in (B2.18), street lamps at night, auction house, cash shop, ships |
| Old forest               | 10-30   | Light shafts through the canopy, depth blur, fireflies at night (world clock, B8.6)                         |
| Marsh                    | 30-50   | Thick fog, poison ground zones with warnings (B5.2), status effects (B5.3)                                  |
| Snow peaks               | 50-70   | Snowfall weather, a winter version of the maps and a winter festival (B8.6, B8.7)                           |
| Desert ruins             | 70-100  | Sandstorm weather, a buried dungeon, a tower dungeon joining two regions                                    |
| Fire depths              | 100-120 | Lava glow and bloom, coloured object lights, the last dense-band dungeons                                   |
| Faction frontier         | 30+     | Two faction capitals, the castle between them (sieges, B8.3), battlefields (B8.3b)                          |
| High lands               | 120-200 | Fewer but complete bands; the 30-player raid (B8.4b)                                                        |

## Classes, showing the skill kinds (B5.4c)

Skills are learned the classic MapleStory way, with mastery books for the last job (owner, 30
October; see the [brief](brief.md)).

Each class has two branches per tier, and monsters have elemental weaknesses (B5.1b).

- **Warrior:** charge (dash), taunt, counter stance, knockback slam (B5.1c), a rage
  transformation, damage reduction auras for the party.
- **Magician:** teleport, chain lightning, a channelled beam, blizzard ground zones, an
  elemental summon (B5.8), mana shield; a healer branch with party buffs and dispel.
- **Bowman:** charged shot, multi-arrow volleys with ammo (B6.3), turrets and decoys,
  a harpoon pull.
- **Rogue:** stealth, stacking poison, a shadow decoy, a blink behind the target,
  lifesteal.

## Monsters and bosses

- Families per region from the downloaded monster packs and the paper-doll monsters (B2.20:
  orcs, skeletons, minotaurs and others wearing real gear).
- Monster behaviour on show (B5.6): flyers, ranged archers, sleepers that wake when you come
  close, patrols, packs, and slimes that split when they die.
- 6 to 9 field bosses on timers announced in the calendar; dungeon bosses with phases,
  enrage and adds (B8.4); one boss with parts you break separately; difficulty tiers with
  weekly lockouts (B8.4b).

## Items

Every weapon type in every band, grades with bonus stat lines and reveal scrolls (B6.5b),
enhancement with risky scrolls (B6.5), armour sets with set bonuses, crafting professions
with gathering nodes (B6.10), event items that expire, account-bound heirlooms and token
currencies from dungeons and battlefields (B6.3b).

## PvP and factions (The World of Magic part)

Faction choice at 30 with ranks and points (B8.1), karma with purple and red names and
outlaw penalties, town guards who attack red names (B8.2b, B7.1b), duels, two or three
battlefields with different goals, and a weekly castle siege whose winning guild collects a
tax on shop sales.

## Social, economy and live play

Guilds with symbols and halls (decor, storage, upgrades), alliances and guild wars, parties
with shared EXP, the auction house as the only player market, the cash shop (B7.11),
pets that drink potions and wear gear, achievements with titles and rankings (B7.13),
attendance rewards, double-EXP weekends and a seasonal festival map (B8.7).

## Open choices for the owner (asked when B9.1 starts)

- Cash shop: looks only, or convenience items too (storage, pet food, EXP coupons)?
- PvP: only in marked areas, or open in some hunting grounds with karma as the brake?
- Death: does a red-named player drop items, and does anyone else?

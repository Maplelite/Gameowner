# Weapons, stats and the way to classes

Owner, 6 November: "Make individual unique jobs- forget the necromancer and yadda yadda. They
dont need to be based on traditional rpg classes at all. we need unique stuff. First- list what
basic weapon models are available with animations. Then we can list each stat. Match weapons to
stats and then build classes around that. Still use basic archetypes at beginning for the general
weapon type (if you use bows or cross bows then you start as same class but merge later as
example.)"

So the order is: 1) the weapons we have art for, 2) the stats, 3) weapons matched to stats, 4) base archetypes by weapon type, 5) unique jobs built on them. This document does 1 and 2 and
drafts 3 and 4 for the owner to change.

## 1. Weapons with animations

All art is LPC (the Universal LPC character generator, on this machine). "Big" means the oversize
frames (128 or 192 pixels) that the engine already plays. Every weapon also has walk and stand.

### Already in the game

| Weapon                      | Animations            |
| --------------------------- | --------------------- |
| Dagger                      | slash, thrust         |
| Longsword                   | slash, thrust         |
| Mace                        | slash, thrust         |
| War axe                     | slash                 |
| Spear                       | thrust                |
| Simple staff                | spellcast, thrust     |
| Bow (normal, three colours) | shoot                 |
| Shields: round, kite        | carried in every pose |

### In the generator, ready to import (the engine plays these animations)

| Group    | Weapon                                                                                    | Animations                                                       |
| -------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Swords   | Arming sword                                                                              | big slash (it also has backslash and half slash, not played yet) |
| Swords   | Katana                                                                                    | big slash, big walk                                              |
| Swords   | Rapier                                                                                    | big slash                                                        |
| Swords   | Saber                                                                                     | big slash                                                        |
| Swords   | Scimitar                                                                                  | big slash, big walk                                              |
| Swords   | Glowsword (a glowing blade)                                                               | big slash                                                        |
| Swords   | Longsword (alternate)                                                                     | big slash, big walk                                              |
| Blunt    | Flail                                                                                     | big slash                                                        |
| Blunt    | Mace, War axe (big versions)                                                              | big slash                                                        |
| Polearms | Long spear                                                                                | big thrust, big walk                                             |
| Polearms | Dragon spear                                                                              | big thrust, big walk                                             |
| Polearms | Trident                                                                                   | big thrust, big walk                                             |
| Polearms | Halberd                                                                                   | big thrust, big slash                                            |
| Polearms | Scythe                                                                                    | big slash                                                        |
| Polearms | Cane                                                                                      | thrust                                                           |
| Magic    | Crystal (an orb on a rod)                                                                 | big thrust                                                       |
| Magic    | Diamond, Gnarled, Loop and S staves                                                       | big thrust (no cast pose of their own)                           |
| Magic    | Wand                                                                                      | slash                                                            |
| Ranged   | Recurve bow, Great bow                                                                    | shoot, big walk                                                  |
| Ranged   | Crossbow                                                                                  | thrust (used as its fire)                                        |
| Ranged   | Slingshot                                                                                 | shoot                                                            |
| Ranged   | Arrows                                                                                    | the ammo drawn while shooting                                    |
| Shields  | Spartan, crusader, plus, two-engrailed, scutum, heater (with dozens of heraldic patterns) | carried in every pose                                            |

### In the generator but needing engine work first

| Weapon                                  | Why                                                                                             |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Club, Boomerang                         | only a reverse slash, which the engine does not play yet (a small importer and player addition) |
| Arming sword's backslash and half slash | combo swings, not played yet (same addition)                                                    |

### Not in LPC at all (would need artist-made art)

Whips, claws and fists, cards, guns, musical instruments, books and tomes, chakrams. (The
Skorpios pack in the repository has sci-fi guns and muzzle flashes, but not for LPC bodies.)

## 2. The five stats (owner, 5 November: "I like the 5 stat system")

| Stat        | What it gives                                                        |
| ----------- | -------------------------------------------------------------------- |
| **Might**   | heavy weapon damage, knockback, carry and stagger                    |
| **Finesse** | light and ranged weapon damage, accuracy, crits, attack speed, dodge |
| **Arcana**  | spell damage, MP, spell range and area                               |
| **Spirit**  | healing and shields, buffs and auras, MP regen, status resist        |
| **Vigor**   | max HP, defense, HP regen, block, knockback resist                   |

## 3. Weapons matched to stats (DRAFT, for the owner to change)

| Weapon                                     | Main stat | Second stat                        | Feel                          |
| ------------------------------------------ | --------- | ---------------------------------- | ----------------------------- |
| Longsword, arming sword                    | Might     | Vigor                              | steady, wide swings           |
| War axe, mace, flail, club                 | Might     | Vigor                              | slow, heavy, stagger          |
| Halberd, scythe                            | Might     | Finesse                            | sweeping reach                |
| Katana, saber, scimitar                    | Finesse   | Might                              | fast cuts, combos             |
| Rapier, dagger                             | Finesse   | Spirit (rapier) or Arcana (dagger) | precise, crits, quick steps   |
| Spear, long spear, trident, dragon spear   | Finesse   | Might                              | reach, thrusts, lines         |
| Bows (normal, recurve, great)              | Finesse   | Might (great bow)                  | distance                      |
| Crossbow                                   | Finesse   | Vigor                              | heavy bolts, set up and hold  |
| Slingshot, boomerang                       | Finesse   | Spirit                             | tricks, bounces               |
| Staves (simple, diamond, gnarled, loop, S) | Arcana    | Spirit                             | spells                        |
| Wand                                       | Arcana    | Finesse                            | fast casts                    |
| Crystal                                    | Spirit    | Arcana                             | healing, auras                |
| Cane                                       | Spirit    | Vigor                              | support, wards                |
| Glowsword                                  | Arcana    | Might                              | a spell blade                 |
| Shields                                    | Vigor     | any                                | carried by one-handed weapons |

## 4. Base archetypes by weapon type (DRAFT)

Owner: bows and crossbows start as the same class and split later. Following that, one base
archetype per weapon group at level 10, each splitting into unique jobs by weapon and style:

| Base at 10 | Weapons it starts with                                 | Can grow into (examples)                                                                      |
| ---------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| **Blade**  | swords, daggers and axes (owner: "Add axes to blades") | a katana duelist, a rapier fencer, a dagger shadow, a glowsword spell blade, an axe berserker |
| **Heavy**  | maces, flails, clubs (with shields)                    | a shield wall, a flail whirlwind, an earth breaker                                            |
| **Reach**  | spears, halberds, scythes, tridents                    | a dragoon, a scythe reaper, a trident tide caller                                             |
| **Ranged** | bows, crossbows, slingshots                            | a bow skirmisher, a crossbow siege gunner, a sling trickster                                  |
| **Arcane** | staves, wands, crystals, canes                         | a wand duelist, a staff storm caller, a crystal healer, a cane warden                         |

Owner, 6 November: "Weapons seem good. Add axes to blades." Sections 3 and 4 are agreed, with axes in Blade.

Next: the unique jobs for each base (no traditional class
names or roles), every job built around its weapon's animations and stats.

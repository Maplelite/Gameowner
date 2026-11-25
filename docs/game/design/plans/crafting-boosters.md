# Crafting boosters: catalysts and gems (MapleStory Classic)

_Design only. Nov 18, 2026. Goes with plans/crafting.md. Owner: "Look at maplestory crafting- it uses boosters and gems and stuff"; "I said maplestory classic"; "You can use different gems to add specific bonus stats along with catalyst - it may add specific stat but the amount is random (within its range)." Modelled on **MapleStory Classic World** (not the old Maker skill or modern MapleStory): no monster crystals, magic powders or gem strengthening._

## What MapleStory Classic does (reference)

- **Crafting catalysts** (first called the Equipment Crafting Stimulator): an item used while crafting that gives **a chance the item's bonus stats will change**. There are separate ones for **one-handed** and **two-handed weapons**; the first version worked on all equipment. Tradeable, stacks to 100.
- **Gems** are crafting materials refined from gem ores that monsters drop.

## 1. Catalysts (optional, at the craft)

- An optional item put into a gear craft. It gives **a chance to reroll the piece's bonus stats** (the bonus lines and grade, B6.5b), which can come out better or worse.
- **One kind per equipment group**, as Classic splits by weapon kind:
  | Catalyst                   | Used on                                                                    |
  | -------------------------- | -------------------------------------------------------------------------- |
  | One-Handed Weapon Catalyst | one-handed weapons (swords, dagger, rapier, mace, wand, cane, crystal)     |
  | Two-Handed Weapon Catalyst | two-handed weapons (war axe, longsword, flail, polearms, staff, glowsword) |
  | Ranged Weapon Catalyst     | bows, crossbow, slingshot                                                  |
  | Armour Catalyst            | heavy, medium and robe armour, shields, capes                              |
  | Accessory Catalyst         | rings, necklaces, earrings, belts                                          |
- **Tiered** like materials (a tier-4 catalyst for the level-40 crafts).
- **Source:** uncommon drops from normal monsters of that band; tradeable, stacks to 100.

## 2. Gems (optional, at the craft)

- Besides their use as recipe materials, **cut gems can be added to a gear craft** to give the piece **a specific bonus stat**. **The stat is fixed by the gem; the amount is random within the gem's range.**
- Gems can be used **together with a catalyst** in the same craft (the catalyst rerolls the bonus stats; the gem adds its own stat on top).

| Gem           | Adds                                 | Amount (range scales with the craft's tier) |
| ------------- | ------------------------------------ | ------------------------------------------- |
| Garnet        | attack                               | random within range                         |
| Amethyst      | magic attack                         | random within range                         |
| Aquamarine    | max MP                               | random within range                         |
| Emerald       | avoid                                | random within range                         |
| Opal          | accuracy                             | random within range                         |
| Sapphire      | Arcana or Spirit (the crafter picks) | random within range                         |
| Topaz         | Finesse                              | random within range                         |
| Diamond       | Might or Vigor (the crafter picks)   | random within range                         |
| Black Crystal | all stats                            | random within a smaller range               |
| Star Diamond  | max HP                               | random within range                         |

- **How many gems per craft:** one to start (numbers and whether more come later: to set with the recipe numbers).
- **Range by tier:** the range grows with the **craft's tier** (a level-80 craft's Garnet gives more than a level-20 one's). Exact ranges come with the recipe numbers.
- Any gem works on any gear the stat makes sense for (no magic attack on a shield, for example); the craft window shows the gem's stat and range before crafting.

## Engine check (for when it's built)

- The crafting module has no optional ingredients yet. A catalyst needs "an optional item that, if present, rolls the bonus stats again"; a gem needs "an optional item that adds a fixed stat with a random amount in a range." Bonus lines are B6.5b (on the extra list).

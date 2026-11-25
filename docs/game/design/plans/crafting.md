# Crafting (levels 20–100): MapleStory Classic's system, KichiTale's own professions

_Design only. Nov 18, 2026. Owner: a MapleStory Classic-style system with no gathering from trees or rocks; "I want monsters to drop specific ores and other items- I want their items to be processed into items and items for crafting"; "You decide that- look at mobs and our icons"; "The professions dont have to be cloned from maplestory but the overall system"; "Forget the cores- but do have a dismantle option that turns equipment back into materials- you get 20% back rounded down"; "every equipment type is craftable, but only on every other tier ... but exclude equipments that drop from bosses and mini bosses"; "Skip level 10- start it at level 20"; "Include the ammo with their weapon types." Scrolls: plans/crafting-consumables.md. Equipment list: plans/weapon-types.md. Monsters: plans/world-monsters-by-map.md and plans/world-maps-added.md._

## 1. How it works (MapleStory Classic's system)

1. **Monsters drop raw materials** (ore, hide, silk, wool, wood, scales, bone, essence and rough gems), each by **monster family**. The material's **tier comes from the monster's level**, so a level-45 wolf drops tier-4 hide.
2. **Processing:** a profession turns raw materials into refined ones. The default is **10 raw + gold → 1 refined**; rough gems are **5 → 1 cut gem**.
3. **Crafting:** refined materials, monster parts (fangs, horns, feathers) and gold make equipment, on **every other tier starting at level 20** (section 5).
4. **Dismantling:** any equipment can be taken apart back into materials (section 6).
5. **Anyone can learn any profession**; crafting is not class-specific (only wearing is). Each profession is learned from a master NPC through a starter quest at level 10, so players can process and stock materials before the first gear recipes at 20.
6. **No gathering nodes and no cores.** The engine's crafting module already does recipes, levels, timers, success chance and taking gear apart; the nodes just go unused. **B6.10d** (resources on map objects) is **no longer needed**.

## 2. Professions (KichiTale's own — eight)

Built around our equipment (26 weapons, three armour weights, capes, accessories) and our world, not MapleStory's list.

| Profession     | Processes                               | Makes                                                                | Master (town)                   |
| -------------- | --------------------------------------- | -------------------------------------------------------------------- | ------------------------------- |
| **Forging**    | ore → ingots                            | heavy armour (Heavy, Reach), shields, mace, flail, all Reach weapons | Candlemere / Port Saffron smith |
| **Bladecraft** | (uses ingots)                           | all 9 Blade weapons, glowsword (with crystals)                       | Pinefall / Ochre Well           |
| **Bowyery**    | wood → planks                           | bows, recurve and great bows, crossbow, slingshot, with their ammo   | Pinefall / Ochre Well           |
| **Hidecraft**  | hide → leather, scales → scaled leather | medium armour (Blade, Ranged), belts                                 | capital                         |
| **Weaving**    | silk, wool, fibre → cloth and thread    | robes (Arcane), capes, cloth hats                                    | capital                         |
| **Spellcraft** | essence → crystals                      | staff, wand, cane, crystal (Arcane weapons)                          | capital (the summoners' hall)   |
| **Gemcraft**   | rough gems → cut gems                   | rings, necklaces, earrings                                           | capital                         |
| **Scribing**   | bone → bone dust                        | enhancement scrolls (plans/crafting-consumables.md)                  | capital                         |

- Each profession has its own **levels (growing with the level cap)**; the engine's profession levels already support this.
- No alchemy: potions stay **shop-only** (as in MapleStory). It can be added later as a ninth.
- Hats follow armour weight: heavy → Forging, medium → Hidecraft, robes → Weaving.

## 3. Tiers (one per 10 levels)

The ore tiers match the **paper-doll's metal colours**, so crafted spears, bows and staves show their tier. **Materials exist on every tier** (monsters drop them and processing works on every tier); **gear is crafted on every other tier, from level 20** (section 5).

| Tier | Levels | Metal (ingot)            | Leather          | Cloth      | Wood (plank) | Cut gem       | Crystal (from essence) | Gear crafted?      |
| ---- | ------ | ------------------------ | ---------------- | ---------- | ------------ | ------------- | ---------------------- | ------------------ |
| 1    | 10–19  | Copper                   | Soft Leather     | Linen      | Pine         | Garnet        | Dim Crystal            | no                 |
| 2    | 20–29  | Bronze                   | Tanned Leather   | Cotton     | Oak          | Amethyst      | Pale Crystal           | **yes (level 20)** |
| 3    | 30–39  | Iron                     | Thick Leather    | Wool Cloth | Ash          | Aquamarine    | Clear Crystal          | no                 |
| 4    | 40–49  | Steel                    | Hardened Leather | Felt       | Frostwood    | Emerald       | Frost Crystal          | **yes (40)**       |
| 5    | 50–59  | Silver                   | Desert Leather   | Silk       | Palmwood     | Opal          | Sun Crystal            | no                 |
| 6    | 60–69  | Brass                    | Sharkskin        | Sailcloth  | Driftwood    | Sapphire      | Tide Crystal           | **yes (60)**       |
| 7    | 70–79  | Gold                     | Bog Leather      | Fine Silk  | Marblewood   | Topaz         | Bright Crystal         | no                 |
| 8    | 80–89  | Shadowsteel (dark metal) | Drakeskin        | Gloomweave | Blackwood    | Diamond       | Shadow Crystal         | **yes (80)**       |
| 9    | 90–99  | Emberite (red metal)     | Dragonhide       | Emberweave | Emberwood    | Black Crystal | Ember Crystal          | no                 |
| 10   | 100    | Starsteel (light metal)  | —                | Starweave  | Skywood      | Star Diamond  | Star Crystal           | **yes (100)**      |

Crafted gear on tiers 2, 4, 6, 8 and 10 uses **its own tier's materials plus some from the tier below** (so tier-1, -3, -5, -7 and -9 drops are always useful).

## 4. What each monster family drops

Every monster drops **one raw material** of its tier (a common drop) and often **one part** (a less common drop, used as a recipe's second ingredient). **Rough gems** drop rarely from **every** monster in a band.

| Family (sheets)                                                                                                 | Raw material                                 | Part                           |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------ |
| Wolves, foxes, jackals, hyenas (lpc-wolf-animation, howl, lpc-animals-2022 fox)                                 | Hide                                         | Fang                           |
| Bears (bears-stendhal)                                                                                          | Hide                                         | Claw                           |
| Boars, boarmen, pigs (lpc-wild-boar, pig-rework, lpc-boarman)                                                   | Hide                                         | Tusk                           |
| Deer, cows, llamas, horses                                                                                      | Hide                                         | Horn                           |
| Rams, sheep                                                                                                     | Wool                                         | Horn                           |
| Cats (cats-and-dogs)                                                                                            | Hide                                         | Whisker                        |
| Wolfmen, werewolves (lpc-wolfman, werewolf-lpc)                                                                 | Hide                                         | Claw                           |
| Horned rabbits (monster-pack-rabbits)                                                                           | Hide                                         | Horn                           |
| Beavers, mushroom walkers                                                                                       | Wood                                         | Sap                            |
| Ents, plant ents, demon-flowers, predator plants                                                                | Wood                                         | Sap (plants: Seed)             |
| Spiders, arachne (lpc-spider, arachne)                                                                          | Silk                                         | Venom Sac                      |
| Butterflies, worms (forest-monsters)                                                                            | Silk                                         | Wing Dust                      |
| Sheepfolk (sheepmen-stendhal)                                                                                   | Wool                                         | Horn                           |
| Snakes, cobras, nagas (lpc-snake, king-cobra, nagas)                                                            | Scales                                       | Venom Sac                      |
| Lizardfolk, drakes (lpc-drakes-and-lizardfolk)                                                                  | Scales                                       | Claw                           |
| Frogmen (lpc-frogman, stendhal-frogmen)                                                                         | Scales                                       | Webbed Foot                    |
| Fish, sharks (lpc_fish, animals-2022 shark)                                                                     | Scales                                       | Fin (sharks: Tooth)            |
| Dragons (stendhal-dragons, flying-dragon-rework, red-dragon)                                                    | Scales (top tiers: Dragon Scale)             | Dragon Fang                    |
| Birds (lpc-birds)                                                                                               | —                                            | Feather (for arrows and bolts) |
| Bats, bat demon (lpc-bat-combined, unfinished-bat-demon)                                                        | Hide                                         | Wing Membrane                  |
| Goblins, kobolds (lpc-goblin, kobolds)                                                                          | Ore                                          | Scrap                          |
| Orcs (orcs-stendhal, lpc-orc-punk)                                                                              | Ore                                          | Tusk                           |
| Ogres, trolls (lpc-modular-bodies ogre, trolls)                                                                 | Ore                                          | Knuckle Bone                   |
| Minotaurs, centaurs (minotaur-stendhal, lpc-centaur)                                                            | Hide                                         | Horn                           |
| Golems, statues, earth elementals (lpc-golem, animated-statue, earth-elemental-remix)                           | Ore                                          | Core Stone                     |
| Mimics (mimic-stendhal)                                                                                         | Ore                                          | Lock Plate                     |
| Mechs, armour, cutiebots (skorpios)                                                                             | Ore                                          | Gear                           |
| Gnomes (gnomes-stendhal)                                                                                        | Ore                                          | Gear                           |
| Candy bears, pumpkin heads (lpc-candy bear, pumpkin-monster)                                                    | Fibre (that tier's cloth)                    | Sugar Crystal                  |
| Skeletons, zombies (skeletons-rework, zombie-and-skeleton, monster-pack-skeletons, tiny-skelly, elder-skeleton) | Bone                                         | Grave Linen                    |
| Ghosts, death, grue (stendhal-ghost, lpc-monsters ghost, stendhal-death, grue)                                  | Essence                                      | Ectoplasm                      |
| Slimes (slimes-stendhal, craftpix-slimes)                                                                       | Essence                                      | Slime Gel                      |
| Imps, flameskulls, daemons, demons (lpc-imp, underworld-load, daemon, warlock demon)                            | Essence                                      | Horn                           |
| Djinn (djinn-stendhal)                                                                                          | Essence                                      | Lamp Shard                     |
| Eyeballs, observers, googons, brain monster                                                                     | Essence                                      | Eye                            |
| Angels, fallen angels                                                                                           | Essence                                      | Feather                        |
| Vampires (vampires-rework, vampire craftpix)                                                                    | Essence                                      | Fang                           |
| Ratfolk (ratfolk-stendhal)                                                                                      | Hide                                         | Tail                           |
| `[char]` humanoids (bandits, pirates, cultists, knights)                                                        | Ore or Fibre (armoured → Ore, robed → Fibre) | Badge (their group's token)    |
| Dark elves (lpc-dark-elves)                                                                                     | Fibre                                        | Covenant Sigil                 |

## 5. Recipes, by equipment

**Every equipment type is craftable, but only on every other tier: levels 20, 40, 60, 80 and 100** (owner, Nov 18). Drops fill the tiers in between (10, 30, 50, 70, 90) and give the better rolls.

**Not craftable: any equipment that drops from bosses or mini-bosses** (field bosses, dungeon and raid bosses, mini-bosses and their set pieces). Those stay drop-only, so they stay the chase. Normal monsters' gear drops can be crafted on the crafted tiers.

| Equipment                                    | Profession | Main material                       | Second material                                                                                       | Part                    |
| -------------------------------------------- | ---------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------- |
| Blade weapons                                | Bladecraft | ingots                              | planks or leather (grips)                                                                             | a part from that band   |
| Glowsword                                    | Bladecraft | ingots                              | crystals                                                                                              | Essence part            |
| Mace, flail, Reach weapons                   | Forging    | ingots                              | planks (hafts)                                                                                        | a part from that band   |
| Bows, crossbow, slingshot **and their ammo** | Bowyery    | planks                              | weapons: leather (grips) or thread (strings); ammo: ingots (arrow and bolt heads) or bone dust (shot) | Feather (arrows, bolts) |
| Staff, wand, cane, crystal                   | Spellcraft | crystals (crystal weapon) or planks | crystals or a cut gem                                                                                 | Essence part            |
| Heavy armour + shields                       | Forging    | ingots                              | leather                                                                                               | Horn or Core Stone      |
| Medium armour, belts                         | Hidecraft  | leather or scaled leather           | ingots (buckles)                                                                                      | Fang or Claw            |
| Robes, capes, cloth hats                     | Weaving    | cloth                               | thread, crystals (robes)                                                                              | any part                |
| Rings, necklaces, earrings                   | Gemcraft   | cut gems                            | ingots (settings)                                                                                     | any part                |

**Ammo goes with its weapon** (owner, Nov 18): arrows with bows, bolts with the crossbow, shot with the slingshot. Ammo is crafted on the **same tiers as the weapons (20, 40, 60, 80, 100)**, in stacks; each tier adds attack and needs that level to use. The tiers in between come from drops and shops (shops sell the basic early ammo, opening.md C6).

| Tier (level) | Arrows             | Bolts             | Shot        |
| ------------ | ------------------ | ----------------- | ----------- |
| 20           | Bronze Arrows      | Bronze Bolts      | Clay Shot   |
| 40           | Steel Arrows       | Steel Bolts       | Steel Shot  |
| 60           | Brass Arrows       | Brass Bolts       | Brass Shot  |
| 80           | Shadowsteel Arrows | Shadowsteel Bolts | Shadow Shot |
| 100          | Starsteel Arrows   | Starsteel Bolts   | Star Shot   |

- **About 300 gear recipes** (every type × 5 crafted tiers, ammo included), plus about **70 processing** recipes on every tier. Build tiers 2 and 4 first.
- **Scrolls** are crafted on every tier, by level: plans/crafting-consumables.md.
- **No TWOM-style upgrade recipes (old gear in) and no cores** (owner, Nov 18).
- **Special crafts** (class-specific items) are separate: plans/weapon-types.md section 6, empty for now.

## 6. Dismantling

- **Any equipment** (crafted or dropped, boss gear included) can be dismantled at any crafting master NPC. Ammo and scrolls cannot.
- It gives back **20% of the materials its recipe uses, each rounded down** (owner, Nov 18). Example: a recipe of 12 ingots, 6 planks and 3 fangs gives back 2 ingots, 1 plank and 0 fangs.
- **Gear with no recipe** (drops on the in-between tiers, boss gear) uses the recipe of the **same equipment type at the nearest crafted tier**, with materials of its own tier (a dropped level-35 bow gives tier-3 materials in the amounts of the tier-4 crafted bow; level 10–19 gear uses the tier-2 amounts).
- **Gold is not returned.** The window shows what a piece gives **before** it is dismantled, and asks twice for upgraded or high-grade gear.
- **Engine:** the crafting module's disassembly tables already do this (fixed results per item or per grade and level range, a fee, a preview, asking twice); a "20% of the recipe, rounded down" rule can be generated from the recipes when content is built, or added as an option.

## 7. Icons

**What the game already has** (assets/lpc-items/items.png, 32 px, credited): red, blue and green gems, herbs, a bone, a fish, bread, cheese and meat, a log, scrolls, keys, potions, arrows, weapons and armour. Enough for **gems, bone, fish, scrolls and arrows**, not for ores, ingots, leather, cloth or most parts.

**Free packs found online** (all 32 px; check each licence before importing, credit in CREDITS.md):

| Pack                                                                                | Has                                                                                                                             | Licence                            |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **LPC Ore and Forge** (opengameart)                                                 | ores and ingots: coal, iron, tin, copper, silver, gold, bronze, steel; same LPC style as ours                                   | CC-BY 3.0/4.0, GPL 3.0, OGA-BY 3.0 |
| **RPG Crafting Material Icons** (BizmasterStudios, opengameart)                     | copper/iron ore, silver/gold nuggets, copper/iron/silver/gold bars, wood plank, rod, cloth, feather, dragon scale, gem, leather | CC-BY 4.0                          |
| **Idylwild's Inventory** (opengameart)                                              | 50 icons: ingots and raw metals (copper → mythril), stick, log, plank, raw hide, leather, rope, chain                           | CC0                                |
| **CC0 Ingot Icons** and **CC0 Mineral Icons** (AntumDeluge)                         | ingots; ores incl. coal, mithril, adamantite                                                                                    | CC0                                |
| **Free 96 Ores, Ingots and Crystals** (ancient-inscriptions, itch.io)               | 96 ores, minerals, crystals                                                                                                     | free, royalty-free                 |
| **Pixel Art Icon Pack – RPG** (Cainos, itch.io)                                     | weapons, armour, food, crystals, crafting materials                                                                             | name your price                    |
| **Free Undead Loot / Free Monsters / 48 Free RPG Loot** (Free Game Assets, itch.io) | bones, skulls, monster drops                                                                                                    | free                               |

**Plan:** use **LPC Ore and Forge** for ores and ingots (it matches our art), **Idylwild's Inventory** for hide, leather, wood and rope, **BizmasterStudios** for cloth, feather and dragon scale, and our **items.png** for gems, bone and arrows; **recolour** to make the tiers.

**What the owner might make** (only what no pack covers; a short list):

1. Essence (a glowing wisp in a vial)
2. Crystal (a cut magic crystal, recoloured per tier)
3. Thread (a spool)
4. Scaled leather
5. Sugar Crystal (Toyhold)
6. Covenant Sigil

## 8. What changes in the repo (later, not done)

- opening.md C7 and A12 (gathering nodes, herbalism, foraging, mining, cores, folding, TWOM upgrades) and PLAN rows **O38/O39** need rewriting to this design.
- **B6.10d** (resources on map objects) can be dropped from the plan.
- Monster drop tables get their raw material and part per family (B5.7).

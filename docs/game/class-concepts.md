# Class concepts

This is a menu for the owner to pick from (5 November). Five design passes are merged into it: classic archetypes, mechanics, parties and PvP, wild ideas, and dynamic skills. The result is 22 classes. All names are placeholders. None is taken from MapleStory, The World of Magic or Ragnarok Online. Nothing here is built yet.

The test version needs the first and second job of each picked class: the pick at 10 and the advancement at 30, played to level 40. The 70 and 120 parts are here so you can see what each class commits us to.

## 1. Summary

The owner, 5 November: "Make more than necessary- I want options. Don't be afraid to get crazy- i want skills dynamic and each job to feel unique." So this menu offers more classes than the game needs. Section 4 shows three ways to build a roster from it.

### The ideas behind the menu

- **Every class has its own rule for its keys.** Something changes what its skills do: a stance, a form, a phrase of beats, a pair of threads, a vow, the ground it stands on, its own HP, or the soul it wears. That rule is the class.
- **Hold the main attack, few cooldowns.** Every class keeps the owner's rhythm: a main attack with no cooldown that costs MP and repeats while held. (The Bloodbinder pays HP instead; that swap is its idea.)
- **Quick but not spammable.** The owner set a 0.15 s wait on potions. Skills follow the same idea: charges with a fast recharge and short shared waits (0.15 to 1 s) instead of long cooldowns. Only a few big moves have long cooldowns, such as greater summons and ultimates. Charges are still a kind of cooldown, so most classes keep them to one to three keys, in line with the owner's "few skills have cooldowns" (combat-fight-rhythm).
- **Fights happen on the ground.** Zones at a picked spot, turrets, banners, pillars, auras and pulls. This fits the owner's controls: you tap a target and do your own walking, so where you stand matters.
- **Made for parties and factions.** Support classes give named team statuses (Kindled, Bulwarked, Graced and others), and other classes have passives that read them. The mix of classes in a party changes how each kit plays (section 5).
- **Phone-sized.** A phone shows 5 skill slots. Every class keeps at most 5 active keys at a time and brings in more through forms, toggles and triggers.
- **Splits only where they suit the class.** Some classes split at 30, some at 70, one at 120, one splits twice and several never split. The owner's Cleric split, Light or Dark at 70, is kept.
- **Honest about the engine.** Each mechanic carries a tag that says whether it works today. Most skills are content in today's engine. The rest come down to a short list of additions (section 6).

### What is different from the reference games

- **More than four starting classes, each built around one idea.** The references use four broad classes with job trees. This replaces the brief's Warrior, Magician, Bowman and Rogue if the owner agrees. Section 4 has a "classic-plus" roster for anyone who wants that shape back.
- **Healers heal mostly by place.** They use holy ground, auras, vows and channels rather than clicking health bars. Single heals still go to the tapped ally, as the owner chose (combat-targeting-input). Heals are a percent of the target's max HP, so they suit a tank and a mage alike.
- **Summoners build their army from the world:** souls, wooden dolls, turrets, rune stones and banners.
- **Five role stats instead of STR, DEX, INT and LUK.** Healers and tanks get a stat of their own, and luck is no longer a dump stat (section 2).
- **Classes made for the owner's faction play.** Battlefields and sieges get classes built for them: a banner commander, a jailer who locks potions and a siege engineer. Every class also has PvP answers: cleanses, interrupts and counters.
- **No reference names.** Priest, Bishop, Assassin, Ranger, Paladin, Alchemist, Bard, Sorcerer, Inquisitor and the like are avoided. Cleric and Necromancer stay because they are the owner's words.

### How to read the tags

- **[today]**: content in today's engine; the module is named in section 6.
- **[test]**: should work by the code, but needs a test first.
- **[small: name]**: needs a small engine addition (about a day in one or two modules) or a small block (a few days across modules), defined in section 6.
- **[block: name]**: needs a new engine block.
- **Boldness**:
  - Classic: a familiar fantasy with a twist.
  - Bold: a new way to play a familiar role.
  - Wild: a fantasy the reference games do not have.

## 2. Stat systems

Stats are content rows in this engine, so none of these options needs engine work. All three keep the owner's rules:

- dice-rolled stats at creation, with free re-rolls
- a stat minimum for each class at the pick at 10
- AP every level
- gear that needs your class's main stats
- full reset scrolls

### Option A: Lean four

- **Might**: damage with heavy weapons (swords, axes, spears, hammers, fighters' maces), plus a little HP and knockback resist.
- **Finesse**: damage with bows, crossbows, daggers, rapiers, whips and cards, plus accuracy, avoid and a little crit.
- **Arcana**: damage with wands and staves, plus max MP and magic defense.
- **Spirit**: damage for holy, dark, song and string classes, plus MP regen, status resist and magic defense.
- **HP has no stat.** Players put AP straight into HP, and the class sets how much HP one point gives (the classes module's AP-gain table).
- **Good:** the fewest numbers and the easiest stat window on a phone. Healers still have their own stat.
- **Costs:**
  - Tanks and the Bloodbinder have no stat of their own.
  - The choice to survive is hidden inside "AP into HP".
  - Gear requirements tell fewer classes apart: only 12 main and second stat pairs.

### Option B: Five roles (recommended)

- **The four above plus Vigor**: max HP, defense, HP regen, knockback resist and a little block. It is the main stat of the Warden and the Bloodbinder, whose weapon formulas read Vigor or max HP. It is the second stat of the tough melee classes.
- **Good:**
  - Every role has a home: damage (Might, Finesse, Arcana), support (Spirit) and protection (Vigor).
  - Every class chooses between damage and staying alive, which open-world PvP and battlefields reward.
  - 20 main and second stat pairs keep gear requirements meaningful.
  - Four of the five designers chose this.
- **Costs:** one more number than A, and a pure damage dealer may still skip Vigor.

### Option C: Six with Fortune

- **The five above plus Fortune**: crit rate, crit damage and a little avoid. It is the Cardsharp's main stat and the second stat of the Duelist, Gloamblade, Mirrordancer and Stormcaller.
- **Good:** crits become a build choice instead of a free number. The gambler gets its own stat. 30 pairs, so almost every class has its own.
- **Costs:**
  - Few classes want Fortune, so it may become the old dump stat.
  - Six numbers is a long window on a phone.
  - Each class has more stats it never uses.

Not proposed:

- Three stats (Body, Skill, Mind): mages and healers would share Mind, and nobody would choose survival.
- Seven or more stats.

### Rules all three share

- **Rolls:** a shared total spread over the stats, for example 30 over five stats with at least 4 in each. Re-roll as often as you like.
- **The pick at 10:** each class asks for about 18 to 20 in its main stat. The roll plus the AP from levels 1 to 9 decide what you can pick. There are 5 AP per level. Auto-assign covers up to 4 stats, which is enough because no class uses all of them.
- **One formula per weapon type:** each job names a primary and a secondary stat, and each weapon type's damage formula reads `primary` and `secondary`. So one mace serves both a Warden (Vigor) and a Cleric (Spirit). Example: max damage = (primary × 4 + secondary) × attack / 100.
- **Class flavour from tables:** growth per level and AP gains are set per class (the classes module's growth and AP-gain tables). Max HP from Vigor is one formula for the whole game, because stat formulas cannot read the job. So a Warden gets more HP than a Spellweaver from its HP growth each level, from a class passive (for example +30% max HP), or from an AP gain where one AP into Vigor counts for more than one point (which also raises the rest of Vigor's effects). It does not get a different amount of HP per Vigor point.
- **Derived stats (example for Option B):**
  - max HP = 50 + level × 12 + Vigor × 12 + Might × 2
  - max MP = 20 + level × 6 + Arcana × 6 + Spirit × 4
  - accuracy = Finesse × 1.2 + level
  - avoid = Finesse × 0.6
  - crit rate = Finesse × 0.08, at most 45 (combat adds its own base 5, so 50 in all)
  - defense = armour + Vigor × 1.5
  - magic defense = armour + Spirit × 1.5 + Arcana × 0.4
  - knockback resist = Vigor × 0.2, at most 40
  - status resist = Spirit × 0.15, at most 40
  - MP regen = 2 + Spirit × 0.1
- **Ratings come from gear and buffs, never from AP:** crit damage, attack speed, boss damage, ignore defense, lifesteal, damage reduction, mana shield and move speed. Block and knockback resist also get a little from Vigor (above). Combat reads all of these today, and movement reads move speed.
- **One new rating, power (percent damage):** every weapon formula multiplies it in, so buffs such as Overclock and Crimson Pact have a number to raise.
- **Gear lines only for stats something reads:** no cooldown reduction or summon power until the engine reads them.
- **Hidden skill stats [today]:** hidden stat rows that a skill sets for its own hits and the weapon formula reads. This gives per-skill scaling with no engine work, for players' hits only, since monster stats are fixed. Examples:
  - Smite sets one, so the sceptre reads Spirit for that skill only.
  - Weave stacks add 4% each.
  - A rite raises the Bloodbinder's formula.
- **Left out on purpose:** cooldown reduction and cost reduction, which fight the hold-the-main-attack rhythm.

### Recommendation

Option B. It gives the healer, the tank and the damage dealers a stat each, keeps the window short, and every class below uses its names. If the gambler and crit builds should matter more, Option C adds Fortune and changes nothing else. The class entries name the swap.

## 3. The class menu

There are 22 concepts in six groups. Each entry gives the main and second stat in Option B names. Wherever a skill changes, the entry says what changes it.

### Front line

#### 1. Warden (classic)

- **Fantasy:** A shield-bearer who wins by being hit. Every blow caught on the shield fires back, and a tower shield planted in the ground holds one pack while the Warden walks to the next.
- **Role:** Tank and counter-bruiser. It holds points and gates in battlefields and sieges.
- **Feels unique:** Most warriors swing first and block second. The Warden blocks first and lets the blocks do the killing, so it walks into the biggest pack on purpose.
- **Signature:** Guard, a stance toggle that costs MP every second. It gives block rate, knockback resist and damage reduction, but slows walking. While Guard is on, every blocked hit fires a free Bulwark Slam back at the attacker. [today]
- **Skills:**
  - Shield Cleave (main attack, hold): a 2-hit arc on up to 3 enemies that taunts each one, so holding it keeps the threat. [today]
  - Guard (toggle): the stance above. Turning it off is instant, so you drop it to chase.
  - Bulwark Slam (passive): a block in Guard casts a free slam with a 1.5 s stun and a big knockback that cancels a caster's spell (3 s wait). The more you are attacked, the more it fires, so packs and multi-hit bosses feed it. [today]
  - Bastion (decoy at a picked spot, 20 s cooldown): the planted shield. It cannot be hurt for 6 to 10 s by level and taunts everything within 300 px every 1.5 s. [today]
  - Shield Rush (dash, 2 charges, 4 s recharge each): 240 px. It hits and shoves everything on the path. [today]
  - Last Stand (passive, below 30% HP): a shield sized by skill level and 40% damage reduction for 5 s, once a minute. [today]
- **Weapons and art:** a one-handed sword or mace with a kite or tower shield (LPC Shields packs). Slash and thrust animations. The block, shield and stun effects exist. New art: a planted-shield sprite and a shockwave.
- **Splits at 30:**
  - **Aegis** keeps the shield and protects others:
    - Oath of the Wall, a friendly aura that gives less damage and knockback resist
    - Interpose, a teleport beside an ally that taunts around the landing spot [today as a teleport to a picked spot; to the ally itself, small: Anchor aim]
    - Shelter, a shield on an ally
    - at 120, Unyielding: a locked form in which every block also heals
  - **Sunderer** drops the shield for two-handed hammers and axes and turns the class inside out:
    - with no blocks, Wrath stance fires a free ground slam whenever it is hurt (1 s wait)
    - Earthsplitter, a charged slam that ignores 40% defense
- **Stats:** Vigor / Might (Sunderer: Might / Vigor).

#### 2. Lancer (classic)

- **Fantasy:** A spear fighter who is only dangerous while moving. Hits build Momentum, dashes come in charges, and standing still lets it all drain away.
- **Role:** Melee skirmisher and initiator. It dives the back line in PvP and breaks packs in PvE.
- **Feels unique:** It wins with reach and rhythm instead of armour. It fights at spear length and lives on charges, not cooldowns.
- **Signature:** Momentum. Every hit adds a stack, up to 10. Each stack gives +2% attack speed, +1% move speed and +1% crit. Stop hitting and it is gone in 3 s. [today]
- **Skills:**
  - Piercing Thrust (main attack, hold): a 180 px line that pierces 4 enemies. It speeds up with every Momentum stack. [today]
  - Breakthrough (dash, 3 charges, 2 s recharge each): 300 px through the line. Its large knockback cancels casts and channels. [today]
  - Impale (charged, hold 0.3 to 1.2 s): a longer hold gives up to +200% damage, and it pulls the first target to you. [today; small: Charge stages, for a line that also grows longer with the hold]
  - Javelin Fan: three spears in a 30 degree fan that pierce and stop at walls. [today; needs thrown-spear art]
  - Second Wind (passive, on a kill): restores 3% MP, so a Lancer that chains kills rarely drinks. [today]
  - Unstoppable (30 s cooldown): 6 s of full knockback resist and 90% status resist (the most the status module allows), the breach button for sieges. [today]
- **Weapons and art:** spear, long spear, halberd or trident (LPC). Thrust animation. New art: a thrown spear and a dust trail.
- **Splits at 30:**
  - **Vanguard**, the heavy diver:
    - Couched Lance, a charged 300 px line with a big knockback
    - Trample, free stomps while the party's Kindled buff is on
    - at 120, Juggernaut, a locked form whose dashes cannot be stopped and knock back everything they cross. (An earlier draft had a mounted form here; the owner ruled out mounts: "no mounts ever".)
  - **Stormlancer** carries three weather stances: Gale, Thunder and Frost. [today]
    - Each stance is a long form that swaps the main attack and two skills.
    - Switching stance is itself an attack, because the form's first frame hits.
    - Each stance has its own reaction: Frost counters when hit, Gale counters on a dodge, Thunder chains lightning on a crit.
- **Stats:** Might / Finesse (Vanguard: Might / Vigor).

#### 3. Bloodbinder (bold)

- **Fantasy:** A fighter who signed a pact in blood. Every skill costs HP and every hit drinks it back. Red potions are its mana potions, and it is deadliest at the edge of death.
- **Role:** Self-healing bruiser and PvP duelist. At 30 it picks melee or range.
- **Feels unique:** Its two bars are swapped. HP is what it spends. Blood Reserve (a mana shield) turns MP into a second HP bar that it refills with blue potions.
- **Signature:** Blood price. Skills cost a percent of max HP, and a cast that would kill you is refused. Every skill carries its own lifesteal. [today]
- **Skills:**
  - Sanguine Cut (main attack, hold): a 2-hit slash that costs 1% HP and has 8% lifesteal, so missing is what kills you. [today]
  - Hemorrhage: a thrust that adds a bleed stacking up to 5 times. Bleeds work on monsters. [today]
  - Exsanguinate (channel; you can walk while it runs): a drain beam that pays HP on each pulse and steals 30% back. [today]
  - Crimson Pact (toggle): +30% damage while it drains 2% HP a second. [test: a toggle that drains HP]
  - Red Rite and Last Rite (passives): below 50% HP, Red Rite gives stats and a red tint; below 25%, Last Rite adds +30% crit. The rites can also swap keys: Cleave becomes Butcher, Roar becomes Howl. [today for the stats, as a buff that starts when HP falls past the line and lasts a set time: nothing ends it when HP climbs back; small: Trigger forms for the swaps]
  - Blood scaling: damage climbs as HP falls. [small: HP in formulas]
- **Weapons and art:** the Sanguine Knight uses a scythe, greataxe or greatsword; the Hemomancer uses a wand or sickle with a tome. Red tints are status looks. New art: a blood spray and a blood-wave projectile.
- **Splits at 30:**
  - **Hemomancer** stays ranged: blood bolts, beams and pools, and Transfusion, which pays 12% of your own HP to heal an ally for 20% of theirs. It is a healer who pays with its own life.
  - **Sanguine Knight** takes the blade into melee: cleaves, bleeds, taunts and pain shields. It is a self-healing tank.
  - At 120: Sanguine Avatar, a form whose bigger spells are paid in HP on each pulse; or Crimson Warlord.
- **Stats:** Vigor / Arcana (Hemomancer) or Vigor / Might (Sanguine Knight). The weapon formula reads max HP, so Vigor is a damage stat here. [today]

#### 4. Runesmith (bold)

- **Fantasy:** A smith who carves glowing runes into the ground with a war hammer and raises stone from it. It then fights inside the small fortress it built in seconds.
- **Role:** Tank or front-line area control. It owns the ground.
- **Feels unique:** It builds, holds, then carries the fort to the next pack, and long fights build their own defences.
- **Signature:** Rune stones. These are turrets placed at picked spots, up to 3 at a time with the oldest replaced. Each fires its own rune skill. A stone copies your stats when you carve it, so buff first and carve second. [today]
- **Skills:**
  - Anvil Strike (main attack, hold): an overhead slam on 3 enemies that pushes them back. Each hit gives Ore. [today; small: Class bars for its own Ore bar]
  - Ember Rune (turret, 20 s): shoots fire bolts at enemies near it. [today]
  - Raise Pillar (costs Ore, 3 charges): a stone with high HP and a taunt pulse. Monsters stop to break it, so pillars funnel packs and shield casters. [today; pillars are decoys, and the game-wide decoy cap is 1 by default, so three pillars at once need it raised]
  - Ward Circle (ally zone, 2 charges): allies inside take 20% less damage for 10 s. [test: a zone that affects allies only]
  - Quicksand (zone at a picked spot): roots enemies every second for 6 s. [today; but diminishing returns make a monster immune after the third root, see section 6: small: DR scope]
  - Engrave (passive): hammer hits have a chance to carve a small spark rune where you stand. [today]
- **Weapons and art:** warhammer, mace or shield (LPC Warhammer, Smash Weapons). A pickaxe also works once LPC's tool swing is added to the sprite definition. Rune stones come from LPC rocks with a glyph. New art: glyph circles and ground cracks.
- **Splits at 70** (30 deepens it as the Carver):
  - **Wardsmith**, a one-handed hammer and shield: Anvil Aura (a toggle that taunts everything near every 2 s), ward circles and Runic Bulwark. [small: Aura fix; DR scope too, since an aura's taunt is a crowd-control status]
  - **Seismancer**, a two-handed hammer: Fault Line, Cave-in (a charged slam) and a quake channel.
- **Stats:** Might / Vigor.

#### 5. Wildshaper (wild)

- **Fantasy:** A druid who builds up wildness in human form and spends it to become a beast. Each beast plays a different role, so one character can go from damage to tank in the middle of a fight.
- **Role:** Flexible: damage as the wolf, tank as the bull, sustain as the lizard.
- **Feels unique:** It is the only class that changes role mid-fight, and a good pull feeds the next form.
- **Signature:** Wildness, a bar filled by hits in human form. It is spent on a 20 s locked beast form that swaps the whole bar. [today as forms; small: Class bars; block: Form looks for the beast look, which until then is a tint and a looping effect]
- **Skills:**
  - Thornspear (main attack in human form, hold): a thrust. Each hit gives 3 Wildness. [today]
  - Bramble Snare (human form): a root zone at a picked spot. [today]
  - Wolf Form: the bar becomes Rend (a stacking bleed), Pounce (a dash) and Howl (a party crit buff). [today]
  - Bull Form: the bar becomes Gore (a wide arc with knockback), Stampede (a dash that pushes everything) and Bellow (a taunt plus damage reduction). [today]
  - Lizard Form (from 30 or 70): the bar becomes Venom Spit, Shed Skin (cleanse plus heal over time) and Coil (a counter stance). [today]
  - Feral Hunger (passive): a kill made in a form gives 8 Wildness back, so the next form is ready when this one ends. [today]
- **Weapons and art:** spear or gnarled staff. Beast looks can come from LPC wolf, minotaur and lizard heads, or from the werewolf and bull monster sheets in assets/monster-packs (werewolf-lpc, lpc-bull). Companion wolves come from lpc-wolf-animation (assets/monster-packs).
- **Splits at 30:**
  - **Packleader** puts the wolf first: two wolf companions follow and fight, and Howl calls them back.
  - **Hidebound** puts the bull first: a longer Bull Form and a taunt for the whole pack.
- **Stats:** Might / Vigor. Players who favour the lizard add Spirit.

### Blades and shadows

#### 6. Duelist (bold)

- **Fantasy:** A fencer who fights in phrases. Each press is a word and the order is the sentence, so the same three keys end in different finishers.
- **Role:** Melee damage on one target or a small group, and a PvP duelist.
- **Feels unique:** The hotbar is the combo display: the attack key's icon changes on each beat. Holding the key plays the default phrase by itself, which keeps the owner's hold rhythm. Pressing a different key on the beat branches the phrase.
- **Signature:** Phrases made from chained short forms. Each beat is a form of about 1 s that swaps the attack key to the next beat, and a new form ends the old one. [test: chained forms]
- **Skills:**
  - Phrase (main attack, hold): Lunge, then Crosscut (two slashes), then Flourish (a three-hit spin), then back to Lunge. [test]
  - Rising Note (branch after Crosscut): a launcher that knocks the target far back and stuns it for 0.6 s. [today]
  - Coda (branch after Flourish): teleports behind the target and strikes. [today]
  - Coup (finisher of the Bind phrase): one hit at the blade's tip, a ring 70 to 100 px out, for 600% with +30% crit, ignoring 30% defense. Distance changes it: you have to step to the right range. [today]
  - Parry (1.5 s stance): a block or a dodge fires a free Riposte and a short invincible blink. [today]
  - Repertoire: each finisher counts how often it lands. At 1,000, 5,000 and 20,000 the duelling master awakens it into a stronger version. [small: Use counters]
- **Weapons and art:** rapier, saber or arming sword (LPC). Thrust and slash animations. New art: flourish arcs and a tip spark.
- **Splits:** none needed, because the phrase grows instead. A fourth beat comes at 70, and at 120 Grand Phrase gives 8 s in which every key is a finisher. If a split is wanted at 30:
  - **Fencer**: rapier, piercing, one target.
  - **Saberdancer**: saber, sweeping phrases for groups.
- **Stats:** Finesse / Might (with six stats, Finesse / Fortune).

#### 7. Mirrordancer (bold)

- **Fantasy:** A duelist in silver and glass who wants to be attacked. Every dodge fires a counter-cut and leaves a mirror copy behind, and when cornered it leaves an afterimage and vanishes.
- **Role:** Evasive melee damage, an off-tank that lives by dodging, and a PvP duelist.
- **Feels unique:** It tanks by evasion instead of opening from stealth. The more it is swung at, the more it dodges.
- **Signature:** Dodge counters. On a dodge, Mirror Riposte (a free counter-cut) and Flow (a stacking buff to avoid and attack speed, up to 5 stacks) both fire. Each is its own passive, since a skill has one trigger. [today]
- **Skills:**
  - Glass Edge (main attack, hold): fast rapier thrusts whose speed follows attack speed, so Flow stacks speed them up. [today]
  - Mirror Step (teleport behind the target, 2 charges): appears behind and slashes. [today]
  - Mirror Riposte (passive, on a dodge, 1 s wait): a free 300% counter, and a reflection left where you stood. [today; small: Summon kit, for a reflection that wears your exact look]
  - Fade: a decoy afterimage that taunts, plus 2 s of stealth that breaks on your next hit. [today]
  - Mirror Form (20 s form): keys swap to mirrored versions that hit in front and behind at once, plus reflect. [today]
  - Last Glimmer (passive, below 25% HP): 1 s of invincibility, 3 s of stealth and a decoy (90 s wait). [today]
- **Weapons and art:** rapier, saber or long dagger. Reflections are paper-doll summons in a silver-glass palette. New art: a glass-shard burst.
- **Splits at 70:**
  - **Echo Dancer**, many reflections: follower reflections fight with your weapon and inherit 30% of your stats. Hall of Mirrors at 120.
  - **Mirror Warden**, one opponent: Parry, a stance whose counters also fire when hit or when blocking. A Duel form at 120 doubles the counters.
- **Stats:** Finesse / Might (with six stats, Finesse / Fortune).

#### 8. Gloamblade (classic)

- **Fantasy:** A thief of dusk who fights between the lamps. In shadow it holds a different set of knives; in the light it is a skirmisher.
- **Role:** Burst assassin.
- **Feels unique:** Every Fade is one perfect opening. The first ambush hit breaks stealth and the bar snaps back.
- **Signature:** Fade, a form whose status is stealth that ends on hitting. While faded, every key is an ambush. When the stealth breaks, the form ends. [test: a form that ends when its stealth breaks]
- **Skills:**
  - Quick Cut (main attack, hold): two fast stabs. [today]
  - Star Fan: 5 throwing stars in a fan, using star ammo. [today]
  - Nightgrip (ambush): a 1.5 s stun and 300% damage. [today]
  - Heartseeker (ambush): 450%, ignores 40% defense and adds a bleed. [today; small: Target checks, for double damage from behind]
  - Umbral Step: teleports behind the chosen target, then a free stab. [today]
  - Dusk and lamplight: at night Fade costs less and lasts longer; lit squares and braziers break stealth. [small: Ambient statuses, with the world clock in B8.6]
- **Weapons and art:** dagger, long dagger and throwing stars (needs projectile art). The engine already draws stealth as faded. New art: a smoke puff.
- **Splits at 70:**
  - **Veilblade**: melee ambushes and a longer Fade. At 120, Long Night gives 10 s of stealth that does not break.
  - **Starhand**: throwing stars from the edge of the light, with fans, bouncing stars and heavy ammo use.
- **Stats:** Finesse / Might (with six stats, Finesse / Fortune).

### Ranged and builders

#### 9. Galestrider (classic)

- **Fantasy:** A bow-hunter who chooses at 30 between fighting on the run and planting its feet on high ground.
- **Role:** Ranged physical damage on single targets and lines.
- **Feels unique:** The draw rhythm. You can keep walking while you draw, and tumbles wind you up for the next volley.
- **Signature:** Longdraw, a held shot you can walk through. A tap fires a quick arrow; a longer draw hits harder. [today]
- **Skills:**
  - Quick Shot (main attack, hold, fired while walking): one arrow of ammo per shot. [today]
  - Longdraw (charged, 0.2 to 1.4 s): up to +250% damage with the hold. [today] A full draw that also pierces all and knocks back, and charge stages where the hold time picks a different shot (a piercing arrow, a 5-arrow volley, then arrow rain at the target), need Charge stages: today a longer hold only adds damage. [small: Charge stages]
  - Tumble (self dash, 3 charges): 200 px, plus a Tailwind stack (+attack speed and +crit for 4 s, up to 3 stacks). [today]
  - Fan of Arrows: 5 arrows in a 40 degree spread, costing 3 arrows. [today]
  - Reflex Shot (passive, on a dodge): a free arrow at the attacker. [today]
  - Hunting Hawk (follower, 60 s): an eagle that dives at the enemy with the lowest HP near it. [today; the eagle is in lpc-birds]
- **Weapons and art:** bows (LPC bows, Walk Animations for Bows) with arrows as ammo. Shoot animation.
- **Splits at 30:**
  - **Skirmisher**, on the move: Gale Arrow (homing, bounces off walls) and more tumbles. An optional 70 split is the Falconer, whose hawk lasts until a map change, with a second bird at 120.
  - **Longwatch**, planted:
    - Plant Feet, a toggle that roots you for more range, crit and attack speed
    - Far Shot, which hits only enemies 250 to 450 px away (a ring)
    - Close Kick, which knocks near enemies away
    - Sentinel Arrow, an arrow turret at a picked spot
    - Horizon Line at 120
- **Stats:** Finesse / Might.

#### 10. Siegewright (bold)

- **Fantasy:** A crossbow engineer who turns any field into a fort: ballistas, snare stakes and caltrops, then a harpoon to drag the enemy in. Most of its damage comes from things it built before the fight.
- **Role:** Ranged zone control. It defends points in battlefields and works the walls in guild sieges.
- **Feels unique:** Build order is the skill. A turret copies your stats when you place it, so "buff, then build" (Overclock, a Herald's Rally) makes engines that stay strong for their whole life.
- **Signature:** Blueprint, a 4 s form that turns the attack key and two skill keys into Ballista, Snare Stake and Tripwire, each placed at a picked spot. Press it again to close. It keeps the class to 5 keys on a phone. Engines cost Engine Parts, an ammo-type item that is bought or crafted. [today; test: an ammo item used as a skill cost]
- **Skills:**
  - Heavy Bolt (main attack, hold): a bolt that pierces 2, using bolts. [today]
  - Ballista (Blueprint): a turret for 20 to 40 s that fires piercing lines and inherits 60% of your stats. [today]
  - Snare Stake (Blueprint): roots everything within 120 px every 3 s. [today; diminishing returns stop it after the third root on each monster: small: DR scope]
  - Tripwire (Blueprint): a turret with tiny reach and one heavy skill on a cooldown longer than its life, so it fires once at whatever walks in. [today, as a stand-in for a real trap]
  - Grapple Bolt: pulls the first target to you, into the kill zone. [today]
  - Overclock (buff, 10 s): +power and +attack speed. Turrets built while it lasts keep the boost. [today]
- **Weapons and art:** crossbow (LPC Crossbow) and bolts. Turret looks from LPC Siege Weapons. New art: stakes, caltrops and charges.
- **Splits at 30:**
  - **Artificer**, engines: a catapult that drops zones at a picked spot, more turrets, and a Bulwark Fort wall at 120. (All its engines share the game-wide turret cap, 3 by default; more needs the cap raised or caps per job, part of the Summon kit.)
  - **Sapper**, fields and charges:
    - Caltrops: hits each enemy once and roots it
    - Blasting Charge: a 1.5 s warning, then a big knockback
    - Powder Keg: a decoy that draws monsters and explodes when broken [small: Summon kit]
    - later, a Breaching Charge for siege gates
- **Stats:** Finesse / Arcana.

#### 11. Chymist (bold)

- **Fantasy:** A battlefield chemist with a bandolier of flasks. Green ones heal friends, white ones glue foes in place, red ones explode, and a catalyst turns them into something stranger.
- **Role:** Hybrid: area damage over time, or a second healer who heals by aim.
- **Feels unique:** The field fills with puddles you placed, and they combine: glue a pack in place, then set it alight. Under Catalyst the same keys mean different things.
- **Signature:** Lobbed flasks. A flask is a zone at the target or a picked spot, with a short warning for its flight, so flasks arc over the tank onto the pack. [today]
  - Toxins stack by different rules: Acid stacks to 5, Blight ticks separately for every application, and Fire Oil refreshes and burns harder.
  - Flasks are ammo crafted from gathering spots, so the class plugs into professions.
- **Skills:**
  - Flask Lob (main attack, hold): bursts in a small circle and stacks Acid; uses 1 flask. [today]
  - Frost Glue (zone at a picked spot): roots each enemy once. [today]
  - Fire Oil (cone splash): burns and refreshes. [today] Each tick is a fixed number set on the burn's status row, so it grows with skill level only by adding stacks or time. [small: Tick power, for burns that grow with level or a stat]
  - Healing Mist (ally zone, 2 charges): heals allies inside 5% of max HP a second for 5 s. [test: a zone that affects allies only]
  - Volatile Mix (charged, up to 2 s): shake it longer for a bigger blast. [today; small: Charge stages, for the big knockback at full charge only]
  - Catalyst (20 s form): Flask Lob becomes Acid Lob (ignores 40% defense), Healing Mist becomes Quickening Draught (gives Kindled), and Frost Glue becomes Shatterglass (a stun). [today]
- **Weapons and art:** a satchel or slingshot weapon type with flask ammo (LPC Alchemy flasks, LPC Backpacks). Spellcast or shoot animation. The poison, burn, explosion and heal effects exist.
- **Splits at 30:**
  - **Apothecary**, the healer: bigger heal zones, Elixir Rain, Fortifying Brew (shields) and Antidote Spray (cleanses).
  - **Bombardier**, fire and plague: bigger puddles, a Bubbling Cauldron turret at 70, Miasma (a toggle that blights everything near you) [small: Aura fix], and Pandemic at 120.
- **Stats:** Arcana / Finesse.

#### 12. Cardsharp (wild)

- **Fantasy:** A grinning card-flinger who bets on every throw. Its wagers trade defense for crits, streaks pay out jackpots, and now and then the bad luck lands on itself.
- **Role:** Ranged burst damage, and chaos in PvP.
- **Feels unique:** Huge numbers pop up when you least expect them, and the player decides when to gamble.
- **Signature:** Wager, a toggle. With Wager off, nothing rolls. While it is on, every hit rolls three chances, each its own passive [today; test: a triggered effect that damages its own holder]:
  - Jackpot (4%): a free explosion at the target.
  - Lucky Streak (15%): a stacking crit buff.
  - Bad Luck (5%): a small hit on yourself.
  - The card weapon's own formula also rolls a "natural twenty": 1 hit in 20 deals triple damage. It shows as a normal hit, not a new hit tier, because the owner chose critical only (combat-hit-tiers-display). A rare triple hit is close to the "deadly" hit the owner turned down there, so it can be dropped.
- **Skills:**
  - Deal (main attack, hold): 2 cards in a narrow fan, using card ammo. [today]
  - Double or Nothing: one card at 90% damage with +45 crit rate and +200% crit damage on its own hit. It lands weak or enormous. [today]
  - Shuffle (dash, 2 charges): cards cut everything on the path. [today]
  - Fortune's Wheel (turret, 12 s): spins every 1.5 s into a weighted outcome: Jackpot, Bust (a stun), Snake Eyes (poison) or a dud. [today]
  - All In (charged, from 70): spends 40% of max MP, and the damage climbs with the hold. [today]
  - Coin Toss: heads stuns the target, tails heals you. [small: Skill procs]
- **Weapons and art:** a card-deck weapon type with card ammo (new LPC-style art), with boomerang or dagger as alternatives. The slash animation serves as a flick. The crit, explosion, stun and poison effects exist. New art: coins and dice.
- **Splits at 70:**
  - **High Roller**: all-in crit burst for bosses; All In costs HP instead of MP.
  - **Luckweaver**: support. Its hits randomly "draw a card" that puts a party aura on it for 10 s: Blaze for crit, Balm for healing, Ruin for damage.
- **Stats:** Finesse / Might (with six stats, Fortune / Finesse).

### Casters

#### 13. Spellweaver (bold)

- **Fantasy:** A mage who pulls threads of fire, frost and storm. Any two threads fuse into a third spell, so the order it casts in is its spellbook.
- **Role:** Ranged magic damage, on one target or an area.
- **Feels unique:** It improvises fusions, and order matters: fire then frost is Steam Burst, frost then fire is Shatter.
- **Signature:** The loom. [today; test: chained forms]
  - Each thread key casts its element and opens a 2 s thread form that re-labels the other two thread keys as fusions.
  - Three keys hold 3 threads and 6 fusions.
  - A fusion is itself a tiny form with no swaps, so casting it closes the thread.
  - Monster weaknesses (B5.1b) make the choice of element matter.
- **Skills:**
  - Mote (main attack, hold): a plain arcane bolt between weaves. [today]
  - Ember Thread, Frost Thread, Storm Thread: a fire bolt with a burn; 3 shards with a 0.5 s root; chain lightning with 2 jumps. Each opens its thread. [today]
  - Steam Burst (fire then frost): a scalding cloud at the target for 3 s. [today]
  - Shatter (frost then fire): one heavy hit. [today; small: Target checks, to make it double on rooted targets]
  - Plasma Lance (fire then storm), a line that pierces 6, and Static Hail (storm then frost), a zone at a picked spot that roots in pulses. Glacial Arc and Overload complete the six. [today]
  - Weave: every fusion adds a stack, up to 5, each giving +4% damage through a hidden stat the wand reads. At 120, Tapestry spends them all. [today for the stacks; small: Stack spend]
- **Weapons and art:** wands, then staves (LPC Wands, Magic Staff). Spellcast animation. The bolt, burn and explosion effects exist. New art: a frost shard, a steam cloud and a plasma lance. The magic pack in assets has ice and fire sheets to start them from.
- **Splits at 70:**
  - **Loomwright**: a fourth thread, Stone, raises the fusions from 6 to 12. At 120, Confluence puts the strongest spell of each element on the bar at once.
  - **Purist**: gives up switching to master one element, chosen at the 70 trial: Pyre, Hoarfrost or Tempest. This can be a 3-way split if the owner wants a wider tree.
- **Stats:** Arcana / Spirit.

#### 14. Skybinder (bold; the class that splits twice)

- **Fantasy:** A sky-reader who learned that the sky has two moods: its weight and its weather. Before 30 it throws falling stars; after that it pulls the world down or calls the storm.
- **Role:** Area caster and battlefield controller.
- **Feels unique:** Every fight is a geometry puzzle: where to blink, what to pull and where to push.
- **Signature:** Gather and scatter. Vortex pulls every enemy around you to your feet, and Gust throws them back with a knockback that cancels casts. [today]
- **Skills:**
  - Starshard (main attack, hold): a small falling-star bolt. [today]
  - Vortex (2 charges): pulls every enemy within 250 px up to 200 px toward you. [today]
  - Gust: a wide arc with a large knockback. [today]
  - Stormstep: a teleport of up to 400 px to a picked spot. [today]
  - Gravitist examples [today]:
    - Event Horizon: pulls up to 10 enemies and roots them for 1 s.
    - Collapse: a ring that hits 4 times, pushing everything a little further out with each hit.
    - Gravity Well: a decoy at a picked spot that cannot be hurt; its taunt pulse draws monsters into its crushing skill.
    - Heavy: a toggle for knockback resist and -20% damage taken, at the cost of a slower walk.
  - Stormcaller examples:
    - Forked Bolt (main attack): chains 4 jumps.
    - Call Rain and Call Gale: 20 s forms that re-label the strikes as Thunder Rain, Undertow (a pull), Ball Lightning and Cyclone.
    - Thunderhead: a cloud at a picked spot that strikes every 0.8 s for 8 s.
    - Eye of the Storm: a ring that strikes only its outer band, while allies in the calm centre get a shield. (Today the shield is a second skill: one skill touches one side.)
    - Real weather: on a rainy map, Call Rain is free and lasts twice as long. [today; small: Ambient statuses for the weather]
- **Weapons and art:** staff or wand. Spellcast animation. The bolt, explosion and stun effects exist. New art: a lightning fork, a storm cloud and a gravity swirl.
- **Splits at 30:**
  - **Gravitist**: a mage that fights at melee range.
  - **Stormcaller**: chains and storms from range.
  - **At 120 the Gravitist splits again:** Starcaller (big star falls at picked spots with a warning, from range) or Black Star (a singularity form with a crushing aura and pull versions of its skills).
- **Stats:** Arcana / Vigor (Gravitist) or Arcana / Spirit (Stormcaller).

#### 15. Chronomancer (wild)

- **Fantasy:** A clockmaker-mage who keeps a stolen minute in a pocket watch. Its hits land twice, its blasts land in the future, enemies freeze mid-step, and it can step back to where it was.
- **Role:** Control caster with party speed support.
- **Feels unique:** You play slightly ahead of time. You place blasts where the pack is about to be, bank casts in charges and spend them all at once.
- **Signature:** Echo and future blasts. Every hit has a chance to fire a free echo bolt at the target. Clock-face zones strike after a delay, then once more. [today; small: Skill procs, so the echo repeats the very spell that hit, which a trigger cannot do today: it always casts one set skill]
- **Skills:**
  - Tick (main attack, hold): a fast time bolt that Echo follows 25% of the time. [today]
  - Delayed Blast (zone at a picked spot, 3 charges): a clock face that strikes after 1.2 s, then again 1 s later. [today]
  - Stasis: on enemies, freezes up to 6 for 2.5 s. On an ally, it roots them and makes them invincible for 2 s, which is a save. [today as two skills, Stasis for enemies and Still Moment for an ally: one skill's effects are the same for everyone it hits]
  - Anchor and Unwind: Anchor plants a clock pillar (a decoy). Unwind takes you back to it, up to 512 px, and heals 10%. [today as a decoy and a teleport to a picked spot; small: Anchor aim]
  - Quicken (party buff): attack and move speed for 60 s. Casts that scale with attack speed run faster, so the clock speeds up. [today]
  - Borrowed Minute (passive, below 30% HP): heals back 30% and blinks for 1 s, once every 90 s. [today]
- **Weapons and art:** wand or staff. LPC's animated clock is a ready base for the clock face. New art: a clock-hand bolt and an echo ripple.
- **Splits:** none by default (Clockwright at 30, Timewarden at 70, Paradox Sage at 120). Paradox, at 120, is a form in which Tick becomes a 3-bolt fan and the blasts strike three times. If a split is wanted at 70:
  - **Timekeeper**, support: party Quicken and Stasis on allies.
  - **Hourbreaker**, damage: longer echoes and Last Hour, a clock that strikes 12 times.
- **Stats:** Arcana / Finesse.

### Commanders and control

#### 16. Herald (bold)

- **Fantasy:** A standard-bearer with a spear who turns ground into territory. It plants war banners and shouts orders that change how the whole group fights.
- **Role:** Commander support with a front-line spear. It shines in faction battlefields and guild sieges.
- **Feels unique:** It visibly wins battlefields without topping the damage chart. Its banners become objectives the enemy must cut down, and friends who stand together get stronger.
- **Signature:** Banners. [today for the zones and auras; small: Summon kit, for a banner that keeps its aura all its life]
  - Iron, Ember and Gale banners are planted at a picked spot as ally zones that tick their ground status:
    - Iron: defense and block.
    - Ember: attack, and it burns enemies inside (the burn is a second zone, since one zone touches one side).
    - Gale: move speed and attack speed.
  - Each banner is a summon the enemy can cut down.
  - Shoulder to shoulder: the Herald's buff carries its own aura, so every buffed ally keeps a defense status on friends near them. It cannot count allies: an aura applies its status again every second, so a stacking version just climbs to its cap.
- **Skills:**
  - Herald's Thrust (main attack, hold): a 220 px line that pierces 3. The ground changes it: on Iron its hits also taunt, on Ember they set fire, and on Gale they give a short lunge. [today]
  - Rally: a friendly circle that gives Kindled (+attack, +attack speed) for 60 s. [today]
  - Phalanx and Spearhead (30 s forms): the same three keys become defensive (Hold the Line, Shield Thrust, Banner of Iron) or offensive (Charge!, Lance Dash, Banner of Wrath). That is 9 skills from 4 buttons on a phone. [today]
  - Unbroken (90 s cooldown): clears crowd control from every ally within 400 px and gives 4 s of status resist. [today]
  - Grand Standard (120): a greater banner that ticks all three grounds and shields allies every 3 s. [today]
- **Weapons and art:** spear or halberd, with a kite shield. Thrust animation. New art: banners on poles, from the credited LPC-derived banner in assets/monster-packs/gremio-del-cazador (there is no LPC flag pack) or the owner's own banner pictures.
- **Splits at 70:**
  - **Marshal** leads its own side: more banners, bigger auras, and Muster, which calls the party to it later (on the same map only: the owner ruled out free teleports, town-travel).
  - **Dread Herald** turns on the enemy: fear auras that stop attacks for a moment [small: Aura fix], and war cries that knock back and interrupt.
- **Stats:** Might / Spirit.

#### 17. Gaoler (bold)

- **Fantasy:** A jailer and bounty-taker with a whip and a belt of chains who decides who gets to move. It drags the dangerous enemy out of position, brands its quarry and locks the door.
- **Role:** Controller: pulls, roots, silences, disarms and item locks. In PvE it holds packs; in PvP it sets up kills and shuts down healers.
- **Feels unique:** Its shackles are sorted by what they block. Manacles locks potions for 3 s, which is a kill window in a game of held potions. The Cell is a jail drawn on the floor.
- **Signature:** The Cell and Brands. [today]
  - **The Cell** is a ring zone at a picked spot where only the band ticks. Enemies inside are free until they try to walk out; then they are rooted on the edge.
  - **Brands** are statuses on a monster that carry an aura. Hunter's Brand gives players near the quarry Closing In (+crit, +attack speed). Chain Brand roots the monsters around it.
- **Skills:**
  - Lash (main attack, hold): a 250 px whip line that hits 2. [today]
  - Drag Chain (2 charges): pulls the first enemy to you and makes it flinch. [today]
  - Gag and Manacles: Gag is a 2 s silence. Manacles locks items for 3 s and disarms. Today a silence stops every skill, the main attack too, and a disarm stops only the basic attack, so in play they are the same; a disarm that stops weapon skills but not spells needs Block by tag. Monsters obey all of these except the item lock. Diminishing returns apply to all crowd control, on monsters as well as players (section 6). [today; small: Block by tag]
  - Chain Gang: a chain that jumps to 4 more enemies and roots each for 1 s. [today]
  - Hunter's Brand and Chain Brand: as above. [today; small: Target checks, for payouts on branded kills; Chain Brand's root is applied again every second, so it needs DR scope to last]
  - Warrant (passive): near a Warden's Oath (Bulwarked), hits have a 15% chance to root. [today]
- **Weapons and art:** whip (LPC whip, LPC Extended Weapon Animations). Slash animation. New art: a chain-and-hook projectile and a brand glyph. The engine can draw the Cell's ring itself.
- **Splits at 30:**
  - **Bounty Hunter**, one target: longer Manacles, a 450 px Hook, payouts on branded kills, and an execute once Target checks exist.
  - **Chainwright**, areas: a bigger Cell, more jumps, and a chained-anchor turret that roots whatever walks near.
- **Stats:** Finesse / Might.

#### 18. Songweaver (wild)

- **Fantasy:** A wandering musician whose songs change the field: a cradlesong that puts monsters to sleep, an anthem that hardens friends, a dirge that rots enemies where they stand.
- **Role:** Support and field control.
- **Feels unique:** You keep as many songs going as your MP can pay for, so the skill is running the right chorus. You can also leave a song playing on a spot when you move on.
- **Signature:** Songs are toggles whose status carries an aura for allies or for enemies. Each drains MP every second, and several play at once. [today; small: Aura fix, or Cradlesong would put the singer to sleep too]
- **Skills:**
  - Sharp Note (main attack, hold): a homing note that bounces once. Each hit adds a Crescendo stack (+attack, +crit, up to 5), so playing without a break gets louder. [today]
  - Anthem of Steel (song): allies within 200 px get +15% attack and +10 defense. [today]
  - Cradlesong (song): enemies within 160 px sleep for 3 s, and a hit wakes them. It drains MP heavily. [small: Aura fix; DR scope, or each monster is immune after its third sleep]
  - Dirge (song): shadow damage every second to enemies near you. [small: Aura fix]
  - Lingering Song (zone at a picked spot, 2 charges): leaves Anthem or Quickstep Reel playing there for 15 s. [test: a zone that affects allies only]
  - Grand Finale (charged, 70): a ring shockwave, up to +200% with the hold. [today]
- **Weapons and art:** a harp or lute and a war drum. There is no LPC weapon sheet for these, so they need artist art or the owner's own instrument pictures in the inbox (lpc-tavern has a lute and a drum as props, not held weapons). A club or mace can stand in. Spellcast animation. The sleep and curse effects exist. New art: a note projectile.
- **Splits at 30:**
  - **Warbeat**: a war drum in melee. Its main attack is a shockwave around you, and its songs lean to attack and defense.
  - **Siren**: voice and harp at range, with sleep, silence and a healing hymn.
- **Stats:** Spirit / Arcana (Siren) or Spirit / Might (Warbeat).

#### 19. Marionettist (wild)

- **Fantasy:** A stage master with silver strings on every finger who fights through life-size wooden dolls. The dolls walk in front and take the blows, and the strings hook monsters like puppets.
- **Role:** Summoner: a tank by proxy, or a swarm.
- **Feels unique:** Casting a doll at a spot replaces your oldest one, so summoning is how you move the troupe.
- **Signature:** Dolls. They are follower and decoy summons placed at picked spots, made from paper-doll layers in a wooden palette. Past the cap, the oldest goes. [today; test: a paper-doll look on a summon]
- **Skills:**
  - String Lash (main attack, hold): a long thin line that hits 3 in a row. [today]
  - Wooden Knight (follower, cap 2, 60 s): fights with 40% of your stats and 30% of your HP. Its stats are fixed when it is cast, so buff first and cast dolls second. [today]
  - Jester Decoy (at a picked spot): taunts every 1.5 s for 10 s. [today]
  - Reel In: pulls up to 4 enemies in a line to you and roots them for 1.5 s. [today]
  - Strings Attached (toggle): threads cut every enemy within 150 px each second. [small: Aura fix]
  - Curtain Call: every doll bursts at once. [small: Summon kit]
- **Weapons and art:** the whip serves as the string weapon. Dolls use a wooden palette, and the Troupe Master's beasts use LPC animals (boar, wolf, drake). The strings can be an engine-drawn thin line.
- **Splits at 30:**
  - **Dollknight**: one huge guardian doll with 80% of your HP and a taunt pulse. While it lives you take 20% less damage. [small: Summon kit, so the damage cut ends when the doll dies]
  - **Troupe Master**: many small dolls and clockwork beasts, each with its own skill pool. Needs a higher follower cap than the game-wide 2 (caps per job are part of the Summon kit).
- **Stats:** Spirit / Finesse (Dollknight: Spirit / Vigor, since doll HP is a share of yours).

### The Cleric and its paths

#### 20. Cleric (classic; the owner's)

- **Fantasy:** A temple healer who keeps the party standing by fighting beside it. The same prayers mend friends or burn foes, depending on the vow it holds. At 70 its faith turns to the dawn or to the grave.
- **Role:** Healer and support from level 10.
- **Feels unique:** It heals by standing in the fight, with holy ground, auras and pulses around itself, rather than by clicking health bars. One press flips the whole bar between harming and helping.
- **Signature:** Vow of Mercy and Grace. [today for the form; Grace is today a bar every character sees, small: Class bars]
  - **Vow of Mercy** is a stance form with no lock. Every key flips from its harming face to its healing face: Smite to Mending, Judgement to Hallowed Ground, Brand to Anointing. Pressing it again flips back, for free and mid-fight.
  - **Grace** is a bar filled by hits and heals that pays for the big prayers.
- **Skills:**
  - Smite (main attack in Wrath, the default face; hold): a holy mace arc, 2 hits. Undead take more because they are weak to holy. Each enemy hit gives 2 Grace. [today]
  - Mending (main attack in Mercy, hold): a channel. Holding it sends heal pulses to allies within 180 px and pays MP on each pulse: the hold-and-drink rhythm, applied to healing. [test: a channel that heals allies]
  - Mend (3 charges, one back every 4 s): heals the chosen ally for 12% of their max HP and adds a 4 s heal over time. A percent heal suits a tank and a mage alike. [today]
  - Judgement and Hallowed Ground (30 Grace, at a picked spot): in Wrath, a column of light that strikes after 1 s. In Mercy, holy ground that heals allies inside every second and clears one damage-over-time effect per tick. [test: a zone that affects allies only]
  - Battle Prayer (passive, in Wrath): hits have a 25% chance (1 s wait) to send a free healing pulse around you, so a Cleric can still level alone. [test]
  - Purify (2 charges): clears roots, silences and damage over time from an ally. [today]
- **Weapons and art:** a mace or sceptre with a shield (LPC Smash Weapons, LPC Shields), or a staff. Slash and spellcast animations. The heal and shield effects exist. New art: a holy bolt, a light column and a halo.
- **Look option, the Lanternbearer:** a pilgrim with a holy lantern on a hooked staff whose glow heals (a Kindle aura). At 70 the flame blazes into a sun, or is snuffed out and becomes a soul lantern. It needs a new weapon type with artist frames.
- **Splits at 70** (30 deepens it as the Chaplain): Light (the Dawnkeeper) or Dark (the Necromancer).
- **Stats:** Spirit / Vigor. Heals grow with Spirit once heal power exists [small: Heal power]. Until then they grow with skill level and the target's max HP.

#### 21. Dawnkeeper (the Cleric's Light path at 70)

- **Fantasy:** The Cleric who chose the living. It is wreathed in a halo that heals everyone near it, it can hold death off an ally for three seconds, and it can pull a fallen ally back.
- **Role:** The main party healer and protector.
- **Feels unique:** It saves allies at the right moment: shields, reflects and damage cuts that reward reading a boss's wind-up.
- **Signature:** Halo and Ascension. [today; block: Form looks, for wings]
  - **Halo** is a toggle aura that keeps a heal over time on friends within 250 px, so the Dawnkeeper heals by walking to the trouble.
  - **Ascension** is a 15 s form: Mend becomes Radiant Mend (a heal plus a shield), Hallowed Ground becomes a halo that follows you, and Smite becomes Sunlance.
- **Skills:**
  - Sunshield (2 charges): a shield on an ally plus 20% reflect for 3 s. [today]
  - Guardian Light: an ally takes 60% less damage for 3 s. [today]
  - Beacon (turret at a picked spot): a pillar that pulses heals. [test: a summon's skill aimed at allies; a summon acts only while an enemy is in its reach, so it heals only in a fight]
  - Second Dawn: raises a fallen ally at 30% HP. [small: Revive skill]
  - Dawnbreak (120): a 4 s channel that heals allies on each pulse and stuns enemies at the end. [today for the heals; the closing stun needs a second skill, since a channel hits the same side on every pulse]
- **Splits at 120:**
  - **Saint**, the pure healer: Ascension becomes a locked form full of big area heals, plus a mass Second Dawn.
  - **Zealot**, a battle-priest with a glowing sword: Judgement strips 2 buffs from an enemy, and Edict of Silence is a zone that silences casters.
- **Stats:** Spirit / Vigor (Zealot: Spirit / Might).

#### 22. Necromancer (the Cleric's Dark path at 70; the owner's)

- **Fantasy:** The Cleric who chose the dead. It keeps the soul of every kind of monster it has taken, wears one, and raises undead versions of it, from a crowd of cheap shamblers to one greater horror.
- **Role:** Summoner and damage-over-time caster, with party help from the worn soul.
- **Feels unique:** The collection is the class. Every hunting ground is a catalogue of future servants, and changing the worn soul changes both the army and the Necromancer.
- **Signature:** The soul collection and the worn soul. [block: B5.8b, already planned]
  - Souls are kept for good, per character.
  - The worn soul decides what the raise skills summon: the monster's own sprite with an undead tint, and its skills and stats, scaled.
  - The worn soul also gives its own bonus.
  - Souls come from capture at a chance set by monster rank (bosses far harder), very rare drops or crafting. The owner picks which.
- **Skills:**
  - Reap (main attack, hold): a dark scythe arc with a little lifesteal. A kill rolls the capture chance. [B5.8b]
  - Lesser Raise (3 charges, one back every 5 s): 3 short-lived undead of the worn soul, with taunt pulses. Past the cap, the oldest goes. [today for the summons, once the game-wide follower cap (2 by default) is raised; B5.8b for the monster's look]
  - Greater Raise (60 s cooldown; needs a mini-boss or boss soul): one follower that uses the monster's own skill pool for 60 s. [B5.8b]
  - Grave Pact (toggle aura): friends near you become Soulbound, with a little lifesteal and half of the worn soul's bonus. [today for the lifesteal; B5.8b for the soul bonus]
  - Soul Ward: spends Soul Shards on a shield that grows with each shard. Kills give shards. A shard can be an ammo-type item given on a kill and spent as a skill cost, so no new bar is needed. [today; small: Stack spend, to spend them all at once]
  - Boneburst: the oldest thrall explodes. [small: Summon kit]
- **Weapons and art:** scythe, gnarled staff or wand. Slash and spellcast animations. The curse and poison effects exist. The undead tint comes with B5.8b. The LPC necromancer sprite (assets/monster-packs) can serve as a teacher. The lich sheet there is not marked LPC, so check it matches before using it; a greater raise wears the monster's own sheet anyway.
- **Splits at 120:**
  - **Gravecaller**, the horde: more lesser raises, two worn souls, and Hollow Legion, which raises 5 souls from the collection at once.
  - **Soulwearer** becomes the worn soul's undead for 20 s, with its skills on the bar. [block: Form looks]
- **Stats:** Spirit / Arcana. Summons inherit Spirit when they are raised.
- **Asked when B5.8b starts:** how souls are gained, how many can be worn at once, and whether a soul gained again grows stronger.

## 4. Example rosters

The test version builds the first and second job of every picked class, so the roster's size is the size of the test's class work. A split at 30 adds a second job to build; a split at 70 or 120 does not. Any class on the menu can be swapped into any roster, and its engine needs come with it (section 6). Path choices are permanent, as the owner chose (job-change-later: never).

| Roster       | Starting classes at 10 | Jobs in the test | Engine blocks before the test                   |
| ------------ | ---------------------- | ---------------- | ----------------------------------------------- |
| Classic-plus | 5                      | 16               | 1 or 2                                          |
| Bold         | 8                      | 20               | 2 or 3                                          |
| Wild         | 10                     | 26               | 3, plus Form looks (one past the plan's 0 to 3) |

### Classic-plus: five families, with menu classes as paths

This is the closest to the references: five broad starting classes, each splitting at 30 into menu classes.

- Each family's first job (levels 10 to 29) is a sampler: one main attack and four skills borrowed from its paths.
- The menu classes' own 30 splits move to 70.

The families:

- **Sworn** (Might): at 30, Warden, Lancer or Bloodbinder.
- **Adept** (Arcana): at 30, Spellweaver, Skybinder or Chronomancer.
- **Scout** (Finesse): at 30, Galestrider (which picks Skirmisher or Longwatch at 70) or Siegewright.
- **Prowler** (Finesse): at 30, Gloamblade or Duelist.
- **Cleric** (Spirit): the Chaplain at 30, then Dawnkeeper or Necromancer at 70.

Held for later: Mirrordancer, Runesmith, Wildshaper, Chymist, Cardsharp, Gaoler, Herald, Songweaver, Marionettist.

- **Good:** familiar to MapleStory and Ragnarok players, with few first jobs.
- **Costs:** it is the most like the references, and levels 10 to 29 feel generic until the split.

### Bold: eight classes, each its own idea from level 10 (recommended)

The starting classes:

- Warden (Aegis or Sunderer at 30)
- Lancer (Vanguard or Stormlancer at 30)
- Duelist (no split)
- Gloamblade (split at 70)
- Galestrider (Skirmisher or Longwatch at 30)
- Siegewright (Artificer or Sapper at 30)
- Spellweaver (split at 70)
- Cleric (Light or Dark at 70)

What it covers:

- Roles: tank, diver, duelist, assassin, archer, builder, mage and healer.
- Splits at 30, at 70 and none all appear, and so does the owner's Cleric split.

Good swaps:

- Chymist for a second healer, through its Apothecary path.
- Gaoler or Herald for the battlefield layer.

Held for later: Bloodbinder, Skybinder, Mirrordancer, Runesmith and the wild classes.

- **Good:** every pick feels different from level 10, and most of it is content today.
- **Costs:** more first jobs than classic-plus, and no PvP controller unless the Gaoler is swapped in.

### Wild: ten classes the reference games do not have

The starting classes:

- Cardsharp (split at 70)
- Marionettist (Dollknight or Troupe Master at 30)
- Songweaver (Warbeat or Siren at 30)
- Chronomancer (no split)
- Wildshaper (Packleader or Hidebound at 30)
- Gaoler (Bounty Hunter or Chainwright at 30)
- Herald (split at 70)
- Skybinder (Gravitist or Stormcaller at 30; the Gravitist splits again at 120)
- Bloodbinder (Hemomancer or Sanguine Knight at 30)
- Cleric (Light or Dark at 70)

Roles:

- healers: Cleric, Hemomancer
- supports: Songweaver, Herald
- tanks: Hidebound, Dollknight, Sanguine Knight
- control: Gaoler, Skybinder
- damage: Cardsharp, Chronomancer, Stormcaller

Held for later: Warden, Lancer, Duelist, Gloamblade, Galestrider, Siegewright, Spellweaver, Chymist, Mirrordancer, Runesmith.

- **Good:** the least like the references, and the strongest party and PvP play.
- **Costs:**
  - The most content and engine work: one engine block more than the plan leaves room for, which the owner would need to agree to.
  - No plain archer or swordsman.
  - The Wildshaper's beasts need Form looks before they look like beasts.

## 5. Classes together: parties and faction PvP

### Team keywords and resonance [today]

Supports give named statuses:

- Kindled, from the Herald's Rally and the Chymist's Quickening Draught
- Bulwarked, from the Aegis's Oath of the Wall
- Graced, from the Cleric's Anointing
- Stormcharged, from the Stormcaller's Tailwind
- Soulbound, from the Necromancer's Grave Pact

Other classes carry a cheap passive whose trigger only works while they hold one of these:

- The Vanguard's Trample and the Stormcaller's Lightning Rod read Kindled.
- The Gaoler's Warrant reads Bulwarked.
- The Warden's block heal and the Chymist's flask refund read Graced.
- The Dawnkeeper's Twilight Accord reads Soulbound: standing in a Necromancer's Grave Pact, its crits fire a free Eclipse burst. A party with both Cleric paths gets a skill neither has alone.

So the mix of classes in a party changes what each kit does.

### Buff, then build

Summons copy their owner's stats as they appear, buffs included. So Heralds and Clerics buff the Siegewright, Runesmith, Marionettist and Necromancer before they build or raise. Build order becomes a party skill. (Buffs on a summon itself do nothing: statuses change stats on players only.)

### Position chains

- The Gaoler drags, the Skybinder gathers and the Warden's Bastion holds.
- Then the Sapper's Blasting Charge, the Chymist's Volatile Mix and the Spellweaver's Static Hail land on the pile.
- The Lancer and the Gravitist knock enemies into fields.

### A PvP counter web

Every strong tool has an answer:

- **Crowd control** (Gaoler shackles, Skybinder pulls, Songweaver sleep) is answered by Purify, Unbroken and the Apothecary's cleanses.
- **Buffs** (Herald orders, Cleric blessings) are answered by the Zealot's Judgement.
- **Channels and charged shots** (Mending, Exsanguinate, Longdraw, Couched Lance) are answered by knockbacks that cancel casts: Breakthrough, Gust and Bulwark Slam.
- **Dives** (Lancer, Gloamblade, Mirrordancer) are answered by turrets, Caltrops, the Cell and Stasis.
- **A Warden on a point** is answered by Gust, Vortex and Manacles.
- **Summon walls** (Necromancer, Marionettist) are answered by area damage from the Spellweaver and the Bombardier.

### Where each class shines in faction play

- **Battlefields:** Herald banners are objectives. Siegewright engines and Runesmith pillars hold points. The Gaoler picks off healers.
- **Guild sieges:** the Sapper's charges, the Vanguard's Unstoppable, and the Herald's Muster later.
- **Open-world PvP:** the Bloodbinder, Duelist, Mirrordancer and Gloamblade are duelists. The Cardsharp is chaos.
- **Field bosses:** a Warden or Hidebound, a Cleric, and any damage. The Chronomancer's Stasis and the Dawnkeeper's Guardian Light save players from boss strikes.

### Notes

- **Until parties exist** (B7.5, on the test's track B): a skill aimed at the party reaches every friendly player, but a status aura set to the party reaches no one but its holder. So party auras are set to every friendly player until then. In a battlefield, "friendly" means the whole faction team, which may be the right reach for banners anyway.
- **PvP tuning:** per-skill PvP damage and crowd-control modifiers are designed (B8.2) but not built. The status module already scales crowd control in PvP. Its diminishing returns count every crowd control on every target, monsters included (section 6).

## 6. Engine fit

### Signature mechanics

| Mechanic                                                            | Classes                                                                                              | Fit                                                        | Where                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stance toggle with block counters                                   | Warden                                                                                               | Works today                                                | skills (toggle; block trigger gated on the stance), combat (block)                                                                                                                                                                                            |
| Planted shield that taunts                                          | Warden                                                                                               | Works today                                                | summons (decoy), skills (cast at a picked spot)                                                                                                                                                                                                               |
| Momentum stacks from hits                                           | Lancer                                                                                               | Works today                                                | skills (hit trigger on self), status-effects (stacking stats)                                                                                                                                                                                                 |
| Weather stances whose switch is an attack                           | Lancer (Stormlancer)                                                                                 | Works today                                                | skills (transformations, first-frame strike)                                                                                                                                                                                                                  |
| HP costs, lifesteal per skill, MP as a shield                       | Bloodbinder                                                                                          | Works today                                                | skills (HP-percent cost), combat (lifesteal, mana shield)                                                                                                                                                                                                     |
| Rites that swap keys at an HP threshold                             | Bloodbinder                                                                                          | Small addition                                             | Trigger forms (skills). A low-HP trigger fires once as HP falls past its line, so a rite lasts a set time and nothing ends it when HP climbs back                                                                                                             |
| Damage that rises as HP falls                                       | Bloodbinder                                                                                          | Small addition                                             | HP in formulas (combat)                                                                                                                                                                                                                                       |
| Rune stones, pillars, dolls and engines at picked spots             | Runesmith, Marionettist, Siegewright                                                                 | Works today; the caps are for the whole game               | summons (turrets, followers, decoys), skills (cast at a picked spot). The caps are game-wide settings: 5 summons per owner, of which 3 turrets, 2 followers and 1 decoy by default. Caps per job are part of the Summon kit                                   |
| Enemy auras around the player                                       | Runesmith, Songweaver, Marionettist, Chymist, Herald                                                 | Small addition                                             | Aura fix (status-effects)                                                                                                                                                                                                                                     |
| Crowd control repeated by zones and auras                           | Runesmith, Siegewright, Skybinder, Spellweaver, Gaoler, Songweaver                                   | Works today, but diminishing returns cut it short          | status-effects counts every root, stun, sleep, silence and taunt status on every target, monsters too, and an aura counts each time it applies again. The second lasts half as long, the third a quarter, then the target is immune until 15 s pass. DR scope |
| A class's own bar (Ore, Wildness, Grace, Tempo, Static)             | several                                                                                              | Works partly today                                         | today: a shared bar that starts full; Class bars (characters, skills, client)                                                                                                                                                                                 |
| Beast forms                                                         | Wildshaper                                                                                           | Works today for the keys; new block for the look           | skills (locked forms); Form looks                                                                                                                                                                                                                             |
| Phrases from chained short forms                                    | Duelist                                                                                              | Works today, test first                                    | skills (a new form ends the old one)                                                                                                                                                                                                                          |
| Finishers that awaken with use                                      | Duelist                                                                                              | Small addition                                             | Use counters (skills)                                                                                                                                                                                                                                         |
| Dodge counters and Flow                                             | Mirrordancer                                                                                         | Works today                                                | skills (two dodge-trigger passives)                                                                                                                                                                                                                           |
| Reflections that wear your look                                     | Mirrordancer                                                                                         | Small block                                                | Summon kit (summons, paperdoll, client)                                                                                                                                                                                                                       |
| A stealth form that ends on the first hit                           | Gloamblade                                                                                           | Works today, test first                                    | skills (a form ends when its status goes), status-effects (ends on hitting)                                                                                                                                                                                   |
| Night, lamplight and weather bonuses                                | Gloamblade, Stormcaller, Cleric paths                                                                | Small block, plus B8.6                                     | Ambient statuses (core-world, status-effects); the time of day and the weather need B8.6's world clock and weather tables                                                                                                                                     |
| Back-stabs, executes, bonus on rooted targets                       | Gloamblade, Gaoler, Spellweaver                                                                      | Small block                                                | Target checks (skills, combat)                                                                                                                                                                                                                                |
| Walking while drawing                                               | Galestrider                                                                                          | Works today                                                | skills (charged, walk allowed)                                                                                                                                                                                                                                |
| A different shot by hold time; a pierce or knockback at full charge | Galestrider (Longwatch), Lancer, Chymist                                                             | Small addition                                             | Charge stages (skills). Today a longer hold only adds damage                                                                                                                                                                                                  |
| Blueprint build menu                                                | Siegewright                                                                                          | Works today                                                | skills (form), summons                                                                                                                                                                                                                                        |
| Engine Parts, flasks and Soul Shards as costs                       | Siegewright, Chymist, Necromancer                                                                    | Works today, test first                                    | inventory (the ammo cost takes any ammo type the game turns on)                                                                                                                                                                                               |
| Exploding keg, Curtain Call, Boneburst                              | Sapper, Marionettist, Necromancer                                                                    | Small block                                                | Summon kit (summons)                                                                                                                                                                                                                                          |
| Lobbed flasks and stacking toxins                                   | Chymist                                                                                              | Works today                                                | skills (zones with a warning), status-effects (stacking rules). A tick is a fixed number per stack, set on the status row, so toxins grow with level only by more stacks or time (Tick power)                                                                 |
| Heal zones and heal channels for allies                             | Cleric, Chymist, Runesmith, Songweaver, Herald                                                       | Works today, test first                                    | skills (zones and channels for allies only)                                                                                                                                                                                                                   |
| One cast that helps allies and hurts enemies                        | Chronomancer (Stasis), Dawnkeeper (Dawnbreak), Herald (Ember banner), Stormcaller (Eye of the Storm) | Two skills today                                           | skills: a skill has one target filter, and its effects are the same for everyone it hits                                                                                                                                                                      |
| Wager rolls and the natural twenty                                  | Cardsharp                                                                                            | Works today                                                | skills (triggers with a chance), combat (rand in weapon formulas)                                                                                                                                                                                             |
| Coin Toss; an echo of one spell only                                | Cardsharp, Chronomancer                                                                              | Small addition                                             | Skill procs (sdk, combat, skills)                                                                                                                                                                                                                             |
| Threads and fusions                                                 | Spellweaver                                                                                          | Works today, test first                                    | skills (forms)                                                                                                                                                                                                                                                |
| Spending all of a stack (Tapestry, Soul Ward)                       | Spellweaver, Necromancer                                                                             | Small addition                                             | Stack spend (skills, status-effects)                                                                                                                                                                                                                          |
| Vortex and Gust                                                     | Skybinder                                                                                            | Works today                                                | combat (pull, knockback)                                                                                                                                                                                                                                      |
| Echo and future blasts                                              | Chronomancer                                                                                         | Works today, with one set echo skill                       | skills (hit trigger, zone delay). A trigger always casts the same skill, so repeating the spell that hit needs Skill procs                                                                                                                                    |
| Teleport to your own anchor, or beside an ally                      | Chronomancer, Warden (Aegis)                                                                         | Small addition                                             | Anchor aim (skills)                                                                                                                                                                                                                                           |
| Banners and keys that change with the ground                        | Herald                                                                                               | Works today; small block for the banner's aura             | skills (zones, triggers gated on the ground status); Summon kit                                                                                                                                                                                               |
| Formations                                                          | Herald                                                                                               | Works today                                                | skills (forms)                                                                                                                                                                                                                                                |
| Shackles and the Cell                                               | Gaoler                                                                                               | Works today                                                | status-effects (blocked actions), skills (ring zone)                                                                                                                                                                                                          |
| A disarm that is not a silence                                      | Gaoler                                                                                               | Small addition                                             | Block by tag (status-effects, skills). Today blocking cast stops every skill, the main attack too, and blocking attack stops only the basic attack                                                                                                            |
| Brands: auras held by monsters                                      | Gaoler                                                                                               | Works today, test first                                    | status-effects (auras take the relation from the holder's side)                                                                                                                                                                                               |
| Songs as toggles                                                    | Songweaver                                                                                           | Works today for ally songs; small addition for enemy songs | skills (toggles), status-effects (auras); Aura fix                                                                                                                                                                                                            |
| Vow of Mercy                                                        | Cleric                                                                                               | Works today                                                | skills (a form with no lock)                                                                                                                                                                                                                                  |
| Heals that grow with Spirit                                         | Cleric, Dawnkeeper, Apothecary                                                                       | Small addition                                             | Heal power (combat)                                                                                                                                                                                                                                           |
| Halo and Ascension                                                  | Dawnkeeper                                                                                           | Works today; new block for the wings                       | status-effects (auras), skills (forms); Form looks                                                                                                                                                                                                            |
| Raising a fallen ally                                               | Dawnkeeper                                                                                           | Small block                                                | Revive skill (targeting and its client side, combat, skills; the revive effect itself exists in characters)                                                                                                                                                   |
| Souls, the worn soul, lesser and greater raises                     | Necromancer                                                                                          | New block, already planned                                 | B5.8b                                                                                                                                                                                                                                                         |
| Lich and Soulwearer looks                                           | Necromancer                                                                                          | New block                                                  | Form looks                                                                                                                                                                                                                                                    |

### The additions, defined

Small additions (about a day, in one or two modules):

- **Aura fix:** an aura aimed at enemies skips its holder.
  - Today `auras()` in modules/status-effects/src/statuses.ts always gives the holder its own aura status, so a sleep song would put the singer to sleep and a rot aura would rot the Necromancer.
  - One line plus a test.
  - Needed by: Songweaver, Runesmith (Anvil Aura), Marionettist (Strings Attached), Chymist (Miasma), Herald (Banner of Wrath, Dread Herald), Necromancer.
- **Trigger forms:** a trigger's free skill may start a form.
  - Today `strike()` in modules/skills/src/casting.ts never starts a form on a triggered cast.
  - The form then lasts its set time.
  - Needed by: the Bloodbinder's rites, and any "the bar changes at low HP".
- **Charge stages:** a charged skill casts a different skill depending on hold time (the skills module's charge content and casting).
  - Today a longer hold only adds damage (`charge.bonus_percent`); range, pierce and knockback stay the same.
  - Needed by: Longwatch, the Lancer's Impale, the Chymist's Volatile Mix.
- **HP in formulas:** the attacker's HP percent as a variable in weapon formulas (`damageEnv` in modules/combat/src/combat.ts).
  - Needed by: Bloodbinder.
- **Heal power:** heals, shields and heal ticks grow with a caster stat mapped to Spirit (the heal and shield handlers in modules/combat/src/index.ts, plus a combat setting).
  - Needed by: Cleric, Dawnkeeper, Apothecary, Siren, Hemomancer.
- **Tick power:** damage and heal ticks grow with a caster stat or the skill level.
  - Today a status ticks a fixed `tick_damage` or `tick_heal` per stack, set on its row (modules/status-effects/src/content.ts); a skill can only add stacks or time.
  - Needed by: the bleeds, burns and toxins of the Bloodbinder, Chymist, Gloamblade and Wildshaper, and the Songweaver's Dirge.
- **DR scope:** diminishing returns can be limited to PvP, or a status row can opt out.
  - Today `ccDuration()` in modules/status-effects/src/statuses.ts counts every crowd control on every target within 15 s (100%, 50%, 25%, then immune), and an aura that applies its status again every second counts each time.
  - Content can mark such a status as a debuff instead of crowd control to skip the count, but then it also skips status resist and PvP scaling.
  - Needed by: zones and auras that root, sleep or taunt over and over (Quicksand, Anvil Aura, Snare Stake, Static Hail, the Cell, Chain Brand, Cradlesong).
- **Block by tag:** a status can block skills that carry a tag (weapon skills for a disarm, spells for a silence) instead of every cast.
  - Today a status blocks move, cast, attack or items; cast stops every skill, the main attack too, and attack stops only the basic attack (status-effects content, the cast check in skills).
  - Needed by: the Gaoler's Manacles.
- **Skill procs:** a trigger limited to one skill, and a chance on a single effect entry (effect entries in packages/sdk/src/registries.ts, skill triggers).
  - It touches three places: the hit event must name the skill that made it (packages/sdk/src/standard-events.ts), combat must fill it in, and skills' triggers read it.
  - Needed by: the Cardsharp's Coin Toss, the Chronomancer's echoes of one spell.
- **Stack spend:** a skill uses up a status's stacks for damage or a shield per stack (design 9.4 counter stacks; skills and status-effects).
  - Needed by: the Spellweaver's Tapestry, the Necromancer's Soul Ward.
- **Use counters:** a lifetime count per skill, with a condition on it (skills).
  - Needed by: the Duelist's Repertoire.
- **Anchor aim:** a teleport that aims at your own summon or beside an ally (skill movement).
  - Today a teleport goes to a picked spot, along the facing, or behind an enemy.
  - Needed by: the Chronomancer's Unwind, the Aegis's Interpose.

Small blocks (a few days, across modules):

- **Class bars:** resource rows that belong to a class. The parts:
  - a row names the jobs that use it, and only they see the bar
  - it can start empty and drain out of combat
  - it can skip the refill at level-up
  - a condition can read its level
  - a skill can spend all of it
  - Where: modules/characters/src/stat-content.ts and stats.ts, skill costs, packages/client-web/src/game/hud.ts.
  - Needed by: Cleric (Grace), Wildshaper (Wildness), Runesmith (Ore), Stormcaller (Static), Duelist (Tempo).
  - Without it: a shared bar that every character sees and that starts full, or an ammo-type item as the cost.
- **Summon kit:** what summons cannot do yet. The parts:
  - a summon can keep a status, and its aura, all its life (banners); today a summon only acts while an enemy is in its reach
  - an on-death effect list and a detonate effect (kegs, Curtain Call, Boneburst, the Dollknight's damage cut)
  - a tint
  - a copy of the owner's paper-doll look (reflections)
  - caps per job (today the caps are game-wide settings)
  - Where: modules/summons/src/content.ts, index.ts and summons.ts, plus paperdoll and the client for the tint and the owner's look.
  - Needed by: Herald, Sapper, Marionettist, Mirrordancer, Necromancer (with B5.8b).
- **Revive skill:** a skill can target a fallen ally and run the existing revive effect (target selection, on the server and in the client, and combat's search for targets, must accept the dead).
  - Needed by: Dawnkeeper.
- **Target checks:** the designed condition on the other side of a hit (design 9.4): the target has a status, is below an HP percent, or is hit from behind (the skills trigger schema, combat hit data).
  - There is no HP-percent condition yet, and "from behind" needs the target's facing.
  - Needed by: Gloamblade back-stabs, Gaoler payouts and executes, Spellweaver's Shatter, Stormcaller's chains on soaked targets.
- **Ambient statuses:** maps, regions, weather and the time of day keep a hidden status on the players there (Night, Rain, Lit, Graveyard), which triggers and stats can read (core-world map and region settings, status-effects; the time of day and the weather need the world clock and weather tables in B8.6).
  - Needed by: Gloamblade, Stormcaller, the Cleric's paths, Necromancer.

New blocks:

- **Form looks:** a form or status changes the look. It either adds a paper-doll layer (wings, horns) or swaps to a monster sheet with its animations (paperdoll look sources, the status look, the client).
  - The feathered wings, horns and the wolf, minotaur and lizard heads are already in the imported LPC paper-doll set.
  - Needed by: Wildshaper, the Dawnkeeper's wings, Soulwearer.
- **B5.8b souls (already planned):** capture, the collection, the worn soul and its bonus, and summons built from a monster.
  - Needed by: the Necromancer at 70.
- **Monster debuffs (optional):** statuses that change monster stats (slows, defense breaks), and a damage-taken stat that can go negative (`modify()` in statuses.ts, combat's monster stats, mob speed).
  - No class here needs it. It would open slows, armour breaks and weak-point marks to every class.
  - Today statuses change stats on players only, so a buff on a summon does nothing either.

### Checks that need tests, not new code

These go in the tests of the first block:

- chained forms (Duelist, Spellweaver)
- a form that ends when its stealth breaks (Gloamblade)
- zones and channels that affect allies only (Cleric, Chymist, Runesmith, Songweaver, Herald)
- an ammo-type item used as a skill cost (Siegewright, Necromancer)
- brand auras held by monsters (Gaoler)
- paper-doll looks on summons (Marionettist, Mirrordancer)
- a summon's skill aimed at allies (the Dawnkeeper's Beacon), knowing a summon acts only with an enemy in reach
- a toggle that drains HP (Bloodbinder)
- a triggered effect that damages its own holder (Cardsharp)

### Build order

The plan leaves room for 0 to 3 blocks of class engine gaps before the opening's content. Grouped that way:

1. **Class kit** (skills, status-effects, combat; small): Aura fix, Trigger forms, Charge stages, HP in formulas, DR scope, Block by tag, and the checks above.
2. **Class bars** (characters, skills, client; small).
3. **Summon kit** (summons, paperdoll, client; small).

After the test, before the 70 jobs:

4. **Healer kit:** Heal power, Tick power and Revive skill.
5. **B5.8b souls.**

Later:

6. **Skill logic:** Target checks, Skill procs, Stack spend, Use counters, Anchor aim.
7. **Ambient statuses**, with B8.6.
8. **Form looks.**
9. **Monster debuffs**, if wanted.

What each roster needs before the test:

- **Classic-plus:**
  - Class kit: the Aura fix as a bug fix, Trigger forms for the Bloodbinder, DR scope if the Skybinder's, Siegewright's and Spellweaver's repeating roots should keep working on monsters, and the checks for the Duelist, Spellweaver, Gloamblade and Cleric.
  - Class bars is optional: the Cleric works on MP until Grace exists.
- **Bold:**
  - Class kit: Charge stages for the Longwatch at 30, DR scope for the Snare Stake, Caltrops and Static Hail, and the checks for the Duelist, Spellweaver, Gloamblade, the Cleric's ally zones and channel, and the Siegewright's Engine Parts.
  - Class bars: the Cleric's Grace, the Duelist's Tempo.
  - Summon kit: the Sapper's Powder Keg. Or the keg ships as a plain decoy and this block waits.
  - Later: Skill logic (Gloamblade back-stabs, Spellweaver's Shatter) and Ambient statuses (the Gloamblade at night).
- **Wild:**
  - Class kit: the Aura fix is required (Songweaver, Marionettist, Herald), plus Trigger forms and HP in formulas for the Bloodbinder, DR scope (Cradlesong, the Cell, Chain Brand) and Block by tag (Manacles).
  - Class bars: Wildness, Grace, Static.
  - Summon kit: Herald banners, Curtain Call.
  - Form looks, if the Wildshaper's beasts should look like beasts in the test. Otherwise they show a tint and a looping effect. With Form looks this roster needs four blocks, one more than the plan's room.
  - Later: Skill procs (Coin Toss), Ambient statuses (Stormcaller weather), Skill logic (Gaoler payouts).
- **Every roster:** the Healer kit and B5.8b before the 70 jobs.

### Art

Every class needs new LPC effect art beyond today's 13 effect keys (hit, crit, block, explosion, heal, bolt, slime-ball, poison, burn, stun, sleep, curse, shield). New effect keys are added with their art in packages/shared/src/art/effect-names.ts.

Weapons: the paper-doll set imported today has the dagger, longsword, mace, simple staff, spear, waraxe and a bow, kite and round shields, and wings. The other LPC weapons named in the class entries (whip, crossbow, wand, scythe, halberd, trident, rapier, saber, warhammer and the like) are in the same Universal LPC generator and come in through tools/lpc (starter.json). Cards, instruments, the lantern and the satchel have no LPC sheet and need artist frames. Each class entry lists its art.

Other art the entries name: the eagle is in lpc-birds; the wolf, werewolf, bull and necromancer sheets are in assets/monster-packs; the animated clock is in lpc-submissions-merged; the fire and ice sheets are in the magic folder of lpc-farming-tilesets-magic-animations-and-ui-elements. There is no LPC flag pack, so banners use the credited LPC-derived banner in the gremio-del-cazador pack or the owner's own pictures.

## 7. Questions for the owner

1. **Which stat system: A (four), B (five) or C (six with Fortune)?** Recommended: B, five role stats (Might, Finesse, Arcana, Spirit, Vigor). Healers and tanks get their own stat, the window stays short on a phone, and gear requirements still sort classes apart.
2. **Which roster: classic-plus (16 jobs in the test), bold (20) or wild (26), or your own mix from the menu?** Recommended: bold, swapping in any menu class you love. Each swap brings its own engine needs, listed in section 6.
3. **Should classes such as the Cleric (Grace) and the Wildshaper (Wildness) get their own bar, which starts empty and only that class sees?** It is one small engine block. Recommended: yes. Without it, every character sees every bar and the bars start full.
4. **Should heals and shields grow with the caster's Spirit, or stay a percent of the target's max HP that grows with skill level?** The percent version works today. Recommended: both, with percent heals for the test and a Spirit bonus (Heal power) added before the 70 jobs.
5. **The designers avoided slows, armour breaks, marks and executes, because statuses cannot change monster stats and no skill can check the target's state. Should we add them later?** That needs a new block plus Target checks. Recommended: yes, after the test, because it opens a whole family of skills to every class.
6. **Should forms change the character's look (the Wildshaper's beasts, the lich, the Dawnkeeper's wings)?** That is a new block. Recommended: after the test, so forms show a tint and a looping effect in the test. If the Wildshaper is in the picked roster, build Form looks first. These are short forms, not creation looks, but you chose human looks at creation (playable-looks-at-creation), so please confirm that beast and undead forms are fine.
7. **Should repeated crowd control keep working on monsters?** Today every root, stun, sleep and taunt status counts toward one diminishing-returns chain on every target, monsters too. So a zone that roots each second roots three times, and the monster is then immune for 15 s. Recommended: keep diminishing returns for PvP only, or let a status opt out (DR scope, a small addition in the first block).

## Where each designer idea went

The five design passes, merged:

- **Warden:** Ironclad (archetypes) and Warden (parties and PvP).
- **Lancer:** Lancer (archetypes), Tempest Lancer (mechanics) as the Stormlancer, and Vanguard (parties and PvP).
- **Bloodbinder:** Bloodweaver (archetypes), Bloodbinder (mechanics, wild) and Bloodsworn (skill dynamics).
- **Runesmith:** Runesmith (wild) and Delver (mechanics).
- **Wildshaper:** mechanics.
- **Duelist:** Duelist (skill dynamics) and Virtuoso (mechanics).
- **Mirrordancer:** Mirage (archetypes) and Mirrordancer (wild).
- **Gloamblade:** skill dynamics.
- **Galestrider:** Galestrider (archetypes) and Longwatch (skill dynamics).
- **Siegewright:** Siegewright (archetypes), Sapper (parties and PvP) and Trapwright (mechanics).
- **Chymist:** Alembist (archetypes), Chymist (parties and PvP) and Flaskwright (wild).
- **Cardsharp:** Cardsharp (wild) and Fatespinner (mechanics).
- **Spellweaver:** Spellweaver (skill dynamics) and Attuner (archetypes), which became the Purist path.
- **Skybinder:** Skybinder (wild), Stormherd (parties and PvP) and Tempest (skill dynamics).
- **Chronomancer:** Chronomancer (wild) and Horologist (skill dynamics).
- **Herald:** Herald (parties and PvP) and Banneret (skill dynamics).
- **Gaoler:** Gaoler (parties and PvP) and Quarrymaster (mechanics), which gave it the brands.
- **Songweaver:** wild.
- **Marionettist:** wild.
- **Cleric, Dawnkeeper and Necromancer:** all five passes. The Lanternbearer (wild) is kept as a look option. The Lightbearer (parties and PvP) and the Dawnkeepers of the other passes became the Dawnkeeper.

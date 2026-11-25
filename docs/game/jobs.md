# Jobs of the game

Status: draft for the owner (6 November). File: docs/game/jobs.md.

**Note.** Built on the lighter model from the class menu and the earlier pass's designs. The [today] tags come from that pass and are checked against the engine (modules/skills, modules/combat) before the jobs are built.

---

> **Owner, 6 November:** "I dont think every class needs a bar. I think only when it makes sense
> for that specific class." Proposed: a bar only where the bar is the job's idea: Windcut (Flow),
> Glintwright (Glint pips), Whirlchain (Spin), Tidewright (Tide), Twinflick (Tints) and
> Hearthkeeper (Glow). The others carry the same mechanic without a bar: stacks shown as a buff
> icon with a number (Edge, Momentum, Sheaves, Rebounds, Measure, Line, Motes, Stride), what is on
> the ground (Stones, Fissures, Pressure zones), a stance (Set, Heft) or a charge you hold
> (Wind-up). The owner agreed ("Yeah thats sick", 6 November); the full numbers apply it.

## 1. The idea and the tree

1. Jobs are built on **weapons**, not on old class roles.
2. Five **bases** at level 10: Blade, Heavy, Reach, Ranged, Arcane.
3. Each base splits into **2 or 3 branches at 30**. Similar weapons stay together.
4. Each branch splits into **2 or 3 specializations at 70**. Customizing comes late.
5. Every job has **8 or more skills**, most max 10 to 20. SP is about 3 a level, so a band maxes 4 or 5 skills and at least 4 stay unmaxed.

### The tree

| Base (10)                                            | Branch (30)                       | Specializations (70)                                                                         | Role                        |
| ---------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------- |
| **Blade** Whetborn: swords, daggers, war axe         | Windcut: fast cuts                | Zephyr Edge (katana), Ringblade (scimitar, saber), Quietedge (dagger)                        | mobile damage               |
|                                                      | Hewer: heavy swings               | Fellwright (axe), Answerblade (longsword, arming sword), Tidebreaker (long and arming sword) | front damage, stagger       |
|                                                      | Glintwright: stored light         | Lancet (rapier), Lumenblade (glowsword)                                                      | burst                       |
| **Heavy** Tollbearer: mace, flail, club              | Cairnbound: stones from blows     | Lodestone, Landslide, Monolith                                                               | front line                  |
|                                                      | Whirlchain: spinning flail        | Eyewall, Reeler, Lone Bell                                                                   | crowd control, area         |
|                                                      | Faultbreaker: cracked ground      | Epicenter, Bonebreaker, Seamwalker                                                           | burst, stun                 |
| **Reach** Longhand: spears, trident, halberd, scythe | Vaultrunner: spear, long spear    | Updraft, Pathcutter, Stilltip                                                                | diver, party mover          |
|                                                      | Tidewright: trident, dragon spear | Deepwater, Wyrmfire, Slackwater                                                              | control, line damage, wards |
|                                                      | Sheafbearer: halberd, scythe      | Lean Season, Windrow                                                                         | wave clear, self-sustain    |
| **Ranged** Tracer: bow, crossbow, slingshot          | Streak: moving shooter            | Cascade, Slipstream, Pinion                                                                  | damage over time            |
|                                                      | Anchor: planted shooter           | Pegline, Longlance, Shatterline                                                              | boss damage, armour break   |
|                                                      | Ricochet: slingshot               | Carom, Prank, Windfall                                                                       | crowd damage, light help    |
| **Arcane** Sparkbound: staff, wand, crystal, cane    | Skyloom: staves                   | Thunderhead, Rimefall, Dustdevil                                                             | area control                |
|                                                      | Twinflick: wands                  | Reprise, Tallymark, Spectrum                                                                 | single-target burst         |
|                                                      | Hearthkeeper: crystal, cane       | Brightwell, Ironglow, Dawnmark                                                               | heal, shield, buff          |

All four roles are covered: damage, protection, healing and support, control.

### Rules used everywhere

- **SP:** 3 a level. Base band 10 to 29 = **60 SP**. Branch band 30 to 69 = **120 SP**. Specialization band 70 to 119 = **150 SP** (levels run to 200 with the next advancement at 120, docs/game/brief.md; the specializations get more skills when their full numbers are written, so at least 4 stay unmaxed).
- **Skill count:** base and branch lists have 9 or 10 skills. A specialization adds 5 or 6 skills of its own on top of its branch list, so a player sees 15 or more. Spec skills max 20; the star (★) skills max 30.
- **Unmaxed rule:** with 9 skills, no more than 5 can be maxed. With 10 skills, no more than 6 can be maxed. Branch lists keep most maxes at 20 or more so this holds. Real builds max 4 or 5.
- **Keys:** the held main attack is key 1. Any 4 other skills fill keys 2 to 5. At most 5 active keys on a phone.
- **Main attack:** held, no cooldown, costs MP, repeats while held. Other skills use charges and short shared waits, not spam.
- **Weapon animations** (from the weapons table). Every skill plays one the weapon really has.
  - Dagger, longsword, mace: slash and thrust. Big versions of mace and war axe: big slash.
  - War axe: slash. Flail: big slash. Club: reverse slash (not played yet).
  - Arming sword, katana, saber, scimitar, rapier, glowsword: big slash only.
  - Spear: thrust. Long spear, dragon spear, trident: big thrust. Halberd: big thrust and big slash. Scythe: big slash.
  - Staves: simple staff has spellcast and thrust; other staves big thrust. Crystal: big thrust. Wand: slash. Cane: thrust.
  - Bow, recurve, great bow, slingshot: shoot. Crossbow: thrust (its fire).
- **Held pose:** where a skill says "held pose" (guards, stances, buffs), it plays the weapon's own thrust, or its big slash if it has no thrust. The B5.11 animation fallback covers this.
- **Tags:** [today] works now. [B5.11] class kit: forms, charge stages, weapon-animation fallback. [B5.12] class bars. [B5.13] healer kit: heals, shields, revive, heal ticks. [after the test] waits for play data. [new: what] needs new engine work.

---

# 2. BLADE: the Whetborn

## 2.1 Base job at 10: WHETBORN (10 to 29)

**Fantasy.** You live by the edge. Every hit hones the steel and every skill spends the sharpness.
**Weapons:** all swords, daggers, war axe. **Stats:** Might or Finesse (the weapon decides), Vigor second.
**Core mechanic: Edge.** Hits fill Edge (0 to 100). At 50 or more, your next skill is Honed: +25% damage, +15 crit rate, and it uses the bonus up.
**Bar: Edge** [B5.12]. Starts empty, drains 5 s after combat ends.

**Main attack, Whetstroke** (held, MP 4 to 6):

- Swords: two quick cuts in a 90 degree arc. Big slash (longsword: slash).
- Dagger: slash, then thrust, alternating. Fastest, short reach.
- War axe: one slow chop that hits 2 and staggers. Slash.

| Skill         | What it does                                          | Animation                                  | Max | Tag                                    |
| ------------- | ----------------------------------------------------- | ------------------------------------------ | --- | -------------------------------------- |
| Whetstroke    | Main attack, adds Edge per hit                        | per weapon                                 | 20  | [today]                                |
| Fleetstep Cut | Dash forward and cut, 2 charges                       | big slash (dagger: thrust)                 | 15  | [today]                                |
| Rend          | Strong cut, spends 30 Edge, adds a bleed              | big slash (axe: slash)                     | 15  | [today]; bleed [new: damage over time] |
| Sweep Arc     | Circle cut, up to 5 enemies                           | big slash (axe, dagger: slash)             | 15  | [today]                                |
| Counterwhet   | 1 s guard; a block fires a free cut and gives 10 Edge | held pose, big slash on the counter        | 10  | [today]                                |
| Pinpoint Cut  | One target, ignores some defence                      | thrust (dagger, longsword), else big slash | 15  | [today]                                |
| Honing Pause  | 1 s still stance: gain 40 Edge, cut knockback         | held pose                                  | 10  | [today]                                |
| Keen Eye      | Passive: accuracy, crit rate, mastery                 | none                                       | 20  | [today]                                |
| Edge Memory   | Passive: keep 10 Edge after combat, +1 Edge per kill  | none                                       | 10  | [B5.12]                                |

**SP 60 against 130 levels on offer.** Five cheapest skills (10, 10, 10, 15, 15) cost 60, so at most 5 can be maxed and 4 stay unmaxed.
**Builds (60 SP each):**

- _Duellist:_ Whetstroke 10, Keen Eye 15, Pinpoint Cut 15, Fleetstep 15, Honing Pause 5.
- _Chopper:_ Whetstroke 10, Sweep Arc 15, Rend 15, Edge Memory 10, Fleetstep 10.
- _Stander:_ Counterwhet 10, Honing Pause 10, Edge Memory 10, Keen Eye 10, Whetstroke 10, Rend 10.

## 2.2 Branch WINDCUT (30 to 69): never swing the same way twice

**Pitch.** Change moves and the blade speeds up.
**Weapons:** katana, scimitar, saber, dagger. **Stats:** Finesse and Might (dagger: Finesse and Arcana).
**Core mechanic: Flow.** A skill different from your last one gives +10 Flow. Repeating gives none. At 50 Flow you attack 15% faster. At 100 you can use Final Gust.
**Bar: Flow** [B5.12]. Drains 15 a second after 4 s out of combat.
**Phone bar:** Sweepcut, Crosswind, Gust Step, Wind Ring, Reed Parry (swap in Lull or Final Gust as needed).

| Skill       | What it does                                    | Animation                         | Max | Tag                     |
| ----------- | ----------------------------------------------- | --------------------------------- | --- | ----------------------- |
| Sweepcut    | Main attack, builds Flow after a skill          | big slash (dagger: slash, thrust) | 30  | [today]                 |
| Crosswind   | Two cuts in opposite directions, 4 enemies      | big slash                         | 20  | [today]                 |
| Gust Step   | Dash through a target and cut, 2 charges        | big slash (dagger: thrust)        | 20  | [today]                 |
| Wind Ring   | Spends 50 Flow: ring of cuts around you         | big slash                         | 30  | [B5.12]                 |
| Reed Parry  | 1 s guard, blink on block                       | held pose                         | 20  | [today]                 |
| Lull        | Next skill costs no MP and ignores shared waits | held pose                         | 15  | [new: free-cast status] |
| Flow Steps  | Passive: dodges give Flow, move speed           | none                              | 20  | [B5.12]                 |
| Fine Edge   | Passive: mastery and crit with fast blades      | none                              | 20  | [today]                 |
| Final Gust  | Spends 100 Flow: long line cut                  | big slash (dagger: thrust)        | 20  | [B5.12]                 |
| Tempo Sense | Passive: Flow drains slower                     | none                              | 20  | [B5.12]                 |

**SP 120 against 215 levels.**
**Builds (120 SP):**

- _Reed Dancer_ (katana, bosses): Sweepcut 30, Crosswind 20, Gust Step 20, Fine Edge 20, Final Gust 20, Tempo Sense 10.
- _Gale_ (scimitar, packs): Wind Ring 30, Sweepcut 20, Crosswind 20, Flow Steps 20, Tempo Sense 20, Final Gust 10.
- _Shade_ (dagger, PvP): Sweepcut 25, Gust Step 20, Reed Parry 20, Lull 15, Fine Edge 20, Flow Steps 20.

**Role:** mobile damage, good against groups.
**Art:** katana, scimitar, saber big slash sheets (check they are imported); effects `wind-arc`, `gale-ring`.

### Specializations at 70 (Windcut)

**ZEPHYR EDGE** (katana, single target). Pitch: a fourth beat that makes every combo longer. Mechanic: Flow builds a hidden fourth beat on Sweepcut.

- Four Winds: four-hit chain on one key, each hit changes direction. Big slash. [B5.11 chained form]
- Open Reed: draw cut with a huge first hit. Big slash. [today]
- Still Pond: stance; one perfect dodge resets all waits. Held pose. [new: dodge reset]
- Wind Mastery ★: passive, more Flow per skill change. [B5.12]
- Reed Echo: after Final Gust, your next cut repeats once. [today]
- Builds: _Four-Beat_ (Four Winds, Open Reed, Wind Mastery); _Dodge Dancer_ (Still Pond, Reed Echo, Open Reed).

**RINGBLADE** (scimitar, saber, groups). Pitch: curved blades that hold packs in a spinning ring. Mechanic: Wind Ring lingers 3 s and follows you while Flow is over 30.

- Whirl Ring: lingering ring of cuts. Big slash. [new: lingering follow zone]
- Pull Current: sweep that drags enemies a short way in. Big slash. [new: pull]
- Gale Crest: wave of wind along the ground. Big slash. [today]
- Spin Guard: guard that turns into a spin on block. Held pose. [today]
- Storm Mastery ★: passive, Wind Ring costs less Flow. [B5.12]
- Builds: _Eye of the Storm_ (Whirl Ring, Storm Mastery, Spin Guard); _Herder_ (Pull Current, Gale Crest, Whirl Ring).

**QUIETEDGE** (dagger, ambush). Pitch: short blades, a brief fade, many small cuts. Mechanic: Hush costs Edge; the next three skills are ambushes (extra damage, the first hit ends the fade).

- Hush: spend 30 Edge, 3 s unseen, ends on hit. Thrust. [new: stealth]
- Ambush Cut: cut from behind. Thrust. [today]
- Needle Rain: many fast cuts in a cone. Slash. [today]
- Quiet Mark: target takes more from your next ambush. Thrust. [after the test]
- Knife Mastery ★: passive, crit and ambush damage. [today]
- Builds: _Needle Storm_ (Needle Rain, Knife Mastery, Ambush Cut); _Hunter_ (Hush, Quiet Mark, Ambush Cut).

## 2.3 Branch HEWER (30 to 69): wind up, then bring it down

**Pitch.** Slow, heavy swings that stagger. No shield and no taunt: you hit hard and stay on your feet by stubbornness.
**Weapons:** war axe, longsword, arming sword. **Stats:** Might, Vigor.
**Core mechanic: Wind-up.** Hold a skill key up to 1.5 s: longer hold, harder hit, more stagger. Hits dealt and taken fill the bar. At 40 pick a grip (free to swap): Axe grip (wider cleave, more stagger) or Long grip (more reach).
**Bar: Wind-up** [B5.12]. Starts empty, drains 5 s after combat.

| Skill          | What it does                                     | Animation                       | Max | Tag                    |
| -------------- | ------------------------------------------------ | ------------------------------- | --- | ---------------------- |
| Heavy Cut      | Main attack, slow, staggers                      | slash (arming sword: big slash) | 30  | [today]                |
| Downfall       | Hold to wind up an overhead slam                 | slash or big slash              | 20  | [new: hold-to-charge]  |
| Hew Wide       | Wide cleave, 5 enemies                           | slash or big slash              | 20  | [today]                |
| Shatter Strike | Spends 100 Wind-up: one huge blow                | slash                           | 30  | [B5.12]                |
| Wind-up Surge  | Spends 50: +damage, knockback resist for 8 s     | held pose                       | 20  | [B5.12]                |
| Stagger Edge   | Passive: stagger power                           | none                            | 20  | [today]                |
| Grit           | Passive: more Might and Vigor under 50% HP       | none                            | 15  | [today]                |
| Long Reach Cut | Forward line cut (any Hewer weapon)              | slash or big slash              | 15  | [today]                |
| Cut Through    | 3 s: swings cannot be interrupted                | held pose                       | 20  | [new: no-flinch state] |
| Chop Rhythm    | Passive: after a heavy hit, next swing is faster | none                            | 20  | [today]                |

**SP 120 against 210 levels.**
**Builds:**

- _Splitter_ (axe, bosses): Heavy Cut 30, Downfall 20, Shatter Strike 30, Stagger Edge 20, Chop Rhythm 20.
- _Brute_ (holds ground): Heavy Cut 25, Cut Through 20, Grit 15, Wind-up Surge 20, Stagger Edge 20, Chop Rhythm 20.
- _Cleaver_ (packs): Heavy Cut 30, Hew Wide 20, Shatter Strike 20, Stagger Edge 20, Long Reach Cut 15, Downfall 15.

**Role:** front damage that staggers casters and holds bosses in place.
**Art:** war axe big slash (exists), effects `ground-crack`, `windup-aura`.

### Specializations at 70 (Hewer)

**FELLWRIGHT** (war axe). Pitch: a woodcutter's fury that keeps swinging while hurt. Mechanic: Wind-up does not drain under 50% HP, and Shatter Strike heals a little.

- Timber Fall ★: huge overhead chop, long windup. Slash. [today]
- Splitting Blow: chop that bleeds heavily. Slash. [new: damage over time]
- Rage Hold: stance, damage grows as HP falls. Held pose. [today]
- Axe Hurl: throw the axe in an arc and catch it. Slash. [new: boomerang projectile]
- Bloodroot: passive, heal on kill. [B5.13 heal]
- Builds: _Last Stand_ (Rage Hold, Bloodroot, Timber Fall); _Thrower_ (Axe Hurl, Splitting Blow, Timber Fall).

**ANSWERBLADE** (longsword, arming sword). Pitch: take the blow, give it back. A counter-duelist, no shield. Mechanic: Answer. Damage you take is stored and released in your next cut.

- Parry Window: 0.4 s guard; a perfect parry staggers. Held pose. [today]
- Answer Cut ★: releases stored damage as one heavy cut. Slash or big slash. [new: damage store]
- Stored Weight: passive, store more damage. [new: damage store]
- Break Guard: cut that ignores enemy guard. Thrust (longsword) or big slash. [today]
- Last Word: after a parry, a finisher on the same target. Slash. [today]
- Builds: _Counter-Duelist_ (Parry Window, Answer Cut, Stored Weight); _Breaker_ (Break Guard, Last Word, Answer Cut).

**TIDEBREAKER** (longsword, arming sword; wide sweeps). Pitch: slow wide arcs that fill the field. Mechanic: Wind-up widens each arc; at 100 the swing circles you.

- Breaker Arc ★: huge arc with knockback. Big slash. [today]
- Ground Wave: wave along the floor. Slash. [today]
- Pushback Stance: stance that knocks back melee attackers. Held pose. [today]
- Crowd Press: slam that stuns small enemies. Big slash. [new: stun small enemies]
- Arc Mastery: passive, Wind-up per enemy hit. [B5.12]
- Builds: _Field Filler_ (Breaker Arc, Arc Mastery, Ground Wave); _Doorway_ (Pushback Stance, Crowd Press, Breaker Arc).

## 2.4 Branch GLINTWRIGHT (30 to 69): bright steel and stored light

**Pitch.** A blade that stores light and lets it go in one burst.
**Weapons:** rapier, glowsword (both big slash only). **Stats:** Finesse and Arcana; rapier second stat Spirit, glowsword Might.
**Core mechanic: Glint.** Each skill hit adds a pip (0 to 5). Prism Release spends all pips; more pips, bigger burst. Rapier is precise and single-target. Glowsword throws light waves.
**Bar: Glint** [B5.12]. 5 pips, no drain in combat, empties out of combat.
**Key swap by weapon:** key 3 is Lightwave for the glowsword and Pin Line for the rapier.

| Skill                | What it does                                                 | Animation      | Max | Tag                  |
| -------------------- | ------------------------------------------------------------ | -------------- | --- | -------------------- |
| Glintstroke          | Main attack, +1 pip every third hit                          | big slash      | 30  | [today]              |
| Needle Cut           | Narrow line cut, high crit, 2 charges                        | big slash      | 20  | [today]              |
| Lightwave / Pin Line | Glowsword: wave of light, 300 px. Rapier: long thin line cut | big slash      | 20  | [today]              |
| Prism Release        | Spends all pips: cone burst, bigger per pip                  | big slash      | 30  | [B5.12]              |
| Gleam Step           | Short dash and cut, 2 charges                                | big slash      | 15  | [today]              |
| Mirror Guard         | 1 s guard, returns part of blocked damage                    | big slash held | 15  | [new: reflect]       |
| Light Lore           | Passive: Arcana, Finesse, mastery                            | none           | 20  | [today]              |
| Echo Step            | Passive: on dodge, a copy of you cuts once                   | none           | 15  | [new: dodge trigger] |
| Radiant Edge         | Blade buff 20 s: more damage and crit                        | big slash held | 20  | [today]              |
| Facet Eye            | Passive: crit rises with each pip                            | none           | 20  | [B5.12]              |

**SP 120 against 205 levels.**
**Builds:**

- _Lancer of Light_ (rapier, bosses): Glintstroke 30, Needle Cut 20, Pin Line 20, Prism Release 30, Light Lore 20.
- _Wavecaster_ (glowsword, pulls): Lightwave 20, Radiant Edge 20, Prism Release 30, Light Lore 20, Glintstroke 20, Facet Eye 10.
- _Mirror Fencer_ (PvP): Mirror Guard 15, Echo Step 15, Gleam Step 15, Needle Cut 20, Glintstroke 30, Facet Eye 15, Light Lore 10.

**Role:** burst damage. **Art:** rapier and glowsword big slash sheets (check import status); `glint-pip` icon, `light-wave`, `prism-cone`, `echo-copy` sprite.

### Specializations at 70 (Glintwright)

**LANCET** (rapier). Pitch: one tiny point of light, placed perfectly. Mechanic: a Needle Cut crit gives a full pip and makes the next Prism Release crit for sure.

- Pin of Light ★: huge single hit that ignores defence. Big slash. [today]
- Quick Phrase: three fast cuts on one key. Big slash. [B5.11 chained form]
- Answer Point: a dodge answers with a Needle Cut. Big slash. [new: dodge trigger]
- Lancet Mastery: passive, crit damage. [today]
- Hairline Gap: a cut that cannot miss after a dodge. [today]
- Builds: _Point Master_ (Pin of Light, Lancet Mastery, Hairline Gap); _Counter Fencer_ (Answer Point, Quick Phrase, Lancet Mastery).

**LUMENBLADE** (glowsword). Pitch: a long blade of light that cuts from far away. Mechanic: Lightwave charges with held pips and travels farther per pip.

- Lightbeam ★: long straight beam. Big slash. [today]
- Sun Rift: wave that splits in three. Big slash. [today]
- Halo Guard: ring of light that blocks projectiles. Big slash held. [new: projectile block]
- Bright Day: burst that blinds enemies in front. Big slash. [after the test]
- Lumen Mastery: passive, Arcana and wave range. [today]
- Builds: _Far Sun_ (Lightbeam, Lumen Mastery, Sun Rift); _Shield of Light_ (Halo Guard, Bright Day, Sun Rift).

---

# 3. HEAVY: the Tollbearer

## 3.1 Base job at 10: TOLLBEARER (10 to 29)

**Fantasy.** You carry a weight that rings when it lands. Every blow, given or taken, adds to the ringing, and at the peak you strike a toll that shakes the field.
**Weapons:** mace, flail, club (club waits for [new: reverse slash in importer and player]), with a round or kite shield. **Stats:** Might, Vigor.
**Core mechanic: Heft.** Hits dealt +3, blocks +6. At full Heft your main attack becomes a Toll Stroke for 5 s: +100% damage, stagger, shield up while swinging. [B5.11 timed form]
**Bar: Heft** [B5.12]. 0 to 100, drains 5 s after combat.

**Main attack (held):**

- Mace: slash arc (3 targets), then a thrust poke (1 target, small knockback).
- Flail: wide big slash, 5 targets, less damage each.
- Club: short arc, stagger every third swing [new: reverse slash].

**Animation rule for this base:** skills say "swing" and play the weapon's own: mace slash or thrust, flail big slash, club reverse slash [new]. Shields have no attack; a "shield hit" is the mace thrust (flail: big slash).

| Skill            | What it does                                                       | Max | Tag                   |
| ---------------- | ------------------------------------------------------------------ | --- | --------------------- |
| Shield Thump     | 0.6 s stun and shove, 2 charges (thrust)                           | 10  | [today]               |
| Brace            | Toggle, MP per second: block up, walk speed down, blocks give Heft | 15  | [today]               |
| Ground Knell     | Circle around you; spends 30 Heft for +80% damage                  | 15  | [today]; Heft [B5.12] |
| Cracking Blow    | Hold 0.3 to 1 s; ignores up to 40% defence                         | 10  | [B5.11 charge stages] |
| Toll Cadence     | Passive: more Heft from hits, longer Toll Stroke                   | 10  | [B5.12]               |
| Thick Skin       | Passive: defence, knockback resist                                 | 20  | [today]               |
| Dent             | Hit that lowers target defence for 6 s                             | 15  | [after the test]      |
| Shoulder Drive   | 220 px dash, shoves all on the path, 2 charges                     | 15  | [today]               |
| Sounding Release | Spends all Heft: next 3 swings stagger                             | 15  | [B5.12]               |

**SP 60 against 125 levels.** Six cheapest cost 75, so at most 5 can be maxed.
**Builds (60 SP):**

- _Wall start:_ Brace 15, Thick Skin 20, Thump 10, Drive 10, Dent 5.
- _Breaker start:_ Ground Knell 15, Cracking Blow 10, Toll Cadence 10, Sounding Release 10, Thump 10, Dent 5.
- _Charger:_ Shoulder Drive 15, Thump 10, Thick Skin 15, Ground Knell 10, Dent 10.

## 3.2 Branch CAIRNBOUND (30 to 69): stones from every blow

**Pitch.** Catches hits and stacks them as stones, then throws them back. Not a pure taunt-and-block tank: its power is what it gives back.
**Weapons:** mace and shield (round, kite). **Stats:** Vigor, Might.
**Core mechanic.** A block or hit taken adds a stone (0 to 5). Each stone gives 6% damage reduction. Spending stones fires them back as shoves and stuns.
**Bar: Stones** [B5.12]. Fade 8 s after the last one.
**Pick before 70:** Wall focus (taunt and block) or Heaver focus (spend stones faster).

| Skill         | What it does                                           | Animation | Max | Tag                   |
| ------------- | ------------------------------------------------------ | --------- | --- | --------------------- |
| Raise Cairn   | Toggle, MP per second: blocked hits add stones         | held pose | 20  | [B5.12]               |
| Rebuff        | Shield thrust, 1 s stun, 2 charges                     | thrust    | 20  | [today]               |
| Stone Lap     | Arc, up to 5 enemies                                   | slash     | 20  | [today]               |
| Heave         | Spends all stones: knockback ring, bigger per stone    | slash     | 15  | [B5.12]               |
| Hold Fast     | Passive: block, knockback resist                       | none      | 25  | [today]               |
| Rubble Skin   | Passive: reduction per stone                           | none      | 20  | [B5.12]               |
| Anchor Call   | Pulls attention of everything within 300 px, 20 s wait | thrust    | 15  | [new: taunt]          |
| Rampart Slam  | Plants a shield decoy for 8 s                          | slash     | 20  | [new: taunt decoy]    |
| Grudge        | Passive: reflect part of blocked damage                | none      | 20  | [new: reflect]        |
| Cairn Shelter | Party aura: less damage taken                          | slash     | 20  | [new: ally aura zone] |

**SP 120 against 195 levels.** Even the 6 cheapest cost under 120, but 4 always stay unmaxed.
**Builds:**

- _Wall:_ Raise Cairn 20, Rebuff 20, Stone Lap 20, Hold Fast 25, Rubble Skin 20, Anchor Call 15.
- _Heaver:_ Raise Cairn 20, Heave 15, Grudge 20, Rebuff 20, Rubble Skin 20, Stone Lap 15, Hold Fast 10.
- _Guardian:_ Cairn Shelter 20, Anchor Call 15, Rampart Slam 20, Raise Cairn 20, Hold Fast 25, Rubble Skin 20.

**Role:** holds attention and takes hits. **Art:** stone chips, planted-shield sprite, stone row on the HUD.

### Specializations at 70 (Cairnbound)

**LODESTONE** (bond to an ally). Pitch: ties itself to one friend and holds for two. Mechanic: Link takes 30% of that ally's damage.

- Tie: link an ally. [new: damage link]
- Take the Blow: jump beside the linked ally and pull attention. [new: teleport to ally]
- Shared Stone: your stones also reduce the ally's damage. [new: damage link]
- Lock ★: every block heals the linked ally. [B5.13 heal]
- Stone Voice: party aura, knockback resist. [new: ally aura zone]
- Builds: _Bodyguard_ (Tie, Take the Blow, Shared Stone); _Anchor of Two_ (Tie, Lock, Stone Voice).

**LANDSLIDE** (counter). Pitch: every block fires back. Mechanic: a block at 3+ stones casts a free slam.

- Backlash ★: free slam on block, 1 s wait. [today]
- Rockfall: ground zone, damage over time. [new: damage zone]
- Crushing Return: counter ignoring 40% defence. [today]
- Avalanche: spend 5 stones, wide stun. [B5.12]
- Tilting Wall: reflect projectiles. [new: reflect]
- Builds: _Counter Wall_ (Backlash, Crushing Return, Tilting Wall); _Crusher_ (Avalanche, Rockfall, Backlash).

**MONOLITH** (immovable). Pitch: stand still and become the anchor of the field. Mechanic: Rooted. Standing still doubles stone gain and ignores knockback.

- Take Root: toggle, no walking. [today]
- Pillar Pulse ★: ring every 2 s while rooted. [today]
- Unmoved: passive, full knockback resist while rooted. [today]
- Last Standing: under 30% HP, 5 s damage reduction. [today]
- Weight of Ages: aura, nearby enemies move slower. [after the test]
- Builds: _Pillar_ (Take Root, Pillar Pulse, Unmoved); _Final Post_ (Last Standing, Unmoved, Weight of Ages).

## 3.3 Branch WHIRLCHAIN (30 to 69): spin up and sweep

**Pitch.** A flail that spins up and sweeps the field in wide arcs.
**Weapon:** flail (big slash only; every skill below plays it). **Stats:** Might, Vigor.
**Core mechanic.** Holding the main attack builds Spin (0 to 100). At 50 the arc widens, at 100 swings get faster.
**Bar: Spin** [B5.12]. Rises while held and while moving.
**Pick before 70:** Wide focus (more targets) or Tight focus (more damage on fewer).

| Skill          | What it does                                 | Max | Tag                   |
| -------------- | -------------------------------------------- | --- | --------------------- |
| Wind Up        | Hold to charge, 3 stages                     | 20  | [B5.11 charge stages] |
| Orbit Guard    | Toggle, MP per second: small hits around you | 20  | [today]               |
| Hook Swing     | Line hit that pulls the first target to you  | 15  | [new: pull]           |
| Pendulum       | Two wide hits back and forth, 2 charges      | 20  | [today]               |
| Flail Dance    | 260 px dash while swinging, 3 charges        | 15  | [today]               |
| Ringing Strike | One big hit with stagger                     | 20  | [today]               |
| Momentum Mass  | Passive: Spin fills faster                   | 25  | [B5.12]               |
| Chain Reach    | Passive: longer range                        | 15  | [today]               |
| Loose Grip     | Passive: attack speed at high Spin           | 20  | [B5.12]               |
| Spiral Out     | 5 s locked spin form, hits everything near   | 25  | [B5.11 form]          |

**SP 120 against 195 levels.**
**Builds:**

- _Sweeper:_ Wind Up 20, Orbit Guard 20, Pendulum 20, Momentum Mass 25, Spiral Out 25, Chain Reach 10.
- _Hooker:_ Hook Swing 15, Chain Reach 15, Ringing Strike 20, Flail Dance 15, Loose Grip 20, Pendulum 20, Momentum Mass 15.

**Role:** crowd control and area damage, pulls targets into the party. **Art:** chain trail on each swing, spin ring.

### Specializations at 70 (Whirlchain)

**EYEWALL** (the storm itself). Mechanic: Eye. While spinning you take less damage from the front.

- Twister Step: move at full speed while spinning. [today]
- Gale Ring ★: growing ring that pushes enemies out. [today]
- Eye of Iron: damage reduction while spinning. [today]
- Storm Burst: spend Spin for a wide knockback. [B5.12]
- Endless Turn: Spin does not drain for 8 s. [B5.12]
- Builds: _Tornado_ (Twister Step, Eye of Iron, Endless Turn); _Pusher_ (Gale Ring, Storm Burst, Eye of Iron).

**REELER** (catches and drags). Mechanic: Tether. Hooked targets stay tied for 3 s.

- Barbed Hook: tether that follows. [new: tether]
- Drag Line: pull a target far. [new: pull]
- Snap Back: spend the tether for a stun. [today]
- Binding Loop: tether two targets together. [new: tether]
- Reel and Break ★: finisher on a tethered target. [today]
- Builds: _Angler_ (Barbed Hook, Drag Line, Reel and Break); _Pair Binder_ (Binding Loop, Snap Back, Barbed Hook).

**LONE BELL** (one swing decides). Mechanic: Peal. A swing that hits nothing makes the next one bigger.

- Slow Toll ★: very slow, very heavy hit. [today]
- Peal Memory: extra damage after a miss. [today]
- Shattering Note: ignores defence. [today]
- Hush: stun on kill. [today]
- Final Chime: execute under 20% HP. [after the test]
- Builds: _Dueller_ (Slow Toll, Peal Memory, Shattering Note); _Finisher_ (Final Chime, Hush, Slow Toll).

## 3.4 Branch FAULTBREAKER (30 to 69): cracked ground

**Pitch.** Cracks the ground under enemies, then sets the cracks off.
**Weapons:** mace now, club later [new: reverse slash]. **Stats:** Might, Vigor.
**Core mechanic.** Hits leave a fissure (0 to 6) for 12 s. Spending them detonates them; more fissures, bigger burst.
**Bar: Fissures** [B5.12].
**Pick before 70:** Line focus (long shockwaves) or Pit focus (stun circles).

| Skill        | What it does                                      | Animation | Max | Tag                   |
| ------------ | ------------------------------------------------- | --------- | --- | --------------------- |
| Seam Strike  | Hit that leaves a fissure                         | thrust    | 20  | [B5.12]               |
| Ground Drive | 400 px line shockwave                             | slash     | 20  | [today]               |
| Shatter      | Detonate all fissures in range                    | slash     | 20  | [B5.12]               |
| Heavy Stomp  | Circle stun                                       | slash     | 15  | [today]               |
| Cleave Earth | Hold: charged slam, 3 stages                      | slash     | 20  | [B5.11 charge stages] |
| Bonecrack    | Ignores 40% defence                               | thrust    | 20  | [today]               |
| Rend Armor   | Lowers defence for 6 s                            | slash     | 15  | [after the test]      |
| Fault Sense  | Passive: fissures last longer, crit               | none      | 25  | [B5.12]               |
| Aftershock   | Passive: a detonation triggers a small second one | none      | 20  | [B5.12]               |
| Deep Roots   | Passive: knockback resist while charging          | none      | 20  | [today]               |

**SP 120 against 195 levels.**
**Builds:**

- _Lineman:_ Ground Drive 20, Seam Strike 20, Shatter 20, Fault Sense 25, Aftershock 20, Bonecrack 15.
- _Pitcher:_ Heavy Stomp 15, Cleave Earth 20, Deep Roots 20, Bonecrack 20, Shatter 20, Seam Strike 15, Rend Armor 10.

**Role:** burst and stuns on a marked target, good against bosses. **Art:** crack decal, dust burst, charge ring.

### Specializations at 70 (Faultbreaker)

**EPICENTER** (the whole room). Mechanic: Quake. A full charge hits the whole screen for a fraction.

- Quake Slam ★: full charge, screen-wide. [new: screen-wide hit]
- Settling Dust: slow after a quake. [after the test]
- Widening Crack: fissures grow in radius. [B5.12]
- Rolling Ground: a quake that repeats twice. [today]
- Mountain Fall: finisher at 6 fissures. [B5.12]
- Builds: _Screen Shaker_ (Quake Slam, Rolling Ground, Widening Crack); _Finisher_ (Mountain Fall, Settling Dust, Quake Slam).

**BONEBREAKER** (single targets). Mechanic: Fracture. Stacks on one target raise the damage it takes.

- Hairline: each hit adds a stack. [new: stacking debuff]
- Snapped Limb: stagger at 5 stacks. [today]
- Deep Fracture: ignores defence per stack. [today]
- Marrow Strike: heavy thrust. [today]
- Break It Open ★: spend stacks for a big hit. [today]
- Builds: _Boss Cracker_ (Hairline, Deep Fracture, Break It Open); _Staggerer_ (Snapped Limb, Marrow Strike, Hairline).

**SEAMWALKER** (lines and traps). Mechanic: Trail. Lay fissures in a line as you walk.

- Trail Tap: lay fissures while moving. [today]
- Linked Seams ★: fissures chain-detonate. [B5.12]
- Rift Run: dash that leaves a seam. [today]
- Gap Maker: wide line stun. [today]
- Underfoot: enemies crossing seams take damage. [new: damage zone]
- Builds: _Trapper_ (Trail Tap, Underfoot, Linked Seams); _Runner_ (Rift Run, Gap Maker, Trail Tap).

---

# 4. REACH: the Longhand

## 4.1 Base job at 10: LONGHAND (10 to 29)

**Fantasy.** You fight at the far end of a long shaft, and distance is your armour. The tip hurts most.
**Weapons:** spear, long spear, dragon spear, trident, halberd, scythe. **Stats:** Finesse (spears, trident), Might (halberd, scythe), Vigor second.
**Core mechanic: the Tip Ring.** Each attack has a tip zone, the outer third of its reach, shown as a ring. Tip hits do +40% damage. This is the biggest new engine need in Reach. [new: bonus damage by distance from the caster]
**Bar: Measure** [B5.12]. A tip hit +10, a close hit +3. At 100 the next skill is free and does +50%. Drains after 4 s out of combat.

**Animation map.** Spear: thrust. Long spear, dragon spear, trident: big thrust. Halberd: big thrust or big slash. Scythe: big slash. Where a skill says "sweep" and the weapon has no slash (spear, long spear, trident), it plays a fan of jabs with its thrust. This is the B5.11 fallback.

**Main attack (held):**

- Spear, Tip Strike: 160 px line, pierces 1.
- Long and dragon spear, Long Tip Strike: 220 px line, pierces 2.
- Trident, Three Tines: 3 narrow hits, 180 px.
- Halberd, Hook Cut: 120 degree arc, 150 px; at full Measure, a 200 px thrust line.
- Scythe, Wide Reap: 160 degree arc, 140 px, small stagger.

| Skill             | What it does                                                | Max | Tag                   |
| ----------------- | ----------------------------------------------------------- | --- | --------------------- |
| Tip Strike (main) | As above; tip bonus grows with level                        | 10  | [new: distance bonus] |
| Skip Step         | Hop 140 px back and jab; 2 charges                          | 15  | [today]               |
| Long Sweep        | Wide swing, light knockback; tip hits give double Measure   | 15  | [today]               |
| Pin               | Tip-zone hit that roots 1.5 s (inside it slows)             | 10  | [today]               |
| Vault Lunge       | Dash 220 px and thrust; 2 charges                           | 15  | [today]               |
| Keep-Off          | Hard shove in a cone, 6 s wait, cancels casts               | 10  | [today]               |
| Gauge Eye         | 12 s buff: reach +20%, wider tip ring                       | 10  | [today]               |
| Far Hand          | Passive: tip damage and crit on tip hits                    | 20  | [today]               |
| Shaft Block       | 1 s shaft across you: front damage -60%, blocks projectiles | 10  | [today]               |

**SP 60 against 115 levels.**
**Builds (60 SP):**

- _Tip Keeper_ (kiter): Tip Strike 10, Far Hand 15, Pin 10, Gauge Eye 10, Skip Step 10, Keep-Off 5.
- _Chaser_ (packs): Tip Strike 8, Vault Lunge 15, Long Sweep 15, Far Hand 10, Pin 5, Keep-Off 7.
- _Shaft Wall_ (holds a line): Tip Strike 8, Shaft Block 10, Keep-Off 10, Long Sweep 12, Skip Step 10, Far Hand 10.

## 4.2 Branch VAULTRUNNER (30 to 69; spear, long spear)

**Pitch.** Never stands still: plant the shaft, fly over the front line and land among the soft targets.
**Stats:** Finesse, Vigor.
**Core mechanic: Stride.** At 50 Stride vaults and dashes cost no charge. At 100 your next hit crits. Standing still burns it.
**Bar: Stride** [B5.12][new: bar filled by distance moved]. About 100 px = 4, tip hit +6, drains 15 a second when still.
**Phone bar:** Running Jab, Pole Vault, Drive Through, Javelin Cast, Breaker Plant.

| Skill              | What it does                                              | Max | Tag                      |
| ------------------ | --------------------------------------------------------- | --- | ------------------------ |
| Running Jab (main) | 180 px line, pierces 2, speed and damage rise with Stride | 20  | [B5.12]                  |
| Pole Vault         | Leap 260 px over enemies, burst on landing; 3 charges     | 30  | [today]                  |
| Drive Through      | Dash 300 px through a line, big knockback; 2 charges      | 20  | [today]                  |
| Tail Chase         | Mark a target 6 s; dashes toward it go twice as far       | 15  | [today]                  |
| Javelin Cast       | Throw 3 spears in a 30 degree fan; spends 30 Stride       | 20  | [new: thrown projectile] |
| Pace Setter        | 12 s aura: you and friends within 300 px move faster      | 15  | [new: ally aura zone]    |
| Outrun             | Passive: Stride drains slower, dodge while moving         | 20  | [B5.12]                  |
| Hamstring Line     | Tip-zone thrust that slows 40% for 3 s                    | 15  | [today]                  |
| Breaker Plant      | Hold 0.3 to 1.2 s, then jab the ground: line stun         | 20  | [B5.11 charge stages]    |
| Landing Sense      | Passive: a vault landing gives 20 Stride                  | 20  | [B5.12]                  |

**SP 120 against 195 levels.**
**Builds:**

- _Skirmish Dancer_ (duels): Pole Vault 30, Outrun 20, Javelin Cast 20, Running Jab 20, Hamstring 15, Tail Chase 15.
- _Breacher_ (packs, sieges): Drive Through 20, Breaker Plant 20, Pole Vault 25, Outrun 20, Running Jab 20, Landing Sense 15.
- _Pace Leader_ (party runs): Pace Setter 15, Pole Vault 25, Outrun 20, Drive Through 20, Running Jab 15, Hamstring 15, Landing Sense 10.

**Role:** opens fights, scatters casters and archers, speeds the party's travel. **Art:** thrown spear that loops, dust trail, landing ring, speed lines.

### Specializations at 70 (Vaultrunner)

**UPDRAFT** (air game). Mechanic: Altitude. Airborne after a vault, ground melee cannot hit you for 0.4 s. [new: short untargetable state]

- Apex Drop ★: slam down from the top of a vault, circle stun. [today]
- Cloud Step: second jump in mid-air, 20 Stride. [today]
- Skylance: spear from the air that pins a target 2 s. [new: thrown projectile]
- Hang Time: passive, vaults last longer, more Stride. [B5.12]
- Wind Wake: landing pulls nearby enemies in. [new: pull]
- Builds: _Sky Diver_ (Apex Drop, Hang Time, Cloud Step); _Pinner_ (Skylance, Wind Wake, Apex Drop).

**PATHCUTTER** (party mover). Mechanic: Lane. A dash leaves a trail 4 s that speeds allies and slows enemies. [new: ally aura zone]

- Cut the Line ★: dash through enemies, leaving the Lane. [today]
- Tow Line: pull an ally 400 px to you. [new: ally pull]
- Trailmark: marked ground, allies take 20% less damage. [new: ally aura zone]
- Rally Pace: aura, allies regain speed after crowd control. [new: ally aura zone]
- Hold the Gap: shaft blocks enemies crossing a 200 px line for 3 s. [new: barrier]
- Builds: _Lane Maker_ (Cut the Line, Trailmark, Rally Pace); _Rescuer_ (Tow Line, Hold the Gap, Cut the Line).

**STILLTIP** (single target). Mechanic: Aim. Each second you stand still with a target pinned adds a crit stack; Stride pays for the finish. [after the test]

- Eye of the Needle ★: single thrust that ignores armour. [today]
- Pinprick: fast jabs that stack a bleed. [new: damage over time]
- Cull: heavy damage under 25% HP. [today]
- Cold Line: after a vault, next thrust cannot miss. [today]
- Deep Thrust: hold to charge, big single damage. [B5.11 charge stages]
- Slip Away: after Eye of the Needle, hop back free. [today]
- Builds: _Executioner_ (Eye of the Needle, Cull, Cold Line); _Bleeder_ (Pinprick, Deep Thrust, Slip Away).

## 4.3 Branch TIDEWRIGHT (30 to 69; trident, dragon spear)

**Pitch.** Fights in waves: long reaching floods, close fast ebbs, and you steer the tide.
**Stats:** Finesse, Might (as the weapon table says; no Spirit).
**Core mechanic: the Tide.** Every 6 s it flips between Flood and Ebb; keys change with it.

- **Flood:** reach +40%, more pierce, slower swings.
- **Ebb:** short reach, very fast swings, dashes, small pulls.
  [B5.11 forms]
  **Bar: Tide** [B5.12][new: bar that swings on a timer]. Skills may flip it.
  **Phone bar:** Tideline Thrust, Turn the Tide, Riptide, Undertow, Spring Tide.
  All skills play big thrust.

| Skill                  | What it does                                                                       | Max | Tag                                 |
| ---------------------- | ---------------------------------------------------------------------------------- | --- | ----------------------------------- |
| Tideline Thrust (main) | Flood: 260 px line, pierces 5. Ebb: quick double jab                               | 20  | [B5.11 forms]                       |
| Turn the Tide          | Flip now; Flood to Ebb pulls enemies in 100 px, Ebb to Flood pushes out; 2 charges | 20  | [new: pull]                         |
| Riptide                | Ebb: dash 260 px through a target. Flood: 400 px wave line                         | 30  | [B5.11 forms]                       |
| Prong Barb             | Trident: 3 hits in a fan, bleed and slow                                           | 15  | [new: damage over time]             |
| Undertow               | Ground zone 3 s: Ebb pulls enemies in, Flood pushes out                            | 20  | [new: pulling zone]                 |
| Spray Burst            | Flood only: wet arc, targets are Soaked (less dodge)                               | 15  | [today]                             |
| Dragon Breath          | Dragon spear: hold, then a 320 px fire line                                        | 20  | [new: fire element on spear; check] |
| Slack Water            | Passive: after a flip, next skill +25% and refunds MP                              | 20  | [B5.12]                             |
| Spring Tide            | 40 s wait: 8 s of Flood, all damage +30%                                           | 15  | [today]                             |
| Sea Legs               | Passive: move speed in Flood, defence in Ebb                                       | 20  | [B5.11 forms]                       |

**SP 120 against 195 levels.**
**Builds:**

- _Long Flood_ (dragon spear, bosses): Dragon Breath 20, Spring Tide 15, Riptide 30, Turn the Tide 20, Slack Water 20, Tideline 15.
- _Undertow Trapper_ (trident): Undertow 20, Turn the Tide 20, Prong Barb 15, Spray Burst 15, Slack Water 20, Riptide 20, Tideline 10.
- _Ebb Biter_ (duels): Riptide 30, Turn the Tide 20, Prong Barb 15, Slack Water 20, Sea Legs 20, Tideline 15.

**Role:** controller and line damage; drags packs together for friends, pushes them off a weak ally.
**Art:** wave ring on the ground, water streak on thrusts, flame line, spray splash, tide gauge.

### Specializations at 70 (Tidewright)

**DEEPWATER** (pull and drown). Mechanic: Pressure. Enemies standing in your Undertow take stacking damage.

- Maelstrom ★: large pulling whirl, 5 s. [new: pulling zone]
- Drown: hold a pinned enemy under, silence 2 s. [after the test]
- Sinkhole: ground trap that roots when stepped on. [new: trap]
- Pressure Spike: burst for every stack on a target. [today]
- Deep Current: passive, pulls reach farther. [today]
- Builds: _Whirlpool_ (Maelstrom, Deep Current, Pressure Spike); _Trapper_ (Sinkhole, Drown, Pressure Spike).

**WYRMFIRE** (dragon burst). Mechanic: Heat. Flood builds Heat, Ebb spends it as burning hits. [B5.12]

- Wyrm Breath ★: wide fire cone, 6 s wait. [new: fire element on spear]
- Scale Guard: short fire shield that burns attackers. [new: reflect]
- Cinder Trail: dash that leaves fire. [new: fire ground zone]
- Heart of Embers: passive, Heat raises damage. [B5.12]
- Dragon's Fall: leap and strike, big fire circle at 80 Heat. [today]
- Builds: _Breather_ (Wyrm Breath, Heart of Embers, Cinder Trail); _Diver_ (Dragon's Fall, Scale Guard, Heart of Embers).

**SLACKWATER** (wards between tides; replaces the healer idea, no Spirit). Mechanic: Slack. In the window after a flip, allies within 300 px get a ward (a small absorb).

- Clear Water: remove one harmful effect from an ally. [B5.13 cleanse]
- Ebb Ward: each flip wards nearby allies. [B5.13 shield]
- Mirror Pool ★: zone that wards allies standing in it. [new: ally aura zone]
- Calm Before: the next flip wards more. [B5.13 shield]
- Wave Ward: absorbs one hit on an ally. [B5.13 shield]
- Builds: _Tide Warden_ (Ebb Ward, Calm Before, Mirror Pool); _Cleanser_ (Clear Water, Wave Ward, Ebb Ward).

## 4.4 Branch SHEAFBEARER (30 to 69; halberd, scythe)

**Pitch.** A sweeping harvest. Each wide cut stores a sheaf you spend to bind wounds and finish.
**Stats:** Might, Finesse.
**Core mechanic: Sheaves.** An arc that hits 3 or more gives 2 Sheaves, a single hit 1, a kill 2. At 10 Sheaves you may take a Grand Reap.
**Bar: Sheaves** [B5.12]. 0 to 10 pips, each lasts 8 s, lost out of combat.
**Phone bar:** Reaping Arc, Whirl Swath, Winnow, Bind the Sheaf, Grand Reap. All skills play big slash.

| Skill              | What it does                                                        | Max | Tag                              |
| ------------------ | ------------------------------------------------------------------- | --- | -------------------------------- |
| Reaping Arc (main) | Scythe: 160 degree arc. Halberd: hook arc and thrust line alternate | 20  | [today]                          |
| Whirl Swath        | Spin 360 degrees for 3 hits, move while spinning                    | 20  | [today]                          |
| Hook Pull          | Hook pulls a target 120 px to you                                   | 15  | [new: pull]                      |
| Winnow             | Slash wave 300 px, pierces                                          | 20  | [today]                          |
| Bind the Sheaf     | Spend 5 Sheaves: heal 10% HP and a short shield                     | 20  | [B5.12]; heal and shield [B5.13] |
| Scything Rush      | Dash 200 px, cutting as you go; 2 charges                           | 15  | [today]                          |
| Long Season        | Passive: +1% damage per Sheaf held                                  | 20  | [B5.12]                          |
| Fallow Ground      | Zone 4 s: bleed and slow                                            | 15  | [new: damage zone]               |
| Grand Reap         | Spend 10 Sheaves: giant 6-hit spin, big heal, 60 s wait             | 30  | [B5.12]; heal [B5.13]            |
| Field Edge         | Passive: arcs are wider                                             | 20  | [today]                          |

**SP 120 against 195 levels.**
**Builds:**

- _Crowd Cutter_ (packs): Whirl Swath 20, Winnow 20, Long Season 20, Grand Reap 25, Reaping Arc 15, Fallow Ground 10, Field Edge 10.
- _Hookman_ (halberd, peel and hold): Hook Pull 15, Fallow Ground 15, Bind the Sheaf 20, Whirl Swath 15, Scything Rush 15, Reaping Arc 20, Long Season 10, Field Edge 10.
- _Last Cut_ (bosses): Grand Reap 30, Winnow 20, Long Season 20, Bind the Sheaf 15, Reaping Arc 20, Scything Rush 15.

**Role:** wave-clearing damage with self-sustain. **Art:** arc swipes, wave projectile, Sheaf pip row, ground mist, golden spin ring.

### Specializations at 70 (Sheafbearer)

**LEAN SEASON** (drain duelist; replaces Tithe). Mechanic: Lean. Hits drain life; more Sheaves, more drain.

- Lean Cut: strike that returns part of its damage as life. [B5.13 heal]
- Wither ★: mark that lowers an enemy's damage and gives it to you. [new: stat steal]
- Reaper's Toll: finishes enemies under 20% and refunds Sheaves. [B5.12]
- Hungry Edge: passive, drain on the arc tip. [B5.13 heal]
- Sour Harvest: remove an enemy buff and take it. [new: buff steal]
- Builds: _Drainer_ (Lean Cut, Hungry Edge, Wither); _Thief_ (Sour Harvest, Wither, Reaper's Toll).

**WINDROW** (waves of cut). Mechanic: Windrow. Each wave leaves a line that cuts again after 1 s.

- Gale Slash ★: slash wave 450 px. [today]
- Crescent Cross: two waves in an X. [today]
- Scatter: waves in a fan. [today]
- Sweep Back: pulls all waves back to you, hitting again. [new: pull]
- Dust Wall: slows enemies crossing the lines. [new: damage zone]
- Builds: _Far Reaper_ (Gale Slash, Crescent Cross, Scatter); _Field Layer_ (Dust Wall, Sweep Back, Gale Slash).

---

# 5. RANGED: the Tracer

## 5.1 Base job at 10: TRACER (10 to 29)

**Fantasy.** Never let the fight come close. Tag a target, draw a line to it, pay the line off with bigger shots.
**Weapons:** bow, crossbow, slingshot (recurve and great bow come at 30). Bows and crossbows start here together and part at 30.
**Stats:** Finesse first, a little Might (bows), Vigor (crossbow) or Spirit (slingshot).
**Core mechanic: the Line.** The held shot fills the Line and Marks the target. Every other key spends Line and reads Marks. Marks: up to 5 on a target for 8 s, each adds 3% damage you deal to it. [today as a status stack]
**Bar: Line** [B5.12]. 0 to 100, +2 per landed hit (once per 0.25 s), drains 10 a second after 10 s out of combat.
**Phone bar:** Quick Loose, Sidestep, Pull Back, Spread, Snare Shot or Stake Post.

**Main attack, Quick Loose** (held, 2 to 3 MP, 1 ammo, walk while firing):

- Bow: arrow, shoot, 600 ms.
- Crossbow: bolt, thrust, 720 ms, about 1.2x damage.
- Slingshot: stone, shoot, 500 ms, a little less damage, extra Mark chance.

| Skill       | What it does                                                     | Max | Tag                         |
| ----------- | ---------------------------------------------------------------- | --- | --------------------------- |
| Quick Loose | Main attack, pierces 1 from level 15                             | 20  | [today]                     |
| Sidestep    | Short dash, nothing lands during it; 3 charges                   | 15  | [today]                     |
| Mark        | Passive: each hit adds a Mark                                    | 10  | [today]                     |
| Pull Back   | Hold to draw, release for a heavy shot; 15 Line; stage 2 pierces | 15  | [B5.11 stages], bar [B5.12] |
| Spread      | Fan of 3 shots, 25 Line, 3 ammo; each Mark adds a hit            | 15  | bar [B5.12]                 |
| Keen Eye    | Passive: crit and range; at 10, a crit gives 3 Line              | 10  | [today]                     |
| Snare Shot  | Slows 30% for 3 s; 6 s wait                                      | 15  | [today]                     |
| Stake Post  | Tiny turret copies your stats, shoots 8 s; 2 charges             | 15  | [today]                     |
| Steady Aim  | Passive: standing still builds extra Line                        | 10  | [B5.12]                     |

Skills play shoot with bow and slingshot, thrust with the crossbow.
**SP 60 against 120 levels.** Six cheapest cost 75, so at most 5 can be maxed.
**Builds (60 SP):**

- _Loose and Hold:_ Quick Loose 15, Pull Back 15, Mark 10, Keen Eye 10, Sidestep 10.
- _Spray:_ Quick Loose 15, Spread 15, Keen Eye 10, Steady Aim 10, Mark 10.
- _Trapper:_ Stake Post 15, Snare Shot 15, Sidestep 15, Quick Loose 10, Steady Aim 5.

## 5.2 Branch STREAK (30 to 69)

**Pitch.** Your feet load the string: you are never better than when you change place.
**Weapons:** bow, recurve bow, crossbow. **Stats:** Finesse, a little Might.
**Core mechanic.** Hits made while moving build Momentum; at high Momentum the held shot fires faster (up to +40%).
**Bar: Momentum** [B5.12]. +3 per moving hit, +5 per dodge, drains 15 a second when still.

| Skill              | What it does                                                 | Max | Tag     |
| ------------------ | ------------------------------------------------------------ | --- | ------- |
| Streak Shot (main) | Speed rises with Momentum                                    | 30  | [B5.12] |
| Windstep           | Dash; gives a stack (+6% attack speed, crit, 5 s); 3 charges | 25  | [today] |
| Running Fire       | Passive: moving hits +damage at full Momentum                | 25  | [B5.12] |
| Volley             | 5 arrows in a narrow cone, 20 Line                           | 20  | [today] |
| Phantom Quiver     | Passive: 10% of shots loose a free second arrow              | 20  | [today] |
| Leapback           | Jump away 200 px and shoot twice; 5 s wait                   | 20  | [today] |
| Hook Arrow         | Pins a target 3 s, adds a Mark                               | 15  | [today] |
| Gust Arrow         | Piercing arrow, knocks small enemies back                    | 15  | [today] |
| Heartseeker        | Crit-only arrow, bonus per Mark                              | 15  | [today] |
| Gale Burst         | 8 s: Momentum stays full, move speed up; 40 s wait           | 20  | [B5.12] |

**SP 120 against 205 levels.**
**Builds:**

- _Gale Chain:_ Streak Shot 30, Windstep 25, Running Fire 25, Phantom Quiver 20, Volley 20.
- _Pin and Pick_ (bosses): Streak Shot 25, Hook Arrow 15, Heartseeker 15, Leapback 20, Windstep 15, Running Fire 15, Gale Burst 15.
- _Dodger:_ Streak Shot 20, Windstep 25, Leapback 20, Gust Arrow 15, Running Fire 25, Gale Burst 15.

**Role:** damage over time, kiting, pulling single enemies out of a group. **Art:** recurve bow frames, arrow trails, wind puff, Momentum icon.

### Specializations at 70 (Streak)

**CASCADE** (volley). Mechanic: every 10 Momentum adds an arrow to every shot.

- Rain of Needles ★: area, 4 s. [today]
- Twin Streams: two lines at once. [today]
- Arrow Curtain: blocks 3 hits. [new: projectile block]
- Overdrive: 30 s attack speed. [today]
- Endless Quiver: free shots at full Momentum. [B5.12]
- Builds: _Storm_ (Rain of Needles, Twin Streams, Endless Quiver); _Burst Window_ (Overdrive, Arrow Curtain, Rain of Needles).

**SLIPSTREAM** (dodge and crit; replaces Afterimage). Mechanic: a dodged hit gives a guaranteed crit on your next shot. [new: dodge trigger]

- Blur Step: leaves a decoy, no cost. [new: decoy]
- Mirror Shot: the decoy shoots for you. [new: decoy]
- Needle Crit ★: huge crit, 4 s wait. [today]
- Slip Past: cross through an enemy. [today]
- Vanishing Fire: fade for 2 s. [new: stealth]
- Builds: _Crit Weaver_ (Needle Crit, Slip Past, Blur Step); _Decoy Pair_ (Mirror Shot, Blur Step, Vanishing Fire).

**PINION** (pin to the ground). Mechanic: rooted targets take 25% more damage.

- Net of Arrows: area root. [today]
- Cross Pin: two pins in a line. [today]
- Falling Bolt ★: from above, stun. [today]
- Ankle Cut: long slow. [today]
- Tangle Field: ground zone. [new: damage zone]
- Builds: _Netter_ (Net of Arrows, Tangle Field, Ankle Cut); _Pinner_ (Cross Pin, Falling Bolt, Net of Arrows).

## 5.3 Branch ANCHOR (30 to 69)

**Pitch.** Stand still, dig in, and every shot lands like a hammer.
**Weapons:** crossbow, great bow, bow. **Stats:** Finesse, then Vigor (crossbow) or Might (bows).
**Core mechanic.** Standing still builds Set. High Set makes shots pierce, crit and push. Moving halves it.
**Bar: Set** [B5.12][new: bar fills while standing still]. +10 a second still.
**Main attack, Heavy Bolt:** held, 4 MP, 800 ms, no walking while firing, 3.8 damage factor.

| Skill             | What it does                                                | Max | Tag                     |
| ----------------- | ----------------------------------------------------------- | --- | ----------------------- |
| Heavy Bolt (main) | Set adds up to +50% damage                                  | 30  | [B5.12]                 |
| Dig In            | Plant 3 s: no knockback, Set builds twice as fast           | 25  | [new: self root buff]   |
| Long Pull         | Hold to charge a piercing shot, 700 px; costs 30 Set        | 25  | [B5.11 stages], [B5.12] |
| Armor Breaker     | Cuts defence 20% for 6 s, stacks to 3                       | 20  | [today]                 |
| Barbed Bolt       | Bleed; Marks make it tick faster                            | 20  | [new: damage over time] |
| Iron Nerve        | Passive: defence and block while Set is over 50             | 20  | [B5.12]                 |
| Pavise Cover      | Fire from behind a standing shield: front block 40% for 6 s | 15  | [new: front block buff] |
| Shock Quarrel     | 1 s stun, again at Marks 3+                                 | 15  | [today]                 |
| Trip Wire         | Line that snaps enemies 2 s; 2 charges                      | 15  | [today]                 |
| Reload Rhythm     | Passive: after a heavy shot, next loads 30% faster          | 20  | [today]                 |

**SP 120 against 205 levels.**
**Builds:**

- _Siege Line:_ Heavy Bolt 30, Long Pull 25, Dig In 25, Armor Breaker 20, Iron Nerve 20.
- _Pavise Guard:_ Heavy Bolt 30, Pavise Cover 15, Iron Nerve 20, Shock Quarrel 15, Dig In 25, Reload Rhythm 15.
- _Bleeder:_ Heavy Bolt 25, Barbed Bolt 20, Armor Breaker 20, Trip Wire 15, Reload Rhythm 20, Long Pull 20.

**Role:** boss damage, armour breaking, holding a line behind the front. **Art:** crossbow frames, great bow, standing-shield prop, bolt sprite and impact.

### Specializations at 70 (Anchor)

**PEGLINE** (props in the field; replaces the fort job). Mechanic: Set also counts for placed props; props last 10 s longer.

- Wall Frame: wall of 3 planks. [new: barrier]
- Gun Platform ★: higher ground, +range. [new: terrain buff]
- Sentry Bolt: auto-turret. [today, as Stake Post]
- Repair Lash: repairs props. [new: prop repair]
- Fortify: allies behind take less damage. [new: ally aura zone]
- Builds: _Line Holder_ (Wall Frame, Fortify, Sentry Bolt); _High Ground_ (Gun Platform, Sentry Bolt, Repair Lash).

**LONGLANCE** (one huge shot). Mechanic: full Set turns the next shot into a piercing beam (spends all).

- Needle of Dusk ★: beam line. [today]
- Hold Breath: steady for 2 s. [today]
- Dead Calm: guaranteed crit at full Set. [B5.12]
- Deep Pierce: ignores 30% defence. [today]
- Marked for Death: target takes double Marks. [today]
- Builds: _Sniper_ (Needle of Dusk, Dead Calm, Hold Breath); _Marker_ (Marked for Death, Deep Pierce, Needle of Dusk).

**SHATTERLINE** (area demolition). Mechanic: explosive bolts hurt everyone near the first target.

- Bursting Bolt ★: blast. [today]
- Chain Charge: explode on a Mark. [today]
- Powder Trail: fire line. [new: fire ground zone]
- Shrapnel Pull: hurts and slows. [today]
- Sundering Round: defence break on all hit. [today]
- Builds: _Demolisher_ (Bursting Bolt, Chain Charge, Sundering Round); _Mine Layer_ (Powder Trail, Shrapnel Pull, Bursting Bolt).

## 5.4 Branch RICOCHET (30 to 69)

**Pitch.** A slingshot full of tricks: bounces, ground lines and lucky hits that help friends too. This branch locks the weapon to the slingshot.
**Stats:** Finesse, Spirit.
**Core mechanic.** Shots may bounce to a nearby enemy (or a friend, for glue and glow shots). Each bounce keeps 80% damage and adds a Mark.
**Bar: Rebounds** [B5.12]. Bounces this fight (0 to 20), +1% damage per count; some skills cost Rebounds. Drains slowly out of combat.
Main attack, Skip Stone: held, 2 MP, 500 ms. All skills play shoot.

| Skill             | What it does                                              | Max | Tag                        |
| ----------------- | --------------------------------------------------------- | --- | -------------------------- |
| Skip Stone (main) | +1 bounce at levels 10 and 20                             | 30  | [new: bouncing projectile] |
| Triple Bank       | Bounces off 3 targets then returns to you; costs Rebounds | 25  | [new: return projectile]   |
| Glue Stone        | Slows and sticks; a bounce spreads it                     | 25  | [today]                    |
| Glow Pebble       | Lights a target: allies deal +10% to it, it cannot hide   | 20  | [today]                    |
| Lucky Flick       | Passive: 8% of hits drop a bonus (crit, coin)             | 20  | [new: random hit triggers] |
| Ring Around       | 6 stones in a circle that bounce between enemies          | 20  | [today]                    |
| Trick Shot        | Fire off a wall or prop; sure crit if it bounced          | 15  | [new: wall bounce]         |
| Spark Stone       | Stuns on the second bounce                                | 15  | [today]                    |
| Gift Stone        | Bounce that lands on an ally: speed buff 5 s              | 15  | [new: ally buff on bounce] |
| Quick Fingers     | Passive: shots 15% faster, bounces keep 90%               | 20  | [today]                    |

**SP 120 against 205 levels.**
**Builds:**

- _Pinball:_ Skip Stone 30, Triple Bank 25, Ring Around 20, Quick Fingers 20, Lucky Flick 20, Glue Stone 5.
- _Helper Pitcher:_ Skip Stone 25, Glue Stone 25, Glow Pebble 20, Gift Stone 15, Lucky Flick 20, Quick Fingers 15.
- _Wall Trickster:_ Skip Stone 30, Trick Shot 15, Spark Stone 15, Glue Stone 25, Triple Bank 20, Quick Fingers 15.

**Role:** crowd damage, marking targets for the party. **Art:** slingshot frames, stone sprite, bounce flash, glue, glow, spark effects, coin drop.

### Specializations at 70 (Ricochet)

**CAROM** (bounce master). Mechanic: a bounce count adds +5% damage to the next shot.

- Perfect Bank: bounce off the wall at 100% damage. [new: wall bounce]
- Hall of Mirrors ★: stones circle the party. [new: ally aura zone]
- Rebound Fountain: stones return as a fan. [new: return projectile]
- Angle Sense: shows the path. [today]
- Last Bounce: final bounce hits 3x. [today]
- Builds: _Geometer_ (Perfect Bank, Angle Sense, Last Bounce); _Fountain_ (Rebound Fountain, Hall of Mirrors, Last Bounce).

**PRANK** (trickster). Mechanic: debuffs on a target spread by bounce.

- Sticky Mess: area slow. [today]
- Dazzle: confuse 3 s. [today]
- Greased Floor ★: enemies slip. [new: damage zone]
- Jester's Cheer: party speed buff. [new: ally aura zone]
- Bait and Switch: swap places with a decoy. [new: decoy]
- Builds: _Nuisance_ (Sticky Mess, Dazzle, Greased Floor); _Cheer Squad_ (Jester's Cheer, Bait and Switch, Sticky Mess).

**WINDFALL** (luck). Mechanic: each shot rolls a bonus; misses stack luck. [new: random hit triggers]

- Double or Nothing: shot deals 0 or 3x. [new: random hit triggers]
- Lucky Streak: stacked crit chance. [today]
- Golden Pebble: bonus loot on a kill. [new: loot bonus]
- Fortune Ring ★: party crit up 10 s. [new: ally aura zone]
- Jackpot: full lucky roll, long wait. [new: random hit triggers]
- Builds: _Gambler_ (Double or Nothing, Jackpot, Lucky Streak); _Lucky Charm_ (Fortune Ring, Golden Pebble, Lucky Streak).

---

# 6. ARCANE: the Sparkbound

## 6.1 Base job at 10: SPARKBOUND (10 to 29)

**Fantasy.** Picks loose magic out of the air as it fights and throws it back. Every hit gathers a mote; every skill spends motes.
**Weapons:** staves, wands, crystals, canes. **Stats:** Arcana, then Spirit (wand users may lean Finesse; crystal and cane users may lean Spirit).
**Core mechanic: Motes.** A 1-mote key works at base power. Big keys spend every mote and gain +12% power per mote (max 5).
**Bar: Motes** [B5.12]. 0 to 5, starts empty, drains 1 mote every 4 s out of combat. Every spender below needs this bar.
**Poses:** staff spellcast (simple) or big thrust (others), wand slash, crystal big thrust, cane thrust. "Weapon pose" means the held weapon's own.

**Main attack, Mote** (held):

- Staff: one slow bolt, line, pierces 2, 1 mote per cast that hits.
- Wand: fast small bolt, 40% less damage, 1 mote per 2 hits.
- Crystal: short wide pulse, up to 3 targets.
- Cane: short rap that pushes a little.

| Skill        | What it does                                   | Max | Tag            |
| ------------ | ---------------------------------------------- | --- | -------------- |
| Glim Burst   | Spends all motes: circle blast, +12% per mote  | 15  | [B5.12]        |
| Needle Light | 1 mote: piercing line                          | 10  | [B5.12]        |
| Spark Chain  | 1 mote: bolt jumps to 2 more enemies           | 10  | [today]        |
| Soft Shove   | 1 mote: ring that pushes enemies back          | 10  | [B5.12]        |
| Drift Step   | Short dash, spark trail that hurts             | 10  | [today]        |
| Bright Skin  | 1 mote: small self shield 6 s                  | 10  | [B5.13 shield] |
| Tether       | Slows one enemy 30% for 4 s, pulls it a little | 10  | [new: pull]    |
| Kindle       | Instantly gather 2 motes, 12 s wait            | 10  | [B5.12]        |
| Mote Sip     | Passive: main attack hits return a little MP   | 15  | [today]        |
| Focus Weave  | Passive: Arcana damage, bigger per mote held   | 20  | [B5.12]        |

All skills use the weapon pose. **SP 60 against 120 levels.** Seven cheapest cost 70, so at most 6 can be maxed.
**Builds (60 SP):**

- _Burster:_ Glim Burst 15, Kindle 10, Focus Weave 20, Mote Sip 15.
- _Skirmisher:_ Drift Step 10, Spark Chain 10, Tether 10, Needle Light 10, Focus Weave 20.
- _Sipper:_ Bright Skin 10, Mote Sip 15, Soft Shove 10, Focus Weave 20, Kindle 5.

## 6.2 Branch SKYLOOM (30 to 69; staves)

**Pitch.** Weave weather on the ground and win by standing the enemy in it.
**Weapons:** staves (simple: spellcast; others: big thrust). **Stats:** Arcana, Spirit.
**Core mechanic.** At most 2 weather zones at once; a third replaces the oldest. The main attack hits +25% harder inside your zones. [new: lingering zone]
**Bar: Pressure** [B5.12]. Fills each second an enemy stands in your zones; Squall spends it all.
**Phone bar:** Rainmark, Static Field, Squall, Thunder Peal, plus Gust Line or Cloudstep.

| Skill            | What it does                                     | Max | Tag                                  |
| ---------------- | ------------------------------------------------ | --- | ------------------------------------ |
| Mote bolt (main) | Slow bolt, pierces 2                             | -   | [today]                              |
| Rainmark         | Rain zone: slows 20%, ticks damage               | 20  | [new: lingering zone]                |
| Static Field     | Shock zone: ticks, stuns at its end if 3+ inside | 20  | [new: lingering zone]                |
| Gust Line        | Wind line pushes enemies out of or into a zone   | 20  | [today]                              |
| Squall           | Spends all Pressure: huge circle at your zones   | 20  | [B5.12]                              |
| Cloudstep        | Dash from zone to zone, hits on the way          | 20  | [new: zone dash]                     |
| Thunder Peal     | Hold to charge: bolt, strike, storm              | 20  | [B5.11 charge stages]                |
| Weather Eye      | Passive: zones grow and last longer              | 20  | [today]                              |
| Calm Pocket      | Ally-only zone: less damage taken, small regen   | 20  | [new: ally-only zone]; regen [B5.13] |
| Lightning Rod    | Marks one enemy; bolts chain to it               | 15  | [today]                              |
| Overcast         | Toggle: zones last 50% longer, MP per second     | 15  | [today]                              |

**SP 120 against 190 levels** (ten skills plus the main attack).
**Builds:**

- _Zone Farm:_ Rainmark 20, Static Field 20, Weather Eye 20, Overcast 15, Squall 20, Gust Line 15, Cloudstep 10.
- _Lightning Hunter_ (bosses): Lightning Rod 15, Thunder Peal 20, Gust Line 20, Cloudstep 20, Squall 20, Rainmark 15, Static Field 10.
- _Shelter Keeper:_ Calm Pocket 20, Weather Eye 20, Rainmark 20, Gust Line 20, Overcast 15, Static Field 15, Squall 10.

**Role:** area damage and control; the party fights inside your zones. **Art:** rain cloud and drops, static ring, wind line, lightning fork, calm dome (start from the magic pack's ice and fire sheets, to be checked).

### Specializations at 70 (Skyloom)

**THUNDERHEAD** (one storm of many strikes). Mechanic: Charge. Peal stages stack and Squall keeps one stage.

- Anvil Bolt ★: hard bolt, long stun at full charge. [B5.11 charge stages]
- Forked Sky: one strike splits to 4 enemies. [today]
- Ball Lightning: slow orb that zaps nearby. [today]
- Thunderclap Ring: knockback and deafen. [today]
- Storm Eye: passive, crits more inside your own zone. [today]
- Builds: _Single Strike_ (Anvil Bolt, Storm Eye, Forked Sky); _Orb Mage_ (Ball Lightning, Thunderclap Ring, Storm Eye).

**RIMEFALL** (cold that stacks and shatters). Mechanic: Frost layers (up to 5); the 5th shatters.

- Hoarfrost: zone adding a layer each second. [new: lingering zone]
- Shatter Burst ★: pops every layer on screen. [today]
- Ice Lane: frozen line that slides enemies. [new: slide effect]
- Cold Snap: short stun on a layered enemy. [today]
- Glass Fall: shards fall from the zone. [today]
- Builds: _Shatterer_ (Hoarfrost, Shatter Burst, Glass Fall); _Slider_ (Ice Lane, Cold Snap, Hoarfrost).

**DUSTDEVIL** (wind and grit; replaces the gravity well, which Deepwater already owns). Mechanic: Veil. Zones fill with dust: enemies inside miss more and are pushed to the edge.

- Grit Wall: dust zone, enemies inside miss more. [new: lingering zone]
- Whirl Away ★: moving spin that carries small enemies. [new: carry effect]
- Eye Sting: blinds one enemy. [today]
- Scour: hits everything inside a zone at once. [today]
- Settle: dust falls, slowing everything below. [today]
- Builds: _Blinder_ (Grit Wall, Eye Sting, Scour); _Herder_ (Whirl Away, Settle, Grit Wall).

## 6.3 Branch TWINFLICK (30 to 69; wands)

**Pitch.** Fast hands that chain three different casts into a prism burst.
**Weapon:** wand (slash). **Stats:** Arcana, Finesse.
**Core mechanic: Tints.** Each skill leaves a tint (red, blue, gold). Three different tints in a row trigger a free Prism Burst. Repeating a tint resets. [new: tint tracker]
**Bar: Tints** [B5.12]. Shows your last three tints as three small lights.
Main attack: fast slash bolt, about 3 hits a second.

| Skill       | What it does                            | Max | Tag                 |
| ----------- | --------------------------------------- | --- | ------------------- |
| Red Flick   | Two fast fire bolts (red)               | 20  | [today]             |
| Blue Skip   | Blink behind an enemy and slash (blue)  | 20  | [today]             |
| Gold Snare  | Holds one enemy 1 s (gold)              | 20  | [today]             |
| Prism Burst | After 3 tints: nova of all three kinds  | 20  | [new: tint tracker] |
| Needle Rain | Fan of needles, 3 charges               | 20  | [today]             |
| Double Cast | Leaves a double that bursts after 2 s   | 15  | [today]             |
| Quick Hands | Passive: attack and cast speed          | 20  | [today]             |
| Mirror Hex  | Next hit taken comes back as a bolt     | 15  | [new: reflect]      |
| Spark Leech | Passive: hits give MP and a little life | 20  | [today]             |
| Overdrive   | 8 s: shorter waits on every skill       | 15  | [today]             |

**SP 120 against 185 levels.**
**Builds:**

- _Rainbow Dancer:_ Red Flick 20, Blue Skip 20, Gold Snare 15, Prism Burst 20, Quick Hands 20, Spark Leech 15, Needle Rain 10.
- _Needle Storm:_ Needle Rain 20, Quick Hands 20, Overdrive 15, Spark Leech 20, Red Flick 20, Prism Burst 15, Blue Skip 10.
- _Trickster:_ Double Cast 15, Mirror Hex 15, Blue Skip 20, Gold Snare 20, Quick Hands 20, Red Flick 15, Overdrive 15.

**Role:** single-target burst and picking off dangerous enemies; fragile and fast. **Art:** red, blue, gold wand glow, player double, prism nova, needle.

### Specializations at 70 (Twinflick)

**REPRISE** (every cast comes back). Mechanic: Echo. Your last skill repeats at 40% when the next one lands.

- Encore ★: doubles the next skill. [today]
- Ring Back: the echo hits again at the target's side. [today]
- Slow Echo: the repeat reaches farther. [today]
- Cut Short: one skill's wait is halved. [today]
- Afterglow: passive, echoes cost no MP. [today]
- Builds: _Echo Chain_ (Encore, Ring Back, Afterglow); _Quick Echo_ (Cut Short, Slow Echo, Encore).

**TALLYMARK** (mark, then pop; replaces Needlepoint). Mechanic: each hit leaves a mark; the 4th pops them.

- Pin: adds 2 marks. [today]
- Pop ★: pops all marks for bonus damage. [today]
- Thread: marks jump on death. [today]
- Fine Edge: passive, crit on marked enemies. [today]
- Hairline: a perfect line of hits. [today]
- Builds: _Popper_ (Pin, Pop, Fine Edge); _Spreader_ (Thread, Pin, Hairline).

**SPECTRUM** (swap element every cast). Mechanic: each tint gets a bonus effect.

- Red Heat: burns more. [today]
- Blue Chill: slows more. [today]
- Gold Sting: light stun. [today]
- Full Spectrum ★: all three at once. [today]
- Hue Shift: swap tint without casting. [new: tint tracker]
- Builds: _Painter_ (Hue Shift, Full Spectrum, Red Heat); _Chiller_ (Blue Chill, Gold Sting, Hue Shift).

## 6.4 Branch HEARTHKEEPER (30 to 69; crystals, canes)

**Pitch.** Keeps friends alive with warmth won in the fight, and pushes back with a rap. This is the only heal-and-shield branch, so its role must stay.
**Weapons:** crystal (big thrust) or cane (thrust). Pick a focus at 30; changing costs an AP reset scroll. The focus boosts its own pair of skills 15%: Flare for crystal, Steadfast Rap for cane. Every skill plays the focus's own pose.
**Stats:** Spirit, then Arcana (crystal) or Vigor (cane).
**Core mechanic: Glow.** The main attack hurts enemies and warms allies; each hit fills Glow; a heal or shield spends it to grow. Healing is paid for by fighting.
**Bar: Glow** [B5.12]. 0 to 100, drains slowly out of combat, Mend Light spends it.
Main attack: Crystal Pulse (wide, 3 targets) or Cane Rap (short, pushes, small self shield).

| Skill         | What it does                                | Max | Tag                   |
| ------------- | ------------------------------------------- | --- | --------------------- |
| Soft Glow     | Heal-over-time aura on the party            | 20  | [B5.13 tick power]    |
| Mend Light    | Spends Glow: single heal, bigger per Glow   | 20  | [B5.13 heal power]    |
| Shell         | Shield on one ally                          | 20  | [B5.13]               |
| Brighten      | Aura: party damage up                       | 20  | [new: ally aura zone] |
| Dim           | Enemies lose damage and status power        | 20  | [today]               |
| Relight       | Wakes a fallen ally                         | 15  | [B5.13 revive]        |
| Flare         | Blinds and hurts enemies in a circle        | 20  | [today]               |
| Steadfast Rap | Knocks back, shields self                   | 20  | [today]               |
| Warm Hands    | Passive: heals and shields grow with Spirit | 20  | [B5.13]               |
| Tether Light  | Links you with one ally, sharing damage     | 15  | [new: damage link]    |

**SP 120 against 190 levels.**
**Builds:**

- _Lifespring_ (crystal): Soft Glow 20, Mend Light 20, Warm Hands 20, Relight 15, Brighten 15, Shell 10, Dim 20.
- _Shellkeeper_ (cane): Shell 20, Steadfast Rap 20, Tether Light 15, Warm Hands 20, Soft Glow 15, Mend Light 20, Dim 10.
- _Lantern Brawler:_ Flare 20, Dim 20, Steadfast Rap 20, Brighten 20, Warm Hands 15, Mend Light 15, Tether Light 10.

**Role:** healing, shielding and buffs; the group's lifeline. **Art:** glow sphere on crystal and cane heads, warm pulse, shield dome, revive light.

### Specializations at 70 (Hearthkeeper)

**BRIGHTWELL** (heals that keep growing). Mechanic: Bloom. Each heal on the same ally adds a stack (5) of bonus.

- Wellspring ★: big heal over 6 s. [B5.13]
- Overflow: extra healing becomes a shield. [B5.13]
- Pulse Heal: heals everyone near you. [B5.13]
- Dawn Tick: passive, ticks heal more. [B5.13]
- Rekindle: half-HP revive in an area. [B5.13 revive]
- Builds: _Fountain_ (Wellspring, Dawn Tick, Overflow); _Rescuer_ (Rekindle, Pulse Heal, Wellspring).

**IRONGLOW** (shields that fight back). Mechanic: Plate. Shields reflect a little damage.

- Hardlight: shield that hurts attackers. [B5.13 shield]; reflect [new: reflect]
- Bind Shell: shield that also holds enemies. [B5.13]
- Broken Glass ★: a popped shield explodes. [today]
- Rampart Rap: push everyone back. [today]
- Warded Ring: ring shield for the party. [B5.13]
- Builds: _Thorn Shield_ (Hardlight, Broken Glass, Rampart Rap); _Ring Keeper_ (Warded Ring, Bind Shell, Hardlight).

**DAWNMARK** (auras and marks). Mechanic: Beacon. One planted aura at a time. [new: ally aura zone]

- Beacon ★: planted aura, big radius. [new: ally aura zone]
- Rally Pulse: speed up 5 s. [new: ally aura zone]
- Warm Front: resist boost. [new: ally aura zone]
- Sun Mark: marks a target for the party. [today]
- Last Light: passive, the beacon saves one ally once. [B5.13]
- Builds: _Standard Bearer_ (Beacon, Warm Front, Last Light); _Caller_ (Sun Mark, Rally Pulse, Beacon).

---

# 7. What the engine needs, and the art that is missing

## 7.1 Engine

**Already planned (PLAN.md rows):**

- **B5.11 class kit:** forms (Tide, Toll Stroke, Spiral Out, chained Four Winds), charge stages (Pull Back, Cracking Blow, Thunder Peal, Breaker Plant, Cleave Earth), weapon-animation fallback.
- **B5.12 class bars:** Edge, Flow, Wind-up, Glint, Heft, Stones, Spin, Fissures, Measure, Stride, Tide, Sheaves, Line, Momentum, Set, Rebounds, Motes, Pressure, Tints, Glow.
- **B5.13 healer kit:** heals, shields, ticks, revive, cleanse (Hearthkeeper, Slackwater, Lodestone Lock, Sheafbearer self-heal).

**New engine groups (build each once, used by many skills):**

1. Bonus damage by distance (Tip Ring). The most important Reach need. List first.
2. Bars with new fill rules: by distance moved (Stride), by standing still (Set), swinging on a timer (Tide).
3. Hold-to-charge windup (Downfall).
4. Pull and drag, and pulling zones (Pull Current, Undertow, Hook Pull, Tether).
5. Taunt and decoy (Anchor Call, Rampart Slam).
6. Ally aura zones and barriers (Cairn Shelter, Pace Setter, Beacon, Wall Frame).
7. Damage link and damage store (Lodestone, Tether Light, Answer Cut).
8. Reflect (Mirror Guard, Grudge, Mirror Hex).
9. Dodge trigger and dodge reset (Echo Step, Answer Point, Still Pond, Slipstream).
10. Short untargetable state (Updraft).
11. Stealth and decoys (Hush, Vanishing Fire, Blur Step).
12. Projectiles: thrown spear, boomerang axe, bouncing and returning stones, wall bounce.
13. Random hit triggers (Lucky Flick, Windfall).
14. Tint tracker (Twinflick, Spectrum).
15. Lingering and follow zones, damage zones, ally-only zones (Skyloom, Ringblade).
16. Free-cast status, no-flinch state, self root buff, front block buff, projectile block, damage over time.
17. Fire element on spears (check the skills README first).
18. Club and boomerang: reverse slash in importer and player.

## 7.2 Art missing

- **Check first:** are katana, scimitar, saber, rapier and glowsword big slash sheets imported? Is the magic pack's ice and fire sheet there? I did not verify these.
- **Effects per job:** wind arc and gale ring; ground crack and wind-up aura; light wave, prism cone, echo copy; stone chips and planted shield; chain trail and spin ring; crack decal and dust; thrown spear, landing ring, speed lines; wave ring, water streak, flame line; arc swipes and Sheaf pips; arrow trails; slingshot frames, stone, bounce flash; rain, static, lightning, calm dome; wand tints, prism nova; glow sphere, shield dome, revive light.
- **HUD:** a small bar or pip row for each of the 20 bars (reuse one bar style, change colour and icon).
- **Sprite sheets:** recurve and great bow, crossbow final frames, standing shield prop, club reverse slash.

---

# 8. How to pick

Go base by base, then branch by branch. For each job, mark one word:

- **Keep:** build as written.
- **Cut:** drop it. Its weapons move to a sibling branch.
- **Change:** say what (name, mechanic, weapon).

Suggested order of work: bases first (one per class of weapon), then branches after the test, then specializations at 70 after the branches prove fun. All specs are written down so nothing is lost, but none need building yet.

Overlaps I already removed: Heft (Hewer now uses Wind-up), Needlepoint (now Lancet, Stilltip, Tallymark), Gleaner (Reach branch is Sheafbearer, Arcane base is Sparkbound), Afterimage (Echo Step, Slipstream, Double Cast), gravity well (Arcane uses Dustdevil), Cyclone (Windcut uses Wind Ring, Heavy uses Eyewall). Role jobs removed: ranger-style Streak pitch, rogue Dusk Knife (now Quietedge), paladin Wallblade (now Answerblade), dragoon Skyhook (now Updraft), spear healer (now Slackwater wards), death-knight Tithe (now Lean Season).

## Questions (at most 5)

1. **The 70 band.** Levels run to 200 with advancements at 10, 30, 70 and 120 (the brief), so the 70 band is 70 to 119 and earns about 150 SP: each specialization needs about 10 skills of its own for the unmaxed rule. _Recommended: yes, written with the full numbers after you pick._
2. **Build specializations now or later?** _Recommended: ship bases and branches first; build the 70 specs one at a time after the test._
3. **Support features (ally auras, taunts, links).** They need new engine work and are used by many jobs. _Recommended: build one ally aura zone and one taunt first, and keep the rest as written._
4. **Club and boomerang.** They wait for the reverse-slash addition. _Recommended: do the importer addition early; it unlocks Tollbearer's club path and Faultbreaker's club._
5. **Healing.** Hearthkeeper is the only full healer; Slackwater and Lean Season add small amounts. _Recommended: keep Hearthkeeper as the one heal-and-shield branch, and keep the others' healing small._

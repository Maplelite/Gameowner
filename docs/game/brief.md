# Sample game brief

The owner's requirements for the sample game, which shows everything the engine can do.
B9.1 turns this (and the first ideas in [ideas.md](ideas.md)) into the full game plan (world, story, classes, items, monsters, quests,
economy) in this folder; B9.1b to B9.1g build it in the editor.

## What it is

- **A full game**, as intricate as a real MMORPG, not a demo (owner, 30 October: "Just
  because I say test game doesn't mean I want it any less intricate than a real MMORPG.
  The test game needs to be a FULL game").
- **A combination** of three things (owner, 30 October): the look of the owner's reference
  shots (tile art under a tilted 3D camera with depth blur, fog, light rays, glows,
  particles and shadows: [visual reference](../design/visual-reference.md)), MapleStory's
  systems and formulas, and The World of Magic's factions, PvP battlefields and guild sieges.
- **A fourth reference (owner, 5 November):** "Another game to refrence is the old version of
  ragnarok online", then: "Mvp bosses are just area bosses, we have auction house and cards
  could be cool but we need more use. More use it as refrence when building the game style
  like maplestory. They are very similar gameplays." So classic Ragnarok Online is a style
  reference beside MapleStory (2D sprite characters on 3D maps, the feel of play), not a list
  of systems to add: its MVP bosses are our field bosses, its vending is covered by the auction
  house, and monster cards are a maybe for later, only if they get enough uses. Earlier answers
  stand. As with the other references, nothing of its art, names or characters is copied.
- **References, not templates** (owner, 5 November: "You are following maplestory too closely,
  its a refencem"): MapleStory, The World of Magic, classic Ragnarok Online and the reference
  shots inspire the game; its own design decides. Where an owner answer names one of them, that
  answer is the starting point, not a rule to copy everything from that game.
- **LPC art only**, from the credited packs in `assets/lpc-packs/`.

## World and maps

Owner, 30 October: "Structure the beginning like MapleStory where there is a small island
you can't get back to. I want the world like MapleStory and the maps like TWOM."

- **A starter island**, like MapleStory's: new characters begin on a small island with its
  own tiny town, a few gentle hunting maps and the tutorial quests. When they leave (a ship,
  around level 8 to 10 and the first advancement, to the kingdom of the faction they pick as
  they leave), they cannot come back: the way off is
  one-way, and the way on is closed to anyone who has left. The engine side: a portal or NPC
  travel whose requirement is a condition on a character flag set on departure (quests or a
  character variable), checked by core-world's portal requirements.
- **The world like MapleStory**: continents and regions, each with a hub town and chains of
  hunting maps leading out from it, level bands rising with distance from town, ships and
  other travel between continents, and towers or dungeons between regions.
- **The maps like The World of Magic**: wide fields under the tilted camera, joined at their
  edges by portals, towns with NPCs around a square, and the look of the reference shots.

## Levels

- Content all the way to level 200, dense to level 120: every level band up to 120 has
  hunting grounds, quests, gear and a dungeon; 120 to 200 has fewer but complete bands.
- Job advancements at 10, 30, 70 and 120 (Appendix A.2), all four classes (Warrior,
  Magician, Bowman, Rogue) with every tier and branch.

## Skills

Owner, 30 October: "Use the classic MapleStory way with mastery books for last job".

- Skill points come with every level and are spent in the skill window, per job tier, as in
  classic MapleStory; skills open when the character reaches their job.
- The last job's skills (level 120) start capped below their maximum, for example 10 of 30,
  and a few at 0 so a book comes first. Mastery books raise the cap (to 20, then 30), each
  with a success chance and a required level in that skill, used up either way. They drop
  from bosses and high-level monsters and trade on the auction house. Exact numbers come
  from the research in B9.1.

## Class ideas from the owner

### Splits at every advancement

Owner, 5 November: "Cleric should have a branch at 70 to go light or dark", then: "Its not
finalized other classes dont split at 70? I want splits available at all advancement levels." And: "The dark path is necromancer".
Then: "Im not saying they all split always, im saying they can." So any job advancement (30, 70
or 120; the class itself is picked at 10) can split a path when that suits the class, and most
paths need not; the Cleric's Light or Dark choice at 70 is one example: the Dark path is the
Necromancer below. The classes module already has branching job trees (B3.5), so this is class
content in B9.1, not engine work; B9.1 proposes the trees to the owner.

### Necromancer (the Cleric's Dark path from 70)

Owner, 5 November: "My idea for one of the LATE mage classes- a necromancer that has a skill
for you to capture a monsters soul at a chance- when it is captured you can summon an undead
version of it based on what soul you have equipped. Monster souls are kept permanently.
Bosses are harder to capture. Get bonuses based on what soul you use. Allow greater and
lesser summons and other skills related to souls."

- **Getting souls (not final):** the first idea was a skill that captures a monster's soul at
  a chance (bosses much harder); the owner then asked: "Maybe have souls drop at a very low
  rate or craftable instead of capturing?" The engine supports all three (a capture effect,
  soul items that drop at a very low rate, and soul recipes), and the game picks which.
- **A soul collection kept for good, per character** (owner, 5 November: "Souls are kept per
  character"): each soul kind gained is kept permanently on that character, like a collection
  book.
- **An equipped soul:** the necromancer equips one soul (or a few) at a time. Its summon
  skills raise an undead version of that monster (its own sprite with an undead tint and a
  ghostly effect, artist art only; its skills and stats scaled from the monster), and the
  soul gives its own bonus while equipped (a stat, an element, a resistance).
- **Lesser and greater summons:** lesser summons are quick, short-lived and cheap; greater
  summons are stronger, longer and on a cooldown, and only from souls of stronger monsters.
- **Other soul skills:** for example spending a soul charge to heal or explode a summon, a
  soul shield, or a buff from the equipped soul. The full list comes with the class design.

The engine side (capture with a chance per monster rank, a permanent soul collection, an
equipped soul with bonuses, and summons built from a monster's own look and skills) is
block B5.8b in PLAN.md; the class itself is designed with the class trees (B9.1). Open
details for the owner, asked when the block comes up: how souls are gained (capture, drops or
crafting), how many can be equipped at once, and whether a soul gained again grows stronger.

## Classes and stats for the test (owner, 5 November)

From the class menu (docs/game/class-concepts.md) the owner picked five role stats (Might,
Finesse, Arcana, Spirit, Vigor) and "5 broad that split", then "Cleric should be a branch of
mages", and then "Base archetypes- melee, ranged, magic- each can
specialize": three base archetypes picked at 10, melee (Warden, Lancer, Bloodbinder, Gloamblade,
Duelist at 30), ranged (Galestrider, Siegewright) and magic (Spellweaver, Skybinder, Chronomancer,
Cleric), the Cleric splitting again at 70 into the Dawnkeeper or the Necromancer. Each job has more
skills than its skill points reach before the next advancement, so players choose builds. Gear is "primarily based on 1st job", with
exceptions for very high level gear or gear that would break another class. Each class has its
own bar, and heals grow with Spirit. The faction is chosen at the end of a quest line on the
island that lets the player talk to each recruiter and hear their kingdom's story (skippable at
level 10). Details in docs/owner-answers.md (5 November, 23:10).

## Lore

- **Kichi**, a magical black and white tuxedo cat, is part of the story (owner, 30
  October). Kichi needs a tuxedo-coloured cat: a recolour of the LPC cat sheet
  (`assets/lpc-packs/lpc-cats-and-dogs`) with a palette, credited like the source.
- **Factions**, in The World of Magic's style: a faction choice, faction ranks and points,
  two-faction PvP battlefields and guild sieges. Owner, 5 November: "Faction choice when
  leaving the first island" and "Factions go to their own kingdoms after first island": the
  player picks a faction when leaving the starter island (after the class pick at 10), and the
  ship takes them to that faction's own kingdom, with its own capital, towns and hunting
  grounds. This replaces the choice at level 30.

## Size (at minimum)

Two to three times the first proposal (owner: "About 2-3x that size at minimum"):

| Part                 | First proposal | Target   |
| -------------------- | -------------- | -------- |
| Towns                | 4              | 8 to 12  |
| Hunting maps         | about 30       | 60 to 90 |
| Dungeons with bosses | 6              | 12 to 18 |
| Field bosses         | 3              | 6 to 9   |
| PvP battlefields     | 1              | 2 to 3   |
| Guild halls          | 1              | 2 to 3   |

## Performance

Every effect stays on, on phones too (owner, 30 October: "rather than making effects worse
just have options for fps"). The player picks 30, 60 or 120 frames a second (where the
screen allows it). The owner's Galaxy S25 Ultra holds 60 in its browser with the full
atmosphere on every map of the game; weaker phones hold a steady 30. See B2.19 and B11.1.

# Plan (written by the planner)

> **CONFIRMED by the owner, 17 November 2026, 11:41 PST** ("Yes. Okay. Start working").

Two lanes. Top unchecked item of a lane is next; one item at a time per lane. Each lane's own
session ticks its own items (`[x]`) and adds nothing else. Anything ambiguous goes to the
owner as a question, through the planner.

## The owner's answers (17 November)

- Order: the engine gap review comes first.
- Game: built to **level 40 for now**, level 50 later. Maps matter little: each map the right
  size for what it is, with the right base tile for its biome; no polish pass. **Kingdoms are
  massive** (full castles, courtyards, rooms); monster maps are large too.
- Game focus: **every monster, lore, hundreds of quests, drop lists, and crafting data**
  (crafting will be adjusted a little later).
- **First job advancement stays at level 10, but at the player's Kingdom**, not on the tutorial
  island. **Ferries open at level 7.**
- Engine features go into the game **only where they belong**; none is added just to prove it.
- Crafting like MapleStory Classic's Crafting Journal (owner's picture): at an NPC, a tab per
  profession with level and % bar, levels rise automatically (no rank names), locked recipes
  with a lock, an optional additive item, quantity and Craft All, and recipes learned from
  items.
- Emotes and sitting on furniture are skipped.
- **Core modules first** (PvP, guilds, crafting journal, trade and auction, rankings and
  titles, channels), then the full review, then the rest. **The game maker waits until the
  review is done, except lore, which it starts now** (owner, 17 November: "Have it start making
  lore for building quests"). Housing and marriage come after the review. **Class kit II waits** until the
  game needs it.
- Old rows in docs/PLAN.md: the coder checks each; the planner shows the owner the list before
  any is marked dropped.

- **The game's design already exists; build from it**, with today's answers on top:
  docs/game/opening.md (the world 1 to 40: Firstlight Isle, Aurenhold, Solmara, the Ashfen;
  monsters, bosses, dungeons, pacing), docs/game/jobs.md (**the classes: ours, the ones in the
  game's code, Whetborn, Tollbearer, Longhand and the rest**; opening.md's Sworn, Adept, Scout,
  Prowler and Cleric are out of date), docs/game/brief.md, ideas.md, class-concepts.md,
  weapons-and-stats.md, twom-maps.md, docs/owner-answers.md, docs/issues-own-game.md,
  docs/conversation-log.md section 9, docs/research/maple-4th-job.md, tools/art/monster-finds.json.
  The old branch `claude/new-session-wqq51f` holds no game plan that own-game lacks (checked
  17 November); it is the hub timeline only.
- **The game is called KichiTale**, subtitle "New world; 2nd chance" (owner, 17 November, 11:34 pm
  PST: "Yes, that is the name of the game."). The engine and editor stay KichiCreator.
- **The game is an isekai** (owner, 17 November, 8:28 pm PST: "this is an isekai- start with a small
  scene of your character dying and then you wake up- and its a new world"): the game opens with a
  short scene of the character dying in their old life, then waking in the new world. The lore and
  the opening (Firstlight Isle) must be brought in line.
- **Each Kingdom is summoning heroes from other worlds, and the players are those heroes** (owner,
  17 November, 8:30 pm PST: "Part of the storyline is that each kingdom is summoning heroes- and
  that is you and the rest of the player's. For the lore."). For the lore.
- At level 10 **the player picks Aurenhold or Solmara** and takes the first job advancement at
  that Kingdom's capital.

## Engine lane (coder)

Owner, 17 November: "We need core modules made before. Finish the core modules then do a full
review. Then you can start working on the rest." The game maker waits until the review is done.

**First, a live fault** (found 17 November, 11:50 PST): after 2026.11.17 the website's folder
`/var/lib/kichicreator/site/versions/server-2026.11.17` (and its source in the app) was a
directory with mode 0644 (no x bit), so the stylesheet, script and art answered 404 while the
page, read once into memory, still showed. The owner fixed it by hand (`chmod` of every folder
without u+x); the next update or website release would break it again.

0. [x] **X1 Website files unreadable after an update** (fixed and merged 17 November; release waits on the owner): find where a directory gets mode 0644
       (the release zip's directory entries, tools/server-app/build.mjs, install.sh's unzip,
       fs.cp in packages/agent/src/site-versions.ts copying a bad mode, or update.ts), fix it at
       the source, make ensureSite and installSite give every folder at least 0755, and serve the
       page from disk like the other files (packages/core/src/net/site.ts reads index.html once
       and keeps it, which hid the fault). A test that copies a site with 0644 folders and checks
       site.css answers 200. Then a release.

**Part 1: the core modules, finished** (each with editor, server, client, layout sweep, tests):

1. [x] **C1 PvP** (merged 17 November, about 85%: duels, guild wars and siege wait on C2; the wanted board on C4; drops at death and outlaw penalties on the owner) (B8.2, B8.2b, B8.1b, B8.2c; issues 9): zones and name colours are built; then
       player-killing rules (karma, outlaw penalties, the warning on entering), honor ranks, the
       wanted board, the Ashfen's contested fights.
2. [x] **C2 Guilds** (merged 17 November, about 90%: halls and alliances not built; wars, sieges, duels and arenas held as separate events) (B7.7, B7.8, B7.8b; issues 10): the 16x16 symbol editor and ranks, guild halls,
       alliances and wars.
3. [ ] **C3 Crafting journal** (owner's picture; B6.10b, B6.11; issues 11): crafting at an NPC, a tab
       per profession with level and % bar, locked recipes with a lock, an optional additive item,
       quantity and Craft All, held / needed counts, recipes learned from items; plain levels; a
       gathering node's second item at a small chance (gems, Lightmoss: docs/game/crafting.md).
4. [ ] **C4 Trade, the gold tax and the auction house** (B7.6, B7.6c, B7.10; issues 12).
5. [ ] **C5 Rankings and titles** (B7.13, OG9; issues 16, 17): class, PK, fame, honor, level,
       quests, professions, the Citizens list; titles earned and shown under the name; the same rankings on
       the website's Rankings page (site.js #/rankings, now a maintenance message; B8.20 "public rankings").
6. [ ] **C6 Channels** (B8.15; issues 13), measuring how many players one server holds.

**Part 2: the full review**

7. [ ] **E1 Engine and editor gap review (the owner's "missing links").** Every content type (68
       in modules/\*/src) and every editor tab: (a) the editor can create, edit, validate and
       publish it, (b) the server reads it at runtime, (c) the client shows the result, (d) a test
       proves the chain. Also drive each editor tab in the browser with one row of every type (OG5),
       and the editor's unlaid settings (issues A1, A2). Output `docs/admin/gap-review.md`; findings
       to `inbox-planner.md`.
8. [ ] **E2 Fix what E1 finds, worst first**, each with a test that would have caught it.

**Part 3: the rest** (after the review; the game maker starts then too)

9. [ ] **E7 Monster sheet recipes** (tools/monsters/specs.ts bugs, rest poses, birds landing).
10. [ ] **E8 Drop to ground and always landscape**; **remove the dead Kichi buttons**.
11. [ ] **E9 Switch the live server (OG3), then release.**
12. [ ] **E10 Website and server upkeep**: OG6, update countdown (H4d), the game's own page, OG7.
13. [ ] **E11 Clean docs/PLAN.md**: the coder lists stale rows; the planner shows the owner first.
14. [ ] **Later**: the website redesign (docs/site-redesign.md, mobile mockups in docs/site-redesign/), held until the website's needs are all settled (owner, 17 November); guild wars and sieges, as their own events (owner, 17 November); duels and arenas (owner, 17 November: "Leave out duels for now and arena"); housing and marriage (B7.14, B7.15), Class kit II (B5.11b), pets,
        achievements, the world map.

Engine progress: 149 of 191 rows (78%) by tools/progress/report.py. Lane: 0 of 13 items.

## Game lane (game maker)

Goal: the game from level 1 to 40, its data built properly: every monster, the lore, hundreds
of quests, drop lists and crafting data, on maps of the right size and biome. Never engine,
client or site work: a gap goes to `inbox-coder.md` (and docs/game/requests.md), and the game
maker moves on. Items marked (needs E#) wait for that engine item.

1. [ ] **G1 Audit what exists** (modules/opening, docs/game): maps and their sizes, monsters,
       quests, NPCs, drops, the story so far; write `docs/game/audit.md` with what is wrong or
       thin. The owner says it "is not built properly"; this names how. Any doubt about what to
       keep goes to the owner as a question.
2. [ ] **G2 Bring docs/game/opening.md up to date**: the classes from jobs.md, job advancement at
       the chosen Kingdom, ferries at 7, map sizes (Kingdoms massive: castles, courtyards, rooms;
       monster maps large), crafting as the journal. QUESTION FOR OWNER: the changed layout is
       shown to the owner before maps are made.
3. [ ] **G3 Island fixes**: first job advancement moves to the player's Kingdom (still level 10);
       ferries open at level 7.
4. [ ] **G4 Maps to level 40**: each made at its size with its biome's base tile; no dressing
       pass.
5. [ ] **G5 Every monster 1 to 40**: stats, spawns, bosses (needs E7 for the animal sheets).
6. [ ] **G6 Drop lists for every monster, and crafting data**: professions,
       gathering spots, recipes, recipe items (needs C3).
7. [ ] **G7 Lore**: the world's history, each Kingdom, each region, written in docs/game.
8. [ ] **G8 Hundreds of quests 1 to 40**: main line, Kingdom quests, side quests, repeatables.
9. [ ] **G9 Check like a release**: a bot run through the levels, balance of EXP, gold and drops;
       report to the owner with percentages.

Game progress: unmeasured until G1. Lane: 0 of 9 items.

## Rules

- The game maker never changes engine code; the coder never writes game data.
- Every session asks the owner (through the planner) about anything ambiguous.
- Spend as little as the work allows (CLAUDE.md).

## Owner decisions, 18 November (auction house, storage and bank)

- **Auction house** (C4): buyout only; listings last 48 hours with a small fee kept even if unsold;
  10 listings to start, more with a shop item; opened at an auctioneer NPC. It should be visual:
  an item grid with big icons and grade frames, a category sidebar with icons, a price history
  chart, and a preview of gear on your own character. Search filters: level and job ("usable by
  me"), grade and upgrades, stats (minimums, several at once), price range and seller.
- **Storage and bank (for later)**: both store items and gold. Storage is for one character only;
  the bank is shared by the whole account. (Today's storage is shared by the account, per
  storage-sharing; it becomes the bank, and a per-character storage is added.)
- **Guilds at an NPC (for later)**: founding a guild and joining one happen at a Guild Center
  NPC. Outside a guild, the guild window says something like "You are not in a guild. Visit the
  nearest Guild Center to join or create one."
- **Open question: guilds and the first faction choice** (owner, 18 November). Today invites stay
  within a side and a later side switch leaves the guild, but the first choice (leaving the
  island) keeps the guild, so an island guild can end up holding both sides and sideless members.
  Options put to the owner: (1) no guilds before the faction choice (fits the Guild Center NPCs;
  suggested), (2) the guild takes its founder's side and anyone choosing the other leaves,
  (3) island guilds break up when the founder leaves the island. **Decided (owner, 18 November):
  option 1, and a guild always follows its leader's side**: founding and joining need a side; no
  one of the other side can join; the guild search shows only your own side's guilds; when the
  leader switches sides, the guild moves with the leader and every member who does not match is
  removed with a notice.
- **Island guilds allowed** (owner, 18 November, after the above: "Since it follows the leader's
  side- let beginners make one"): players without a side (on the island) can found and join
  guilds; the guild follows its leader's side, and members who do not match are removed with a
  notice. (To confirm when built: whether members still without a side stay when the leader
  picks one.)
- **Cash shop costumes** (owner, 18 November, changing cash-shop design v4's boxes): base
  costumes sold one by one with a random colour (each colour its own item, e.g. "Wizard Hat
  (Navy)", tradable until worn, then account bound), with a few marked rare colours at half the
  chance and every chance shown; and boxes that hold several costumes in every colour. A Dye
  ticket recolours a costume you own to a random other colour of it (owner: "Dye ticket is
  random"), from the bag (a bound costume keeps its binding). The engine treats both as one kind: a set of
  prizes with some marked rare, rolled when bought (a costume) or when opened (a box).
- **Dye at an NPC** (owner, 18 November): dyeing has its own window at an NPC: choose the costume
  and a Dye ticket, and it is recoloured to a random other colour.
  Dye tickets: Costume Dye (Random), and one per common colour (Costume Dye (Red), and so on); rare
  colours come only from random rolls.
- **No buying honor** (owner, 18 November): honor is never sold; the "buy honor to a middle
  rank" item is dropped from PvP. The cash shop (B7.11) is built in full (shop window, Lumens
  wallet, cash locker, gifts, codes) ready for the Xsolla review; payments go in last.
- **Contested zones** (owner, 18 November): both sides earn EXP there as usual; the side that owns
  the zone gets +10% monster EXP in it (a setting).

## Owner decisions, 18 November (events)

Two kinds of events:

- **Hot time**: scheduled boosts that start and end by themselves on server time. The editor sets
  the days, the start time and how long each lasts. A hot time gives any of: EXP %, drop rate %,
  crafting EXP % and gold from monsters %. Players see a banner and a chat line when it starts and
  ends, an icon on the HUD while it is on, and it is listed on the website's Events page.
- **Seasonal pass**: like a battle pass, free for everyone (no paid track). Daily, weekly and
  seasonal quests, and a little from normal play (monsters, crafting), give pass EXP; 50 levels a
  season; each level gives pass points to spend on any rewards in the season's reward list. A new
  theme every 2 months.
- **Hot time scheduler** (owner, 18 November): easy to use, as a weekly calendar (click to add, drag
  to move, a side panel for the boosts). By default it schedules 4 hot times a day, evenly spaced
  (00:00, 06:00, 12:00 and 18:00 UTC), so every part of the world gets them; each slot's days are
  chosen, for example Sun, Tue, Thu and Sat give EXP and gold, the other days drops and crafting
  EXP. Two hot times with the same boost may not overlap (the editor refuses it). Length: 1 hour
  by default, changeable per slot (owner: "Yes").

## Order, 18 November 11:07 pm (owner)

- Hot time (done, merged 19 November), C5 rankings and titles, the seasonal pass, then the release.
- Then, for a beta ("these are the most important in my opinion. If you can take care of this- we
  could potentially beta"): B7.4b report, block and moderation; B6.5b bonus stat lines on gear; the
  editor on phones.

- **Rankings and titles** (owner, 18 November): a Rankings window in the game with the website's
  boards and the player's own place. Titles come from the top of a board (updated daily, lost on
  dropping), from achievements (kept), and each title's rule is made in the editor; the owner has
  "lots of plans for titles later", so the rules stay open-ended. The player picks one earned
  title to show under the name, or none, in the Character window.

## Later: the owner's design docs (18 November, "this is pretty much all for later")

The design sessions' docs live in the claude.ai Project "Mmorpg maker" and are being copied to
docs/game/design/ (10 so far: plans/battlefield-plan, plans/guild-war-plan, plans/world-40-100, plans/world-maps, the four crafting system docs,
plans/world-atlas, research/battlefield-pvp-systems). Where each goes on this list, after the review:

- **PvP:** Faction battlefield (B8.3b, plans/battlefield-plan.md); Crownhold guild war (B8.3 sieges,
  plans/guild-war-plan.md); their shared engine needs: titles (C5), chat bubbles, name-tag looks,
  XP lock, unions (B7.8b), new scroll kinds and per-stat random gear.
- **World and content:** world-atlas, world-maps, world-maps-added, world-exploration-layout,
  world-40-100, world-monsters-by-map, enemy-races, travel-network, settlement-npcs (level 40+
  regions, settlements, airships and ferries; engine needs: multi-part raid bosses, 18-player
  raids, tower floors, night-only spawns, underwater maps, timed airship travel, slippery ice; the
  EXP table above 40 needs a retune).
- **Crafting (waits for the owner's go-ahead; needs B6.5b first):** plans/crafting,
  crafting-numbers, crafting-boosters, crafting-consumables (copied 19 November); the full recipe
  lists (crafting-recipes, crafting-recipes-2) are content and stay in the Project until content is
  built. New engine systems they define: optional craft ingredients (a catalyst that rolls grade and
  bonus lines, a gem that adds a fixed stat with a random amount by tier), each lowering success by
  its own penalty that shrinks 1% per profession level, alternately, both lost on failure (half the
  materials too); fixed-stat output without a catalyst; profession EXP from crafts only (half on
  failure) on a 20-level table that opens recipe tiers; dismantling at 20% of the recipe, rounded
  down, with a 10% gold fee; monster-family drops of raw materials and parts replace gathering
  nodes (B6.10d dropped); scribing scroll families and grades unlocked by band.
- **Story and quests:** lore-and-story, main-story-questline, story-entry-points, story-ending,
  side-quests-1, side-quests-2, quest-rewards.

## Order, 18 November about 12:51 pm (owner: "the goal is to get main systems done for a large review")

1. Rest of PvP: wanted board, honor from battlefields and bosses, contested zones (+10% EXP to the
   owner side), PvP window browser test.
2. Guilds at the Guild Center NPC, following the leader's side; island guilds; side-only search.
3. Storage (per character) and bank (per account).
4. ~~C3 crafting journal~~ (owner, 18 November: "Skip crafting until we dial it in more"; after the review).
5. Hot time with its weekly calendar.
6. C5 rankings and titles; C6 channels.
7. Seasonal pass.
8. The full review (E1/E2).
   After the review: cash shop payments (Xsolla), the zoomed-out website background and the other
   website pages, the editor on phones (a known bug, owner: less urgent for now).

- **Wanted board** (owner, 18 November): a Wanted Board NPC in each town; a player may post a
  bounty on anyone who killed them in PvP in the last 24 hours; at least 10,000 gold; whoever kills
  the target collects every bounty on them, less the gold tax, by mail (not the poster, nor the
  target's party); unclaimed after 3 days it returns to the poster by mail, less the tax.
- **Guild Center** (owner, 18 November): founding a guild and applying to one happen at a Guild
  Center NPC: a list of the guilds of your side (name, level, members, notice), an application,
  and the master or officers accept it in the guild window. Invites from the player menu still work
  anywhere. When an island guild's leader picks a side, members still without a side stay until
  they pick one; whoever picks the other side is removed with a notice.

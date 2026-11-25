# Open issues and asks, by importance (owner, 15 November)

Rule (owner, 15 November): "actual issues are identified and fixed before adding anything new always."

## A. Broken now (fixed first, in this order)

1. ~~Updating is unreliable~~ (fixed, 15 November, releases f and g): the release list is checked again after a
   restart; the Server page shows the update's progress and how it ended; the release carries the first island's art
   (its absence stopped the new version's game); the seed brings new content into a world that has the old one.
2. ~~Lag with one player~~: fixed (release e: no Nagle delay on the game connection; owner, 15 November: "Lag is fine right now").
3. ~~Google and Discord sign-in cannot be found~~: it exists, in the editor's Settings, Accounts group, Sign-in
   (moving it is item 17).
4. ~~The website goes down while the game server updates~~ (built, release h; on after the install command runs
   once): Caddy answers the website from the app's copy while the app restarts.
5. ~~"Wrong password" right after making an account~~: not a bug (owner, 15 November: "It was my error").
6. ~~Mail does not send~~: later (owner, 15 November: "Skip mail- ill set up server later").
7. ~~Tidewick is still the old town's layout~~: rebuilt as an all-new town (release i).

## A2. Found in play (fixed next)

8a. ~~Kichi shows in several places at once~~: fixed; her walk and its road spots end with the first quest.
8b. ~~Name tags float~~: fixed; NPC names hang under their feet like players', the marker stays over the head.
8c. ~~Beginners need more than Swing~~: done; Swing removed (the basic attack is the attack), Heavy Blow, Second
Wind and Quick Feet, five levels each, from level 1.
8d. More object variety: moved to C (owner, 16 November: "isnt right now").

## The list from here (owner, 16 November: "Skip 3 and 4- and then continue. Push release every 2 things")

A release goes out after every two items done. Release j (A2 and the website) goes first.

### Bugs

0. ~~A quest that says it is ready cannot be handed in~~ (owner, 16 November): fixed. A quest that collects its own
   quest item (Candles for the Lighthouse collects the star chart) took the item twice at the hand-in and was undone;
   quests/test/quests.test.ts checks it.

1. ~~Skills hidden, and "learned" tied to skill points~~ (old list 8, B5.4f): done, each skill has its own Learned
   switch.
2. ~~Windows poorly sized on a phone~~ (old 13) and ~~item edits not reaching copies players have~~ (old 17): skipped
   (owner, 16 November).
3. ~~Putting things on the touch skill bar~~ (old 12): built and tested (the bar menu, tests/e2e/bar-menu.test.ts).

### Server and website

4. ~~The admin menu in two sections, Server and Website~~: done, each part opening and closing.
5. ~~A website back end for the admin~~: done for the front page, news and links (Admin, Website); images wait
   for image settings on the website.
6. **Automatic updates** as an option of the server, with an update scheduler (H4c) and maintenance mode during
   updates (H4d).
7. **Admin settings out of the editor**: sign-in providers, mail and the other server settings move to the website's
   admin panel.

### Core systems

8. **Guilds and PvP parts 1 and 2** brought over from worker/rv-b77a and worker/rv-b82a (the hub timeline), with tests.
9. **PvP**: player-killing rules (purple and red names, karma, outlaw penalties, the warning on entering), honor and
   honor ranks, the kill log (B8.2, B8.2b, B8.1b).
   The owner's rules of 16 November (agreed; build to these):
   - Zone types, set per map:
     - Tutorial island (no factions): no PvP at all.
     - Faction safe zone (a faction's cities, villages, kingdoms and the first low-level maps by its first city): its
       owners attack enemies who come in with no colour change, and so do its guards; enemies cannot attack there.
     - Normal PvP zone (lower-level faction PvP): either side attacks the other, with the pink and red rules.
     - Contested zone: either side attacks the other; control goes every 4 hours, with an announcement on those
       maps, to the faction whose players earned the most EXP in that map in those 4 hours (a tie or no EXP keeps
       the controller). The controlling faction's names never change colour there; the other faction follows the
       pink and red rules.
     - Lawless zone: enemy side only, with no colour changes.
   - Name colours (normal PvP zones, and the non-controlling side in contested ones): white attacks white or pink:
     turns pink, 10 minutes from the last attack. White attacks red: stays white. Pink attacks white: stays pink,
     the timer restarts. Pink attacks red: stays pink, the timer does not restart. Pink kills white: turns red, 1
     hour of time online from the last kill. A colour and its timer go with the player onto every map; attacks in a
     zone that changes no colours do not restart it.
   - A red name attacking or killing changes nothing: it stays red and its hour does not restart. Killing a pink
     player is mutual: the killer stays (or turns) pink with the timer restarted, never red. Pink and red show over
     every other name colour, staff colours included, and on your own name too.
   - Your own side is always safe: no player-chosen PvP modes; same-side fighting only by duel, declared guild war
     or the siege map.
   - Duels only in arenas, and arenas can have spectators.
   - Guards always attack anyone not of their faction, and only them: red names of their own faction are safe from
     them (owner, 16 November, replacing "guards attack red names on sight").
   - Honor from a kill falls with the level gap (owner, 16 November): full honor up to 10 levels lower; 50% at 11
     levels lower, then 40%, 30%, 20%, 10% at 15 lower, and none at 16 or more lower (what the victim loses then is
     still to settle with the owner).
   - Earlier answers still stand: nothing drops on death unless the editor's
     switch is on; honor rises and falls (more lost by red names).
10. **Guilds**: the 16x16 symbol editor and ranks, then guild halls, then alliances and wars (B7.7, B7.8, B7.8b).
11. **Crafting**: the engine riders (B6.10b grade floor, recipe items; B6.11), then professions, gathering nodes and
    recipes on the island (O38, O39).
12. **The auction house** (B7.10) with the global gold tax (B7.6c).
13. **Channels** (B8.15), measuring how many players one server holds.
14. **Housing** (B7.14): street maps with plots, buying and customizing, yards and farm plots, doors with locks and
    PINs, sitting on furniture.
15. **Marriage with shared houses** (B7.15).
16. **Rankings**: class, PK, fame, honor, level, quests, professions, and the Beginners' **Citizens** list.
17. **Emotes and titles** (OG8, OG9).
    17a. **A salon in each town** (owner, 16 November): change any single part of your appearance for 100 gold, one
    part at a time; every option and colour is offered (ears, tails, hair, skin, eyes and the rest). Clothes can
    only be the basic ones, but in any colour.
    17b. **The character creation screen as a living scene** (owner, 16 November): a real map behind it, with objects
    at their size and depth and the map's atmosphere, drawn large like the character is now, or larger (a custom
    zoom for this screen); the character stands on it. The options come down from the top on the menu scroll with
    its top roller cut off, styled like the website.

17c. **Balance: a level 1 Beginner's hits** (owner, 16 November): 1 to 2 damage a hit against meadow monsters of
about 24 HP that back off as they are hit, so a kill takes 15 to 25 seconds; look at the early damage curve.

17d. **Discord** (owner, 16 November): players connect their Discord to their game account; a Discord bot with read
commands (character info, rankings and other basics; nothing that plays the game); a Discord channel the game
posts to (level-ups, job advancements, guild creation and the like); the website's Forums page becomes Discord:
the server's widget and a Join button.
**Stop and talk to the owner before building this part** (owner, 16 November): the website's chat of our
own, linked both ways with the Discord server's text chat (no voice), in real time, so messages from Discord
users and from Kichi users (no Discord account needed) show in both. The admin brings the options to that
talk (for example: a bridge bot that relays each channel both ways with webhooks showing each sender's name
and picture; which channels are linked; how moderation, bans and the word filter apply on both sides;
whether in-game chat joins the bridge; what it costs to run).

### Editor

18. The full editor run-through (OG5): skill triggers and each system's on and off switches checked.
19. The editor's layout reworked (E21).
20. Fonts: upload and choose them (E20).
21. An editable hit reaction, and an effect maker (B5.1d).
22. Moving objects, animated tiles, character parts from the packs (E16, E17, E18).
23. The PC HUD like the touch HUD (B5.9i).

23a. **The Quests tab's items in plain words** (owner, 16 November): "Given at the start" (start items), "Taken away
when the quest ends" (quest items) and each collect step's "Take the items at hand-in" shown in the quest's
layout (giver, steps, turn-in), each with a line on what it does and how they combine; today the first two are
only raw fields under Every field.

### Content (after the systems it needs)

24. **Islanders who only talk** (docs/game/opening.md A4c).
25. **More object variety on the maps** (was 8d).
26. **The Drowned Vault** (opening.md A4c; needs the Citizens list).
27. **The Tidecaller's Hymn** (opening.md A4c; needs the Vault).
28. **Worlds** with their own settings (world 1 normal, world 2 1.25x hardcore).
29. **ElizaWy's LPC collection** (owner, 16 November: https://github.com/ElizaWy/LPC): look through it for art the
    game can use (characters, tiles, objects), bring in what fits with its credits.

### Found by the admin (owner, 16 November: "If you find something add it to list under your own section")

A1. **Settings the editor tabs never lay out** (a scan of 16 November, each to confirm, as a sub-panel can show some):
each is reachable only under "Every field" by its code name, or not at all. In plain words, in its place, with a
line on what it does: - Skills (7): tags, master level, points per level, required level, prerequisites, presentation, follow-up form. - Monsters (14): body radius, assist radius, pack, leash, reset time, keep distance, flee at HP %, weapon, touch
damage time, basic attack weight, resistances, immunities, skills, behaviours. - Items (9): bag tab, grade, jobs, stat minimums, requirement, ammo type, ammo attack, storage, sellable. - Quests (7): heading (main, side...), prerequisites, given at the start, taken away at the end (23a), repeat,
can be given up, shared with the party. - NPCs (2): radius, talk range. - Shops (5): conditions, locked text, sell percent, buyback size, hide when locked. - Shop entries (9): grade, currency item, stock kind and limit, restock and its minutes, conditions, locked text,
order. - Recipes and gathering nodes (2 each): conditions, locked text.
A2. **Why a skill is hidden is not said** in the Skills tab (lent only, master level 0, the show-unlearned setting).
A3. **The new ears and tail choices** in the Character creation tab: check that styles and colours can be added and
changed comfortably.
A5. **A controller tap can cast a skill twice** (found 16 November by tests/e2e/controller.test.ts, failing about
half the time): one press of a skill on the pad sometimes casts it twice. Find why (a held key read late) and
fix it, so the test passes every time.
A4. **The website has no image settings**: no picture on it can be changed from the editor or Admin.
A6. **The old hub's leftovers** (unresolved; owner, 17 November: "Add to list later as unresolved"): `packages/licence`
and `packages/signer` (the hub's licences and key signing) are imported by nothing; database step `0007_hub_licences`
still makes the hub's empty licence and games tables in every game's database; comments still name the hub's
licences; and the server app still calls its front program "the hub". To decide with the owner: delete both packages,
add a step that drops the empty tables, and rename the front program. The hub timeline keeps all of it.

Skipped until the owner says: mail (waiting on the owner's mail server).

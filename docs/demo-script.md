# Demo script

What to show investors, in the order to show it, with the clicks. About 25 minutes: 15 in
the game, 10 in the editor. The game is the island, levels 1 to 10, with the job pick.
The faction choice and the ferry to Candlemere come last, after the Orchard Heart.

Before you start: the game is running on your computer (docs/host-on-pc.md), you have the
link, and you are the admin. Open two browser windows: one for the game, one for the editor
(the same link plus `/editor/`). Use a PC browser.

## Get ready (5 minutes before)

1. Open the game link in a normal window and sign up with a spare email. Make three
   characters on this account, named `Show10`, `Show20` and `Show30`, any look. Leave them at
   level 1. On a second spare account make `Pick10`.
2. Turn them into test characters from a terminal in the game's folder (one line each; the
   job is `whetborn`, `tollbearer`, `longhand`, `tracer` or `sparkbound`, the level is 10, 20
   or 30):

   ```
   docker compose -f docker-compose.pc.yml exec game node --import tsx tools/console/cli.ts opening.test-character "{\"character\":\"Show10\",\"job\":\"whetborn\",\"level\":10}"
   ```

   Do not use it on a character that has been played: it only works on a new one (level 1,
   no job). Each one gets the EXP of the levels, so the AP and skill points are real, the job's
   skills learned and the island gear worn. For `Pick10` use job `none` and level 10. For
   other jobs make more characters on more accounts (an account has 3 slots). The game has
   only the island gear so far, so a level-20 and a level-30 character wear the same pieces
   as a level-10 one.

3. Keep the real new character for the start of the show. Do not make it before the investors
   arrive: they should see the creator.

## In the game

1. **The visual character creator.** Sign up, then **New character**. Change the body, the
   hair, the hair colour, the shirt and the trousers and watch the figure change. Pick the
   weapon in the weapon row (a sword, a mace, a spear, a bow or a wand: this is only the first
   weapon, the job comes at level 10). Press the dice to roll the five stats; roll again. Give a
   name and press **Create**. Say: every look is drawn from credited art packs, and the
   owner can add more from the editor.
2. **Tidewick.** You wake on the square by the well. Read the opening lines (click or press the
   confirm key). Walk with the arrow keys or WASD. Show: the sea and the harbour, the
   lighthouse, the houses with roofs that fade when you walk inside, the lamps. Walk into the
   General Store (the door in front of the building) and out again.
3. **The island story.** A quest arrow points to the next target; follow it.
   - Talk to **Nell**: click her, then **Hand in** (MS-01). Take the next quest (MS-02) and
     hand it in at **Hobb**.
   - Take **MS-03** from Hobb: kill six Tide Slimes on the beach (the south gate). Press the
     attack key (the Swing skill is on key 1) next to a slime. Pick up the drops by walking
     over them; gold comes too.
   - Open the bag (the menu bar) and show the gear, then open the skills window.
   - Back in town, hand in at Dorran. Say: the story goes through five fields, a cave and a
     boss, with a pointer for every step. Do not play it all; the next steps use a test
     character.
4. **Jump ahead with a test character.** Log out (menu, **Characters**) and enter `Show10`.
   It is level 10 with a job and skills. Open the skills window and show the job's skills,
   with levels and the cost. Hit a monster on the beach with a skill from the bar.
5. **A job trial.** Log out and enter `Pick10`: a level-10 Beginner with its AP free (made in
   "Get ready" with job `none`). Open the stats window and spend the AP so the stat minimums of
   the job you want are met (Tollbearer needs 20 Might and 10 Vigor, Whetborn 20 Might and 10
   Finesse, Longhand and Tracer 20 Finesse and 10 Might, Sparkbound 20 Arcana and 10 Spirit).
   Talk to the teacher in Tidewick (Corwin for Tollbearer, Mags for Whetborn, Aldo for Longhand,
   Rusk for Tracer, Ione for Sparkbound) and accept the trial. Walk through the teacher's door
   and play it (waves of slimes, lamps, gulls, a bell in a crate, or a flame). Win it: the job is
   set, the quest pays 1,000 gold and the job's skills open. Say: a job is for good, and the
   five jobs have five different trials.
6. **The Orchard Heart with a party.** With two browser windows (the second signed in as
   another account, level 9 or more), open the party window from the menu bar, **Invite** by
   name, accept in the other window. Both walk to the Orchard (the east road), go to the
   Hollow and use the door to the Orchard Heart. Fight Hollowbough: he calls ash slimes at 60
   and 40 percent and withers at 25 percent. Kill him: the fog turns green, the ending plays
   and the chest opens. Say: the same fight is built with the editor's boss and instance
   tools.
7. **Faction choice and Candlemere.** At level 10 with a job, go to Tidewick's ferry pier and
   use the gangway at its end. Read the harbourmaster's words, pick **Aurenhold** or
   **Solmara**, confirm with **Sail for ...** (the choice cannot be undone, so use a test
   character). Watch the crossing, then walk Candlemere's docks and the Shard Cathedral
   (Port Saffron has only its outside yet). Say: the sides, the ferry and the town are all content.

## In the editor

Open `/editor/` and log in. Do these in order; each takes a minute or two.

1. **Place an NPC.** Tab **Maps**, **Open** on `isle.tidewick`. Press **N** (the NPC tool),
   click an empty paved tile near the well, pick an NPC (or **New**), and press **Save**.
2. **Give it a path and an idle animation.** Double click the NPC to open its form. Set
   **Movement** to a path and **Idle animation** to idle, and close the form. Press **K** (the
   Path tool), click the NPC, then click four tiles around the well to make a loop (the line
   closes by itself). Set the mode to loop and a wait of 2 seconds in the Path panel.
3. **Write a talk with a choice.** Press **V** (the Event tool) and click a tile next to the
   NPC. Double click the event to open it. On page 1 set the trigger to **Action**. Add the
   commands **Show Text** (type the greeting) and **Show Choices** (two choices, such as "Tell me
   more" and "Goodbye"), and a **Show Text** under each branch. Close it. Double click the NPC,
   and under **When spoken to** pick this event.
4. **Publish and see it at once.** Press **Save** on the map, open the **Publish** tab and press
   **Publish**. In the game window (stay signed in) the NPC is on the square within a second and
   walks its loop; talk to it and pick a choice. No restart, no reload.
5. **Change the EXP rate.** Tab **Settings**, group **characters**, field **expRate**. Set it
   to 5 and save (it takes effect for the next kill). Kill a slime in the game and show the EXP.
   Set it back to 1 afterwards.
6. **Test play.** On the map, press **T** (the Start tool), click a spot, then **Play from
   here**. A new tab opens with a private copy of the world that includes the unpublished
   changes. Say: you can build and try a map without any player seeing it. Press **Stop test
   play** when done.

## Host it and update it

Everything about running the game on your own computer, the public link, becoming the admin,
and updating is in `docs/host-on-pc.md`. In short:

- Start: `docker compose -f docker-compose.pc.yml up --build`; send the `trycloudflare.com`
  link from the `tunnel` line. Keep the computer on and awake.
- Update to a newer build: stop the game, **Fetch origin** and **Pull** in GitHub Desktop,
  then double-click `update-pc.bat`. Accounts, characters and your editor changes stay; new
  maps and content arrive by themselves.
- The link changes each time the tunnel restarts: change `PUBLIC_URL` in `.env` and run
  `docker compose -f docker-compose.pc.yml up -d game`.

## If something goes wrong

- A quest cannot be handed in: check the arrow; it names the next target. Quests go in order.
- A character is stuck: the shrine in Tidewick wakes anyone who dies; the console command
  `characters.level` sets a level.
- The editor says "no editor role": see "Become the admin" in `docs/host-on-pc.md`.
- To start over with a clean world: `reset-pc.bat` (it deletes everything).

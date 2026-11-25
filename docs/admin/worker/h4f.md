# Block h4f: games come back after an engine update; Launch, Stop and Restart on the hub; the rules walked end to end

Read docs/rules-hub-and-games.md first: it is the owner's rules (14 November) and this block proves them.

Owner, 14 November, on the live hub after server-2026.11.14 was installed in place: the hosted game stayed on
"This game is offline right now" for over 20 minutes and its card kept saying v2026.11.13-3; its page on the
hub (kichicreator.com/#/app/games/<id>, Overview) said "Server controls work when the game runs from
KichiCreator Server." with no Launch, Stop or Restart. The owner: "I feel like you're missing gaps and it will
return broken."

What to build:

1. **Owner, later on 14 November: "Each game uses their own engine- they dont have to be up to date with hub version or latest version".** So an update at Admin, Machine (and Go back, and
   the installer run again or with --reinstall) updates the hub only: every hosted game keeps its own engine
   version and keeps running, untouched; one stopped by its creator stays stopped. Find why the game stayed
   offline and why its card kept the old version, and fix the cause. Each game's card, page and website say
   the version it really runs. (Per-game engine versions and a per-game Update are a block of their own,
   after this one; build nothing here that makes a game follow the hub's version.)
2. The hub's page for a hosted game (Games, the game) works for that game on the hub: its state, Launch,
   Stop, Restart, Players, Log and Backups, with two-step where they ask for it. Nothing there says "Server
   controls work when the game runs from KichiCreator Server" for a game the hub runs.
3. A rules acceptance e2e (tests/e2e/rules-hub-and-games.test.ts), in Chromium at a PC and a phone size, on a
   real hub with two hosted games made with Make a game (set up as hub-kichi-sign-in does), that walks every
   rule of docs/rules-hub-and-games.md, one check per rule, named after it: the hub's address has no game,
   editor or Painter; each game's address shows only that game (no hub texts, menus or console, #/app shows
   nothing of the console); one Kichi account (signed in at the hub is signed in on game A's website, /play,
   editor and Painter with no sign-in; signed out on A is signed out everywhere; two-step from the hub; no
   game password made, shown or asked for); each game separate (a website change and a character on A never
   show on B); where each thing is done (the hub's game page runs the game: Stop then Launch brings it back);
   each game its own engine (a simulated update at Admin, Machine leaves both games running on their own
   version, a stopped one stays stopped). A rule that cannot be checked yet is a failing test with the reason, never a skip.

Tests that fail today first, then the fixes. Run the e2e files of the hub (hub-*.test.ts, server-tab,
web-apps, website) and the layout sweep. Add nothing else. Ask nothing: where a detail is open, take the
plain choice the rules give and write it in the PR notes.

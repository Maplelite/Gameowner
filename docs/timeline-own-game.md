# Timeline B: our own MMORPG

Owner, 14 November: "let's say we stop hosting others. We focus only on our own game, keeps our suite for me to
use. No longer have hub- only game website . Only players- no creators other than team members for my game." Then:
"Basically simply it all, 1 game- just mine. No one else. Making our own mmorpg".

**The rules in force on the `own-game` branch** (owner, 14 November: "Make all new branch- dont make this the main"). The main branch keeps the hub timeline. **Address: kichicreator.com** (owner: "Yes, use kichi creator."): the website at `/`, the game at `/play`, the editor at `/editor/`, Painter at `/painter/`; no subdomains.

## The whole design

- **One game: ours.** No one else's games, no other creators, no hub, no hosting, no licences.
- **One address.** The website at `/`, the game at `/play`, the editor and Painter for our team.
- **One account system: the game's own.** Players and the team sign up on the game's website.
- **Our team, by role.** The owner names the roles and ticks what each may do (edit, paint, website, server, GM,
  moderation).
- **One server, one database, one version.** Updated from the admin panel, with a countdown for the players first.

## What we have

The engine already ran this way before the hub (server-2026.11.11-3): the website at the front of the address,
the game's own sign-in, the editor and Painter for the team, the Server tool (Launch, Stop, Restart, Update,
backups). The installer without `--hub` sets it up.

## What we would do

1. Reinstall the live server without `--hub` (AoK has no players yet, so nothing is lost) and sign up as admin.
2. The game's own website at `/`.
3. Team roles.
4. The editor: fits a phone in landscape; settings shown by role.
5. A countdown before updates.
6. The game's own forum.
7. Then the game itself: the engine and content rows of `docs/PLAN.md`.

Everything about the hub (other creators, licences, versions per game, the hub's forum and social network,
penalty points, the hub's account) drops out.

## Progress

Without the hub rows: 145 of 256 rows done, **about 57%**.

## To decide

1. The address: kichicreator.com, or another domain?
2. The hub code already built: switched off and kept, or removed? Proposal: switched off and kept.

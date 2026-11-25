# Engine gaps (light review, 30 October)

The owner asked for a list of anything the engine might be missing for the final product.
Two reviewers (gameplay; MapleStory and The World of Magic features) and one quick skim of
the rest compared [PLAN.md](PLAN.md) and [the game brief](game/brief.md). Each line says what
is missing, then its priority (must: the game cannot ship without it; should: players will
expect it; could: nice to have) and size (S, M, L). None of these are in the plan yet; the
owner picked on 30 October in the questionnaire:

- **Added (28):** every item below except those listed next; they are plan blocks marked
  "owner's pick". Those that extend finished blocks come first, oldest first (owner): B3.1b
  security, B3.2b legal, B3.3b character services, B3.10b loading and rejoin, B4.2b bulk
  editing, B4.8b test play, B5.1b damage rules, B5.1c hit reactions, B5.4c skill kinds,
  B2.19b settings window. The rest wait for the blocks they need: B5.6 (monster touch
  damage), B5.7b, B5.9b, B5.9c, B6.3b, B6.5b, B6.9b, B6.12, B7.1b, B7.4b, B7.6b, B7.8b,
  B7.9b, B7.12, B7.13, B8.2b, B8.3, B8.3b, B8.4b, B8.11, B8.12, B8.16, B8.19. Mounts and pets
  became pet extras only.
- **Later, after the engine (4):** channels and edge links, growing past one server,
  account-wide bonuses, small extras.
- **Never (3):** auto-hunt ("Never auto hunt"), pathfinding for players ("No auto play";
  monsters still steer around walls in B5.6), player shops ("Use auction house instead").
- The cash shop was decided separately: B7.11.

## Combat

- Combat on screen: monsters, other players' attacks, projectiles, ground telegraphs, hit
  sparks, screen shake, status looks (stun, poison), monster HP bars, dropped items. [must, L]
- MapleStory-style damage rules: elements, defence ignore, boss damage, damage cap, block,
  damage taken effects (reduction, reflect, lifesteal, mana shield), attack speed from buffs.
  [must, M]
- Skill kinds the design promises but no block builds: working passives, triggers on hit,
  kill or low HP, dashes, teleports, pulls, taunts, chain hits, charged and channelled skills,
  transformations, counters, stealth and invincible states. [must, L]
- Hit reactions: flinch, knockback, a short invincible blink after a hit or respawn,
  knockback resistance, damage from touching a monster. [must, M]
- Auto-hunt (in the design, no block): leash, skill and potion rules, stop conditions, off in
  PvP areas. [should, M]

## World, monsters and dungeons

- Pathfinding: around walls and cliffs, line of sight, flying and standing monsters, no
  stacking, splitting on death; also used by pets, patrols, tap-to-move and quest
  auto-walk. [must, L]
- Kill rewards: gold drops, EXP split by damage, level-gap rules, personal EXP, drop and gold
  rates (2x coupons), drop tables shared by a family or level range. [must, M]
- Dungeons, bosses and raids: difficulty tiers, party-size scaling, revive limits, boss
  lockouts, stage display, multi-part bosses, a big boss HP bar, 30-player raid groups, a
  party finder and a dungeon queue. [should, L]
- NPCs that appear only at certain quest steps or times, and NPCs that fight (town
  guards). [should, S]
- Channels (several copies of each hunting map, a picker), walk-off-the-edge map links
  (The World of Magic), ships between continents on a timetable. [should, M]

## Items and character progress

- Bonus stat lines on gear by grade, and scrolls that reveal or reroll them. [must, M]
- Item and character services: expiring items, one-per-player and account-bound items,
  token currencies with caps, AP and SP resets, AP auto-assign, hair and face salon,
  renaming. [should, M]
- Achievements, titles under the name, rankings (level, job, fame, guild, dungeon
  times). [should, M]
- Mounts (a riding layer, speed, mount rules) and pet extras (auto-potion, pet equipment,
  commands). [should, M]

## Social and economy

- Report and block buttons (Google Play requires both with chat), a moderator queue with
  chat logs, in-game moderator powers (teleport, invisible, mute, jail, kick). [must, M]
- Player menu (whisper, invite, trade, friend, fame, inspect, duel, report), sitting,
  chairs and emotes. [should, M]
- Player shops in a market area, hired merchants that sell while offline, a search across
  all shops. [should, L]
- Cash shop: premium currency, try-on, gifts, refunds, web payments and Google Play billing
  (needs the owner's decision). [should, L]

## PvP and factions

- Castle sieges and faction battlefields in full: sign-up, sides, gates and walls, capture,
  respawn points, timer, scoreboard, castle ownership with rewards (shop tax), battlefield
  queues and rewards. [must, L]
- Player-killing rules: karma with purple and red names, outlaw penalties, peace, guild or
  all PvP modes, a warning on entering PvP areas, gold and item drops on death with a
  protection charm, duels. [should, M]
- Guild alliances (invites, alliance chat, allies as friends) and declared guild wars with
  a score. [should, M]

## Phone, browser and PC

- Player windows: inventory and equipment with tooltips and comparison, stats, skills,
  quest log, dialogue, shop, crafting, enhancement, storage, mail, trade, party, guild.
  [must, L]
- Touch controls in the browser too: joystick, attack button with a skill ring, potion
  slots, hold for tooltips, UI size, phone-sized windows. [must, M]
- Loading and updates: loading screens with progress, downloading only what a map needs
  and keeping it on the device, a refresh prompt after an update, smooth rejoin after
  switching apps or losing signal. [must, M]
- Settings window (volume, keys, language, UI size, frame rate), tutorial pointers and
  arrows to the next quest giver. [should, M]

## Operations

- Daily backups kept off the server with a tested restore; an update routine with an
  in-game countdown, a save of every player, a backup and a way back. [must, M]
- Monitoring: a health page (players, server speed, errors, disk), crash reports from
  devices, alerts to the owner. [should, M]
- Security basics: action and flood limits, server checks on every cooldown and range, bot
  and multi-account flags, an optional second password or two-step login. [should, M]
- Legal and store rules: privacy policy, age check, in-game account deletion (Google Play),
  the Play data-safety form, published odds for anything random sold for money. [should, S]
- Growing past one server (several machines). [could, L]

## Maker tools

- Event and dialogue editor in the RPG Maker style: pages, conditions, triggers, commands,
  switches and variables, common events, test run. [must, M]
- Test play: "play from here" with unpublished changes in a private copy, separate test and
  live servers, moving a whole game between them as one file. [must, M]
- Balance tools: a skill editor with hit areas on the animation and a test dummy, a boss
  behaviour chart, a quest chain view, expected drops, the pacing calculator, test commands,
  a live view of gold entering and leaving. [should, L]
- Bulk editing: a spreadsheet view, import and export, templates (a monster family across
  levels), "where is this used". [should, M]

## Extras

- Account-wide bonuses (link skills, legion), a monster book, megaphones, mini-games, skill
  macros, sockets and gems, crafting levels and craft time, more quest types (any monster of
  a family, random dailies, timed and escort quests), stamina for sprinting. [could, L]

Already in the plan (left out): mail (B6.4), chat moderation (B7.3), bans, audit and item
history viewers and privacy export (B8.9), reconnect and maintenance mode (B3.10), the load
test (B8.10), creator docs (B9.2), safe trades (B7.6), speed-hack checks and login limits
(B3.8, B3.1), boss phases and field-boss windows (B8.4), PC gamepad and desktop settings
(B10.1).

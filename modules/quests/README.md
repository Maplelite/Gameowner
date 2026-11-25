# quests

Quests as content (design 2.12.4, 2.12.5; B7.1, B7.1b, a slim B8.19): steps with objectives,
prerequisites, rewards, repeat rules, progress from the standard events other modules emit,
a hand-in that is one transaction, quest state as a condition for event pages and NPCs, the
event commands, markers over NPC heads, an arrow to the next target, and the messages of the
quest log, the NPC's offer and the tracker. Gameplay layer; requires `characters` and
`core-world` (Review D49); uses `inventory`, `items`, `events`, `mobs` and `npcs` when they
are on. Rewards that do not fit in the bag are mailed through inventory's overflow registry
(Review D9, D48), so quests never names mail.

## Content

`quests.quest` (`quests_defs`; the design's objectives and rewards tables are columns of
the one row):

- `name`, `summary` (string keys), `level` (shown), `heading` (a group in the log),
  `giver` and `turn_in` (NPC ids; `giver` null: only an event or a command starts it;
  `turn_in` null: the quest completes by itself when its last step is done).
- `prerequisites`: `min_level` and `max_level`, earlier `quests` (done at least once),
  `jobs` (any of these jobs or one that branches from them: classes' `classes.job`), an
  `item` carried, a `switch` (events), and `when`, any condition of the registry (a faction,
  a season, a title). All must hold.
- `steps`: in order; each has a `text` and one to eight `objectives`, done together. An
  objective is a `kind` with its fields: `talk` (`npc`), `kill` (`mob`, `count`), `collect`
  (`item`, `count`, `take`: counted from the bag, so it follows what the player holds, and
  taken at the hand-in), `region` (`region`: a map region's id), `use` (`item`, `count`) and
  `event` (`key`: counted by `quests.advance`) and `escort` (B7.1b: `npc`, a goal `point` and
  `radius`, below). `text` words it for the log; `point` is a spot for the arrow when there is
  no NPC to walk to.
- `start_items` (given when it starts: a letter to carry) and `quest_items` (taken away when
  the quest ends, whichever way).
- `rewards`: `exp`, `gold`, `items`, `choices` (the player takes one) and `effects` (effect
  types other modules register, run last: `classes.set-job` changes the job).
- `repeat`: `once`, `repeatable`, `daily` or `weekly` (the reset clock decides when a done
  daily or weekly quest is offered again), `abandonable`, and `party_share` (kills count for
  party members near the killer: characters' `party` group, `partyRange` pixels).

Publish checks (`quests.references`): items, monsters, NPCs and earlier quests exist; every
objective has what its kind needs; conditions and reward effects are known; a giver or a
turn-in NPC without the `quests` role is a warning (an event must then start or finish it);
a quest needing itself, however far round, is an error. A module that is off is not asked
and what names it is pointed out. Test plays read the published quests.

## State

`character_quests` (one row per character and quest): `status` (`active`, `complete` or
`failed`), the `step` being done (at the last step plus one the quest is **ready** to hand
in), `progress` (counts per step and objective), `tracked`, `completions` and `completed_at`.
A character's rows are read when it enters the world and kept in memory; every change goes
through one queue per character, so a kill, a start, a hand-in and a give-up are applied one
after the other, and the row is saved with each. States a player sees: available, active,
ready, complete (done; due again at the reset for a daily or weekly quest), failed and, for
the condition, locked. A failed quest can be taken again; a repeatable quest given up after
being done once goes back to done.

## Progress (standard events)

`entity.killed` (every character that did damage to the monster, on its map; a summon's
damage is not counted for its owner yet), `item.obtained` (collect steps follow the bag),
`item.used`, `region.entered`, and `npc.interacted` without a role (a talk). Only the
current step counts, so an objective of a later step waits for its turn. Chat, trade, friend
and enhancement objectives wait for their modules, which will emit a standard event; until
then an `event` objective and `quests.advance` stand in (opening.md 3.2, gap 4).

## Escort steps (B7.1b)

An `escort` objective needs an `npc` that has an Escort section (npcs' README) and a goal
`point` (`map`, `x`, `y`) with a `radius` (default 64 px). While its step is current and not
done, the quests service asks npcs for that escort (`escorts.sync` with source `quests`, key
`quests:<quest>:<step>:<objective>`): it appears beside the player, and again when they come
back to the world (on `arrived`, the map entry) or when the step begins. The arrow points at the
goal (`point`). When the escort reaches the goal alive (`escort.arrived`) the objective is
done and the quest moves on. When it dies or is left behind (`escort.failed`) the quest fails
(`quests.fail`: it can be taken again from its giver, and starts over). A step no longer
current, a given-up or failed quest sends the escort away. The player leaving the world only
removes it for a while. Publish refuses an escort objective with no NPC, an NPC with no Escort
section, no goal, or a goal map that does not exist.

## Handing in

One transaction: the row goes from `active` to `complete` in a guarded UPDATE (so a second
request, here or in another process, finds nothing to update and gives nothing), the
collected items and quest items are taken, the gold and items are given (inventory's
`add` with the transaction; a full bag mails them through the overflow registry, and with
no mail the whole hand-in is refused and rolled back with `bag_full`). EXP and the reward
effects (a job change) follow the commit; a failure there is logged and nothing is given
twice. A quest with no `turn_in` completes the moment its last step is done.

## NPCs, windows and the arrow

- Role `quests` on an NPC (button "Quests") opens the NPC's offer for the player: new quests
  it gives (prerequisites met, not done), quests going and quests it takes back. Accepting
  and handing in need that NPC in reach; the window closes when the player walks off or
  changes maps.
- Markers over the head, for each player (npcs' marker registry): `ready` (a quest to hand
  in), `available`, `in_progress`.
- Quest state is the condition `quests.state` (`state`: locked, available, going, active,
  ready, complete, failed, not_started; `step` or `from_step` counted from 1). It is an
  event page's `when` and an NPC placement's `show_if` (B7.1b). npcs also shows or hides a
  placement as the player levels, changes job or a switch turns (events' new conditions
  `events.switch` and `events.variable`, and the standard event `events.value-changed`).
- The arrow (B8.19, slim): the next target of the first tracked quest, else of the lowest
  going quest: the NPC of a talk step, the NPC to hand in to, or the objective's `point`.
  Below `pointerBelowLevel` (15) with no quest going it points at the next quest giver.
  The client draws it in a ring around the player while on that map.

## Event commands (kernel commands marked for scripts, GM permission `gm.quests`)

`quests.start` (prerequisites apply unless `force`), `quests.advance` (an `event` objective
of the current step, by `key`), `quests.complete` (`choice`, `force`), `quests.fail`,
`quests.abandon` and, for GMs only, `quests.reset`. In an event they act on the player. The
set-job command is classes' `classes.set-job`; items and gold are inventory's
`inventory.give` and `inventory.take` and events' `events.change-gold`.

## Messages

The log also lists `available`: the quests the character could take now (up to 40), each with the
ids of its giver and turn-in NPCs (`giverNpc`, `turnInNpc`, also on every quest view). The log window
keeps the ones whose giver is near the player for its Nearby tab.

To the client: `quests.log` (every quest of the character with its steps and counts, the
tracked ids and the names the objectives use; sent as it enters and after every change),
`quests.offer`, `quests.offer-closed`, `quests.notice` (a toast), `quests.pointer` and
`quests.refused` (a string key: the quest's own, or the bag's when inventory or items refuse,
such as a one-of-a-kind item already held). From the client: `quests.accept`, `quests.turn-in`,
`quests.abandon`, `quests.track`, `quests.close` and `quests.open`. The client half
(`@mmorpg/module-quests/client`, no server code) has the messages, the strings and
`QuestClient`. client-web draws the log window (the L key), the offer window, the tracker
and the arrow (its README).

## API

`quest(id)`, `state(characterId, quest)`, `startable`, `meets`, `inState`, `start`,
`advance`, `complete`, `fail`, `abandon`, `reset`, `track`, `killed`, `talked`, `used`,
`logOf`, `offerFor`, `markerFor` and `pointerOf`.

## Settings

`maxActive` (30 quests at once), `maxTracked` (5), `partyRange` (640 pixels), `pointer`
(true) and `pointerBelowLevel` (15).

## Hot reload

The characters' quests, places and open offers go to the new version (`stateVersion` 1).

## Tables

Content: `quests_defs`. State: `character_quests` (a purged character's rows go on
`character.purged`).

## Not here

Choosing a quest from a quest board with no NPC, crafting, battlefield and delivery
objectives (a talk step and a `collect` step stand in), timed quests, skill point, fame and
faction rewards (an effect another module registers can be listed under `effects`), the
quest chain view and the quest editor panels (B4.9), and pins on the minimap and world map
(B8.8).

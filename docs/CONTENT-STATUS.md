# What works and what does not

Last checked: 8 December 2026, against the running stack (Cosmic v83 + the
WebAssembly client on the v154 asset set).

Numbers come from `python3 scripts/content_audit.py --drops <drops.txt>`, which
writes the full detail to `data/content-audit.json` (generated, not tracked).
Runtime checks come from the cloud browser and from `tools/MapProbe` /
`tools/MapPlayProbe`.

## Server data

| Content | State | Numbers |
| --- | --- | --- |
| Fields | works | 5292 maps, all parsed; every portal leads to a field except one |
| Field links | 1 broken | `970033000` → `970033001`: no such map in the v83 or the v154 set |
| Mobs on fields | works | every mob a field spawns has data; 7 imported from the modern set and rebalanced |
| Mob stats | fixed | 46 mob images stored 52 numeric fields as text (`maxHP`, `level`, ...); the server read 0 until `scripts/fix_wz_types.py` rewrote them |
| Mobs without level or HP | 2, unused | `9501016`, `9999999`: no field spawns them |
| NPCs on fields | works | 6985 images; every NPC a field places exists |
| Reactors on fields | works | every reactor a field places exists |
| Drops | works | 22157 rows; every item id has an image |
| Drop rows on missing mobs | 18 rows, harmless | the mob ids exist in no data set, so those rows never load |
| Quest data | partial | only the six v83 quest images (`Act`, `Check`, `Exclusive`, `PQuest`, `QuestInfo`, `Say`) |
| Skill data | v83 only | 76 skill images (the v83 job sets) |
| Items | v83 only | equipment, use, setup, etc. from the v83 set |

Repair commands:

```bash
deploy/fix-portal-targets.sh     # import every reachable missing portal target
scripts/fix_wz_types.py --write  # turn text-typed mob numbers into ints
deploy/restart-server.sh         # restart and wait until it is online again
```

## Play, checked in the browser

Works:

* login with an account, world list, channel, character list
* entering a field and drawing the map, HUD, minimap and quest helper
* walking left and right, climbing ladders, the camera follows the player
* mobs spawn and render; a field with 48 mobs and one with 38 mobs all stand on
  footholds (`MapPlayProbe`)
* keeping the player on the ground on a spawn portal (fixed: the client used to
  drop the player out of the map)

Broken:

* attacking: Ctrl sends no packet, so a mob takes no damage and no fight starts
* the character sprite: the modern look is not fully mapped to v83 body parts
  (the client logs `Unhandled weapon type (100)`)
* `970033000` has no working exit portal (target map does not exist anywhere)

## Not tested

These have data but no scripted check yet:

* NPC dialogue and shops, storage, trade
* quests, quest chains and quest rewards
* parties, guilds, friends, family
* cash shop, MTS (disabled in config)
* boss fights, party quests, events
* music (the client keeps the v83 `Sound.nx`)

## How to re-check

```bash
# 1. data audit (a few minutes: it parses every map)
export JAVA_HOME=$HOME/tools/amazon-corretto-21.0.13.1.2-linux-x64
$JAVA_HOME/bin/java -cp downloads/dbtool:cosmic/target/Cosmic.jar Dbq \
    "SELECT DISTINCT dropperid, itemid FROM drop_data" \
  | sed -E 's/dropperid=//; s/ itemid=/ /' > /tmp/drops.txt
python3 scripts/content_audit.py --drops /tmp/drops.txt --json data/content-audit.json

# 2. one field, server side: portals, mob spawns, footholds
cd cosmic && $JAVA_HOME/bin/java -Dwz-path=./wz -cp target/Cosmic.jar:../tools \
    MapPlayProbe 100020300

# 3. the server's own log (packet dump: set USE_DEBUG_SHOW_PACKET: true)
grep -E ' (ERROR|WARN) ' deploy/logs/cosmic.log
```

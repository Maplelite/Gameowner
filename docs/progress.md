# KichiCreator progress

Every engine row of docs/PLAN.md once (the test game rows O, K, G and J are left out), weighted by size: 1 small (one rule, one screen fix), 3 medium (one feature or editor panel), 8 large (a whole system), 20 foundational (the kernel, accounts, the editor shell, the server app). Hub and website rows count at most medium, since they build on accounts, the server app and the website that exist (payments stay large); umbrella rows split into parts (H5, H6, H7, H8) count through their parts only. Sizes are estimates; a row in progress counts the share merged. Made by tools/progress/report.py.

**Basic completion: 84% of the work** (520 of 621 points). By plain row count: 129 of 161 rows (80%).

## By area

| Area | Rows done | Work done | Share of all work |
|---|---|---|---|
| Editor | 27 of 35 | 81% | 22% |
| Engine server | 23 of 24 | 98% | 21% |
| Combat and skills | 19 of 21 | 93% | 13% |
| Items and economy | 11 of 14 | 76% | 11% |
| Game client | 20 of 26 | 90% | 10% |
| Social and world | 8 of 12 | 64% | 9% |
| Art and rendering | 15 of 16 | 94% | 8% |
| Tests and tooling | 4 of 8 | 33% | 3% |
| Server app and hosting | 0 of 2 | 0% | 1% |
| Other | 2 of 3 | 85% | 1% |

## In progress

| Row | What | Size | Done | Adds when finished |
|---|---|---|---|---|
| B7.7 | Guilds with symbol editor (part 1 of 11 in fix round) | 8 | 8% | 1.2% |
| B8.2 | PvP zones module (part 1 of 7 in fix round) | 8 | 12% | 1.1% |
| B8.9 | Admin branch work (built, waiting for review) | 3 | 75% | 0.1% |
| B8.10 | Load test and performance (built, waiting for review) | 3 | 75% | 0.1% |
| B5.11b | Class kit II (8 of 18 groups done; partner on the rest) | 8 | 45% | 0.7% |
| P5 | Database polish (part 1 of 19 merged) | 8 | 5% | 1.2% |
| E13 | Content updates reach worlds (review in progress) | 3 | 85% | 0.1% |
| B5.9l | Touch shop buying (partner fix round) | 1 | 85% | 0.0% |
| B2.19d | Small screen windows (small-screen part merged; frame-rate test left) | 1 | 50% | 0.1% |
| E22 | Edited item stats copies (first half merged) | 1 | 50% | 0.1% |
| E21 | Editor layout rework (menu bar and Sections toolbar merged) | 8 | 30% | 0.9% |
| B5.9k | Touch skill bar editing (merged (row not yet ticked)) | 3 | 100% | 0.0% |
| B5.9j | Touch layout on tablets (merged; one follow-up queued) | 1 | 90% | 0.0% |

## To come

In the order of docs/PLAN.md; "Adds" is how much the total rises when the row is done.

### Editor

| Row | What | Size | Adds |
|---|---|---|---|
| B4.6b | Look builder in editor | 3 | 0.5% |
| B4.9 | Editor pass for test | 3 | 0.5% |
| P4 | Event mode and quick events | 3 | 0.5% |
| P6 | First-time help | 1 | 0.2% |
| E1 | Undo and history | 3 | 0.5% |

### Engine server

| Row | What | Size | Adds |
|---|---|---|---|
| B3.1g | Mail service | 3 | 0.5% |

### Combat and skills

| Row | What | Size | Adds |
|---|---|---|---|
| B5.4f | Skill learned switch | 1 | 0.2% |

### Items and economy

| Row | What | Size | Adds |
|---|---|---|---|
| B7.6 | Trade with crash tests | 8 | 1.3% |
| B7.11 | Cash shop | 8 | 1.3% |

### Game client

| Row | What | Size | Adds |
|---|---|---|---|
| B7.12 | Player windows II | 3 | 0.5% |
| B5.9i | PC HUD like touch | 3 | 0.5% |

### Social and world

| Row | What | Size | Adds |
|---|---|---|---|
| B7.4b | Report and block | 3 | 0.5% |
| B8.8 | World map and minimap | 3 | 0.5% |

### Art and rendering

| Row | What | Size | Adds |
|---|---|---|---|
| B6.14 | Faces and eye colours | 3 | 0.5% |

### Tests and tooling

| Row | What | Size | Adds |
|---|---|---|---|
| B6.11 | Items acceptance test | 1 | 0.2% |
| B9.2 | Documentation | 3 | 0.5% |
| A1 | The hard look review | 8 | 1.3% |

### Server app and hosting

| Row | What | Size | Adds |
|---|---|---|---|
| B8.11 | Backups and safe updates | 3 | 0.5% |
| B8.12 | Monitoring and alerts | 3 | 0.5% |

## Extra, after basic completion (not counted above)

Owner, 12 November: "Our goal is to reach basic completion- the extra stuff is on top of that." 45 rows, 1% done.

| Row | What | Size | Done |
|---|---|---|---|
| W0y | each game's own website | 3 | 0% |
| B2.16c | every pack's terrains and objects as content (the content creator's, over time) | 3 | 0% |
| B3.1d | more sign-in providers (deferred by the owner) | 3 | 0% |
| B4.11 | the layout editor | 8 | 0% |
| B4.11b | custom windows from controls | 3 | 0% |
| B4.12 | particle effect editor | 3 | 0% |
| B5.9f | blood effects | 1 | 0% |
| B6.15 | equipment sets and elemental gear | 3 | 0% |
| B6.5b | bonus stat lines | 3 | 0% |
| B6.10b | crafting grade floor | 1 | 0% |
| B6.13 | costumes | 3 | 80% |
| B7.6c | global gold tax | 1 | 0% |
| B7.6e | sitting and emotes | 3 | 0% |
| B7.8 | guild halls | 8 | 0% |
| B7.8b | guild alliances and wars | 3 | 0% |
| B7.9 | pets | 8 | 0% |
| B7.9b | pet extras | 3 | 0% |
| B7.10 | auction house | 8 | 0% |
| B7.13 | achievements, titles and rankings | 8 | 0% |
| B8.1b | honor ranks | 3 | 0% |
| B8.2b | karma and red names | 3 | 0% |
| B8.2c | wanted board | 1 | 0% |
| B8.3 | sieges | 8 | 0% |
| B8.3b | faction battlefields | 3 | 0% |
| B8.4b | dungeon tiers and raids | 3 | 0% |
| B8.5 | FX module | 8 | 0% |
| B8.6 | calendar and weather | 3 | 0% |
| B8.7 | live events | 3 | 0% |
| B8.16 | balance tools | 3 | 0% |
| B8.20 | player website and Discord bot | 3 | 0% |
| B8.20b | a Discord server per game | 3 | 0% |
| B8.21 | push notifications | 3 | 0% |
| B10.1 | PC build of the game | 8 | 0% |
| B11.1 | Android build of the game | 8 | 0% |
| E5 | where-used links | 3 | 0% |
| E6 | test button on screens | 3 | 0% |
| E7 | duplicate and bulk edit | 1 | 0% |
| E9 | search across everything | 3 | 0% |
| E10 | shortcuts and autosaved drafts | 1 | 0% |
| E20 | font upload and choice | 3 | 0% |
| B8.15 | channels | 3 | 0% |
| B5.1d | editable hit reactions and an effect maker | 3 | 0% |
| E16 | moving objects | 3 | 0% |
| E17 | more character parts from the packs | 3 | 0% |
| E18 | low-priority content requests | 1 | 0% |

## Done

### Editor (27 rows)

B4.1 Editor module and publish, B4.2 Editor web app shell, B4.3 Formula field editor, B4.4 Map editor, B4.5 Tileset importer asset manager, B4.5b Object sets and map art, B4.6 Sprite and paper-doll editor, B4.7 Stat and localization panels, B4.7b Class and audio panels, B4.2c Editor settings screen, B4.2b Bulk editing spreadsheet view, B4.8b Test play and server, B4.10 Game UI theme editor, B6.9b Event and dialogue editor, P1 Painter main window, P2 Map tree, P3 Map properties dialog, E2 Monster editor, E3 NPC and shop editors, E4 Quest builder, E8 Warnings panel, E11 Resizable panels, E11b Resize handles on rest, E12 Start-up publish fix, E14 Terrain brush blending, E15 Creator art shows in editor, E19 Skill level descriptions.

### Engine server (23 rows)

B0.1 Server kernel and SDK, B0.4 SDK standard events catalog, B0.5 Scripted commands and contexts, B0.6 HTTP auth through hook, B3.1 Accounts system, B3.2 Characters module I, B3.3 Stat engine, B3.4 Level and EXP, B3.5 Classes and job tiers, B3.6 Height and cliff projection, B3.7 Core world and maps, B3.8 Movement and collision, B3.9 Replication and prediction, B3.10 Sessions and reconnect, B3.11 Audio module, B3.1b Security basics rate limits, B3.1c Sign-in methods, B3.1e Trusted devices, B3.1f Conditional email confirmation, B3.2b Legal and store rules, B3.3b Character services, B6.8 Events I interpreter, B6.9 Events II script command.

### Combat and skills (19 rows)

B5.1b MapleStory damage rules, B5.1c Hit reactions, B5.4d Skill master levels, B5.4c Skill kinds III, B5.1 Combat I, B5.2 Projectiles and ground zones, B5.3 Status effects module, B5.4 Skills module, B5.4b Skill cast pipeline, B5.5 Targeting module, B5.6 Mobs module, B5.6c Monster aggro areas, B5.8 Summons module, B5.11 Class kit, B5.12 Class bars, B5.13 Healer kit, B8.4 Bosses, B5.1e Weapon-based damage, B5.5b Targeting rules fix.

### Items and economy (11 rows)

B5.7 Loot module, B5.7b Kill rewards, B5.7c Level-gap EXP setting, B6.1 Items module, B6.2 Inventory module, B6.3 Item use and ammo, B6.3b Item services, B6.4 Mail module, B6.5 Enhancement module, B6.7 Shops module, B6.10 Crafting module.

### Game client (20 rows)

B2.1 Client web shell, B2.19 Frame rate setting, B3.12 Character select and creation, B3.14 Portals in play, B3.10b Loading and rejoining, B2.19b Settings window, B2.19c Settings window tabs, B5.9 Death respawn and HUD, B5.9b Combat on screen, B5.9g Controller support, B5.9h Phone HUD match, B5.9c Touch controls, B5.4e Skill window, B5.9d Phone HUD layout, B5.9e Draggable windows, B6.12 Player windows I, B7.6b Name tags and player menu, B8.19 Quest arrow, B3.10c Automatic updates, B5.1f Real crit chance shown.

### Social and world (8 rows)

B6.6 NPCs module, B7.1 Quests module, B7.1b NPC conditions and roles, B7.2 Dungeons module, B7.3 Chat module, B7.4 Friends module, B7.5 Parties module, B7.5b Party EXP share setting.

### Art and rendering (15 rows)

B2.2 Map data format, B2.3 Render camera and zoom, B2.4 Chunked tile meshes, B2.5 Placeholder art generator, B2.6 Sprites and objects rendering, B2.7 Paper-doll baking atlas, B2.10 LPC character importer, B2.11 LPC tiles and catalogue, B2.12 LPC oversize attack sheets, B2.13 LPC props and trees, B2.14 LPC idle and run, B2.15 Weapon display rules, B2.16 LPC art only, B2.20 LPC monster parts, B3.13 Paper-doll looks II.

### Tests and tooling (4 rows)

B0.2 Design and code review fixes, B2.8 Rendering acceptance test, B4.8 Map-building acceptance test, B5.10 Combat acceptance test.

### Other (2 rows)

B0.3 Build plan and questionnaire, B0.7 Consolidated design document.

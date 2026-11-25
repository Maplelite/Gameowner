# core-world

Maps, regions, portals and map instances on kernel spaces (design 3, 2.7, Review D18).
Foundation layer; no required dependencies; uses `p2d` when it is enabled.

## Content

| Type                     | Table                     | Rows                                                                                             |
| ------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------ |
| `core-world.map`         | `core_world_maps`         | Size, tile size, tilesets, music, field or instance, camera pitch, tilt-shift, atmosphere, spawn |
| `core-world.map-chunk`   | `core_world_map_chunks`   | One 16x16-tile chunk of one layer, RLE-compressed bytes (`chunkRows`)                            |
| `core-world.region`      | `core_world_regions`      | Region id (as painted in the region layer), kind and small data                                  |
| `core-world.portal`      | `core_world_portals`      | Position and radius, target map and point, an optional requirement                               |
| `core-world.loading-tip` | `core_world_loading_tips` | A tip on the loading screen (a string key), for every map or for one (B3.10b)                    |

`chunkRows(mapId, grid)` turns a `MapGrid` into chunk rows. Publish checks that every map
decodes, that the region layer uses only the map's regions, that every tile painted (walls
and roofs included) is a cell of a tileset the map lists (64 for the starter tileset), that
portals and their targets are inside their maps and not inside a wall, that a player can
reach every portal (somewhere within its radius a body of movement's default size, 8
pixels round, fits between the solid cells), that requirements are valid conditions, that
roofs have a known shape and stay within the height range (below), and (with p2d) warns
about ramps that lead nowhere.

## The map tree

A map has a `parent` (the map it is listed under in the editor's map list; null is the top
level) and a `sort` (its order among the maps with the same parent). They are only the
editor's way of organising maps: the game never reads them (migration `0008_map_tree`;
older maps get the top level and 0 from the schema defaults, so the schema version stays 3).
Publish refuses a parent that does not exist and a map that is inside itself, directly or
through other maps, with a message that names the map.

## Buildings (B2.18)

Houses are map data in two more per-tile layers of the chunk rows (the layer names come
from `LAYERS`, so no table changes): `wall` and `roof`. Maps saved before them have no rows
for them and load with both empty.

- `wall`: the tile at the foot of a tile's south wall face, the one the camera sees (a door,
  a window); 0 for the plain wall. Its east and west faces stay plain. A tileset tile's
  `above` (B2.18; null by default, so older tilesets need nothing) names the tile drawn in
  the band over it, so a door two tiles tall is painted once.
- `roof`: the roof over a tile, one u16 (`packRoof`, `unpackRoof` in shared `roof.ts`): its
  eave height (pixels), how far it may rise above the eave (steps of 4, up to 252), and its
  gable ends (none for a hip; or a ridge running east-west or north-south; the fourth value
  is refused at publish and draws as a hip). A corner is as
  high as the lowest roof tile touching it, and on the eave where it touches a tile without
  a roof; along a gable's ridge only the tiles across the slope count. The art is the tile's
  `overhead` tile. `planRoof` gives the values for a footprint (hip or gable, ridge, eave,
  pitch, height); the editor's roof tool and the demos use it.
- Roofs never change the ground: p2d's heights, movement's cliffs and the server's ground z
  read the height and collision layers only. A solid building is raised ground with solid
  collision cells (so walls block with p2d off too, and stop projectiles). Its door is a
  portal on the open ground in front of it, into the house's room on a map of its own (the
  buildings end-to-end test walks a player through one), or a gap left in the wall.
- Publish refuses a roof of an unknown shape or one that rises past 255 (walls and roof
  together fit the height range), and warns about roof data with no roof tile on the overhead
  layer.

The renderer builds the roofs into the chunk meshes and cuts a building away while the
player is behind it or under its roof (render-core README).

## Atmosphere (B2.17)

A map's `atmosphere` (one jsonb column, migration `0004_atmosphere`; schema version 2, whose
migration fills `{}` into older rows) holds its look, after the owner's shots of 30 October.
Every effect has an off value and is off by default, so a map without settings looks as it
always did; phones draw the same effects (no cut effects; the player picks a frame rate,
B2.19). The client applies it when the map loads or changes; the server only stores,
checks and serves it with `GET /api/core-world/maps/:id`. Colours are `#rrggbb`; distances
are in tiles.

| Group            | Fields (default)                                                                                                                            | Off when                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `sun`            | `azimuth` (215, where the light comes from), `elevation` (45), `shadows` (0), `softness` (0.4), `shadow_color`, `shading` (0)               | `shadows` and `shading` are 0 |
| `fog`            | `color` (#d4d6ce), `density` (0, per tile), `start` (4 tiles behind the player), `ground` (0), `height` (2 tiles), `max` (0.9), `wisps` (0) | `density` and `ground` are 0  |
| `depth_of_field` | `blur` (0, pixels on a 1920 x 1080 screen; it follows the scene's scale), `near` (3), `far` (6), `range` (10)                               | `blur` is 0                   |
| `shafts`         | `intensity` (0), `color` (#eef2ff), `beams` (4), `breathing` (0.15)                                                                         | `intensity` is 0              |
| `glow`           | `bloom` (0), `radius` (0.3 tiles), `lights` (0: how bright object lights shine)                                                             | each at 0                     |
| `particles`      | Up to 4 of `{ kind: motes, fireflies, leaves or petals, count (40), color, size (1), speed (1), region (0) }`                               | empty                         |

Fog thins with `height` above the map's base ground (the height most of it stands on), so a
raised map fogs like a low one. A particle emitter's `region` limits it to one region of the
map (the id painted in the region layer, a grove or a square); 0 is the whole map. Publish
checks that the region is one of the map's. `count` is how many drift over a wide screen's
view; a tall phone screen sees more ground and gets more, so they look the same.

`tilt_shift` is the cheap screen-band blur (B2.9); a map's depth of field by distance replaces
it when both are set. The editor's generated map form edits all of it.

The design puts map atmosphere layers in the fx meta module (design 18, `fx_*` tables). This
base per map lives in core-world, the foundation, because every map needs it now and
foundation code never reads meta modules; fx (B8.5) later layers weather, darkness, region
masks and runtime changes on top of it (Review, implementation choices).

## Spaces

- `field(mapId)` opens a field map's shared space on first use. `createInstance(mapId)` opens a
  new space for one run (dungeons own the rules around it); `closeInstance` closes an empty one.
- Each space keeps the content version it opened with. When a new version is published, an
  empty field map closes at once and reopens on the new version; one with players switches
  when it empties. `world.refresh { map }` (GM) moves everyone into a fresh space on the new
  version at the same positions (Review D18). `world.spaces` lists open map spaces.
- `spawn(spaceId, point, characterId?)`, `moveTo(entity, spaceId, point)` and `remove(entity)`
  place entities; moving keeps the entity id (the kernel's `world.moveTo`). Entities carry a
  `core-world.position` (x, y and the ground z) and, for players, `core-world.character`.
- `usePortal(entity, portalId)` checks the map, the radius and the requirement, then moves the
  entity to the target map's field space. The dead use no portal (`dead`, when combat's
  condition `combat.dead` holds, B5.9).
- `addEntryRule(name, rule)` adds a refusal to every portal use (B8.1): the rule gets the
  entity, the portal, the target map and the character, and returns a string key of its own
  module to refuse (the client is told that key) or undefined. factions uses it so a
  kingdom's maps refuse the other side. `addReturnRule(name, rule)` names another town for one
  entity (the side's capital); `returnPoint(spaceId, entity?)` asks the rules first, and
  `characterOf(entity)` gives the character a body plays.
- `spawnPoint(spaceId)` is the map's own spawn point; `returnPoint(spaceId)` is its nearest
  town (B5.9): the spawn point of the map's `return_map`, in the copy's own space during a
  test play. A map with no return map (a town) or a return map that cannot open gives its
  own spawn point. One step only, so return maps never loop. characters' respawn wakes a
  dead player there (through combat).
- **Private copies (B4.8b).** `openCopy(snapshot)` opens a copy of the world on a snapshot
  of its own: sessions' test plays run the editor's drafts in one. `copyField(copyId,
mapId)` opens a map's space in the copy (its spaces carry the snapshot's version, below
  zero). A portal in a copy leads to the copy's own space of the target map, never a live
  one; a publish does not switch a copy's spaces (only live fields go stale); `closeCopy`
  closes every space of it. Its `members` (account ids) are the only ones who download its
  maps (`canSee`). Only content core-world reads through the space's snapshot (maps,
  layers, regions, portals, tilesets, objects) comes from the copy's; modules that read
  `ctx.content.snapshot()` see the published version there.

## Portals in play (B3.14)

A player uses a portal it stands by (design 6: a context button in range): the client sends
`core-world.use-portal { portal }` (5 a second, bursts of 10) and core-world calls `usePortal`
for the connection's entity. A refusal answers `core-world.portal-refused { reason,
messageKey }` (`too_far`, `requirement_unmet`, `not_here`, `no_target`, `dead`). On success
`map.changed` follows: movement drops the client's prediction and sessions tells the client
the new map. `GET /api/core-world/maps/:id` lists the map's portals (id, point, radius, label,
target map) so the client can draw them and offer the button; the server checks again.
`@mmorpg/module-core-world/client` has the messages and strings for browsers.

- `groundZ` uses p2d's ramp-aware heights when p2d is enabled, else the tile's height.
- `regionAt(spaceId, x, y)` reads a region from the space's content version.

## Events

`map.changed` (with the map id and entity) when a character spawns or changes space; `region.entered` and `region.exited`
each tick a character crosses a region border.

## HTTP and seed

- `GET /api/core-world/maps/:id` (public): the map row and its layer chunks (RLE, base64)
  from the content version its field space runs on, so the client draws the same grid the
  server walks on; only that map's tilesets, the object sets it uses and its portals (with
  the target map's name, for the loading screen). With `?hash=` (the hash sessions sent the
  player) it is the version of whichever open space of that map has it, such as an
  instance that kept its version. A private copy's spaces count only for its members
  (B4.8b): to anyone else, signed in or not, a map that exists only in a test play's drafts
  is 404 `not_found`, and a draft version of a live map is never served.
- `GET /api/core-world/screens` (public, B3.10b): what the login, character select and
  loading screens show: the title map (`titleMap`, or the first map) with its hash, the
  uploaded logo (`titleLogo`) if any, and the loading tips.
- `seed` (`pnpm db:seed`): the starter field (`createStarterMap` in shared) as map 1 when the
  game has no maps yet, and three loading tips.

## Kept on the device (B3.10b)

What a client downloads to draw a map is built once per content version (`MapPayloads`)
and named by the sha256 of its JSON without the version, so a publish that does not touch
a map keeps its hash. `WorldApi.mapHash(spaceId)` gives the hash for the version a space
runs on (a field map still on an older version gives that version's, Review D18); sessions
sends it with `sessions.entered` and `sessions.map`, and the client loads a map it keeps
under that hash without asking for it. The route sends the hash as its `etag` with
`cache-control: no-cache` (a browser asking again with it gets 304), and `hash` and
`version` in the body. The images it names are asset URLs by content hash, kept for good.

## Settings

| Setting     | Default | What it does                                                                                                                                                            |
| ----------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `titleMap`  | 0       | The map behind the login and character screens; 0 (or a map that is gone) is the first map                                                                              |
| `titleLogo` | `''`    | The hash of an uploaded image shown in place of the game's name (owner, title-loading-logo: a drawn logo replaces the font one); empty shows the name in the title font |

Publish checks that a loading tip has text and that its map exists.

## Tilesets

`core-world.tileset` (`core_world_tilesets`): an image in the asset store sliced into
`columns` × `rows` cells of `cell_px`, ids from 1, with flags per tile: solid, a height
painted with it, ramp, the wall face under it, the tile above it on a wall face (`above`,
B2.18), animation frames, an autotile border and `emissive` (how strongly its bright pixels
glow on maps with bloom, B2.17).
A tileset has at most 4095 cells.

A map's `tilesets` is an ordered list of up to 16 tileset keys; an empty key is the starter
tileset, and a new map lists just that. A tile id in a tile layer or the wall layer says
which tileset the tile is from and which cell: `set << 12 | cell`, where `set` is the
tileset's place in the map's list (`tileRef`, `tileSetOf` and `tileCellOf` in shared/map).
A map with one tileset has the plain cell numbers it always had, and RLE keeps its chunks as
small. Tile flags (solid, height, ramp, emissive, `above`) stay with each tileset. Maps
stored with a single `tileset` (schema version 2) migrate to a list of one, in the content
migration and in the database (`0007_map_tilesets`), so their tiles keep their meaning.
Publish checks that every tile id is a cell inside the tileset it names, that no tile names a
tileset the map does not list, that a tileset is listed once, and that the listed tilesets
exist. `GET /api/core-world/maps/:id` has `tilesets`, the map's tilesets in order with their
image URLs (null for the starter tileset); its hash covers them all.

## Terrains

A tileset's `terrains` (E14, `core_world_tilesets.terrains`, migration `0009_tileset_terrains`;
none on older tilesets) are what the map editor's Terrain brush paints. LPC terrain sheets draw
each terrain as a block of edge, corner and fill tiles whose outside is transparent, drawn over
the ground below, so which tile a cell needs depends on which of its four corners are the
terrain. A terrain has a `name`, its `fill` tiles (all four corners; several are variants) and
`tiles`: each edge or corner tile with `corners`, a bit mask of its corners that are the terrain
(1 top left, 2 top right, 4 bottom left, 8 bottom right; 1 to 14). Tile ids are cells of the
tileset, from 1.

Two ways to fill it, both in the tileset editor (and as functions in packages/shared, `map/terrain.ts`):

- **A Tiled `.tsx` file** (`readTiledTerrains`): the older `<terraintypes>` with a
  `terrain="tl,tr,bl,br"` per tile (an empty corner is not the terrain), and the newer wangsets of
  type corner or mixed (a colour is a terrain; only the four corner values count). A tile counts
  for a terrain when its other corners are empty, as the packs draw them; a tile that draws two
  terrains (an opaque transition) is left out and counted. `assets/lpc-packs/lpc-terrains/terrain-v7.tsx`
  gives 34 terrains (585 tiles kept, 348 left out); the sheet's cells are Tiled's ids plus 1.
- **A 3 x 6 LPC block** (`terrainFromBlock`): give the block's top left cell (the cell itself is
  empty) and the layout names the corners. Cells by column and row from there (corners as top
  left, top right, bottom left, bottom right):

  | row | column 0 | column 1 | column 2 |
  | --- | -------- | -------- | -------- |
  | 0   | empty    | TL+TR+BL | TL+TR+BR |
  | 1   | empty    | TL+BL+BR | TR+BL+BR |
  | 2   | BR       | BL+BR    | BL       |
  | 3   | TR+BR    | fill     | TL+BL    |
  | 4   | TR       | TL+TR    | TL       |
  | 5   | fill     | fill     | fill     |

  Confirmed against terrain-v7: for each of its terrains the block gives the same corners as
  the `.tsx` (tested for three of them). The sheet has a sixth and seventh row the block leaves
  out (the two diagonal pairs, TR+BL and TL+BR); import the `.tsx` to get them. Other sheets
  (lpc-terrain-extension, lpc-more-water-transitions) are laid out differently and were not
  checked: use their own files, or write the rows in the Content form of core-world.tileset,
  where each field says what it means (a tile's `corners` is 1 top left + 2 top right + 4 bottom
  left + 8 bottom right). `terrainFromBlock` is exported through `@mmorpg/sdk` to make a row
  from a block's top-left cell.

Publish checks that every tile is inside the image, that a terrain has a fill, and that a
name is used once. It warns when a terrain has no tile for a corner set other than the two
diagonal pairs, and says what the brush does then. **The fallback:** the brush uses the tile
with the most corners that are all among the wanted ones (a diagonal pair shows one of its two
corners), and none if there is no such tile.

**The brush** (`paintTerrain`, `paintTerrainBrush` in packages/shared, exported through
`@mmorpg/sdk` with `applyTerrainChanges` and `terrainInSet`): one pure function from a layer's
tile ids (width, height, tiles) and the map's terrains to the cells that change. It paints
corners, not cells: painting a cell marks its four corners, and every cell touching a changed
corner gets the tile whose corner set matches its own four. A cell with all four corners gets a
fill variant picked by its position, so it is the same on every run, and a tile already
showing the right corners stays. Erasing removes the terrain's corners and re-picks the
neighbours; a cell left with none, that held a terrain tile, is cleared. The corners a terrain
holds are read from the tiles on the layer, so it works on a saved map with no extra data. On
one layer a corner holds one terrain: painting takes it from another terrain, and a cell two
terrains meet in shows the one with more corners (a tie goes to the one painted only when the stroke changed a corner of that cell; otherwise
the terrain the cell shows keeps it, so painting over what is there moves nothing). Terrains on
different layers do not affect each other: paint a terrain over another on the next layer up.
A cell holding a plain tile that no terrain touches is left alone; one a terrain's corner
reaches is replaced. The exception is the map editor's bottom layer (Ground): edge and corner
tiles are mostly see-through and nothing lies under them there, so a plain tile there is
replaced only by a fill tile (`keepPlain`); paint the blend on Decoration to see it over plain
ground.

A module's map builder paints a terrain the same way the editor's brush does: pass the layer
(`{ width, height, tiles }`), the tileset's terrains (`terrainInSet(terrain, set)` for a map's
second or later tileset) and the strokes, then write the changes:

```ts
const changes = paintTerrainBrush(
  { width, height, tiles: grid.tiles.ground1 },
  terrains,
  index,
  x,
  y,
  3,
);
applyTerrainChanges({ width, tiles: grid.tiles.ground1 }, changes);
```

The old autotile rule (`autotile_border`, `autotile_over`) is unchanged and existing maps do
not change.

## Objects

`core-world.object-set` (`core_world_object_sets`): an atlas image in the asset store and the
objects cut from it (sprite, foot, optional baked shadow, flat, solid), in the object atlas
format of B2.13. An object may also carry (B2.17) a `glow` (a rectangle inside its sprite and a
strength: a lamp head, a window), a `light` (a pool on the ground around its foot: radius,
colour, intensity) and a `shaft` (a beam from its glow along the sun: length in tiles, width,
intensity); lights and beams show on maps whose `glow.lights` is above 0, flat objects
included. Publish checks that a glow lies inside its sprite and that a shaft has a glow to
start from. `core-world.object` (`core_world_objects`): an object placed on a map by set,
object id and foot position, under the map's lease. Publish checks that objects stay inside
their image, that placed objects name a set and object that exist, and that they stand on
their map. `GET /api/core-world/maps/:id` lists the map's objects and the sets they use, with
image URLs.

## For a content module's seed

`seedSettings(partial)` on the world API stores core-world settings for a new game (the opening sets `titleMap`, the map behind the login screen); fields left out keep what is stored.

## Routes (B7.2)

Two hooks let a module decide where a character arrives:

- `addPortalRoute(name, route)`: asked by `usePortalRouted` (the use-portal message) after the
  usual checks and before the default arrival. A route gets the entity, its character, the
  portal and the map it stands on, and answers with a space and a point, a refusal with its own
  string key (shown through `core-world.portal-refused`), or nothing to pass on. It may take its
  time; a player who left the map meanwhile is not moved (`not_here`). Test plays (B4.8b) keep to
  their copy and ask no route. dungeons uses it to send a party to its copy.
- `addEntryRoute(name, route)`: asked by sessions as a character enters the world, with the map
  and point it was saved at. dungeons puts a character saved inside a copy back into it, or at the
  exit when the copy is gone.

`usePortal` (no routes) stays for callers that need the answer at once. Both return the
unregister function.

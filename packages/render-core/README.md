# render-core

The Three.js renderer shared by the game client and the editor (design 2.4, 3.2): the P2D
camera, chunked tile meshes with walls and ramps, sprite batches, map objects, paper-doll
characters and their baking, portals, and the world atmosphere (B2.17). Art is LPC only
(owner, 30 October); tests draw the committed LPC sheets.

## Pieces

| File                               | What it does                                                                                                                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `camera.ts`                        | `P2DCamera`: perspective, FOV 30, pitch 50, about 28 x 16 tiles, follow, zoom, picking                                                                                                       |
| `chunk-geometry.ts`, `map-view.ts` | One merged mesh per 16 x 16-tile chunk per layer; walls, roofs, cut-away; normals, glow                                                                                                      |
| `tileset.ts`, `starter-tileset.ts` | Tile ids to atlas cells; wall, wall stack, animation, autotile, terrain (E14) and emissive flags                                                                                             |
| `sprites/batch.ts`                 | `SpriteBatch`: any number of sprites from one texture in one draw call; opacity and a colour tint each (B5.9b)                                                                               |
| `paperdoll/lpc-library.ts`         | `createLpcLibrary`: a paper-doll library over the LPC index; loads parts files per layer and body type, and sheets, only when a look wears them (B2.16b); `lpcSheetFinder` for item pictures |
| `sprites/sheets.ts`                | `SheetLayer`: creatures drawn whole from one LPC sheet (monsters), with their death strip (B5.9b)                                                                                            |
| `effects/*`                        | The fight on screen (B5.9b): effect sprites, particles and light, ground telegraphs, screen shake; see below                                                                                 |
| `sprites/objects.ts`               | `ObjectLayer`: trees and props on their foot, baked or blob shadows, glows and lights; `add` gives a handle `remove` takes off (map events, B6.8: flat, over characters or with no lights)   |
| `paperdoll/*`                      | Paper-doll looks, baking into atlas pages within a budget per frame, `CharacterLayer`                                                                                                        |
| `portals.ts`                       | Glowing rings where portals are                                                                                                                                                              |
| `target-ring.ts`                   | `TargetRing`: the selection oval under the target, plain shapes in three styles (B5.5); `at` is where it was placed                                                                          |
| `tilt-shift.ts`                    | Tilt-shift settings: the screen-band depth of field (B2.9)                                                                                                                                   |
| `atmosphere/*`                     | The world atmosphere: see below                                                                                                                                                              |

## Combat on screen (B5.9b)

Owner's rules: effect pictures are artist art (LPC packs), never drawn in code; the engine
draws only plain shapes (warning areas, bars, flashes, soft dots, shake). Every piece is
one draw call (per image), and a frame makes no objects (alloc tests in `test/fight.test.ts`).

- `SpriteBatch` sprites take a `tint` (a colour and how much of it covers the art, keeping
  the outline): a hit's white flash, a status's colour. `CharacterLayer` characters take
  `opacity` (a blink, a stealthed player drawn faded, a body fading) and `tint`; the tint
  goes to the GPU only when it changes.
- `SheetLayer`: monsters that are not paper dolls, from a `SheetDef` (one row per
  direction, animations side by side, the feet's height in the frame). Any attack
  (`slash`, `thrust`, `shoot`, `spellcast`) plays the sheet's `attack`, an animation it
  lacks its `idle`, and `die` its death strip once, held on the last frame. `restart` on
  `set` (here and on `CharacterLayer`) plays the same animation again from its first frame:
  a new swing of the same attack, which also arms the weapon again.
- `EffectLayer`: `EffectArt` (frames of an image, frame time, loop, size, glow) played at a
  point, in front of what it plays on: once (sparks, explosions) or looping until stopped
  and moved each frame (projectiles, status effects; `moveTo` takes the place in an object,
  so fractional pixels pass without a number object each). Glowing art blooms with the
  map's bloom.
- `Sparks`: soft dots that burst from a hit and fall, and short light flashes, additive, in
  one fixed budget (design 18.6): past it the oldest give way.
- `TelegraphLayer`: a zone's warning area (`TELEGRAPH_SHAPES`: circle, arc, rectangle,
  line, ring, as combat sends them) flat on the ground, filling toward the hit over its
  delay, then pulsing while the zone lasts, then gone.
- `ScreenShake`: kicks that add up to a cap and die away; `scale` is the player's comfort
  switch. `P2DCamera.shake` is the offset the camera adds (picking follows what is drawn).
- `directionOfAngle(radians)`: the way a body faces for an angle on the map.

## Paper-doll baking: budget and eviction (B2.19)

Characters are never composited per frame (design 4): each look's animation is baked once
into a shared atlas page and drawn from there, one sprite batch (one draw) per page. Since
B2.19 the baking holds up while 100 characters fight.

**What went wrong before.** While 100 characters fought, the big weapon frames rebaked
almost every frame (B2.17 measured the whole frame at 11.8 ms median, 42 ms p95):

- The 32 MB oversize atlas held 2 pages of 100 cells of 192 pixels, 200 cells. Every bake
  held all four directions (a slash is 24 cells, a bow's shot 52), and LPC bows walk on a
  128-pixel frame, so their armed walk, run and idle baked on the 192 frame too. The 24 demo
  looks needed about 650 cells: least-recently-used eviction with too small a cache misses
  on nearly every request.
- Eviction did not know what was on screen: a bake was marked used only when a character
  asked for it, never when it drew. A bake still drawn was evicted, the next bake wrote
  over its cells, and the character drew those pixels until it changed animation.
- A bake composed every frame of every direction at once (11 to 17 ms here for one big
  bake); the 4 ms budget was only checked between bakes.

**How it works now.**

- **Atlases by frame size.** One atlas per frame size: the body frame (64 pixels for LPC),
  then each bigger frame the art needs (128 for LPC bows, 192 for oversize swings). An
  animation bakes on the smallest frame that holds its widest layer (`frameSize`), every
  layer at its own depth (a blade partly behind and partly in front of the body).
- **Big frames bake one direction.** Body-size animations bake all four directions (they
  are cheap, and turning while walking bakes nothing). A bigger frame is 4 to 9 times a
  body frame and shows only around attacks, so it bakes only the way the character faces;
  turning bakes the new way while the old one draws. Identical looks share every bake, by
  look hash, animation and direction set.
- **Budget.** 128 MB in all (design 4): 64 MB for body frames (4 pages of 2048 x 2048, 1,024
  cells each) and 64 MB for the bigger frames, shared evenly (32 MB each: 2 pages of 256
  cells of 128, 2 pages of 100 cells of 192). `CharacterLayerOptions` `budgetBytes`,
  `oversizeBudgetBytes` and `pageSize` change it. The town square with 100 characters
  fighting uses 3 + 2 + 2 pages (about 112 MB).
- **Phones get the same 128 MB, for now.** Design 2.8 gives phones 64 MB, but this block's
  target (owner, 30 October: a phone holds 60 with 100 characters fighting and every
  effect) does not fit in it. Simulated with the real layer, the demo crowd and the LPC art
  (10 s of steady fighting at 60 fps, after the warm-up): 128 MB makes 1 bake and evicts
  nothing; every split of 64 MB tried (body 32, 40, 44 or 48 MB, pages of 1024 or 2048)
  makes 190 to 350 bakes in 625 frames and evicts as many, the thrash this block removed.
  The owner decides between the two; until then every device gets 128 MB.
- **Eviction never takes what is in use.** A bake a character draws, or waits for, is
  retained (`AtlasPool.retain` and `release`, a count of users). When a page is full, the
  least recently used bakes nobody uses are evicted, on the page whose idle bakes were used
  longest ago (so bakes on other pages are not evicted for nothing). A bake given up before
  it was finished (the character changed again) frees its cells at once.
- **A full atlas never locks up.** When no room is left for a body bake's four directions,
  it bakes only the way the character faces, as big frames do. When every bake in the atlas
  is in use, a character that changes animation gives up its own picture for the new one
  (it shows nothing for the few frames the bake takes) rather than wait for room that
  nothing would free while everyone stays. Only a character with no picture yet waits
  (`request` returns undefined), and is asked again once a bake is released.
- **Spread over frames.** `PaperdollBaker.request` starts a bake; `work` composes it a frame
  at a time while the layer's budget lasts (`bakeBudgetMs`, 4 ms per drawn frame), so a big
  bake never stalls a frame. The character draws its previous picture until the new one is
  complete (a look change never flickers, and shows a few frames later); the first
  picture of a new character waits for its bake. `bake` still does it all at once (the
  editor, tools, tests).
- **Cheaper composing and uploads.** Each layer's frame is trimmed to its pixels once per
  sheet (most of an LPC frame, and of a big weapon frame most of all, is empty), copied a
  pixel word at a time, its palette looked up once per run of equal pixels. Each baked
  frame goes to the GPU as one rectangle (`TextureAtlas.upload`, called by the page's batch
  just before it draws) instead of a call per pixel row, and a new page is made on the GPU
  without uploading its 16 blank megabytes.
- **Nothing allocates per frame.** Drawing writes into reused sprite props and UVs (all of
  one shape, so the batch reads their numbers without boxing them), walks the characters
  as a list, checks the bake budget with a function made once, and the sprite batches write
  straight into their instance arrays. `characters.test.ts` measures it: 100 characters
  walking and turning make under 48 bytes a frame (an object per character would be 1,600).

After a short warm-up (every look's attacks, armed walks and directions baked once), steady
fighting bakes now and then, not every frame, and evicts nothing: on the town square with
every effect on and 100 characters fighting the whole frame is about 1 ms median and 4 ms
p95 here (`tests/e2e/frame-rate.test.ts`; the client's README has the frame-rate checks).
`packages/render-core/test/characters.test.ts` and `paperdoll.test.ts` cover the pieces:
spreading a bake over frames, the old picture until the new one is ready, a big frame per
direction, eviction that spares bakes in use and waits for room, a full atlas that does not
lock up, giving up a bake, the smallest atlas that fits, no objects made per frame, and one
upload per frame.

## World atmosphere (B2.17)

A map's look after the owner's shots of 30 October: sun and cast shadows, shaded walls, fog,
depth of field, light shafts, glow with bloom, lamp lights and ambient particles. The
settings are the core-world map row's `atmosphere` (`AtmosphereSettings`,
`atmosphereFromData` fills defaults); every effect has an off value and is off by default.
With all of them off nothing of it runs, and the scene draws exactly as before.

Phones draw every effect (no cut effects; the player picks a frame rate, B2.19), so each is
built to be cheap, and each scales with the scene so a tall phone screen looks the same as a
wide one:

- **Shared uniforms.** `Atmosphere` owns one set of uniforms (fog, sun, shadow map, glow, the
  map's size and base ground). Tile and sprite materials are tagged (`material.userData.atmosphere`,
  `tags.ts`) and include `ATMOSPHERE_PARS` (`shaders.ts`); `Atmosphere.update` binds each new
  material once (the `ATMOSPHERE` and `SUN_SHADOWS` defines and the shared uniforms) and
  unbinds them when the map turns its effects off. Without `ATMOSPHERE` the shaders run the
  exact math of before, so a map without settings draws the same pixels as before B2.17 (an
  end-to-end test compares against a picture made by the earlier renderer).
- **The map.** `Atmosphere.set(settings, map)` takes the map's `MapView`: its tile size (every
  distance in tiles is in its tiles), its base ground height (`MapView.baseHeight`, the most
  common height, found once), its edges and its regions.
- **Fog** is computed per vertex: distance fog from `start` tiles behind the player, a ground
  mist, thinning with height (`height` tiles) above the base ground, capped at `max`, with
  optional drifting wisps. Blob and baked shadows fog with the ground under them (alpha kept,
  colour toward the fog), so no dark patch floats in the mist. Past the map's edge a plane
  under the map (`Atmosphere.beyond`) fogs like ground, so the far edge melts into the mist
  and the void near the camera stays dark.
- **Sun shadows** (`shadow.ts`): one 1024 depth map, fitted each frame to all the ground in
  view (`groundFootprint`: a portrait phone sees three times the depth of a wide screen) and
  snapped to whole texels. Casters are separate meshes on `SHADOW_LAYER` that only the shadow
  camera draws: the base ground of chunks with raised ground, walls, sloped roofs and flat
  overhead tiles (both sides),
  and every standing sprite stood upright and turned to face the sun, so its shadow is its own
  outline stretched along the light. Tiles sample it with an 8-tap soft filter whose radius is
  set in map pixels; standing sprites take shade at their foot (no self-shadowing). Blob and
  baked shadows hide while the sun casts.
  **One sun, one side (8 November).** Characters, monsters, NPCs and objects all cast through
  the one `SpriteBatch` caster, so they all throw their shadow along `-sunDirection`. The card
  runs across the light, but the part of its foot that would lie south of the sprite's foot
  line (in front of it on screen) is laid on the line instead (`casterFootOffset`), so a wide
  rock's shadow starts at its base and goes behind it, like a person's, not in a wedge in
  front. A shadow painted into object art (the LPC rocks, split off as the object's `shadow`
  image) is a "baked shadow": it is hidden while the map's sun casts, so no sprite ever has two
  shadows; it shows only on maps with no sun shadows, where characters get a round blob.
  Tests: `test/shadow-casters.test.ts`, `tests/e2e/island-shadows.test.ts`.
- **Wall shading**: chunk geometry carries a normal per face; faces turned from the sun drop
  to half brightness (`sun.shading`).
- **Glow**: tiles with a tileset `emissive` flag and object `glow` rectangles (flat objects too)
  light up their bright pixels; with bloom they go past white in the half-float scene target,
  and the final pass brings anything past white back to its own colour at full brightness, so
  lit windows stay cream and amber.
- **Screen effects** (`post.ts`, `PostPipeline`): the scene draws once into a half-float
  target with its depth. Depth of field by camera distance (or tilt-shift's screen band)
  blurs a copy shrunk by averaging to half size or smaller (`PostPipeline.levelFor`: each
  doubling of the blur moves down a level), so the nine taps never skip pixels and pixel art
  leaves no lattice; its size follows the scene's scale (pixels on a 1920 x 1080 screen). A
  quarter-size bright pass and blur make the bloom. One full-size composite mixes them, adds
  the light shafts (screen-space beams entering from the sun's side, weighted by the mist,
  breathing) and converts to sRGB once. With no screen effect on, the scene draws straight to
  the canvas and `release` frees the targets. `setDepthBlur(false)` is the player's comfort
  switch (B2.19b): no depth of field or tilt-shift, whatever the map sets, while every other
  effect stays; `blurring` says whether a depth blur draws now.
- **Particles** (`particles.ts`): one instanced draw per kind, positions computed in the
  vertex shader from a seed and the time, in a box over all the ground in view; the count
  grows with the ground in view (up to four times), so a phone shows them as densely. They
  draw only where the map is behind them (never over the void) and, for an emitter with a
  `region`, only over that region's tiles (a mask texture). Motes and fireflies are soft dots;
  leaves and petals are LPC art in their own shape (`ParticleArt`: single leaves cut from the
  LPC leaf recolors into the object atlas).
- **Object lights** (`lights.ts`, `ObjectLights`): pools of light at objects with a `light`,
  which brighten the ground they fall on (it keeps its texture), and beams from objects with a
  `shaft` along the sun, ending softly at the ground; one draw each, shown while the map's
  `glow.lights` is on.

A frame of the atmosphere allocates nothing: uniforms, vectors and the effect flags are reused,
and the scene walk that binds materials uses one function.

Using it (as the client's `Stage` does):

```ts
const atmosphere = new Atmosphere();
const post = new PostPipeline(renderer);
post.setAtmosphere(atmosphere);
scene.add(atmosphere.group);
atmosphere.set(atmosphereFromData(mapRow.atmosphere), mapView);

// each frame
atmosphere.update(scene, view, dtMs);
atmosphere.renderShadows(renderer, scene);
if (post.active) post.render(scene, view);
else {
  post.release();
  renderer.render(scene, view.camera);
}
```

The client measures CPU time per frame (`Stage.frameTimes`, all of it or only drawing); the
end-to-end test `tests/e2e/atmosphere.test.ts` checks it with every effect on and 100
characters (the whole frame while they walk, the drawing part while they fight and bake), and
proves each effect on screen by pixels on the garden demo (`?demo=garden`). Run it with
`UPDATE_ART=1` to refresh the owner's picture, `docs/art/atmosphere.png`.

## Buildings (B2.18)

Houses after the owner's town-square shot: walls with doors and windows, sloped roofs and
the cut-away, all from map data (the shared map's `wall` and `roof` layers, see
`packages/shared/src/map/roof.ts`) and all inside the chunk meshes, so a town costs no
draw call per building.

- **Walls** are the faces of raised ground (`buildCliffs`), as before. A tile's `wall` layer
  puts a tile at the foot of its south face, the one the camera looks at (a door, a window;
  east and west faces stay plain, so a corner window never wraps round the corner). Bands
  one tile high are cut from the bottom up for that tile and the tileset's `above` stack over
  it (a door's upper half; an interior wall's skirting, plain wall and moulding), each texture
  on its band's floor so a door meets the ground; the plain wall above (`walls` by the tile on
  top) is cut from the top down like any wall, so its courses meet the wall beside it. Faces
  without a wall-layer tile draw exactly as before. Under a raised building the ground in
  front of it is laid again, hidden until the cut-away shows it.
- **Roofs** are overhead tiles with roof data, built by `buildRoofs` into a mesh of their own
  per chunk (`roofs:<cx>:<cy>`, one draw per chunk however many buildings stand in it): each
  tile's corners come from the shared roof rules (`roofCornerZ`), folded into two triangles
  along the hip, ridge or valley that crosses it, each with its own normal, so the sun's
  shading gives every slope its own shade. Roof meshes are shadow casters
  (`SHADOW_CASTING_LAYERS`) and draw with the ground's solid material, so the flat overhead
  fade never touches them. The roof tile's art is turned up each slope, its bottom edge on
  the eave, so shingles run along every eave. Eaves reach `ROOF_OVERHANG` (3) pixels past the
  walls and dip with the slope. Gable walls close a ridge's ends in level courses that carry
  on the wall below the eave: on a building its plain wall, over open ground (a porch) the
  roof tile's own wall face (`walls` by the roof tile; timber on the starter tileset). A roof
  value with the undefined gable bits (3) draws as a hip; publish refuses it. Overhead tiles
  without roof data stay flat roofs 64 pixels up and fade to 40% over a player, as before.
- **Cut-away** (`MapView.updateCutaway(point, z, pitch, dt)`, called by the client for its own
  player each frame): when a roof is over the player, or a building or a room's wall (a tile
  thick; never a hill or a plateau) south of it stands high enough to hide its body from the
  camera, that building (its connected roofs and raised tiles, near the player for a long
  wall) draws only `CUTAWAY_FADED` (0.4, the overhead fade's 40%) of its pixels in a 4 x 4
  pattern laid on the art's own pixels (it stays put on the building as the camera moves),
  above the player's feet, easing in and out over about 0.2 s. Walking along a long wall or a
  building wider than the search, the outline moves with the player and stays cut away; only
  a building apart from the last one waits until that one is whole again. The search runs
  again when the columns the body covers, its row (to 4 pixels) or the camera's pitch change,
  and allocates nothing. Dithering keeps the chunk meshes opaque and their depth right (the
  depth of field reads it), costs one test per pixel, and leaves the shadow pass alone, so a
  faded house keeps its shadow. The shader code (`CUTAWAY`) is added the first time a map
  needs it: maps without buildings draw the same pixels as before.
- **Sprites by walls**: a billboard leans back by the camera's pitch, so by a wall behind it
  (a player at a door, a bookcase against a room's wall) its top would sink into the wall. It
  takes the depth it would have standing upright at its foot (`SpriteBatch`), so walls behind
  it never cut it and anything in front of its foot still hides it. The screen effects that
  read depth (depth of field, light shafts) see each point where a billboard leaning back by
  the pitch would put it, so a standing sprite keeps the depth and mist of its foot.

The client's `?demo=town` is the town square (`docs/art/buildings.png`) and `?demo=interior`
a room with dark wall tops and furniture; `tests/e2e/buildings.test.ts` proves a house built
in the editor in the game (roof there, two shades, the player seen through it from behind,
walls block, door and windows in the front wall, the door's portal into its room), the town's
roofs casting shadows and its lit windows glowing warm, and writes the picture with
`UPDATE_ART=1`.

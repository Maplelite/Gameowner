# Visual reference

Three screenshots shared on October 29, 2026 show the target look: tile-based pixel art
under a tilted 3D camera, in the style of RPG Maker MZ maps with a perspective plugin.
The images are not in the repository; this page records what they show and where each
feature lives in the engine.

| What the shots show                                                                                                         | Engine feature                                                                               | Block                              |
| --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------- |
| A tilted perspective camera over a tile map                                                                                 | P2D camera, 30 degree FOV, 50 degree pitch                                                   | B2.3 (done)                        |
| Raised blocks of terrain with textured vertical walls                                                                       | Walls on every step down, texture repeating per tile of height                               | B2.4 (done)                        |
| Different wall art per terrain: rock faces under grass, tree-trunk walls on tall forest cliffs, stone walls down into water | Wall tile chosen by the tile on top (`Tileset.walls`)                                        | B2.4 (done)                        |
| Water below the surrounding ground                                                                                          | Water tiles at a lower height                                                                | B2.4 (done)                        |
| Waterfalls running down cliff faces                                                                                         | Animated wall tiles                                                                          | B2.4 (done)                        |
| Stairs climbing between levels                                                                                              | Ramp tiles with a stair texture, sloping across several tiles                                | B2.4 (done)                        |
| A bright grass lip along the top edge of raised ground                                                                      | Edge and autotile art in the tileset                                                         | B4.5 (tileset importer, autotiles) |
| Trees, bushes and characters standing upright, with soft shadows                                                            | Camera-facing sprites with a bottom-centre pivot and blob shadows                            | B2.6                               |
| Plank bridges over water                                                                                                    | Tiles at ground height over recessed water, or flat objects                                  | B2.6                               |
| Everything beyond the map and above tall walls is black                                                                     | Background colour; tall boundary walls                                                       | B2.4 (done)                        |
| Tilt-shift blur: sharp around the player, blurred toward the top and bottom of the screen (third shot)                      | Optional depth-of-field post effect per map (on phones too since 30 October: no cut effects) | B2.9                               |
| Chibi characters with a short walk cycle                                                                                    | Paper-doll characters; the frame size and animation list are configurable (design 4)         | B2.5, B2.7, questionnaire          |

## Owner's shots of 30 October

Seven more screenshots, with the owner's note: "Remember to reference the photos I sent when
creating the game world: notice the effects, subtle blurring in the further back, fog, light
rays, glows, particles and shadows." Not in the repository either. They show a forest of
raised grass blocks with tree-trunk cliffs and a river; a hillside with stairs and a
waterfall; a mansion interior; a town square with lamp posts and a statue; a cathedral
interior with stained glass; a mansion garden in tilt-shift; and a collage of the same.

| What the shots show                                                                                                       | Engine feature                                                                         | Block                            |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------- |
| Blur that grows with distance: the far back of the scene (and the nearest foreground) is soft, the player's band is sharp | Depth of field by camera distance, strength and focus band per map                     | B2.17 (B2.9 has the screen band) |
| Fog and haze: distant ground fades into a coloured mist; mist pooling in the garden and the cathedral                     | Distance fog and height fog per map (colour, start, density); fog layers               | B2.17                            |
| Light rays: soft beams slanting in from the top corner (garden, cathedral windows)                                        | Light shafts: additive gradient planes or screen-space rays, per map and per object    | B2.17                            |
| Glows: lamp posts, windows, stained glass, water sparkle                                                                  | Emissive tiles and objects with bloom; small point lights                              | B2.17                            |
| Particles: dust motes in the light, drifting leaves and petals                                                            | Ambient particle emitters per map and region (B8.5 adds weather synced by the server)  | B2.17, B8.5                      |
| Shadows: buildings, lamp posts, statues and trees cast long, soft, angled shadows on the ground; wall faces darker        | A sun direction per map; cast shadows from walls, objects and characters; shaded walls | B2.17                            |
| Houses as 3D blocks with sloped roofs (gable and hip), tiled roof art, roof ridges; doors set into wall faces             | Roof surfaces built from height and slope tiles; building walls from the tileset       | B2.18                            |
| Interiors: rooms under a cut-away camera, tall walls with dark tops, furniture standing on the floor                      | Walls with dark top faces, furniture as objects                                        | B2.4, B2.18                      |
| Cobblestone squares, flower beds, hedges, fences, benches, statues, fountains                                             | LPC object packs (medieval, Victorian, garden) placed in the map editor                | B4.5b, B9.5                      |

Buildings (B2.18) are map data, not sprites: a house built with the map editor's roof tool is
raised walls (brick, stone, timber) with doors and windows at their foot and a hip or gable
roof in LPC roof tiles, slopes shaded by the sun and casting shadows, lit windows glowing
with bloom, cut away (dithered to 40%, like the overhead fade) while the player stands behind
it; its door is a portal into a room with tall walls and dark tops.
The town-square demo (`?demo=town`) rebuilds the town-square shot this way; its picture is
[art/buildings.png](../art/buildings.png) (render-core README, "Buildings").

### How the atmosphere draws (B2.17)

Each map sets its own atmosphere (core-world `atmosphere`; every effect off by default) and
phones draw the same effects (owner, 30 October; the Mobile preset of design 3.2 and 18.6 is
superseded: the player picks a frame rate instead, B2.19). The garden demo
(`?demo=garden` in the game client) rebuilds the garden shot in LPC art; its picture is
[art/atmosphere.png](../art/atmosphere.png).

| Effect         | What it does                                                                                                                                                                                                                                 | Where                                                       |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Sun            | A direction (azimuth, elevation) for shadows, wall shading and light shafts                                                                                                                                                                  | `sun`                                                       |
| Cast shadows   | One 1024 shadow map fitted to all the ground in view (a tall phone screen included): walls, raised ground and roofs cast, standing sprites cast their outline turned to the sun                                                              | `sun.shadows`, `sun.softness`, `sun.shadow_color`           |
| Wall shading   | Faces turned from the sun drop to half brightness                                                                                                                                                                                            | `sun.shading`                                               |
| Fog            | Distance fog from a few tiles behind the player and ground mist, thinning with height above the map's ground; tiles, sprites, blob shadows, particles and lights fog alike; the ground past the map's edge fogs too, so the mist has no edge | `fog`                                                       |
| Depth of field | Blur by camera distance (the depth buffer): sharp around the player, soft far back and very near; the image shrinks before it blurs, and the blur follows the scene's scale, the same on a phone                                             | `depth_of_field`; tilt-shift (`tilt_shift`) is the band one |
| Light shafts   | Soft beams slanting in from the sun's side of the screen, seen where there is mist (or, without fog, in the far back), slowly breathing                                                                                                      | `shafts`                                                    |
| Glow and bloom | Emissive tiles (tileset `emissive`) and object glows brighten in their own colours (windows stay cream and amber, never flat white); a blur of what passes white makes the halo                                                              | `glow.bloom`, `glow.radius`                                 |
| Lamp lights    | Pools that brighten the ground they fall on (its texture kept) at objects with a `light`; beams from objects with a `shaft`, ending softly at the ground                                                                                     | `glow.lights`                                               |
| Particles      | Dust motes and fireflies (soft dots), falling leaves and petals (LPC art, in their own shape), over the whole map or one region, never over the void, as dense on a phone                                                                    | `particles`, `particles[].region`                           |

### Frame rate and performance (B2.19)

Effects are never cut to buy frames (owner, 30 October). The player picks a frame rate
instead, in the game's settings window (B2.19b): 30, 60 (the default) or 120 where the
screen refreshes that fast. The only effect a player can turn off is depth blur, a comfort
switch (owner, effect-comfort-settings); fog, light, glow, particles and shadows stay on. The frame loop draws only on the screen refreshes that keep that rate, evenly
(60 on a 120 Hz screen draws every other refresh), and the world moves by real time, so the
speeds are the same at 30 and 60. A frame-rate overlay (F3, or the settings switch) shows
fps, the 1% low, the worst frame, CPU time and draw calls, so the rate can be checked on a
phone; the client's README says how to read it.

- **Targets.** A town map with 100 characters and every effect holds 60 (its 1% low) on a
  Galaxy S25 Ultra-class phone in its browser, and a steady 30 on the 30 setting on a
  mid-range phone. The budget behind it is a CPU time per frame under 8 ms on a desktop,
  checked in the test suite on the town square with every effect, 100 characters walking
  and fighting (about 1 ms median and 4 ms p95 here, no frame over 16.7 ms), and with the
  CPU 4 times slower as a stand-in for a mid-range phone (at 60, nine frames in ten within
  16.7 ms; at 30, the slowest 1% within 33.3 ms).
- **Resolution is not an effect.** The game draws at most 2 pixels per point by default:
  pixel art gains nothing above that, and a phone at 3 draws 2.25 times fewer pixels. A
  setting draws at the screen's full resolution. The screen effects follow the picture's
  size, so they look the same at either.
- **Draw calls stay few** (under 80 for the town with 100 characters and every effect, about
  60): characters draw in one batch per atlas page, tiles, walls and roofs as one mesh per
  16 x 16 chunk and layer, objects in batches, particles and lamp lights instanced, plus the
  shadow map's casters and the screen effects' passes.
- **Paper-doll baking keeps up with a fight.** Big weapon frames bake only the way a
  character faces, in an atlas sized to their frame (128 for bows, 192 for big swings), a
  frame at a time within 4 ms per drawn frame, and a bake on screen is never evicted
  (render-core's README, "Paper-doll baking"). After a short warm-up a fight bakes now and
  then, not every frame.

## Owner's touch-controls shot of 5 November

One phone screenshot of another game's town, sent as the reference for the touch controls
(B5.9c). Not in the repository. It shows the layout only; our art stays artist-made (LPC UI
packs first) and the engine draws only plain shapes.

| What the shot shows                                                                                    | Engine feature                                           | Block |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | ----- |
| Bottom left: a movement pad of four see-through arrow pads in a cross                                  | The virtual joystick (one movement action with the keys) | B5.9c |
| Bottom right corner: one big round attack button                                                       | The attack button, held to repeat                        | B5.9c |
| Five round skill buttons in an arc around the attack button, each a skill icon                         | The skill ring, filled from the hotbar                   | B5.9c |
| Top left: a round portrait with the level under it; HP (red) and MP (blue) bars with numbers beside it | The phone HUD: portrait, level, HP and MP bars           | B5.9c |
| Top right: a row of labelled menu buttons (shop, map, inventory, menu) and a chat button under them    | Phone menu buttons opening the windows                   | B5.9c |
| The middle of the screen is left clear for the town, the players and their chat bubbles                | Controls stay at the edges, inside the safe area         | B5.9c |

As built (B5.9c): a round stick stands in for the cross pad (it moves in any direction);
the portrait waits for artist art, so the phone HUD shows the level and the bars only; the
menu buttons are Bag and Gear beside Settings for now (the shop and the map come with their
blocks; the Chat button, B7.3, sits in the world bar between the stick and the ring, as the
top right under the menu is the ring's at the largest interface size); two potion slots and a pick-up button sit right of the stick. See the
client-web README, "Touch controls".

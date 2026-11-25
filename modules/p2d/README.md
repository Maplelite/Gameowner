# p2d

Height, cliff and ramp rules and projection helpers (design 3.2). Foundation layer; no
dependencies, no tables.

The rules live in `@mmorpg/shared` (`map/p2d.ts`) so the server and the client's terrain
meshes agree to the pixel; a test in render-core compares them at every point of a set of
ramps. This module hands them to modules that depend on it (`core-world` optionally, to
check maps at publish; `movement` optionally, to block cliffs). Without p2d those modules
treat maps as flat.

| Function                             | Does                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------- |
| `surfaceZ(grid, x, y)`               | The ground's height at a map point, as the terrain mesh draws it (ramps as two triangles) |
| `crossesCliff(grid, a, b, step?)`    | Whether a straight move climbs or drops more than 8 pixel units between close samples     |
| `isCliffStep(fromZ, toZ)`            | Whether one height change is a cliff                                                      |
| `checkHeights(grid)`                 | Ramps that touch no flat ground, or join ground of one height only                        |
| `tileOf`, `mapToWorld`, `worldToMap` | Tile under a point; map pixels to the renderer's world frame and back                     |

World frame: world X = map x, world Y = -map y, world Z = height.

Roofs (B2.18) are not ground: the shared `roof` layer (core-world README, "Buildings") is
drawn only, so these rules read it in one place only. A roofed building stands as raised
ground, its walls cliffs here and solid cells in the collision layer; a ramp's corner never
counts a building (a roofed tile raised to its eave, `isBuilding`), so a ramp beside a house,
or a ramp flag left under one, is not pulled up to the eave.

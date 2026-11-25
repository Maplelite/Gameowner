# LPC frame data: the generator's per-frame values

Read from the Universal LPC Spritesheet Character Generator source, at the commit the
importer uses (`86160e7`, 28 October 2026): `sources/state/constants.ts`,
`sources/custom-animations.ts`, `sources/canvas/draw-frames.ts`,
`sources/canvas/preview-animation.ts` and `sheet_definitions/`.

## Where parts go in a frame

The generator stores **no per-frame x/y offsets** for parts. Every sheet is drawn already
in place on the same 64x64 grid as the body, so a part's pixels in frame (row, column) line
up with the body's frame (row, column) when the two are stacked. Hands, weapons and hats
are positioned by the artist in each sheet, not by data.

There are only three kinds of placement data:

1. **Sheet rows** (`ANIMATION_OFFSETS`, `ANIMATION_CONFIGS`): which rows hold which
   animation. Directions are 4 consecutive rows in the order up, left, down, right.
2. **Frame cycles**: which columns play, in which order (table below).
3. **Big frames** (`custom-animations.ts`): oversize weapons and tools use 128x128 or
   192x192 frames. The 64x64 body frame is drawn **centred** in the big frame:
   offset `(bigSize - 64) / 2` on both axes, so 32 px for 128 and 64 px for 192
   (`drawFrameToFrame`). Each custom animation lists, per big frame, the body frame it
   wraps, for example `slash_oversize` frame 3 facing down wraps `slash-s,3`.

## Animations (rows and cycles)

| Animation    | First row  | Directions | Columns played                      | Ours (`DEFAULT_SPRITE_DEF`)     |
| ------------ | ---------- | ---------- | ----------------------------------- | ------------------------------- |
| spellcast    | 0          | 4          | 0-6                                 | same, 100 ms                    |
| thrust       | 4          | 4          | 0-7                                 | same, 80 ms                     |
| walk         | 8          | 4          | 1-8 (column 0 is the standing pose) | same, 90 ms; `stand` = column 0 |
| slash        | 12         | 4          | 0-5                                 | same, 80 ms                     |
| shoot        | 16         | 4          | 0-12                                | same, 70 ms                     |
| hurt         | 20         | 1          | 0-5                                 | same, 100 ms                    |
| climb        | 21         | 1          | 0-5                                 | not imported                    |
| idle         | 22         | 4          | 0, 0, 1                             | same, 400 ms                    |
| jump         | 26         | 4          | 0, 1, 2, 3, 4, 1                    | not imported                    |
| sit          | 30         | 4          | 0 x5, 1 x5, 2 x5                    | not imported                    |
| emote        | 34         | 4          | 0 x5, 1 x5, 2 x5                    | not imported                    |
| run          | 38         | 4          | 0-7                                 | same, 70 ms                     |
| combat idle  | 42         | 4          | 0, 0, 1                             | same, 300 ms                    |
| 1h slash     | 46         | 4          | 0-6                                 | not imported                    |
| 1h backslash | 46         | 4          | 0-5, 7-12 (column 6 skipped)        | not imported                    |
| 1h halfslash | 50         | 4          | 0-5                                 | not imported                    |
| watering     | 4 (thrust) | 4          | 0, 1, 4, 4, 4, 4, 5                 | not imported                    |

**Timing.** The generator has no per-animation timing: its preview plays every animation at
8 frames a second (125 ms a frame). Our per-animation `frame_ms` values are our own, editable
in the Sprites tab.

## Big-frame animations

| Custom animation                 | Frame | Wraps                                                              | Sheets using it |
| -------------------------------- | ----- | ------------------------------------------------------------------ | --------------- |
| `thrust_oversize`                | 192   | thrust, 8 frames                                                   | 20              |
| `slash_oversize`                 | 192   | slash, 6 frames                                                    | 18              |
| `walk_128`                       | 128   | walk (first frame skipped in preview)                              | 18              |
| `slash_128`                      | 128   | slash                                                              | 8               |
| `slash_reverse_oversize`         | 192   | slash played backwards (5 to 0)                                    | 5               |
| `tool_axe`, `tool_hammer`        | 128   | slash frames re-ordered: 5,5,4,4,3,1,0,0,0,0 and 5,5,4,4,1,0,0,0,0 | 4, 2            |
| `tool_rod`                       | 128   | thrust, 13 frames with holds                                       | 2               |
| `tool_whip`, `whip_oversize`     | 192   | slash frames 0,1,4,5,3,2,2,1                                       | 2               |
| `thrust_128`                     | 128   | thrust, 8 frames                                                   | 0               |
| `backslash_128`, `halfslash_128` | 128   | the 1h rows: 13 and 6 frames                                       | 2, 2            |
| `wheelchair`                     | 64    | sit frame 2 held                                                   | 2               |

Ours: the importer takes `thrust_oversize`, `slash_oversize`, `walk_128` and `slash_128`
(`BIG_ANIMATIONS` in `tools/lpc/import.ts`), and `composeFrame` centres the body in a big
frame exactly as the generator does. The others are skipped (tools and the 1h rows).

## Draw order

Each layer of a sheet definition has one `zPos`, the same for every animation, direction
and frame (a weapon's `behind` layer is a separate layer with a low `zPos`, often 9; its
front layer is often 140). The generator does not change order per direction. Our draw
order tables (per animation and direction, in the Sprites tab) are an engine addition on
top, for parts that must swap sides when the character turns.

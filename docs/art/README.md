# Art

The engine's art is LPC (Liberated Pixel Cup) community art only: characters, tiles and
objects, in the game, the editor and every test (design 4, review D24; the owner, 30
October: "Only use LPC assets for art always"). Nothing is drawn in code. When the LPC art
is missing, the client says which `pnpm lpc:*` command builds it.

## LPC characters

`tools/lpc/import.ts` imports items from a checkout of the
[Universal LPC Spritesheet Character Generator](https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator).
For every item and body type it:

- composes the per-animation sheets into one sheet in the LPC universal layout, which the
  default paper-doll preset reads: spellcast, thrust, walk, slash, shoot, hurt;
- keeps each layer's LPC depth (`zPos`), so a cape or a weapon can sit behind the body and
  in front of it;
- records the material for recolourable items (skin, hair, cloth, metal, eye, wood) and
  imports that material's palettes; pre-coloured items become one part per variant;
- writes `manifest.json` and `CREDITS.md`. Each sheet is credited from its item's credit
  lines, plus its row in the generator's `CREDITS.csv` when that names an artist they miss.
  An image no credit line covers stops the import.
- writes each image once: body types the generator draws with the same art (most heads,
  hair, weapons, tails and wings) share one sheet file.

**Everything (B2.16b, owner, 8 November: "Import everything").** `pnpm lpc:import` imports
every item of the generator at the pinned commit, in every colour, for every body type it
draws: male, female, muscular, teen, pregnant and child (`tools/lpc/all.json`). The committed
library in `packages/client-web/public/assets/lpc` has 18,722 parts and 19,824 sheets,
59 MB of content (138 MB on disk) in 20,272 files. The 103 items it had before (`tools/lpc/starter.json`, 386 parts) have
the same ids and the same pixels (`tools/lpc/golden-parts.json` and a test prove it). The
demo crowd still wears those.

- **A layer for every kind.** Each kind of item has a paper-doll layer, new ones only at the
  end of `PAPERDOLL_LAYERS` (looks travel as indexes into it): `eyes` (glasses and patches),
  `eyebrows`, `nose`, `expression` (the faces), `expression_crying`, `wrinkles`,
  `human_ears` and `human_ears_inner` (the furry ears keep `ears` and `ears_skin`),
  `earrings`, `charm`, `ring`, `arms`, `bracers`, `wrists`, `bauldron`, `shoulders`, `sleeves`,
  `overalls`, `apron`, the dress, jacket, cape, hat, headcover, bandana, hair tie, shield and
  facial trims and overlays (each its own layer, drawn just over its base item by the
  generator's `zPos`), `backpack`, `backpack_straps`, `quiver`, `ammo`, `cargo`, `hairextl`,
  `hairextr`, `updo`, `visor`, `helmet_accessory` and the rest (the list is in
  `packages/shared/src/art/sprite-def.ts`). A type with no entry in `SLOT_BY_TYPE` has the
  layer of its own name. The existing layers keep what they had: hair and ponytails share
  `hair_front`, beards and moustaches `facial_hair`, shirts, armour, jackets and vests `torso`.
- **Faces and eye colours.** An expression is drawn per head (the generator names the folder
  after the head: male, female or elderly), so `lpc.male.face_shock.male` and
  `.female`, `.elderly`. A face with a second colour slot for the eyes has the material
  `body+eye`: its palettes are every skin and eye pair (`body.light+eye.green`), and the
  library puts the two palettes together. Faces drawn in the skin colour only have the
  material `body`. Which faces and eye colours a game offers is the owner's to add in the
  editor (B6.14); creation offers none until then.
- **NPC and effect parts.** Wheelchairs and prostheses are NPC parts, the shadow and the
  wounds effect parts: they are imported and marked (`use` on the part), and the editor's
  finder labels them; creation does not offer them. Children (`child`) are for NPC looks:
  the index marks the body type `npcOnly` and the editor offers it.
- **Nothing silently left out.** `skipped.json` next to the manifest lists every item (or
  item for one body type) that gave no part, with the reason, and every layer left out. A
  test checks the generator checkout: every item with art for a body type is a part or is
  on the list. What is on the list (34 item entries, 260 layers, 33 colour slots): items whose art is only for
  animations the preset does not play (23: the wheelchair's sit and roll, tool swings,
  backslash and half-slash), 4 muscular weapons that attack with art the muscular body lacks,
  and 7 item and body type pairs whose named folder the checkout does not have; layers of
  imported items the preset cannot play (tool, reverse and 128-pixel swings) or the
  checkout lacks (the heater shield's pattern folders, some child hair); the two `is_mask`
  layers of the peg leg and the hook, which the generator uses to erase the body and which would
  draw as flat magenta; and the colour slots after the first of an item (`recolors` in
  `skipped.json`).
- **The wheelchair is listed, not imported.** Its art is the sit and roll animations, which the
  preset does not play, so it has no part to wear. It stays on the list until a preset plays
  those animations.
- **Every palette version.** A material's default version keeps its ids (`body.light`); the
  other version (LPC Revised) adds the names the default lacks with plain ids (`body.ivory`,
  `eye.hazel`) and a name it has in other colours as `<material>.lpcr.<name>`
  (`body.lpcr.dark`), and repeats none that is the same colours.
- **One colour slot per item.** Only an item's first colour slot is recoloured (a pair of
  skin and eyes for the faces). The others keep the colours they are drawn in and are listed in
  `skipped.json` under `recolors` (helmets' cloth, the hair tie of pigtails, a tool's wood,
  leather armour's metal, the heads' eye colour: use an `expression` for eyes).
- **`glasses`.** The layer `glasses` holds glasses and eye patches (the generator's
  `facial_eyes`). The eyes and their colour are the `expression` layer, a cyclops eye is
  `face_overlay`.
- **Sheets are lossless palette PNGs.** A sheet with 256 colours or fewer (every LPC sheet
  has) is written as an indexed PNG with an alpha table, the exact colours, so the library is
  about a seventh of the size of the RGBA sheets. A test reads sheets back and compares every
  pixel with the generator's. A sheet with more colours is written as before.
- **Split manifest.** `manifest.json` is a small index (palettes, materials, the body types
  and their parts files). `parts/<body type>/<layer>.json` holds the parts of one body type
  on one layer, packed small; `parts/<body type>/icons.json` each part's picture for item
  icons. The client and the editor load the files of the layers they draw or search, and each
  sheet only when a look draws it (packages/client-web/README.md).

### Monster parts (B2.20)

The starter set also has the generator's non-human parts, for monster and NPC looks (owner,
30 October: "Import the LPC monster heads and bodies too"):

- heads: boarman, minotaur (and female), wartotaur, wolf (male and female), goblin, orc (male
  and female), troll, mouse, pig, rabbit, rat, sheep, alien, lizard (male and female),
  frankenstein, jack (pumpkin head), skeleton, vampire and zombie;
- the skeleton and zombie bodies;
- tails: lizard, lizard alt, cat, wolf and fluffy wolf; wings: lizard, lizard bat, bat,
  feathered, lizard alt, lunar, dragonfly and pixie; horns (backwards, curled); fins (fin,
  short fin); furry ears (cat, wolf, avyon, lykon, zabos) with their skin-coloured insides.

They sit on their own paper-doll layers (`tail`, `wings`, `horns`, `fins`, `ears`,
`ears_skin`, see the paperdoll README). Tails, wings, horns and ears have a front and a back
image at their own LPC depth, so they show behind the body or in front of it by facing, with
no per-facing rules. Monster skin colours are body palettes, not new art: an orc is
`body.green`, a minotaur `body.fur_tan`, a zombie `body.zombie`. Heads drawn in another
colour than the base (orcs in green, minotaurs in tan fur) carry their own colour ramp, so
any body palette recolours them. The skeleton's bones are drawn in cloth white, so cloth
palettes tint them. The zombie body and the jack head are pre-coloured. Pre-coloured tails
and wings come in three chosen colours each (fur colours, green, red, black, white; the
dragonfly and pixie wings in their one). The lizard tail and wings, horns and fins take body
palettes, the furry ears hair palettes and their insides body palettes. The side furry
ears have the same LPC type (`ears`) as the human and elf ears in `head/ears/`, so the
importer places ears by folder: only `head/furry_ears/` goes on the monster ear layers, and
the human ears have the layers `human_ears` and `human_ears_inner`. The wing decorations
(`wings_dots`, `wings_edge`) are monster layers too.

**Body types.** The generator draws some items for some body types only: it has no
muscular shirts, armour, belt, skeleton or zombie, and the muscular and child bodies have no
bow (shoot) art, so a character holding a bow on those bodies would draw the bow and no body.
The import leaves out a weapon that attacks with an animation its body has no art for, and
lists it (`skipped.json`); shields, which are held while shooting, stay. Player creation
offers none of them: it offers what its content lists (the three body types it has had, male,
female and, for orcs and trolls, muscular).

**Fallbacks follow the body.** The skeleton body has no run or combat-stance art, the
zombie body no idle, run or combat stance, the muscular body no combat stance; their heads
have all of them. When the body has no art for an animation, the whole look plays the
body's fallback (walk for run, idle or stand), so the head never runs on a walking body.

```sh
# The generator checkout sits next to this repository by default (or pass --source).
git clone https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator \
  ../liberatedpixelcup/universal-lpc-spritesheet-character-generator
git -C ../liberatedpixelcup/universal-lpc-spritesheet-character-generator checkout \
  86160e7507d6841259cff624a51a63c1d4847ee3         # the pinned commit
pnpm lpc:import                                    # everything: all.json, all body types
pnpm lpc:import --starter --out /tmp/lpc-starter   # the small hand-picked set (starter.json)
pnpm lpc:import --selection my-items.json --body-types male,female,teen
pnpm lpc:import --threads 4                        # sheets are written on worker threads
```

The full import takes about 6 minutes (336 s) on three threads. It stops without writing the manifest if
any sheet has no credit line; `CREDITS.md` is generated for every part.

LPC oversize (192-pixel) and 128-pixel sheets are imported as big layers for one
animation each: longsword slash and thrust, mace and war axe slash, bow walk. An animation
with a big layer bakes the whole character on the 192-pixel frame with the body in the
middle, so the back and front halves of a swing keep their depth. Backslash and tool
animations are not imported; the preset has no such animations.

Idle, run and combat idle (B2.14) come from the generator's own sheets, outside the
universal layout: each layer that has them gets a one-animation sheet next to its universal
sheet. Idle plays as the generator does, holding the first frame twice and then breathing.
A part without the art plays the fallback as a whole: combat idle falls back to idle, idle
to standing (the walk's first column), run to the walk. Most clothes, hair and hats have
idle and run art; weapons, shields and belts do not, so a sword keeps its walking or
standing pose while the body runs or takes a combat stance. Jump, sit, emote and climb are
not imported yet.

## LPC tiles

`pnpm lpc:tiles` builds the demo tileset (`packages/client-web/public/assets/lpc-tiles`)
from cells of credited packs. The recipe `tools/lpc/demo-tiles.json` maps each demo tile id
to a pack, a file and a cell. It keeps the ids of the generated tiles, so the demo map is
unchanged:

- grass and tufted grass, dirt path, sand and flowers from the LPC Tile Atlas;
- four frames of ZaPaper's animated water;
- Evert's grass-topped cliff face for walls under grass;
- brick walls, the roof, stone floor and stairs from the atlas;
- for the garden demo (B2.17, ids 16 to 23): grey paving, blue cobbles, gold cobbles, hedge
  top and side, a plain mansion wall, a lit window and the mansion roof, all from the atlas;
- for buildings (B2.18, ids 24 to 46, `BUILDING_TILES` in shared): red, slate and brown roof
  shingles, a slate eave and a light slate cap, brick, cream stone and timber (plank) walls
  and lattice windows (dark and lit) from the LPC Revised buildings tileset; a wooden door
  (Bluecarrot16) and windows with flower boxes (Sharm, bluecarrot, Casper Nilsson) from LPC
  Submissions Merged, each laid over a brick or stone cell (a recipe tile's `under`); an
  interior's dark wall top from the atlas, its wall (skirting, plain and moulding cells) and
  wooden floor from the LPC base `inside.png`. Doors and windows are two cells, foot and top,
  and the interior wall three, which the starter tileset stacks on walls (`above`). The town square built from them is
  [buildings.png](buildings.png).

`CREDITS.md` next to the tiles lists every pack used. The editor paints maps that name no
tileset with these tiles too.

Not done yet: transition tiles between terrains (autotile, part of the map editor, B4.4).

## LPC objects

`pnpm lpc:objects` builds the demo object atlas (`packages/client-web/public/assets/lpc-objects`)
from credited packs. The recipe `tools/lpc/demo-objects.json` names each object, its kind
(tree, bush, rock, prop, bridge), and a rectangle around it in a pack's sheet. The demo map
places 32 kinds of object: oaks and broadleaf trees, firs and spruces, fruit and blossom
trees, bushes, rocks and a dolmen, lamp posts, gravestones, market stalls and a plank bridge.
The garden demo (B2.17) adds planters, hedges, flower beds, fountains, a bench and a gazebo
from the Victorian decorations pack, and single leaves and petals from the LPC leaf recolors
(LPC Submissions Merged), which fall as ambient particles. Buildings (B2.18) add a statue
from the medieval village decorations and a bookcase, a cupboard and a table from the LPC
base cabinets for rooms.

A recipe entry may say what glows (`glow`, a rectangle of the source image and a strength),
the light it gives the ground (`light`) and a beam (`shaft`); the lamp posts carry these.

LPC objects carry their shadow in the image, drawn in translucent black. The builder splits
each object where it meets the ground: the opaque part stands upright on its trunk, and the
shadow is laid flat on the ground under it, with the hole the trunk left filled in. Objects
without a shadow get a soft blob. Flat objects (the bridge) lie on the ground whole.

The painted shadows (rocks, many props) point down and a little right, as if lit from the
north; they are for maps with no sun. On a map whose sun casts shadows they are hidden, and
the engine's one cast shadow, from the map's sun, is the only shadow on every sprite, so a
character, a monster and a rock on the same map all throw it the same way. Do not repaint art
to match a sun; set the map's sun.

`CREDITS.md` next to the atlas lists every pack and what it was used for; the packs' own
credit files are copied into `credits/`.

## The drop folder: `assets/lpc-packs/`

Each folder is one art pack: its images plus a `pack.json` that credits them.

```json
{
  "title": "LPC Lamp Posts Rework",
  "url": "https://opengameart.org/node/81455",
  "authors": [
    "Curt",
    "Lanea Zimmerman (Sharm)",
    "William.Thompsonj",
    "mold",
    "Jordan Irwin (AntumDeluge)"
  ],
  "licenses": ["OGA-BY 3.0", "CC-BY 3.0", "GPL 2.0"],
  "attribution": "Sources in sources.md.",
  "files": ["PNG/32x32/lamp-1-post-1/lamp-1-post-1-short-single.png"]
}
```

- `pnpm lpc:fetch <OpenGameArt page>` downloads a pack and writes its `pack.json`, with the
  page's title, submitter, licenses and attribution notice. Add co-authors the notice names.
- To add a pack by hand, put its folder here with a `pack.json` like the one above. You can
  also send the archive in chat, as the owner did with five packs on 2026-10-29.
- A test fails when a pack has no license or authors, when an image in its folder is not
  listed in `files`, or when a listed credit file is missing. Art without credits cannot slip
  in.
- `creditFiles` names the pack's own credit files (`CREDITS.TXT`, `README.txt`, per-file
  attributions); they ship with anything built from the pack.

### Monster downloads: `assets/monster-packs/`

Monster sprite packs downloaded for development (owner, 30 October: skip the licence checks
for now, list them to buy later). Each pack folder has a `pack.json` with its page, artist and
stated licence; the list is [monster-packs.md](monster-packs.md). They are kept apart from the
inbox below because they are not waiting for review.

### The inbox: `assets/lpc-inbox/`

Uploads whose source or credits are not known yet wait here, with a `review` note saying what
is missing. Builders refuse inbox packs. Once a pack's page and artists are found, its folder
moves to `assets/lpc-packs/` without the `review` note.

Every pack, with its artists and licenses, is listed in [packs.md](packs.md) (`pnpm lpc:index` regenerates it).

The owner's upload also held the LPC Tile Atlas zip, identical to the fetched one.

## Licenses

LPC art is CC-BY-SA 3.0 and GPL 3.0, and some of it is also OGA-BY 3.0 or CC0. Every
artist must be credited (`CREDITS.md` next to the art), and changed art stays under the same
license. A game made with the engine must ship the credits file.

## Fonts

The title font (B3.10b; owner, title-loading-logo: the game's name "set in a credited
font" until a drawn logo replaces it) is Pixelify Sans by Stefie Justprince, from Google
Fonts' collection, under the SIL Open Font License 1.1. It is in
`packages/client-web/public/fonts/pixelify-sans/` with `OFL.txt` and `CREDITS.md`, and ships
with the game as the licence asks. A font is not art drawn in code; any new font gets the
same folder, licence and credit.

The UI themes (B4.10) can also use four more fonts, each under the SIL Open Font License 1.1,
in its own folder with `OFL.txt` and `CREDITS.md`: Press Start 2P (CodeMan38), Silkscreen
(Jason Kottke), Atkinson Hyperlegible (Braille Institute of America) and Lora (Cyreal), the
Latin files of the matching Fontsource packages, unchanged.

## More LPC art

The owner pointed to the [LPC Collection](https://opengameart.org/content/lpc-collection) on
OpenGameArt: 390 entries, listed by type in [lpc-sources.md](lpc-sources.md). Most character
entries are already in the generator. Props, monsters, effects and UI come in later blocks,
with the same credit rule.

## Monsters and effects in a fight (B5.9b)

`packages/client-web/public/assets/lpc-monsters` holds the monster sheets (cut from the credited packs by `pnpm monsters:build` from `tools/monsters/specs.ts` and the recipes in `game/monsters/`, see `tools/monsters/README.md`) and the first whole LPC monster sheets (the slime,
the bat and the eyeball from [LPC] Monsters, the slime's and the bat's deaths from [LPC]
Monster Death Animations), copied unchanged. `monsters.json` says each sheet's frame size,
which row is which direction, where each animation starts on its row and how long its
frames last, how high the feet stand in the frame, and its death strip. A monster whose
`sprite` is `sheet:<name>` (mobs) is drawn from it.

`packages/client-web/public/assets/lpc-effects` holds the effect art: Tuomo Untinen's spell,
hit and status effects (LPC Submissions Merged), daneeklu's fire lion and ice shield, and the
LPC slime's projectile, copied unchanged. `effects.json` names each effect (`hit`, `crit`,
`block`, `explosion`, `bolt`, `slime-ball`, `poison`, `burn`, `stun`, `sleep`, `curse`,
`shield`, `heal`), its frames as cells of an image, its size, glow and the colour of its
particles and light. Skills name these keys in `presentation.sprites`, statuses in
`look.effect`. Adding a monster or an effect is data: an image copied from a credited pack,
an entry in the JSON file, and a line in the folder's `CREDITS.md`
(`packages/client-web/test/fight-art.test.ts` checks every frame is inside its image, not
blank, and credited).

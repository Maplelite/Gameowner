# KichiCreator Painter and the KichiCreator editor

KichiCreator Painter (this repository) works with a KichiCreator server as its own art tool:
it opens the game's tilesets, object sets and pictures, and exports art as tilesets, objects,
item icons and character parts that the KichiCreator editor lists at once. Nothing in the
`mmorpgmaker` repository was changed for this. What works today uses only the requests the
KichiCreator editor web app already makes. What needs KichiCreator changes is the list of
requests at the end, for the admin to review.

## Turning it on

Painter needs to know where the KichiCreator server is. Either:

- serve Painter from the KichiCreator site and open it as `/painter/?kc=/api` (the address may
  name only a server on the same site), or
- put this in `pixel-studio.config.json` beside Painter's `index.html`:

  ```json
  {
    "kichicreator": {
      "api": "/api",
      "assets": "/assets",
      "lpc": "/assets/lpc",
      "editor": "/",
      "label": "KichiCreator"
    }
  }
  ```

  `api` is where `/editor/...` requests go, `assets` where asset pictures are served
  (`/assets/<sha256>.png`), `lpc` the LPC part library (`packages/client-web/public/assets/lpc`),
  `editor` the address of the KichiCreator editor, `label` the name shown in Painter.

A page that shows Painter in a frame can also send it with the bridge's `configure` message:
`{ pixelStudio: 1, type: 'configure', kichicreator: { api: '/api', label: 'KichiCreator' } }`
(see `docs/embedding.md`).

A **KichiCreator** menu then appears in Painter (and in the phone menu). Painter signs in
with the site's own cookie: the person signs in to the KichiCreator editor as usual, and needs
the editor's **edit** permission. Painter writes **drafts**, which the editor shows straight
away; publishing to players stays the editor's Publish button.

## What works today

| In Painter | What it does in KichiCreator |
| --- | --- |
| **Export as Tileset…** | Uploads the picture (`POST /api/editor/assets`, tags `tiles`, `painter`) and saves a `core-world.tileset` row (`PUT /api/editor/content/core-world.tileset/<key>`): `columns`, `rows`, `cell_px` from the tile size, and, for sheets made of LPC 3 × 6 terrain blocks, one `terrains` entry per block with its fill tiles and its edge and corner tiles, numbered and with the corner bits exactly as KichiCreator's `terrainFromBlock` table reads them (core-world README, "Terrains"). Exporting again keeps the tile flags (solid, height, walls, animation, autotile) set in the editor when the grid is the same. |
| **Tile Properties panel** | What each tile does on a map, set in Painter and sent with Export as Tileset: `solid`, `height`, `ramp`, `wall`, `above` (doors and windows two tiles tall), `emissive` (glow), `autotile_border` and `autotile_over`, and the tileset's `wall_tile`. Painter's settings are used when it has any; otherwise those set in KichiCreator are kept. Opening a tileset brings them back into Painter. They are kept in the sprite and its `.aseprite` file (as the sprite's user data). |
| **Animated tiles** | A sprite with several frames can be exported animated: each tile's frames are laid side by side and every tile gets `frames` and `frame_ms`, as KichiCreator plays them (a tile and its next frames − 1 cells). Tile settings, wall and above references and terrain tiles are renumbered to match, so animated water keeps its Terrain-brush edges. Opening an animated tileset gives the frames back. |
| **Export as Objects…** | Packs the objects into one atlas (2 px apart), uploads it (tags `objects`, `atlas`, `painter`) and saves a `core-world.object-set` row: one object for the whole picture, one per frame, or one per separate shape; each trimmed to its pixels. A review step shows every object: click its picture where it stands (its `foot`; the bottom centre to start with), and set its name, kind, solid, flat, glow (`glow` over the whole sprite, with a strength) and light (`light`: radius and colour). These are kept with the sprite for the next export; settings made only in KichiCreator (a shaft, a shadow, a glow over part of the sprite) are kept when Painter sets none. The map editor offers the objects the next time a map is opened (and at once with request R3). |
| **Export as Item Icon…** | Uploads the picture (tags `items`, `icons`, `painter`), where the item editor offers it, and can set it as an existing `items.item` row's `icon`. |
| **Open Tileset…**, **Open Object Set…**, **Open a Picture from the Asset Library…** | Reads the rows (`GET /api/editor/content/<type>`) and the picture (`/assets/<hash>.png`). A tileset opens with its grid; Ctrl+S exports it again to the same row. An object set opens as its atlas; Ctrl+S puts the new picture in place and keeps every object. |
| **New Character Part (LPC sheet)…** | An 832 × 1344 LPC sheet (13 × 21 frames of 64 px), with the game's own body (`/assets/lpc/sheets/<body>/body/layer_1.png`) on a reference layer to draw over, which is left out of exports. It can start from an existing part (`/assets/lpc/parts/<body>/<layer>.json`). |
| **Export as Character Part…** | Today: uploads the sheet to the asset library (tags `paperdoll`, `part`, the layer). With request R2: saves a `paperdoll.part` row as well, and the part is usable at once. |
| Every save | Painter tells other tabs on the site with `new BroadcastChannel('kichicreator')`: `{ type: 'content-saved', contentType, key, revision, from: 'painter' }` (for request R3). |
| `?open=core-world.tileset:<key>` or `?open=core-world.object-set:<key>` | Opens that row straight away (for request R4). |

Safety, as the editor does it: a save sends the revision it read, so a row changed in the editor
since is refused (409) and Painter says so instead of overwriting; the server's own checks
(keys, hashes, tile ids, terrain corners) are what decide, and Painter shows their messages.
Pictures stay under 16 MB and 8192 px a side.

## Requests for the admin

None of these is done; each is a proposal to review. Painter already does its side of each.

**R1. Serve Painter from the KichiCreator site.** Painter is static files with no build step.
Serving them under, say, `/painter/` on the editor's site lets it use the editor's sign-in
cookie and requests as they are. From another site, the server would have to allow it (CORS
with credentials, `SameSite=None` cookies), which is not worth it. Suggested: copy Painter's
files into the server app's static files, add a `pixel-studio.config.json` with the
`kichicreator` block above, and put a **Painter** button in the editor's menu bar that opens it.

**R2. Character parts a game can add: a `paperdoll.part` content type.** Today parts come only
from the built-in LPC library, so hair, faces, eyes, clothes and weapons drawn for the game
cannot be used. Painter's export sends this row (a suggested shape; the admin decides):

```ts
paperdoll.part {
  key: string            // a-z0-9_-; the part's id would be `game.{body}.<key>`
  name: string
  layer: one of PAPERDOLL_LAYERS
  sheets: { [bodyType: string]: assetHash }   // 832 × 1344 LPC universal layout sheets
  material: '' | 'hair' | 'cloth' | 'metal' | 'body' | 'eye' | 'wood'   // for recolouring
  credits: string
}
```

The client and the editor would add these parts to the part catalog beside the LPC ones (with
the layer's default depth), so creation options, looks, NPCs, monsters and an item's `look` can
name them. Painter turns on the full export by itself when `GET /api/editor/types` lists
`paperdoll.part`.

**R3. The editor reloads what Painter saved.** Done (p34): the editor listens on
`BroadcastChannel('kichicreator')` for `content-saved` and reads again, in place, the map
editor's tileset tabs and object sets, the Assets tab's lists and picture library, the Items
list and its icon picker, the object creator's pictures and the Content tab's rows of the
saved type (packages/editor/README.md, "Edit in Painter, and what Painter saves"). A server
event for other computers is not built.

**R4. "Edit in Painter" buttons.** Done for tilesets and object sets (p34): the Assets tab's
lists and a saved tileset's editor open `/painter/?open=<type>:<key>`. An item's icon and a look
wait for Painter to open them (`openFromAddress` takes those two types only).

**R5. Monster, animal and NPC sheets as content.** A `sprite: 'sheet:<name>'` names a sheet the
client already knows; a game cannot add its own. A row type for whole sheets (an asset and its
frame layout, like `paperdoll.sprite-def`) would let Painter export monsters and animals the
same way as objects.

**R6. New items from Painter (optional).** Painter only sets the icon of an existing item. An
editor action "new item with this icon", or a template, would make an icon into an item in one
step.

**R7. The object kinds the game uses.** `kind` is free text; Painter suggests prop, tree, rock,
plant, bush, flower, building, furniture, decoration, light, sign and fence. A list from the
server (or a fixed set in the schema) would keep them consistent.

**R8. Raw game files (optional).** For art that is neither a row nor a picture (a sound, a
Tiled file), Painter also speaks a three-request file interface (`docs/embedding.md`, "The
server interface"), if the server offers one for its game folder.

## Tests

`test/kichi.test.js` checks the rows Painter builds (terrain corners against the table above,
kept flags and object settings, feet, packing, keys) and the client against a fake
KichiCreator server (`test/support/fake-kichi.js`) that applies the same rules: key format,
asset hashes, tile ids, corner values, revisions and refusals. The browser test drives the whole
flow in Chromium against that fake server: export a forged terrain tileset, a tree, two rocks,
an item icon and a character part; edit in KichiCreator and save again from Painter; open an
object set and save it back; a conflict refused; `?open=`; and the messages to other tabs.

# paperdoll

Paper-doll characters (design 4). Foundation layer; requires `characters`.

## Sprite definitions

`paperdoll.sprite-def` (`paperdoll_sprite_defs`): how character sheets are laid out and drawn.

- Frame width and height, sheet columns and rows, and the oversize frame for big weapons.
- Animations: name, first sheet row, frames, milliseconds per frame, loop, 1 or 4 directions,
  an optional first frame or play cycle, a fallback animation for parts without the art, and
  whether it is an attack (the weapon shows while it plays, B2.15).
- Layer draw order, back to front, per animation and direction; `*` matches any and the most
  specific rule wins (animation and direction, then animation, then direction, then both `*`).
  A layer a rule leaves out is not drawn for that animation and direction.
- `creation_monster_parts` (B2.20, off by default): player creation may offer monster parts.
  Only the `default` definition's counts; publish warns when another turns it on.

Publish refuses duplicate animations, rows or columns past the sheet, unknown fallbacks, and
draw orders naming unknown animations or layers or a layer twice; it warns when no `*`/`*`
rule exists. `pnpm db:seed` writes `default`, the LPC Universal layout (`DEFAULT_SPRITE_DEF` in
shared), which render-core's `DEFAULT_PRESET` is built from. `GET /api/paperdoll/sprites/:key`
serves the published definition.

Schema version 2 (B2.20) adds the monster layers to every draw order saved before them, after
the layers each lists, and the creation flag, off (migration `0002_creation_monster_parts`).

Schema version 3 (B2.16b) does the same for the layers of the whole LPC generator (the 60
layers added at the end of `PAPERDOLL_LAYERS`: `glasses` (glasses and eye patches; the eyes are `expression`), `eyebrows`, `nose`, `expression`,
`human_ears`, `earrings`, `charm`, `backpack`, `quiver`, `hat_trim` and the rest), so a game
that saved its draw order before still draws them. Looks travel as indexes into that list:
new layers only ever go at its end, and `LAYERS_BEFORE_B2_16B` (24) marks where the old list
ended.

The editor's Sprites tab edits it next to the previewer (B4.6), with a checkbox for the
creation flag on `default`.

## Layers

`PAPERDOLL_LAYERS` (shared): cape back, hair back, body, head, face overlay, facial hair,
legs, feet, torso, belt, hands, accessory, hair front, hat, cape front, shield, off weapon
and main weapon (design 4), then the monster layers (B2.20): `tail`, `wings`, `horns`,
`fins`, `ears` and `ears_skin` (the skin-coloured inside of furry ears, worn with them).
Looks travel as indexes into this list, so new layers only go at the end; a client that does
not know a layer drops it.

LPC parts carry their own depth, so the art decides what is in front: a tail or wings have a
front image (drawn over the body facing up, away from the viewer) and a back one (behind the
body facing down, left and right), and draw orders need only list the layer. Monster heads
and bodies sit on `head` and `body`; their skin colour is a body palette (`body.green` for an
orc). See [docs/art/README.md](../../docs/art/README.md) for the imported parts and credits.

## Looks

A look is one part id and palette id per layer; clients turn it into frames (design 4).

- **Creation look.** Weapon layers are never part of it (weapons come from equipment). Built from the character's creation choices (`characters.creation-option`):
  each chosen option puts its part on its `layers` (the layer named like its category when
  empty), then options with only a palette recolour what is on their layers (a skin tone on
  body and head). `{body}` in a part id is the chosen body type, so one option serves every
  body type.
- **Look sources.** `api.sources.register(name, { priority, look(characterId) })` adds what a
  module shows: inventory's equipment, items' costumes. Sources apply over the creation look
  in rising priority; a layer set to `null` is emptied (a helmet over the hair). A source calls
  `api.refresh(characterId)` when what it shows changes. paperdoll never imports them.
- **Look sync.** `paperdoll.look { entity, layers }` goes to every client that can see the
  character when it comes into view and again whenever its look changes, in the same tick as
  the movement snapshot. paperdoll learns which entity is which character from `map.changed`.
  A new content version rebuilds every look in the world, and the salon's change of a
  creation choice (`character.appearance-changed`, B3.3b) rebuilds that character's: every
  player nearby sees a new hairstyle within a tick, with no reload.
- **Client.** `LookClient` (`@mmorpg/module-paperdoll/client`) keeps the looks the server sent.
  client-web draws each character with its synced look and the published sprite definition;
  parts and palettes the LPC art lacks are left off.
  With paperdoll off, characters get stand-in looks.

| Command           | Permission        | Does                                                                                                                              |
| ----------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `paperdoll.look`  | `characters.edit` | Shows a character's look, layer by layer                                                                                          |
| `paperdoll.dress` | `characters.edit` | Puts a part on a layer over every source until the character leaves the world; an empty part empties the layer, no part undoes it |

`pnpm db:seed` writes the sample creation choices for the LPC art (body type, skin, hair and
its colour, shirt, with pants and shoes) when the game has none.

## Monsters and NPCs

Monster and NPC looks are looks like any other: a body, a head and parts on any layer, for
example a skeleton (`lpc.male.body_skeleton` and `lpc.male.heads_skeleton` in `cloth.white`),
an orc (`lpc.male.heads_orc_male` in `body.green`, plate armour, a war axe) or a minotaur
(`lpc.muscular.heads_minotaur` on the muscular body, with a spear). A monster's row in mobs
names its look (`sprite`); monsters on screen get it with B5.9b, NPCs with B6.6. Until then
`paperdoll.dress` puts monster
parts on a character in the world.

**Player creation.** The creation screen offers only the creation options content
(`characters.creation-option`), and the sample choices are human. Publish refuses a creation
option that puts on a monster part (`isMonsterPart` in shared: a non-human head, the skeleton
or zombie body, a tail, wings, horns, fins or furry ears, known by part id; the human and
elf ears are not) or any part on a monster layer, until the game turns on
`creation_monster_parts` in the `default` sprite definition. Options that only recolour (a
green skin) are always allowed.

## Saved looks (B4.6b)

`paperdoll.look` (table `paperdoll_looks`, migration `0003_looks`) is a character built in
the editor's Looks tab (the look builder) and kept by name: a key, a name (a string key), a
body type and one part and palette per layer. Parts may use `{body}`. An NPC's or a
monster's `sprite` names it as `look:<key>`; an event's character sprite too.

- **Who resolves it: the client.** The server sends the text as written, because npcs and
  mobs never ask paperdoll (Review D44). `GET /api/paperdoll/looks` gives the published
  looks as `{ version, looks: { key: code } }` (`version` is the content version they are
  of), and with `?drafts=1`, for staff who may test play (`editor.play`), the drafts' looks,
  because a test play runs on the drafts. The client (`packages/client-web/src/game/saved-looks.ts`)
  loads it as a world loads and reads `look:<key>` through `parseMobLook(text, resolve)`, so
  it draws exactly what the typed code would. It loads the looks again whenever the server
  says it is on new content, and draws again what names a saved look, so a look published
  or edited while a player is in the world shows at once. A look that is missing draws a
  stand-in.
- **The code** of a look is `codeOfLook(row)`: the layers in the paper doll's order,
  `layer=part@palette`, `{body}` filled with the body type.
- Publish refuses a look with no body layer or a layer twice. It also refuses an NPC, a
  monster, a summon or an event page whose `sprite` / `look` names a saved look that does
  not exist (a typo, or a look deleted while in use): `references.ts`, read by content type
  id, so paperdoll needs none of those modules. The error names the row.
- What is saved leaves out a part that does not fit the look's body type (the editor writes
  `withoutMisfits`).
- The builder's rules (body-type fit, random looks, the code round trip) are in
  `packages/render-core/src/paperdoll/look-builder.ts`.

## Later

Inventory (B6.2) and items' costumes register as look sources; NPC and monster looks come
with npcs and mobs. Publish does not yet check that creation options name parts the LPC art
has (the server has no manifest).

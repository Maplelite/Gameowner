# editor

The editor API (design 21, 2.26.8). Meta layer with no module dependencies (review D3): it
works on every content type through the kernel's content registry, and on every module's
settings through the kernel's settings registry, so a module's content and settings are
editable without editor code of its own. It moves the whole game between a test and a live
server through the kernel's `ctx.transfer` (B4.8b). The editor web app (B4.2), the map editor (B4.4)
and the Sheets tab (B4.2b) call these routes; the app is `packages/editor`.

## Roles

Routes need a session with a permission. The kernel's default roles grant them:

| Role        | Permissions                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| `designer`  | `editor.view`, `editor.edit`, `editor.play` (Play from here, B4.8b)                                               |
| `publisher` | `editor.*` (also `editor.publish`: publish, roll back; and `editor.play`)                                         |
| `admin`     | everything, including `settings.edit` (the settings screen) and `game.transfer` (moving the game between servers) |

Moderators (`gm`) have none of these: no editor, no test play, no transfer.

Grant one with `pnpm console accounts.role '{"email":"you@example.com","role":"publisher"}'`.
Accounts counts these roles only for a confirmed email (B3.1c: players play first and
confirm later): open the link from the mail, or run
`pnpm console accounts.verify '{"email":"you@example.com"}'`; a session already in the
editor sees the role at its next request.
In production accounts counts these roles only in a session that passed two-factor sign-in
(`totpRequired`, `totpRoles`). The settings routes need it always, in development too: the
owner's account holds `admin` and signs in with an authenticator code. There is no separate
owner role; a new role given `settings.edit` must also be in accounts' `totpRoles`.

## HTTP routes (under `/api/editor`)

| Route                                                              | Permission       | Does                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /types`                                                       | `editor.view`    | Every content type: id, module, key, schema version, whether it is leased                                                                                                                                                                                                                      |
| `GET /types/:type/schema`                                          | `editor.view`    | The type's schema as form fields (`describeSchema`): strings, numbers, enums, arrays, objects, records, bytes, JSON for the rest                                                                                                                                                               |
| `GET /content/:type?field=value`                                   | `editor.view`    | Draft rows with revision and status (`added`, `changed`, `same`), and keys removed; query fields filter rows, such as `?map=1`                                                                                                                                                                 |
| `POST /content/:type/batch` `{ rows: [{ row, revision }] }`        | `editor.edit`    | Saves many rows (a map's changed chunks) one by one; each row answers on its own                                                                                                                                                                                                               |
| `GET /content/:type/:key`                                          | `editor.view`    | One draft row, its revision, the live row and the lease on it                                                                                                                                                                                                                                  |
| `PUT /content/:type/:key` `{ row, revision }`                      | `editor.edit`    | Saves a row read at `revision` (0 for a new row)                                                                                                                                                                                                                                               |
| `DELETE /content/:type/:key?revision=`                             | `editor.edit`    | Deletes a row read at `revision`                                                                                                                                                                                                                                                               |
| `GET /sheets/:type`                                                | `editor.view`    | The spreadsheet view (B4.2b): the type's columns (`path`, field spec, whether the cell is JSON) and every draft row as cell text, with its revision and status                                                                                                                                 |
| `GET /sheets/:type/csv`                                            | `editor.view`    | The draft rows as a CSV file, with `#key`, `#revision` and `#schema` columns; 400 `no_sheet` for types with map layers or secrets                                                                                                                                                              |
| `POST /sheets/:type/check` `{ csv }` or `{ header, rows }`         | `editor.view`    | The dry run: reads a CSV file (or the grid's cells) and checks every row; answers the report and saves nothing                                                                                                                                                                                 |
| `POST /sheets/:type/import` `{ csv, name? }` or `{ header, rows }` | `editor.edit`    | Checks every row, then saves them all as drafts in one transaction; 422 `not_saved` with the report when any row is refused, 409 `conflict` when a row changed meanwhile                                                                                                                       |
| `GET /templates`                                                   | `editor.view`    | Kept templates: name, definition, when it was saved                                                                                                                                                                                                                                            |
| `PUT /templates/:name` `{ definition }`                            | `editor.edit`    | Keeps a template for use again (replaces one of that name)                                                                                                                                                                                                                                     |
| `DELETE /templates/:name`                                          | `editor.edit`    | Forgets a kept template                                                                                                                                                                                                                                                                        |
| `POST /templates/preview` `{ definition }`                         | `editor.view`    | The rows a template makes, checked as an import is, with the text it would write and the revision of each row                                                                                                                                                                                  |
| `POST /templates/run` `{ definition, expect }`                     | `editor.edit`    | Makes and saves the rows (all or none), then writes their default-language text; `expect` is the preview's revisions                                                                                                                                                                           |
| `GET /usage/:type`                                                 | `editor.view`    | How many draft rows name each row of the type                                                                                                                                                                                                                                                  |
| `GET /usage/:type/:key`                                            | `editor.view`    | Where a row is used: every draft row that names it (`type`, `key`, field `path`, label), and apart the live rows that still do                                                                                                                                                                 |
| `GET /formulas/:context`                                           | `editor.view`    | A formula context's variables and functions (context and global), with key suggestions such as stat keys                                                                                                                                                                                       |
| `POST /formulas/check` `{ context, source, test? }`                | `editor.view`    | Compile errors with their offset, what the formula reads, and with `test` its value                                                                                                                                                                                                            |
| `POST /assets` `{ name, tags, data }`                              | `editor.edit`    | Uploads a file (base64, up to 16 MB). Its first bytes decide what it is: PNG, WebP or JPEG images, OGG, MP3 or WAV sounds; anything else is refused                                                                                                                                            |
| `GET /assets?kind&tag&q`                                           | `editor.view`    | The asset library: name, kind, size, image size, tags, uploader, URL. Images a module put in the store with a name and tags (`ctx.assets.put(data, mime, { name, tags })`, as the opening's seed does) are listed too, uploader `seed` (`seeded: true`), and cannot be renamed or removed here |
| `PUT /assets/:hash` `{ name?, tags? }`                             | `editor.edit`    | Renames or retags an asset                                                                                                                                                                                                                                                                     |
| `DELETE /assets/:hash`                                             | `editor.edit`    | Takes it out of the library; the bytes stay, since published content may name them                                                                                                                                                                                                             |
| `GET /leases`                                                      | `editor.view`    | Leases in force: resource, holder name, expiry                                                                                                                                                                                                                                                 |
| `POST /leases` `{ resource }`                                      | `editor.edit`    | Takes or renews a lease                                                                                                                                                                                                                                                                        |
| `DELETE /leases/:resource`                                         | `editor.edit`    | Releases your lease                                                                                                                                                                                                                                                                            |
| `POST /validate`                                                   | `editor.view`    | The validation runner: every issue publish would report                                                                                                                                                                                                                                        |
| `GET /diff`                                                        | `editor.view`    | Rows a publish would add, change or remove, with the last author and time of each                                                                                                                                                                                                              |
| `POST /publish` `{ note }`                                         | `editor.publish` | Validates and publishes the drafts; 422 with the issues when there are errors                                                                                                                                                                                                                  |
| `POST /rollback` `{ versionId }`                                   | `editor.publish` | Makes an earlier version active again (the last 20 are kept)                                                                                                                                                                                                                                   |
| `GET /versions`                                                    | `editor.view`    | The active version and every kept version with author and note                                                                                                                                                                                                                                 |
| `GET /audit?type&key&author&before&limit`                          | `editor.view`    | The content audit view, newest first; `before` pages back by entry id                                                                                                                                                                                                                          |
| `GET /strings?locale`                                              | `editor.view`    | The Text panel: every string key (registered by modules or named by content), who uses it, its fallback and its text in the locale, whether missing                                                                                                                                            |
| `GET /strings/missing`                                             | `editor.view`    | Missing translations per locale: the default locale, the configured `locales`, and any locale with rows                                                                                                                                                                                        |
| `PUT /strings/:locale/:key` `{ text }`                             | `editor.edit`    | Saves a translation row; an empty text removes it, so the key falls back again                                                                                                                                                                                                                 |
| `GET /access`                                                      | signed in        | What the session may open (`view`, `edit`, `publish`, `settings`, `play`, `transfer`), whether it used two-step sign-in, the server's `role` and `playUrl`, so the app shows only those tabs                                                                                                   |
| `GET /settings`                                                    | `settings.edit`¹ | The settings screen: the server's group and every module that registered settings, each as form fields, value, defaults, revision, restart marks and whether each secret is set                                                                                                                |
| `PUT /settings/:group` `{ values, revision }`                      | `settings.edit`¹ | Saves a group read at `revision`; 400 `invalid` with `issues`, 409 `conflict` with `theirs`                                                                                                                                                                                                    |
| `PUT /settings/:group/secrets/:path` `{ value }`                   | `settings.edit`¹ | Enters or replaces a secret; the answer says only that it is set                                                                                                                                                                                                                               |
| `DELETE /settings/:group/secrets/:path`                            | `settings.edit`¹ | Clears a secret                                                                                                                                                                                                                                                                                |
| `GET /transfer`                                                    | `game.transfer`¹ | What an export would hold: role, content version, types, rows, files and their size, locales, modules with settings                                                                                                                                                                            |
| `POST /transfer/export`                                            | `game.transfer`¹ | The whole game as one file (`game-<role>-<date>.game.gz`), sent as it is made; 409 `nothing_published` before a first publish                                                                                                                                                                  |
| `POST /transfer/uploads`                                           | `game.transfer`¹ | Starts an upload of a game file (one per person; a new one replaces the last): `{ id }`                                                                                                                                                                                                        |
| `PUT /transfer/uploads/:id/parts/:n` (bytes)                       | `game.transfer`¹ | The next part, in order, as `application/octet-stream`, up to 8 MB; 409 `part_out_of_order` with `next`                                                                                                                                                                                        |
| `POST /transfer/uploads/:id/check`                                 | `game.transfer`¹ | The import report: what it would change here and every problem; changes nothing. 400 with `message` for a file that is not a game file, is damaged or too new                                                                                                                                  |
| `POST /transfer/uploads/:id/import` `{ note }`                     | `game.transfer`¹ | Checks again and imports all of it, or nothing; answers the report with `applied` and the new `versionId`                                                                                                                                                                                      |
| `DELETE /transfer/uploads/:id`                                     | `game.transfer`¹ | Drops an upload                                                                                                                                                                                                                                                                                |

¹ Also a session that passed two-step sign-in (403 `mfa_required`), checked by the kernel;
changes must come from the editor's own page (403 `bad_origin`); answers carry
`cache-control: no-store`.

Play from here's routes are sessions' (`/api/sessions/test-plays`, `editor.play`): see
modules/sessions/README.md.

Bytes (map layers) travel as base64 text; the content schemas accept it back.

## Formula fields

A content field made with `formula(context)` from the SDK is a formula field: the editor
checks it a moment after each keystroke and underlines the character an error points at
(with its column), completes variables and functions from the context (and keys inside a
key function's parentheses, such as stat keys), shows what the formula reads, and runs it in
a test panel with values the designer picks. Anything a test leaves out reads 0 or false.

## Bulk editing (B4.2b)

The Sheets tab of the web app shows any content type as a spreadsheet, imports and exports
it as CSV, makes families of rows from templates, and says where each row is used. None of it
has code per type: the columns come from the type's schema, as forms do (review D3).

- **Columns.** One per field, the key first. Objects spread into a column per field
  (`atmosphere.sun.azimuth`); lists, records, unions and objects that may be none are one
  cell of JSON text. Types with map layers (bytes) or secrets have no sheet: the map editor
  and the settings screen edit those.
- **Cells.** A blank cell is the field's default, else none (an optional field), else null
  (a nullable one), else empty text. `""` is empty text where blank means something else, and
  `null` is null. Text that is one of those words itself is written with an apostrophe in
  front (`'null`), and read without it. Numbers are plain (`12000`, `1.5`; a thousands
  separator or a decimal comma is refused with a reason, and a number cell is at most 64
  characters); true and false also read as yes, no, 1 and 0. Text that looks like a number
  stays text.
- **Files.** Export writes UTF-8 with a byte order mark, commas and CRLF, so Excel opens it.
  Import also takes semicolons (Excel in many languages) and tabs (rows pasted from a
  spreadsheet). Text that starts with `=`, `+`, `-` or `@` is written with a leading
  apostrophe, so a spreadsheet does not run it as a formula; reading drops it again.
  Exported and read back unchanged, a sheet changes nothing.
- **Revisions.** `#key` and `#revision` are the key and revision each row was read at. A
  row that changed since is a conflict that names who changed it; a row with no revision whose
  key is there already is a conflict too, never an overwrite. A row whose key cell no longer
  matches its `#key` is refused: a saved row's key cannot change (clear both to make a new
  row). A column the sheet leaves out keeps the row's draft value, so a sheet of `id` and `hp`
  changes only hit points; rows the sheet leaves out are not deleted.
- **Older files.** `#schema` is the schema version a row was written with; a newer one is
  refused with the module named. An older row's cells are read by their column names, as the
  current schema reads them where it can and as plain values where it cannot (a field renamed
  or retyped since; such columns are allowed only in older rows), then upgraded through the
  type's migrations. For a row that is there already, a field keeps its draft value unless the
  file names its column or the migrations made it from the file's cells. A migration that
  fails is that row's error.
- **Checks before saving.** Every row is checked before any is saved: its cells, the schema,
  formula fields (compiled), keys listed twice, its revision and its map's edit lock (428 or
  423 per row, with the holder's name; locks are never taken for the designer). If any row is
  refused, nothing is saved and the report lists each with its line, key, field and reason.
  Rows equal to their draft are skipped (no new revision, no audit entry).
- **Saving.** All the rows save in one transaction (`ctx.content.saveDrafts`), as drafts:
  every row gets its own audit entry with the editor as author, and the import is one entry
  in the audit log (`editor.import` or `editor.template`, with the counts). Publish stays the
  only way content goes live.
- **What publish will say.** The check runs publish's checks over the drafts as they would be
  (`ctx.content.validate({ with })`) and shows them with each row; problems the sheet would
  cause on other rows are listed apart. They do not stop the save (drafts may be unfinished):
  publish refuses errors as always. Missing default-language text is reported, not written,
  for imports.
- **The grid.** Cells are edited as text and only changed rows are sent, with their keys
  and revisions, through the same check and save as a file. Fill down copies a cell into
  every row shown below it; Ctrl+D copies the cell above. A saved row's key cannot change
  (neither does fill down or Ctrl+D; a new key is a new row). Deleting a row first shows how
  many rows still name it. The "used by" list opens each row in its own sheet.
- **Templates.** One row per level from `from` to `to` (step `step`; levels are whole
  numbers from -1,000,000 to 1,000,000). Number fields take a
  formula of the `editor.template` context (`editor.template_flag` for true or false): the
  variables `level`, `index` and `count`, and `base(field)` and `prev(field)` for the base
  row's value and the previous level's. Integer fields are rounded. Text fields take a pattern
  with formulas in braces (`bestiary.slime_{level}.name`); `texts` gives default-language text
  for text-key fields the same way, written after the rows save. The key field needs a formula
  or pattern. A template can make rows of several types for the same levels (a monster and its
  drops), checked and saved together. Rows already there keep their other fields
  (`existing: 'fields'`) or are made again from the base row (`replace`). A preview answers the
  revision of each row; a run with those revisions refuses rows changed since. Kept templates
  are editor working data in `editor_templates` (no names of people). Save runs the
  template exactly as it was previewed; any change to it needs a new preview.
- **Where is this used.** Content fields that name another row are marked with `ref(type, …)`
  from the SDK, and formula key functions that name rows say so with `keyType` (`stat(str)`
  names the stat `str`); the editor finds every row naming a given one through those marks,
  in the drafts, and lists live rows that still name it apart. Only types that can name the
  row are read. For a map that is its layers, regions, objects and portals, portals that lead
  to it, maps that return to it, playlists, loading tips and starting kits. Other free-form
  data (condition trees, effect parameters) is not searched.
- **Limits.** `bulkMaxRows` (5000) rows per import or template run; 8 MB per file (413
  `too_large`; the request may be up to twice that, since JSON doubles quotes and line
  breaks).

## Text (localization)

Players see string keys turned into text (design 2.26.6). Modules register keys with default
text; content names keys in fields made with `textKey()` from the SDK (a map's or job's name).
Translations are rows in the core string table, one per key and locale.

- **Missing.** In the default locale a key is missing when it has no row and no registered
  default, which only happens to content keys. In any other locale a key is missing until it
  has a row.
- **Publish check.** A content key with no default-locale text warns at publish, or blocks
  it with `missingStrings: 'block'` (`'off'` skips the check).
- Clients get every key in their locale with the default locale as fallback
  (`GET /api/strings/:locale`).

- **Dialogue in command lists** (B6.9b). A content type can name more string keys than its
  `textKey()` fields hold, with `textKeys(row)` on its definition. events uses it for the
  pages of its message commands: a page or choice written as a key (dotted, lowercase, no
  spaces, such as `events.text.page12.1`) is listed with the page that uses it, and the
  publish check finds a key with no text. Plain text is never taken for a key.

## Rules

- **Conflicts.** A save or delete names the revision the editor read. If the row was saved or
  deleted since, the answer is 409 with `yours` (what you sent), `theirs` (the row and
  revision now, or null when deleted) and `changedBy` (author, action, time), so the editor
  can show both versions at row level.
- **Leases.** A content type can name a lease per row (`lease` in its definition). core-world
  names `map:<id>` for a map and its layers, regions and portals. Such a row saves only for
  the holder: 428 `lease_required` when nobody holds it, 423 `leased` with the holder's name
  when someone else does. A lease lasts `leaseSeconds` (300) and is renewed by taking it
  again while the map is open; once expired anyone may take it.
- **Publish.** Publishes and rollbacks run one at a time across processes (the kernel's
  advisory lock). The author is the editor's account email.
- **Audit.** Every save, delete and rollback is in the kernel's content audit table with its
  author.
- **A purged account** (`account.purged`, B3.2b): its leases end, and assets it added show
  `[deleted]` as their uploader (`uploaded_by_id` names the account; assets added before
  B3.2b have none). The kernel's `audit.anonymize` replaces its email as the author of
  content versions and edits. accounts waits for this, and tries again if it fails.

## Tilesets on a map

A map lists the tilesets it uses (`core-world.map` `tilesets`). The map editor's palette has a
tab for every tileset of the library and the starter one, listed on the map or not. Choosing
a tile of a tileset the map does not list changes nothing yet; the first tile painted with it
(brush, autotile, fill, rectangle or wall) adds the tileset to the end of the map's list,
which is saved on the map row at once. A tile id says which tileset it is from (see
core-world's README), so tiles of different tilesets sit on the same layers, and undo and
redo, copy and paste, fill and save work as before. The editor draws all the map's tilesets
from one atlas image, and the tile flags of each (solid, height, ramp) apply to its own
tiles. **Tilesets on this map** (side panel) lists them in order, each with **Remove**.
Remove is refused while any tile or wall tile on the map is from that tileset, and a map
keeps at least one. Removing a tileset from the middle moves the later tilesets' tiles down
one place so they keep their art, and clears undo history and the clipboard. The picker
tool switches the palette to the tab of the tile it picks.

## Terrains (E14)

The tileset editor (Assets, open a tileset) has a **Terrains** list for the map editor's
Terrain brush (core-world's README, "Terrains", says what a terrain is). **Import from a Tiled
file (.tsx)** reads the terrain list and corner wangsets of a `.tsx` picked from the
computer (the packs' files are in `assets/lpc-packs`; the asset library takes only images and
sounds, so the file is read in the browser). It must be for the same sheet: a file whose sheet
is a different width is refused with the numbers. A terrain with the name of one already listed
replaces it. **Add the 3 x 6 block at tile N** adds a terrain from the block whose top left
cell is the tile chosen on the sheet, under the name typed. Each terrain shows its fill
picture, a name to edit, how many fill and edge tiles it has ("gaps" when edge sets are
missing) and **Delete**; its button shows the terrain's tiles on the sheet with a dot on each
corner of a tile that is the terrain. Terrains save with the tileset.

The map editor's **Terrain** tool (key X, with a hint in the toolbar and the keys list) paints a
terrain on a ground layer (Ground, Decoration or Upper) with the brush sizes of the other brushes; on Ground a plain tile is replaced only by a fill
tile, so edges never leave holes (paint on Decoration to blend over plain ground); the palette
shows the chosen tileset's terrains by their fill picture. Click or drag paints; Shift-click
or Shift-drag erases. A whole drag is one undo step. Choosing a terrain of a tileset the map
does not list adds the tileset on the first paint, like any tile. Picking a plain tile while the Terrain tool is on switches to the Brush.

## Painter (W0x)

`GET /api/editor/access` also answers `painter`: true for an account with `editor.edit` on a server that serves Painter
at `/painter/` (`ctx.painter`), so the web app shows its **Painter** button only to accounts that can use it. Painter
signs in with the same cookie and writes drafts through these routes.

## Play from here (B4.8b)

The map editor's **Play from here** button saves the open map, then starts a test play of
the drafts (sessions' `POST /api/sessions/test-plays`) at the start spot, picked with the
**Start** tool (`T`; the map's spawn point until one is picked, shown as a ring with a
cross), and opens the game client at `playUrl` with `#test-play=<id>.<code>` in a tab of
its own. The tester plays a test character in a private copy of the world: nothing is
published, live players see nothing of it, and nothing done there reaches a live
character. The bar under the map header keeps the invite link (staff with `editor.play`
who open it join with a test character of their own) and a **Stop test play** button.
Problems publish would refuse are counted there; the test plays anyway.

## Events, NPCs and the event editor (B6.9b)

The web app's **Events** tab (common events, switches and variables, each with its used-by
list) and the map editor's **Event** and **NPC** tools (keys `V` and `N`; the overlays
Events and NPCs) are the RPG Maker-style editor for the events module. Placing, moving and
removing an event or an NPC placement, and every save of an event, its pages or an NPC
placement, are ordinary content writes under the map's edit lock. A double click opens the
event editor (pages as tabs: conditions, look, solid, priority, trigger, command list) or
the NPC's form. The command picker and the condition picker are read from the events
module's `GET /api/events/registry` (`editor.view`): every command a module that is on
registers (events' own, and kernel commands marked for scripts) and every registered
condition, with parameters described by `describeSchema` (now in the SDK), so a module's new
command shows with a form and no change to the editor. The event editor's **Test run**
starts a test play (`POST /api/sessions/test-plays`) at the event's tile.

**NPC movement and idle animation.** The NPC form has a **Movement** dropdown (stand still,
wander in an area, walk a path; the radius shows for wander, the loop or back-and-forth mode
for a path) and an **Idle animation** dropdown (stand still, idle, combat stance: the
animations the LPC sheets and the default sprite definition have; there is no sit or emote
art yet), with a small preview of the animation for a paper-doll look (a look drawn from a
whole monster sheet has none). The labels come from the string table (`npcs.movement.*`,
`npcs.path_mode.*`, `npcs.idle.*`). The map editor's **Path** tool (key `K`): click an NPC,
then click the map to add points (the NPC is set to walk its path), drag a point to move
it, press Delete to remove the picked point (never the NPC). A line is drawn through the
points in order with their numbers, closed with a dashed line when the path loops. A small
Path panel in the sidebar sets the mode and a wait time in seconds for each point. Points
snap to tile centres; a point that is blocked is refused at publish.

## Moving a game between servers (B4.8b)

A server is a test server or a live one (`SERVER_ROLE` in the environment); the editor's
header says which. The **Transfer** tab (admins with two-step sign-in, `game.transfer`)
moves the whole game as one file:

- **The file.** gzip, one JSON value per line: a header (`format` 1, the server it came
  from, its content version, when), each content type with its rows from the live
  version (bytes as base64), the files of the game with their bytes (those its content
  names and those in the asset library; a file nothing names any more stays on the
  server, out of the game), the asset library's names, kinds and tags, the translations
  per locale, each module's settings that belong to the game, and a last line with the
  number of lines and the sha256 of all before it. A cut, changed or newer-format file is
  refused. Only the live version moves: each server keeps its own version history.
- **What never goes in it.** Accounts, characters, sessions, logs, the audit log, secrets,
  `SECRETS_KEY`, the database address, the server's own config (rate limits, mail, proxy
  hops, maintenance), unpublished drafts, editor templates, emails and content authors.
  Module fields marked `serverLocal()` stay on each server: accounts' `publicUrl`,
  `legal.siteUrl`, sign-in providers, `totpRequired`, `totpRoles`, `secureCookies`, the
  second password's mode, the login lockout; the editor's `playUrl`. So do fields a
  secret is bound to.
- **Import.** The file is uploaded in parts and checked first: every row against its
  schema (older ones upgraded by the module's migrations; one newer than the running module
  is refused, naming it), every check publish runs (text against the file's own
  translations), every file against its hash, every file content names in the file or on
  this server, every setting as a save is. The file is unpacked off the main thread and
  read in steps, so players play on meanwhile. Content of a module this server does not
  run refuses the import; content types this server has and the file does not stay as
  players have them, and their drafts stay unpublished (a warning). The report shows
  rows added, changed, removed and the same per type, unpublished drafts it replaces, files
  new and present, library and text changes, the settings it changes and those that stay,
  where the file came from, and every problem. Import then writes all of it in one
  transaction under the publish lock, or nothing: the drafts of the file's types become its
  rows and are published as a new active version (players' maps switch as after a
  publish), with the files, translations, settings and library. The version before stays,
  so **Publish → roll back** puts the content back; the translations, settings and
  library stay as imported (import the game file the server had before to undo those
  too). The importer is the version's author
  (`account:<id>`), and the import is one audit entry (`game.imported`), as each export is
  (`editor.game.exported`).
- **Size.** Uploads go in parts of up to 8 MB, up to `transferMaxMb` (512) per file; the
  export streams.

## Save to GitHub (H4b)

The published game as readable files, committed to a `content/...` branch through GitHub's
API (no git). Layout, merge flow and how the seed relates: [docs/game-files.md](../../docs/game-files.md).
Owner how-to (token included): [docs/server-app.md](../../docs/server-app.md#save-the-game-to-github).

- `gamefiles.ts`: `buildTree` writes `game.json`, one file per row `<type>/<key>.json` (the
  file name is `rowFileName(key)`: lowercase letters, digits, `-` and, after the first
  letter, `.` and `_` stay, the rest is `%XX`) with `<type>/_type.json` for each type (type,
  module, schemaVersion, key field), `strings/<locale>.json`, `settings/<module>.json`,
  `assets/manifest.json` and `assets/files/<hash>.<ext>` from `GameFiles.tree(world)`, which reads the same data a game
  transfer holds (so no accounts, characters, secrets or server-local settings). `stable` /
  `jsonFile` make the JSON the same every time. `readTree` reads a folder back and checks it
  (`pnpm game:check` then runs the kernel's transfer check on it).
- `github.ts`: `saveToGitHub` compares files with the branch by git blob hash, then builds
  the tree in batches (JSON files inline in the tree request, 400 files or 4 MB at a time,
  each batch on the last; pictures and sounds as blobs), then one commit. A rate limit (429,
  or 403 saying so) is waited out using `retry-after`, up to three times a request, and then moves the branch with a plain update (`force: false`). A new
  branch is made from the default branch; a branch that moved is read again and the save
  starts over on top (four tries); a deleted file in `game/<world>/` is removed; `game.json`
  (it holds the time) is compared only with the other files, so a save with no change makes
  no commit. Nothing is written before the repository, the token's right to write
  (`permissions.push`) and the branch name pass. Every message has the token removed.
- `gamesave.ts`: `GameSaver` (one save at a time; audit `game.saved`, `game.save-unchanged`,
  `game.save-refused`, `game.files-exported`; the last commit in `editor_game_saves`).
- `zip.ts`: a small zip writer for the download.
- Routes (`game.transfer`, two-step, same origin, 1 save per 5 seconds, a burst of 2; a download waits while a save runs): `GET /github`
  (repository, branch, whether a token is set, the last save; never the token),
  `POST /github/save {message}`, `POST /github/zip`.
- Console commands `game.save-github` and `game.files-zip` (console only): the server app's
  local door (`/local-admin/save-game`, `/local-admin/game-zip`, bearer token, loopback only)
  runs them, so the panel needs no staff session and never sees the token. `pnpm game:export`
  uses the zip command.
- Settings `github.repo` (empty until set; never the release source), `github.branch`
  (`content/game-edits`), `github.token` (a secret, bound to `github.repo` and `github.api` so
  moving them or resetting the settings clears it), `github.api` (`https://api.github.com`; http only for 127.0.0.1) and
  `worldName` (`opening`, or `GAME_WORLD`). The `github` group is `serverLocal`: it never moves
  with a game file. The settings check refuses a branch that does not start with `content/`.
- Tests: `test/save-github.test.ts` runs against `tests/support/fake-github.ts` (never the real
  GitHub).

## Settings screen (B4.2c)

One screen for all configuration, through the kernel's `ctx.config` (the editor's manifest
says `configAdmin`; no other module gets it):

- **Module settings.** Each module lists its zod settings schema with
  `ctx.settings.register(schema, { restart, check })` in register; the form is generated from
  it as content forms are, with `.describe()` texts as hints. A save is checked with the
  schema, formula fields are compiled and the module's `check` runs; only what differs from
  the defaults is stored, so a default changed in code still applies to fields nobody set.
  The module is told before the save answers (`core.settings.changed`), so the change is in
  effect at once. Fields read only at start (job intervals) are marked "applies after a
  restart". An empty formula is refused unless its default is empty. The form's "none"
  switch on an optional field is sent as null, which clears it.
- **Server.** The server's editable config over its environment: rate limits, the minimum
  client build, violation scores, maintenance and mail apply at once; proxy hops
  (`trustProxy`), route limits, the tick rate and the like are saved and apply at the next
  start (main reads them before it builds the server). Values that would stop the server
  from starting are refused (an unknown reset time zone, a daily time not HH:MM, a
  `sessionStaleMs` under twice `sessionHeartbeatMs`), and a saved row with one is not used
  at start. A change saved by another process (the console) reaches the running server
  within a minute; until then the screen says it waits. The `server.maintenance` command
  saves the same switch as the screen. The database address, `SECRETS_KEY`, host, port, ids
  and roles stay in the environment and are not in the screen.
- **Mail.** `mail.mode` `smtp` sends through the mail server (`starttls`, `tls`, or `none`
  for one on this machine only: the password never goes unencrypted elsewhere). Mail is
  queued and sent in the background, tried again twice, so a slow or broken mail server
  never holds up or fails a sign-up or a password reset. Changing `mail.host`, `port`,
  `security` or `user` clears the password: save those first, then enter it.
- **Secrets.** Fields made with `secret()` (provider client secrets, payment and mail keys)
  are entered, replaced or cleared, never shown: the routes answer only whether one is set.
  They are stored encrypted in `core_secrets` with `SECRETS_KEY` and read on the server with
  `ctx.secrets.get(path)`. Without the key, secrets cannot be stored.
- **Notes.** A module's `notes` show under its fields, with a Copy button for the value:
  accounts shows each sign-in provider's redirect address to enter in its console (B3.1c).
- **Audit.** Every save is one audit entry (`settings.saved`, the changed paths with old and
  new values, by `account:<id>`, `via: 'editor'`); a secret's entry says only that it was
  set, replaced or cleared.
- **Conflicts.** A save names the revision it read; if someone saved since (or the console
  reset the group: a reset raises the revision too), the answer is 409 with their version.
- **Locked out.** A bad value can lock staff out (for example `secureCookies` on a plain-HTTP
  server). `pnpm console settings.reset '{"module":"accounts"}'` puts a module (or `server`)
  back to its defaults; secrets stay.

## Settings

- `leaseSeconds` (300): how long a lease lasts without renewal.
- `locales` (none): locales the game is translated into besides the default one.
- `playerLocales` (none): the languages besides the default that players may pick in the game's
  settings (B2.19c). With none the game is in the default language and the settings show no
  language choice; the choice shows with two or more (a language needs text to be offered).
- `missingStrings` (`warn`): whether publish warns about, blocks on, or ignores content text
  with no default-locale text.
- `bulkMaxRows` (5000): the most rows one spreadsheet import or template run may hold.
- `playUrl` (`http://localhost:5173`): the game client Play from here opens; each server's
  own (`serverLocal`).
- `transferMaxMb` (512): the largest game file an import takes.
- `worldName` (`opening`): the folder name of the saved game, `game/<worldName>` (H4b).
- `github` (`serverLocal`): `repo`, `branch` (`content/game-edits`), `token` (secret) and `api`
  for Save to GitHub (H4b).
- `appName`, `appShortName`, `appIcon`, `appThemeColour`, `appBackgroundColour` (empty): the
  game and the editor as installable apps (B9.3), see below.

## The game and the editor as phone apps (B9.3)

Public routes under `/api/editor/app/` make what a browser needs to install the game and the
editor (`src/web-app.ts` has the plain functions, `src/web-app-routes.ts` the routes; the
editor's optional dependencies `accounts` and `themes` give the game's name and the UI theme):

- `game.webmanifest`, `editor.webmanifest`: the manifests. Names from the settings, else the
  game's name (`legal.gameName`; the editor's is "<name> Editor", short "Editor"); `theme_color`
  and `background_color` from the settings, else the chosen UI theme's dark title bar and panel
  colours. The game is `display: fullscreen` with `orientation: landscape`, the editor
  `standalone`. Checked on each load (`no-cache`).
- `icon/192.png`, `icon/512.png`, `icon/maskable-512.png`, `icon/apple-touch-icon.png` (180):
  made from the picture in `appIcon` (a square PNG of the asset library, 512 to 2048 pixels, size read from
  its header before it is decoded; anything else falls back to the default; icons in flight are
  shared, so a burst of asks makes each once), scaled by area averaging with `pngjs`. The maskable
  icon sets the picture at 56% on the background colour (inside the safe zone); the apple icon
  is opaque. Addresses carry `?v=<picture>-<colour>-<render version>`: with the current value they are cached for
  good, so a changed icon shows at once.
- `default-icon.png`: the picture used until one is picked, the red heater shield from the
  credited LPC item art on the Classic dark colour (`assets/CREDITS.md`, made by
  `tools/pwa/default-icon.ts`).
- The rules the Settings preview shares (`MASKABLE_SCALE`, `MIN_ICON_SIDE`, `iconProblem`) are in
  `src/app-icon-rules.ts`, exported as `@mmorpg/module-editor/app-icon` with no Node code in it.

With the website at the front of the address (W0w, `ctx.website`) the game's app manifest (its `id` stays `/`, so an installed app updates) starts and is scoped at
`/client/` and the access answer's `playUrl` (Play from here) ends in `/client`.

# editor (web app)

The designer's editor: a menu bar, an icon toolbar and, on the Maps screen (the main
window), the map list on the left with the open map beside it. The game's data (items,
monsters, NPCs and the rest) opens in the Database window.

## The menu bar on a phone

Below 760 px wide (E21a) the menu bar keeps the server's label, **Play the game** (its icon)
and **More**. More holds the File, Game, Tools and Help menus as groups, Painter and Log out,
with the account's email and roles at the top: full-width rows at least 44 px tall, closed by
a tap outside or Escape, and the arrow keys move between them. Wide screens keep the bar as
it was. `tests/e2e/editor-layout.test.ts` checks every control of the bar is on the screen with
no overlap at 320, 390, 768, 1024 and 1440 px, and that nothing of the wide bar is missing on a
phone.

## The toolbar at every width

The toolbar under the menu bar (E21b) holds what fits the window's width, in four bands
(`src/toolbar.ts`, the same widths as the CSS): below 760 px a **phone** keeps Maps, the
Database and Publish to live game; from 760 a **tablet** adds Events, Assets, Object creator and
Sprites; from 1000 a **laptop** adds Warnings and Publish; from 1200 a **wide** screen shows the
whole bar (Transfer, Settings, Two-step sign-in and Open the game too). Below wide the bar ends
with **More sections**: the rest, in the groups World, Art, Release, Server and account, and Play,
each item with its icon, opening its section as its button does; it is marked current while the
section shown is in it. Nothing in the bar scrolls, is squeezed or wraps; after a publish its
result line is a row of its own under the buttons. Only one menu is open at a time (the menu
bar's and the toolbar's): opening one closes the other, as does a click outside or Escape.
`tests/e2e/editor-layout.test.ts` checks the bar at 320, 360, 390, 760, 768, 820, 1000, 1024,
1200 and 1440 px (on the screen, apart, on one row, none wrapped, the band's sections in order,
More's items each reachable), that every section opens at 320, and the publish line;
`test/toolbar.test.ts` checks the bands.

## The map list is a tree

Maps can be inside maps, like the map list of RPG Maker and Punkland: a town with its
houses, a dungeon with its floors. This is only how the editor lists them; players never see it.

- A map with maps inside has an arrow: click it to fold or unfold. The editor remembers
  which are folded. Typing in Find a map shows the matches with the maps they are inside.
- Right-click a map, or press the ... button on its row (for a touch screen), for its menu:
  **Open**, **New map inside this one**, **Properties...**, **Move up**, **Move down** and
  **Delete map...**. Escape or a click elsewhere closes the menu.
- **New map** has an **Inside** choice (Top level, or any map by name). New map inside this one
  picks the map for you.
- **Move up / Move down** change the place among the maps with the same parent. You can also drag a map
  onto another to put it inside, or onto the empty list to put it at the top level.
- **Delete map...** asks first, in the page. It removes the map with its layers, regions,
  portals, objects and loading tips; the maps inside it move up one level. It is refused if
  someone else is editing the map. NPCs, events and monsters placed on it are not removed:
  Publish lists what still points at a map that is gone.

## Map properties

Properties... in the menu, or the Map properties button above the open map, opens the map's
settings in plain words: **Name**, **Inside**, the size (shown, not changed: the layers are
stored in chunks, so to get another size make a new map), **Music**, **Map type** (Field:
everyone shares it; Instance: each group gets its own copy, for dungeons), **Return town**,
the **Start point** in tiles, **Camera tilt** and **Tilt-shift blur**. Save writes the map
under its edit lock and says Saved; a conflict or a lock held by someone else shows in
plain words. If the open map has changes not yet saved, save the map first.

The tree's data is two fields of `core-world.map`: `parent` and `sort` (see
modules/core-world/README.md). Publish refuses a map inside itself or inside a map that
does not exist.

## Making a hunting ground and a class (B5.10)

The M5 acceptance (tests/e2e/m5.test.ts) makes a hunting ground with three monsters and a
class with five skills with these screens only, then plays it. Gaps found while writing it, and
how each was closed:

- **Monster spawners could not be placed.** The map editor has a **Spawner** tool (key M). Pick
  the **Monster to spawn** in the side list, then drag an area on the map (a click makes an area
  of 3 by 3 tiles round the clicked one; the area stays inside the map). Each spawner has a
  line in the **Spawners** list with **at a time**, **back after (s)** and Remove; a number
  that cannot be kept (none at a time) goes back to the saved one. Shift-click inside an area
  removes it. Areas are drawn as dashed orange boxes. Spawners are saved at once, like
  portals, under the map's edit lock.
- **A monster's drops could not be picked.** In the Monsters tab, **Drops** now has gold
  (chance, least, most) and a list of items with a chance (held to 100) and an amount; **Add
  an item** adds a line. The drops are the monster's loot table: a monster with drops and no
  table gets `mob_<id>`, made when the monster is saved; one that names a table edits that
  table (a note says how many other monsters share it). The old Loot table choice and Edit the
  drops stay.
- **A monster's stats were only under "Every field".** **Combat stats** is a list of stat and
  value (defense and the like) with Add a stat and Remove.
- **A skill could not be given to a job, and had no damage or status controls.** The Skills
  tab has a **Job** choice, a **Damage** section (percent of the weapon's damage, hits, kind) and
  **Statuses it puts on**: **Add a damage over time** and **Add a buff** make a status of the
  skill's own (`skill_<id>_dot`, `skill_<id>_buff`) with its length, tick, damage or heal and
  formulas, and stat changes. A new status is made when the skill is saved, with the skill's
  name as its name; **Take it off this skill** before saving makes none. "What it does" shows a
  buff's stat changes. The heal, shield and revive controls from B5.13 are unchanged.
- **A job had no list of its skills.** The Classes tab shows **Skills of this job** under a
  job: each skill with **Take out of this job** (back to the beginner), and **Add a skill to
  this job** from every other skill. New skills are made in the Skills tab with the job picked.

Small checks for each screen: tests/e2e/class-builder.test.ts.

## Skill levels: what each level does (E19)

The Skills tab has a **Levels** section, above "What it does": a table with a row for each
level, 1 to **Skill levels** (the number of levels, set there), and a column for each number a
level can change, by its plain name from the Text table (`skills.column.<key>`, so renaming one
in the Text tab renames it here and in the game's skill window).

- Always there: **Damage (%)**, **Hits**, **Monsters hit**, **Range**, **MP cost**,
  **Cooldown (s)** and **Cast time (s)**. When the skill has them: for each status it puts on,
  its **length** and, when it gives stat bonuses, its **amount** (a percent of the status's own
  bonuses: 150 is half again), with the status's name under the column; each heal's and
  shield's amount; **Revive HP (%)** for a revive; and any `@column` its effects, bonuses or
  passive stats already name. **Add a column** offers every other number a cast reads
  (pierce, charges, recovery, jumps...); **×** takes an added column out of every level.
- An empty cell means "the same as the level above" and shows that number in grey; level 1's
  grey number is the skill's own, from the sections above (a buff's own length, 100% amount, a
  heal's amount). Times are typed in seconds and kept in milliseconds. Only the cells that are
  set are saved, and the table never has more rows than levels.
- **Fill** on a column sets level 1 and a change for each level after it: **adds this number**
  or **adds this percent of the level above**, and **Stop at** for a top (or a bottom when it
  falls). For example Damage (%) 120, +10 a level gives 120 to 210 over 10 levels; Monsters hit
  1, +1, stop at 6 gives 1 to 6 and keeps 6 to level 10 (levels 7 to 10 stay empty).
- A heal's or shield's **Amount** and a status's length and amount have **Changes per level
  (in Levels)**: ticked, level 1 starts at the number it had and the column is in the table;
  unticked, the number at level 1 stays and the column goes. Typing in their column does the
  same. No `@` is typed: on saving, each of them reads its column (`"potency": "@buff_percent"`,
  `"duration_ms": "@buff_ms"`, `"amount": "@heal_amount"`; see modules/skills/README.md).
- Many columns or levels scroll inside the table, never the page: the level numbers and the
  column names stay in view, at every width of the skill editor and of the Database window.
- "What it does" shows a buff's stat bonuses and length at the chosen level.

Tests: packages/editor/test/skill-levels.test.ts (the table's rules against the server's own
`castValues`), tests/e2e/skill-levels.test.ts (made in the editor, then in the game).

## Save to GitHub

After you publish, the **Publish** panel offers **Save to GitHub** (the **Transfer** tab has it
too, and the server app's panel has the same button). It writes the game as it is published as
readable files and commits what changed to a branch of your GitHub repository, so the work is
kept safe and the admin can review it. You can type the message for the commit; if you leave it
empty it is "Game edits from this server on today's date". It shows the link to the commit, or
says "Nothing has changed" and makes no commit. **Download as a zip** gives the same files in a
zip. Only admins with two-step sign-in see it. What the files are and how the admin merges them:
[docs/game-files.md](../../docs/game-files.md).

**Set it up once in Settings, under Editor, Save to GitHub:**

- **Repository**: `owner/name` (it starts as the release source of the server app).
- **Branch**: `content/game-edits` by default. It must start with `content/`; the settings
  refuse anything else, so a save can never write to the main branch.
- **Save token**: paste it and save. It is kept encrypted on the server, never shown again and
  never sent to the page; you can replace it. Changing the repository clears it, so enter it
  again.

**Making the Save token** (a fine-grained token that can only write files in one repository):

1. On GitHub: profile picture, **Settings**, **Developer settings**, **Personal access
   tokens**, **Fine-grained tokens**, **Generate new token**.
2. Name it, set an expiry, and under **Repository access** choose **Only select
   repositories** and pick the game repository.
3. Under **Repository permissions** set **Contents** to **Read and write**. Nothing else.
4. Generate it, copy the `github_pat_...` text and paste it into the setting. GitHub shows it
   only once.

A token that can only read, a wrong or expired one, a repository that does not exist and a
branch that does not start with `content/` are each refused with a sentence that says what to
fix, and nothing is written. The token is separate from the server app's read-only token for
releases.

## The UI theme tab (B4.10)

A Database tab, **UI theme** (`src/themes`). The left list has the ten premade themes
(Classic, Ocean, Forest, Ember, Amethyst, Rose, Slate, Desert, Mint, Copper) and **Your
themes**; a theme the game uses is tagged **In the game**. A premade theme can be used as it
is (**Use in the game**) or copied (**Copy to make my own**): a copy has a name, a title font and
a reading font, and every colour (windows, highlights, buttons, menus, bars) with a colour
picker and a `#rrggbb` box. **Light** and **Dark** switch both the live preview (the menu bar,
bag, character, skills, a dialogue and the HUD bars) and which version of the colours you are
editing. **Save theme** and **Use in the game** make drafts like the other tabs, with the
same message when someone else saved first; **Publish** puts them in the game. A theme the
game uses cannot be deleted. **Available to players** marks each theme (premade or yours) as
one players may pick in their settings window; the game's own theme is always on offer, and
players never make themes of their own. Test: tests/e2e/ui-themes.test.ts.

## The Looks tab and the look builder (B4.6b)

A Database tab, **Looks** (`src/looks`): characters built from the art and kept by name
(`paperdoll.look` rows). The list shows a picture, name, key, body type and number of parts,
with a search and **New look**, which starts on a body and head. The form is the look
builder (`LookBuilder.tsx`): a preview that turns through the four directions by itself (a
direction button holds it on one, pressed again it turns again) and plays an animation of
your choice; the body type; a row for every kind of part (body and face, hair and beard,
clothes, armour, hats, jewellery and packs, held things, wings and tails) with its colours;
**Choose** lists the parts with pictures, searched by kind, name and colour, and for one kind
the parts made only for other bodies follow, marked and not wearable; **Random** for one row
and **Randomise all**; **Undo**; and **The typed code**, the same look as words that can be
edited and applied. A part that does not fit the body type is marked and left out, of the
preview and of what is written (the saved row, the code, an item's parts). Key and name are
set when a look is made; an NPC or monster names it as `look:<key>`, and publish refuses a
name that is not saved.

**Build look** in the NPCs and Monsters tabs opens the builder on the text in the look field,
can pick a saved look, use the result as typed code, or save it under a name and use that.
In the Items tab it opens on the item's parts (or a saved look's) and writes the parts back
without the body and head, keeping the item's empty-part entries and any head it had. Tests:
`tests/e2e/look-builder.test.ts`, `packages/editor/test/build-look.test.ts`.

## The editor as an app, and the Phone app settings (B9.3)

Between the game and the editor (B9.3b): the menu bar has **Play the game** (`#play-game`,
goes to `/`). On a phone with the game app installed (running now, the mark `game.appRuns`
the game leaves in storage, or `getInstalledRelatedApps`; `gameAppInstalled` in
`packages/shared/src/ui/pwa.ts`), `InstallApp` shows the note "The editor opens from the game
app." instead of an Install offer. On a PC both may be installed.

The editor installs from a phone's or PC's browser (manifest at
`/api/editor/app/editor.webmanifest`: "<game name> Editor", short name "Editor", standalone, any
way up). The top bar has **Install the editor** where the browser offers it, and on iPhone and
iPad Safari a card with the two steps, once (`src/pwa/index.tsx`, the same logic and rules as
the game's). `vite build` writes `/editor/sw.js` and `/editor/offline.html` (`tools/pwa`): only
the editor's own scripts and styles are kept, never the API or game content, and `build.json`
beside the page carries the build number. The editor opens on the same loading screen as the
game (`tools/loading`, Kichi the tuxedo cat; it says KichiCreator Editor; it goes when the
sign-in or the editor shows, at the latest after 12 seconds) and takes a new version behind
it (B3.10c): the server's build number is read fresh, the new worker takes over, the page
reloads once at most, and opening the editor never shows "refresh". Once the editor shows (the
sign-in or the editor itself), it **never reloads by itself** for an update (`src/pwa/updates.ts`):
a form may hold a draft that no mark tells of, and a reload would throw it away. A version that
arrives while the editor is open shows the bar (a strip between the toolbar and the work area, under the form on the sign-in, so it covers nothing), and
**Refresh** takes it: the new worker takes over and the page loads once. The map editor still asks
before leaving with unsaved edits. The forms that keep a draft of their own (Items, Skills,
Monsters, Quests, Crafting, Tokens, NPCs and shops, Enhancement, Looks) mark unsaved edits with
`data-unsaved="true"` through `useDraftUnsaved`, as the map, objects, events, Settings, Sheets and
Themes do; the publish panel reads the mark.

In **Settings**, group **editor**, the **Phone app** panel (`settings/AppLook.tsx`) sets the app
name, short name, icon picture and the two colours (bar and splash), each following the game's
name and the UI theme until set. The icon is picked from the asset library: a PNG that is square
and 512 to 2048 pixels a side; any other says why and is not taken. The preview shows the
home-screen icon with a round and a square mask (the maskable icon: the picture at 56% on the
background colour) and the opening splash. The icon files are made by the server
(`modules/editor/src/web-app.ts`).

## The Painter button (W0x)

The menu bar has a **Painter** button (`#open-painter`, `src/painter.ts`) that opens `/painter/` in a new tab, shown when
`/api/editor/access` says `painter: true` (the account can edit and the server serves Painter). On a narrow screen it shows
its palette icon only, so the bar stays inside the screen.

### Edit in Painter, and what Painter saves (p34)

Where Painter is served to the account, the Assets tab's tileset list, each saved tileset's
editor and the object set list have **Edit in Painter**: it opens
`/painter/?open=core-world.tileset:<key>` (or `core-world.object-set:<key>`) in a new tab, and
Painter saves back to that row. When Painter saves, it tells the editor's tabs on
`BroadcastChannel('kichicreator')` (`src/painter.ts`, `usePainterSaved`), and these read again in
place: the map editor's tileset tabs and object sets, the Assets tab's tilesets, object sets and
picture library, the Items list and the icon picker's "Your images", the object creator's
pictures, and the Content tab's rows of the saved type. An editor already open on a row is never
replaced: it keeps what was typed and the revision it read, so its Save after Painter saved the
same row is refused as a conflict, never an overwrite. A tileset already drawn on an open map
keeps its loaded picture until the map is opened again.

## Resizable panels

These panels have a handle you can drag (mouse or touch): the map list; the map editor's tools
palette and side panel; the Database window's tab list; the list-and-editor split of the Items,
Monsters, Skills, Quests, NPCs, Shops, Crafting, Tokens and Enhancement tabs (families, slots and
supports); the Content browser (type list and row editor); the Assets tab's tileset and object-set
column; and the Sprites preview. They share one component, `src/ui/Split.tsx` (`Split` for two
halves, `SplitHandle` and `useSplitState` where a grid has its own layout, as the map editor
does), so a new tab gets the same handle by wrapping its two halves in a `Split`. Warnings,
Publish and Events are single columns, so they have no side panel to resize.

- Focus a handle (Tab) and press the left or right arrow to move it 16 pixels (Shift: 80),
  Home for the smallest and End for the largest size. Enter or a double-click puts the panel back
  to its first width.
- The small arrow button on a handle folds the panel away and shows it again.
- Each panel has a smallest and largest width (`src/ui/sizes.ts`). Hover a long map name to read
  it in full; drag the map list wider to show it without the dots.
- Sizes and folds are remembered per editor account in this browser (`src/ui/splitSizes.ts`,
  keys `kichi.panels.<email>.<panel>`). The editor has no per-user preferences on the server yet,
  so nothing is stored there. On a narrow screen the panels stack and the handles hide.
- The map editor's palette, side panel and 3D view use the same handle (keys `mapEditor.tools`,
  `mapEditor.side` and `mapEditor.view3d`; the old global `sideWidth` and `split3d` settings are no
  longer read).
- The Classes (job list and level preview), Audio, Stats, Text, UI theme, Sheets and Settings tabs
  use it too (keys `db.classes`, `db.classes.preview`, `db.audio`, `db.stats`, `db.text`,
  `db.themes`, `db.sheets`, `db.settings`).
- Enter on the focused fold button folds; Enter on the handle itself resets.
- **Not done:** the tileset editor still has fixed columns; it gets its handles after the terrain
  brush (E14) merges.

## One form for every kind (P5)

The Crafting tab (recipes, professions, gathering nodes and breakdown tables) and the Enhancement
tab (scrolls, slot tables and support items) edit each row in one shared form,
`src/database/RecordForm.tsx`, with its words and checks in `src/database/record.ts`. The other
Database tabs keep their own forms for now.

- **The four buttons**, in a footer that stays at the bottom of the form: OK applies and closes,
  Cancel closes, Apply saves and keeps the form open (greyed while nothing has changed, except on
  a new row), and Delete at the far end. A status line under them says what happened. An editor
  who cannot edit sees one Close button.
- **The leave question.** With changes not applied, leaving the row (Cancel, another row, New,
  another group or part) asks "Discard changes?": Apply changes, Discard changes or Keep editing
  (Escape keeps editing). Closing or reloading the page asks the browser's own question.
- **Delete with its uses.** Delete asks first and lists the rows that still name this one (the
  first five, then "and N more"); after the delete they name a row that is not there, and Publish
  lists them. Delete takes it out of the drafts: Publish to take it out of the game.
- **The conflict choice.** If someone else saved or deleted the row since it was opened, the form
  says so and offers Load theirs (or Close, when they deleted it) or Keep mine (save over theirs).
- On a narrow screen the list and the form stack and the window scrolls, so the form keeps its
  full height.

## Sign in with Kichi (K6)

The login shows "Sign in with Kichi" first on a game hosted on the Kichi hub (`/api/accounts/oauth/kichi/start?next=editor` brings the player back to the editor); email and password are hidden when the creator turned them off.

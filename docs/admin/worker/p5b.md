# Worker block p5b: one list for every kind of row, beside the form

Branch `worker/p5b`. You may change only the files listed for `p5b` in
docs/admin/worker-blocks.json (the guard refuses anything else):

- `packages/editor/src/database/RecordList.tsx` (new), `packages/editor/src/database/records.ts`
  (new), `packages/editor/src/database/record.ts`, `packages/editor/src/database/RecordForm.tsx`
  (both from p5a; change them only where the list needs it);
- `packages/editor/src/crafting/CraftingTab.tsx`;
- `packages/editor/src/styles.css`;
- `packages/editor/test/record-list.test.ts` (new);
- `tests/e2e/database-list.test.ts` (new), `tests/e2e/crafting-editor.test.ts`;
- `packages/editor/README.md`.

Start after p5a is merged: this block uses its `RecordForm` and its leave guard (`whenLeaving`).

## The problem (PLAN row P5, lane A line A22, with B4.9)

P5: "each tab a list on the left and one form on the right, the same for every kind". p5a made
the form; this block makes the list and the layout around both, once, and puts the Crafting tab
on them (its four groups use every part of the list). Each other tab moves onto them in its own
later block.

The list is copied in twelve places today (all under packages/editor/src), each a `Split` with
the class `items-tab`, a `section.items-list`, an `.items-tools` row (search box, New button), a
hint, an error, "Loading…", an empty sentence and a `table.items-table` whose `<tr onClick>`
opens the row: ItemsTab.tsx:152, MonstersTab.tsx:217, SkillsTab.tsx:240, QuestsTab.tsx:120,
NpcsShopsTab.tsx:119 and 472, CraftingTab.tsx:263, TokensTab.tsx:134, LooksTab.tsx:76,
EnhancementTab.tsx:490, 1171 and 1372. The next free id is copied too: CraftingTab.tsx:123-128,
NpcsShopsTab.tsx:53-58, and inline in ItemsTab.tsx:142-144, MonstersTab.tsx:203-205 and
SkillsTab.tsx:231-233.

What the list does not do (line numbers in CraftingTab.tsx from before p5a, which changes the
file mostly below line 410):

- **No keyboard.** A row is a `<tr onClick>` (356-361): no tab stop, no Enter.
- **Nothing shows what is not published,** though `GET /api/editor/content/<type>` answers each
  row's `status` (`added`, `changed` or `same`, modules/editor/src/service.ts:100-127). The
  tab's `Stored` type (line 17) drops it.
- **The search hides rows without a word:** no count, and the same sentence ("Nothing here yet.
  New recipe makes one.", line 306) whether there are no rows or the search hides them all.
- **An empty panel when nothing is open.** The form's side of the `Split` (ui/Split.tsx:204-206)
  keeps its 480 px (`EDITOR_SIZE`, ui/sizes.ts:9) and shows nothing.
- **On a phone or tablet the form opens off screen.** At 1000 px and under the list and the form
  stack (styles.css:4437-4452, and every `.split` at 900 px, 4424-4435), so a row picked on a
  phone opens its form below the whole list.
- **A module that is off reads as an error.** Without the crafting module,
  `GET /api/editor/types/crafting.recipe/schema` answers 404 `unknown_type`, which the tab shows
  as the alert "That content type is not registered." (api.ts:25).

## What to build

This block adds no game system, so it adds no game switch. A tab whose module is not on this
server says so plainly instead of showing an error (below).

### 1. `packages/editor/src/database/records.ts`

Pure words and helpers:

- `nextId(ids)`: one more than the largest id, skipping used ones (CraftingTab.tsx:123-128); 1 for
  none.
- `matchesSearch(query, values)`: the trimmed query, case folded, is found in any of the values
  (numbers as text); an empty query matches everything.
- `countText(shown, total, noun, plural)`: "1 recipe", "4 recipes", "2 of 4 recipes".
- `notPublishedText(n)`: "" for 0, "1 not published", "3 not published".
- `emptyText(noun, plural, canEdit)`: "No recipes yet. New recipe makes one." (without the
  second sentence when the person cannot edit).
- `noMatchText(noun, query)`: "No recipe matches “zzz”."
- `missingText(label)`: "Crafting is not on this server: its module is turned off."

And one hook, `useRecords<R>(type)`: loads `GET /content/<type>` (rows with `key`, `row`,
`revision`, `status`) and `GET /types/<type>/schema`; returns `{ rows, schema, error, missing,
reload }`, where `rows` is `null` while loading and `missing` is true when the schema answers
404 `unknown_type` (then `error` stays empty). `reload` keeps the old rows on screen until the
new ones come.

### 2. `packages/editor/src/database/RecordList.tsx`

`RecordList`, the list pane (a `section.items-list` named by its `label`, so "Crafting" stays the
region the tests find):

- The tools row (`.items-tools`): optional group buttons with their counts (a `nav.subnav` named
  by `groupsLabel`, "Crafting groups"; each button's text is the label then its count, as now),
  the search box (its `searchLabel`, "Find in crafting", and placeholder), extra filters as
  children if a tab needs them, and **New &lt;noun&gt;** (primary) when the person can edit.
- Under it, in this order: the hint; the note from the form's OK or Delete (p5a's `onClose(note)`,
  `ok` class, role `status`); the error (role `alert`); the count line (`muted`):
  `countText(...)` then, when there are any, " · " and `notPublishedText(n)` counted over the
  group's rows.
- The table (`items-table`) from column definitions (`{ head, cell(row) }`, plus the row's own
  `data-` attribute so `tr[data-crafting="12"]` keeps working). The name column's text is a
  `button.link` (the row's name and muted `#id`): Tab reaches it, Enter or Space opens the row;
  ArrowUp and ArrowDown move the focus to the previous or next row's button, Home and End to the
  first and last. A click anywhere on the row still opens it. The open row has the `selected`
  class and `aria-current="true"`. A row whose status is `added` shows a `status added` mark
  "new" after its name, `changed` a `status changed` mark "changed" (styles.css:528-534).
- Empty: no rows at all, `emptyText`; the search hides every row, `noMatchText` and a **Clear the
  search** button that empties the box and puts the focus in it. Loading: "Loading…".
- `missing`: only `missingText(label)` as a `notice`, with no tools, no New and no alert.
- Opening a row, New and the group buttons go through `whenLeaving` (p5a), so a form with
  changes asks first.
- After an Apply the list reloads in place: the group, the search, the scroll position and the
  selected row stay.

`RecordTab`, the layout: the existing `Split` (same `id`, `label`, `side="end"` and
`EDITOR_SIZE` as the tab has now, so saved widths are kept) with the list on the left and, on
the right, the open form or, when none is open, a hint "Pick a recipe in the list, or New
recipe." ("Pick a recipe in the list." without edit rights). At 1000 px wide and under, only one
of the two shows: the list while no row is open, the form while one is (no handle, no stacking).
When the form closes, the list comes back with the row that was open scrolled into view and its
name button focused.

### 3. Crafting on it

CraftingTab.tsx keeps its groups, columns, `nameOf`, sorting by id and its `data-crafting`
attribute, and loads its four row types and `crafting.placement` with `useRecords` (placements
are not listed, only counted in the Gathering columns as now). Its own `nextId`, `.items-tools`
markup, empty sentences and `<tr onClick>` go. `missing` is true when the recipe type's schema
is missing.

### 4. CSS and README

In styles.css: the phone rule for `RecordTab` (one pane at a time at 1000 px and under, in place
of the stacking for this tab; other `items-tab` tabs keep stacking until they move), the focus
ring on the name buttons, and nothing with a fixed width. In packages/editor/README.md, extend
p5a's "One form for every kind (P5)" section with the list: search and count, groups, the
not-published marks, the keyboard, the phone layout, a module that is off.

## Not in this block

The other tabs' lists (Enhancement p5c, Items p5d, Monsters p5e, Skills p5f, NPCs p5g, Shops
p5h, Quests p5i, Tokens p5j, Looks p5k, and the rest); sorting by clicking a column head;
selecting several rows and bulk edit (E7); Duplicate (E7); search across every tab (E9); the
Database window's own tab list and Close (p5s).

## Tests (each seen failing before the change)

- `packages/editor/test/record-list.test.ts`: `nextId` ([] gives 1, [1, 2, 3] gives 4, [5, 2]
  gives 6); `matchesSearch` (" CoP " finds "Copper bar", "12" finds the number 12, "" finds
  anything, "tin" does not find "Copper bar"); `countText` (1 of 1, 4 of 4, 2 of 4),
  `notPublishedText` (0, 1, 3), `emptyText` (with and without edit rights), `noMatchText` and
  `missingText`, each against the exact words above.
- `tests/e2e/database-list.test.ts` (new; the server, opening seed and materials as
  tests/e2e/crafting-editor.test.ts:27-38 and 80-86 do), at 1440x900 unless said; make three
  recipes through the API first:
  - Each group button's count equals the number of rows the API lists for its type; the count
    line reads `<n> recipes` and its not-published part equals the API rows whose `status` is
    not `same`; each of the three new recipes shows "new".
  - Search the second new recipe's id: "1 of <n> recipes" and only its row. Search "zzz": "No
    recipe matches “zzz”."; Clear the search: every row is back and the box is empty and focused.
  - Keyboard: focus the search box, Tab: the first row's name button has the focus; ArrowDown:
    the second's; Enter: that recipe's form opens and its row has `aria-current="true"`.
  - Change its gold, click another row: "Discard changes?"; Keep editing: the same form. Apply:
    its row shows "changed" if it was published before (the API says `changed`), the search and
    the scroll position are as they were.
  - Cancel: the right side reads "Pick a recipe in the list, or New recipe."
  - Phone, 390x844: the list shows and the right side's hint does not; pick a recipe: the list is
    hidden, the form shows and its box is within the viewport's width; Cancel: the list shows,
    the picked row is within the viewport and its name button has the focus. The same at 768x1024.
  - A module that is off: a new page whose requests to `**/api/editor/types/crafting.*/schema`
    are answered 404 `{"error":"unknown_type"}` (`page.route`): the Crafting tab reads "Crafting
    is not on this server: its module is turned off.", with no New button and no alert.
  - Every size: at 320x568, 390x844, 768x1024, 1024x768 and 1440x900, the group buttons, the
    search box, New recipe, the count line and the first row's name button, each scrolled into
    view, are wholly inside the viewport and no two overlap, and the page does not scroll
    sideways (`document.documentElement.scrollWidth <= innerWidth`). Copy `inside` and `overlap`
    from tests/e2e/editor-layout.test.ts:86-90. No page errors.
- `tests/e2e/crafting-editor.test.ts`: it must still pass unchanged; change it only where the
  list's markup really moved (say which line and why in your report).

Run `pnpm vitest run packages/editor/test/record-list.test.ts
packages/editor/test/record-form.test.ts`, then `pnpm vitest run tests/e2e/database-list.test.ts
tests/e2e/database-form.test.ts tests/e2e/crafting-editor.test.ts` (vitest files that drive
Playwright; there is no Playwright runner here).

## Done

`git fetch origin && git merge origin/claude/new-session-wqq51f` first (fix any conflict in your
own files); `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the tests above; the README
section; push to `worker/p5b` with your report in the last commit's message body.

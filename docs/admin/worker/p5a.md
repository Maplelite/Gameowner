# Worker block p5a: one form for every kind of row, with OK, Apply and Cancel

Branch `worker/p5a`. You may change only the files listed for `p5a` in
docs/admin/worker-blocks.json (the guard refuses anything else):

- `packages/editor/src/database/RecordForm.tsx` (new), `packages/editor/src/database/record.ts`
  (new);
- `packages/editor/src/crafting/CraftingTab.tsx`, `packages/editor/src/enhancement/EnhancementTab.tsx`;
- `packages/editor/src/styles.css`;
- `packages/editor/test/record-form.test.ts` (new);
- `tests/e2e/database-form.test.ts` (new), `tests/e2e/crafting-editor.test.ts`,
  `tests/e2e/enhancement-editor.test.ts`;
- `packages/editor/README.md`.

## The problem (PLAN row P5, lane A line A22, with B4.9)

P5: "each tab a list on the left and one form on the right, the same for every kind, with Apply
and OK." This block is the form half, made once and shared; the list is p5b, and each other tab
moves onto both in its own later block.

Every Database tab writes its own form today. Checked in the code, the save is copied nine
times, each setting `busy`, PUTting `/content/<type>/<key>` with the revision, saying "Saved.
Publish to put it in the game." and, on `conflict`, "Someone else saved this … since you opened
it. Open it again to see theirs.": ItemsTab.tsx:428, MonstersTab.tsx:489, SkillsTab.tsx:558,
QuestsTab.tsx:319, NpcsShopsTab.tsx:242, CraftingTab.tsx:518, TokensTab.tsx:248,
EnhancementTab.tsx:246, LooksTab.tsx:184 (all under packages/editor/src). The header
(`item-head` with a Close button), the "Every field" details and the sticky Save button are
copied with it.

Two of the copies are already generic, and this block makes the shared form out of them:

- Crafting's `RowPanel` (crafting/CraftingTab.tsx:479-623): the name kept in the Text table
  (`nameKey`), the kind's own form as `children(row, set)`, "Every field", Save and Delete. It
  serves the tab's four kinds (recipes, professions, gathering nodes, disassembly tables), from
  line 416.
- Enhancement's `RowForm` (enhancement/EnhancementTab.tsx:219-328): a Key box for a new row
  ("Row key"), `children(row, set)`, "Every field", Save. It serves scroll families' scrolls
  (line 578), slot tables (1243) and support items (1432).

What these forms do not do, and the shared form must:

- Save is the only button. Nothing saves and closes (OK), and nothing closes without saving and
  says the changes are lost (Cancel). The header's Close (CraftingTab.tsx:567,
  EnhancementTab.tsx:281) drops typed changes without a word.
- Picking another row drops the open form's changes without a word: Crafting's row click
  (CraftingTab.tsx:360), New (230-237) and its group buttons (268-275); Enhancement's row clicks
  (558-561, 1197, 1409), New (467, 1151, 1351), Family builder (505) and its parts nav (163-175,
  `setPart` at 169, which unmounts the part with its form).
- Leaving the page with changes does not warn (only the map editor does, map/MapEditor.tsx:1649-1658).
- Save is always enabled, so nothing shows whether there are changes not saved yet.
- A conflict says "Open it again to see theirs" (CraftingTab.tsx:542, EnhancementTab.tsx:263)
  but offers no way to take theirs or keep yours. The generated form does (RowEditor.tsx:284-321,
  `ConflictView`, used at 218: Load theirs, Save mine over theirs), and the server's 409 body has what is
  needed: `{ yours, theirs: { row, revision } | null, changedBy }` (modules/editor/src/service.ts:158-167).
- Crafting's Delete (CraftingTab.tsx:549-559, button 609-613) deletes at once, with no question
  and no word about rows that still name the row; Enhancement's three kinds cannot be deleted at
  all. The generated form asks first and warns with the "used by" count (RowEditor.tsx:235-259,
  `usageOf` in UsedBy.tsx:16).
- `.actions` (styles.css:668-671) does not wrap, so a footer of several buttons and a sentence
  runs off a 320 to 390 px screen; `.dialog .actions` (styles.css:3784-3787) does not wrap
  either.

## What to build

This block adds no game system, so it adds no game switch; the tabs keep their own switches as
they are.

### 1. `packages/editor/src/database/record.ts` (pure, no React)

- `sameRecord(a, b)`: deep equality where the order of an object's keys does not matter, the
  order of an array's items does, and a field that is `undefined` counts as missing.
- `conflictText(noun, theirs)`: "Someone else saved this recipe since you opened it." when
  `theirs` is a row; "Someone else deleted this recipe since you opened it." when it is `null`.
- `usesText(n)`: 0: "No other row names it."; 1: "1 row still names it: after the delete it names
  a row that is not there, and Publish lists it."; 3: "3 rows still name it: after the delete
  they name a row that is not there, and Publish lists them."
- `discardText(name, isNew, noun)`: "Your changes to Tailoring are not applied yet." for a saved
  row; "This new profession is not made yet." for a new one.
- `savedText()`: "Saved. Publish to put it in the game." (the words today's tests wait for);
  `closedText(name)`: "Saved Tailoring. Publish to put it in the game."; `deletedText(name)`:
  "Deleted Tailoring. Publish to take it out of the game."
- The leave guard, one open form at a time: `holdLeaving(ask)` (a form calls it with its asker
  while it has changes not applied, and with `null` when it has none or unmounts) and
  `whenLeaving(then)` (runs `then` at once when no form holds; otherwise hands `then` to the
  asker, which runs it only if the person chooses Apply changes, after a successful apply, or
  Discard changes).

### 2. `packages/editor/src/database/RecordForm.tsx`

One component, generic over the row, made from `RowPanel` and `RowForm`. Its props (names may
differ, the behaviour may not): `type` (the content type id), `noun` ("recipe", "support item"),
`start` (`{ row, revision }`, revision 0 for a new row), `schema` (`TypeSchema`), `keyOf(row)`
(the key it saves under: `String(row.id)` or `row.key`), `heading(row, name)` (the h2 of a saved
row), `picture` (optional), `nameKey` (optional: a Name box kept in the Text table under that key
when the schema has `name`, label `<Noun> name`, as RowPanel does now, with RowPanel's recipe
placeholder), `newKey` (optional: a Key box for a new row, aria-label "Row key", as RowForm does
now), `canEdit`, `canDelete` (default true), `check(row)` (optional: a sentence that stops Apply
and is shown as the error), `onApplied({ row, revision })` (the tab reloads its rows),
`onClose(note?)` (the tab closes the form and shows `note`, if any, under its list's tools as a
`<p className="ok" role="status">` until the next action), `children(row, set)`.

The form is a `<section className="item-editor">` named `New <noun>` while new and
`<Noun> <key>` once saved, as today ("New recipe", "Recipe 12", "Slot table gear", "Support item
luck_charm"), so the tests that find these regions keep working. The header has the picture,
the h2 and the muted `#<key>` line, and no Close button. Then the Key box (new rows, `newKey`),
the Name box (`nameKey`), `children(row, set)`, and "Every field" (`<details
className="item-section">`, the hint "All of it, as the game stores it.", one `Field` per schema
field except `schema.key`, path `<type>-<field>` as RowForm does so two forms never share an id).

The footer (a new `record-actions` class: wraps, no fixed widths, sticky at the bottom as
`.actions.sticky` is), in this order: **OK** (primary), **Cancel**, **Apply**, and, for a saved
row with `canDelete`, **Delete &lt;noun&gt;** (class `danger`) at the far end; under them, on a
line of its own, the status (role `status` for news, `alert` for errors). Without `canEdit` the
footer is one **Close** button.

- **Changes.** The form has changes when its row, or the text typed in its Name box, differs
  (`sameRecord`) from how it was when it opened or was last applied. A new row has changes only
  once something is typed or picked in it.
- **Apply** is greyed while there are no changes, except on a new row, where it is always on.
  It runs `check`, puts the typed name in the Text table (as CraftingTab.tsx:523-528 does), PUTs
  the row at its revision, says `savedText()`, keeps the form open on the saved row and revision
  (its region name becomes `<Noun> <key>`), calls `onApplied`, and greys again.
- **OK** applies when there are changes (or the row is new) and, if that worked, calls
  `onClose(closedText(name))`; with no changes it calls `onClose()` at once. If the apply fails
  the form stays open with the error.
- **Cancel** calls `onClose()`, through `whenLeaving`.
- **The leave question.** While the form has changes it holds the guard (`holdLeaving`) and
  `window` `beforeunload` (as MapEditor.tsx:1649-1658). When `whenLeaving` hands it an action it
  shows an `alertdialog` named "Discard changes?" (the `.dialog-backdrop` and `.dialog` classes,
  as map/Studio.tsx:459-507), with `discardText` and three buttons: **Apply changes** (applies,
  then does the action; if the apply fails the dialog closes, the form shows why and the action
  is not done), **Discard changes** (does the action), **Keep editing** (focused first; Escape
  does the same). The dialog's buttons wrap at any width.
- **Every place that replaces or closes the form goes through `whenLeaving`**: in Crafting the
  row click, New and the group buttons; in Enhancement the row clicks (families, tiers, slot
  tables, supports), the three New buttons, Family builder and the parts nav.
- **Delete** asks first: an `alertdialog` named `Delete <noun> <name>?` (the name, else the key)
  with `usesText(n)` from `usageOf(type, key)` and, when there are uses, the first five as
  `<type> <key>` and "and N more"; then "Drafts only: players keep the published game until you
  publish."; buttons **Delete** (class `danger`) and **Keep it** (focused first). If the used-by
  request fails, the dialog says nothing about uses. Delete sends `DELETE
/content/<type>/<key>?revision=<rev>` and calls `onClose(deletedText(name))`; the tab reloads.
- **A conflict** (409 `conflict` on Apply, OK, the leave question's Apply or Delete) shows an
  alert in the form with `conflictText(noun, theirs)` and two buttons: **Load theirs** (the form
  takes their row and revision and has no changes; when they deleted it this button reads
  **Close** and calls `onClose()`) and **Keep mine** (applies again at their revision, or at 0
  when they deleted it). No JSON on screen.
- **Other errors** read `errorText(err)`; `invalid` also lists its issues as `path: message`
  (as RowEditor.tsx:195-203).

### 3. The two tabs on it

Replace `RowPanel` with `RecordForm` in CraftingTab.tsx (same `nameKey` `<type>.<id>.name`, same
`heading` as `nameOf(group, row)`) and `RowForm` with it in EnhancementTab.tsx (`newKey`,
`heading` the key), and delete `RowPanel` and `RowForm`. The kinds' own forms (`RecipeForm`,
`ProfessionForm`, `NodeForm`, `TableForm`, `ScrollFields` and the slot and support fields) do
not change. Each list shows the form's `note` under its tools. `NodeForm`'s placements are still
saved by their own buttons and are not part of the form's changes.

### 4. CSS and README

In styles.css, the `record-actions` rules and `flex-wrap: wrap` on the leave and delete dialogs'
`.actions` (a class on those dialogs, not on every `.dialog`); use the existing `ok`, `error`,
`hint`, `notice`, `danger` and `dialog` classes. In packages/editor/README.md, a short "One form
for every kind (P5)" section: the four buttons, the leave question, Delete with its uses, the
conflict choice, and which tabs use the form so far.

## Not in this block

The shared list (p5b); the other tabs (Items, Monsters, Skills, NPCs, Shops, Quests, Tokens,
Looks: later p5 blocks); the generated form (`RowEditor`: Content, Classes, Stats, block p5l);
Enhancement's Family builder (`FamilyBuilder`, EnhancementTab.tsx:927 on, block p5c); the
Database window's own Close button and tab buttons asking first (block p5s); keyboard shortcuts
(E10); a "used by" panel on the form (E5); Duplicate (E7).

## Tests (each seen failing before the change)

- `packages/editor/test/record-form.test.ts`: `sameRecord` (keys reordered: equal; nested keys
  reordered: equal; array items reordered: not equal; `1` and `'1'`: not equal; `{ a: 1, b:
undefined }` and `{ a: 1 }`: equal); `conflictText`, `usesText` (0, 1 and 3),
  `discardText` (saved and new), `savedText`, `closedText` and `deletedText`, each against the
  exact words above; the guard: `whenLeaving` with no holder runs at once; with a holder it
  does not run until the holder runs what it was handed; after `holdLeaving(null)` it runs at
  once again.
- `tests/e2e/database-form.test.ts` (new; the server, opening seed and materials as
  tests/e2e/crafting-editor.test.ts:27-38 and 80-86 do, signed in with two-step as there), at
  1440x900 unless said:
  - Crafting, Professions, New profession: OK, Cancel and Apply show and Apply is on; no Delete.
    Name "Tailoring", Apply: the status reads "Saved. Publish to put it in the game.", the region
    is now `Profession <id>`, Apply is greyed and "Delete profession" shows.
  - Rename it "Tailoring II": Apply is on. Cancel: the "Discard changes?" dialog says "Your
    changes to Tailoring are not applied yet."; Keep editing: the form still says "Tailoring
    II". Click another profession in the list (make one through the API first): the dialog
    again; Discard changes: the other profession's form is open, and the first one's name in
    the Text table is still "Tailoring".
  - Open Tailoring, rename it "Weaving", OK: the form closes, the list's status reads "Saved
    Weaving. Publish to put it in the game." and the list row reads "Weaving".
  - Open Weaving, set Top level to 7, click New profession, Apply changes in the dialog: the New
    profession form is open and the stored row's `max_level` is 7.
  - Conflict: open Weaving, set Top level 8, PUT the row through the API with `max_level` 5 at
    its revision, Apply: the alert reads "Someone else saved this profession since you opened
    it."; Load theirs: Top level reads 5 and Apply is greyed. Set 9, PUT 6 through the API,
    Apply, Keep mine: the stored `max_level` is 9.
  - Delete: PUT a recipe that names Weaving as its profession through the API. Delete
    profession: the dialog `Delete profession Weaving?` says "1 row still names it" and lists
    `crafting.recipe <id>`; Keep it: still there. Delete profession, Delete: the form closes, the
    list's status reads "Deleted Weaving. Publish to take it out of the game." and the API
    answers the row as gone.
  - Leaving the page: rename the open profession, then `page.close({ runBeforeUnload: true })`
    raises a `beforeunload` dialog (dismiss it); after Apply, closing raises none.
  - Opening leaves no changes: for each of the seven kinds (recipe, profession, node, table,
    scroll, slot table, support item; make one of each through the API that the seed lacks),
    open one: Apply is greyed.
  - Every size: at 320x568, 390x844, 768x1024, 1024x768 and 1440x900, open a profession and
    change its Top level: OK, Cancel, Apply and "Delete profession", each scrolled into view, is
    wholly inside the viewport and inside the form, and no two overlap; Apply, and the status
    overlaps no button; change it again and Cancel: the dialog and its three buttons are wholly
    inside the viewport and no two buttons overlap. Copy `inside` and `overlap` from
    tests/e2e/editor-layout.test.ts:86-90. No page errors.
- `tests/e2e/crafting-editor.test.ts`: "Create profession", "Create recipe", "Create node",
  "Create table" and "Save recipe" become Apply; after the recipe's conflict (line 164-168),
  Load theirs before the group change and check the gold box reads 99; "Delete table" (line 263) is followed by Delete in its dialog. Nothing else changes.
- `tests/e2e/enhancement-editor.test.ts`: "Create slot table", "Create support item" and "Save
  support item" become Apply; the Close at line 141, after the test typed into the scroll's
  fields, becomes Cancel then Discard changes, and the stored scroll is unchanged; the Close at
  line 207 (only the preview was touched) becomes Cancel with no dialog.

Run `pnpm vitest run packages/editor/test/record-form.test.ts`, then `pnpm vitest run
tests/e2e/database-form.test.ts tests/e2e/crafting-editor.test.ts
tests/e2e/enhancement-editor.test.ts` (vitest files that drive Playwright; there is no
Playwright runner here).

## Done

`git fetch origin && git merge origin/claude/new-session-wqq51f` first (fix any conflict in your
own files); `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the tests above; the README
section; push to `worker/p5a` with your report in the last commit's message body.

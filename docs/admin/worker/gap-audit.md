# Gap audits: what exists, what does nothing, what is missing

A gap audit (gap1 to gap4) builds nothing. It reads one area of the engine and writes a report,
so the admin can turn what it finds into blocks. The owner asked for it (13 November): "Would it be
wise to also have the builder go through and test anything for gaps in the editor? Like how we had
skill levels but they didnt do anything? Not necessarily test that they are working, but what
actually exists and what should exist."

The model to find: skill levels could be set in the editor for a while, but nothing in the game read
them (E19, commit ff7a83d, released in server-2026.11.09). Find every case like it in your area.

## Method

For each module of your area:

1. List what a game maker can set: every content type's fields (its zod schema in
   `modules/<m>/src/content.ts` or similar), every setting (`settings.ts`), and every control the
   editor shows for them (`packages/editor/src/...`; the Database list in
   `packages/editor/src/App.tsx`, generated forms and hand-written tabs).
2. For each field and setting, find where the server or the client reads it (search the code, not
   the docs). Classify it:
   - **Does nothing**: stored and editable, but nothing reads it, or what reads it has no effect in
     play. The worst kind: say exactly what a game maker would expect to happen.
   - **Partly works**: read in one place but not another the game maker would expect (for example the
     server uses it but the client never shows it, or monsters use it but players do not).
   - **No editor control**: the engine supports it, but the editor has no way to set it (only rows
     written by hand or code), or the control is hidden where nobody would find it.
   - **Works** (do not list these one by one; give the count).
3. **Should exist**: what a game maker would reasonably expect this area to have in an MMORPG maker
   (the owner's words in docs/PLAN.md and docs/owner-answers.md, the reference games named in the
   plan such as MapleStory and TWOM, Punkland and RPG Maker as editors), that is neither built nor a
   row in docs/PLAN.md. Name the PLAN row when one already covers it, and list only the uncovered
   ones as new.

Read docs/admin/check-2026-11-11.md and docs/admin/issues.md first and do not repeat what they
already list (say "known" and its line).

## The report

Write `docs/admin/audit/<your id>.md`:

- a short summary: counts per kind and the five that matter most to a game maker;
- one section per kind, each finding as a list item: **what** (the field or setting, as the editor
  names it), **where** (`path:line` of its definition and of the editor control), **evidence** (what
  you searched and found, or did not), **what a maker expects**, and **size** (small, medium or
  large to fix);
- the "Should exist" section, each with the PLAN row that covers it or "new".

Only facts you checked in the code; say "not sure" where you are not. No engine code changes, no
docs/PLAN.md changes. Commit the report and run `pnpm exec prettier --check` on it before you finish.
Plain short English. No model names.

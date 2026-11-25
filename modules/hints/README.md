# hints

First-time hints (B9.0): short texts a new player sees once each, the first time they are
needed, such as which key attacks or opens the bag. Gameplay layer; requires `core-world`
(Review D42), only to check that a map hint names a map. It hears standard events alone,
so no module depends on it, and with it disabled nothing shows.

## Content

| Type         | Table        | Rows                                                                 |
| ------------ | ------------ | -------------------------------------------------------------------- |
| `hints.hint` | `hints_defs` | A string key of the text, what shows it, a map or a level, the order |

`shows_on` is what shows a hint:

| `shows_on` | When                                                                              |
| ---------- | --------------------------------------------------------------------------------- |
| `enter`    | The character enters the world                                                    |
| `map`      | The character is on the hint's `map` (entering the world there, a portal, a warp) |
| `level`    | The character levels up: to its `level`, or any level-up when `level` is unset    |
| `pickup`   | The character picks something up from the ground (`item.obtained`, `pickup`)      |
| `equip`    | The character wears something (`item.equipped`)                                   |

Hints of one trigger come in `sort_order`, then by id; entering the world sends its own
hints, then those of the map the character stands on. Publish refuses a map hint with no
map, or one naming a map the game has not got, and warns about a `map` or a `level` on a
hint whose trigger does not use it.

## Once each

`hints_seen` holds one row per hint a character was shown. A hint is marked as it is sent,
and only the rows written by that insert are sent, so two triggers at once (entering the
world on a map) show it once. A hint is marked only while the character's client is
connected: one whose trigger happens offline (a starting item worn at creation) waits for
a time the player sees it. The `enabled` setting off shows nothing and marks nothing, so
every hint waits until it is on again. A purged character's rows go
(`character.purged`). The GM command `hints.reset { id }` (`characters.edit`) forgets what
a character has seen, so every hint shows again.

## Clients

`hints.show` (server to client) carries the hints to show, each `{ id, text }`, with the
text as a string key. client-web shows them one at a time at the top of the screen, under
the target panel, with a **Got it** button; each goes by itself after 14 seconds
(`ui/HintBox.tsx`, `game/hints.ts`). Strings: `hints.ui.title` (Tip) and `hints.ui.ok`.

## Tests

`modules/hints/test/hints.test.ts`: the enter and map hints once and in order; the level
hints; a trigger while offline uses nothing up; a pickup counts only from the ground; two
triggers at once show a hint once; switched off nothing shows; the GM reset; publish checks.
The demo's hints play in `tests/e2e/demo.test.ts`.

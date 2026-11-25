# Worker block land1: the game is always drawn landscape

Branch `worker/land1`. You may change only the files listed for `land1` in
docs/admin/worker-blocks.json (the guard refuses anything else):

- `packages/client-web/index.html`, `packages/client-web/src/main.tsx`,
  `packages/client-web/src/ui/turn.ts` (new), `packages/client-web/src/ui/App.tsx`,
  `modules/core-world/src/messages.ts`;
- `packages/client-web/src/ui/layout.ts`, `packages/client-web/src/ui/touch-layout.ts`,
  `packages/client-web/src/ui/TouchControls.tsx`, `packages/client-web/src/ui/window-drag.ts`,
  `packages/client-web/src/ui/window-arrange.ts`, `packages/client-web/src/ui/windows.ts`,
  `packages/client-web/src/ui/HoldTips.tsx`, `packages/client-web/src/ui/PlayerMenu.tsx`,
  `packages/client-web/src/ui/ChatBox.tsx`, `packages/client-web/src/ui/SkillsWindow.tsx`,
  `packages/client-web/src/ui/GameScreens.tsx`, `packages/client-web/src/ui/InstallOffer.tsx`,
  `packages/client-web/src/ui/focus.ts`;
- `packages/client-web/src/game/targeting.ts`, `packages/client-web/src/game/players.ts`,
  `packages/client-web/src/game/world.ts`;
- `packages/client-web/README.md`, `packages/client-web/test/turn.test.ts` (new);
- `tests/e2e/landscape.test.ts` (new), `tests/e2e/hud-layout-sweep.test.ts`,
  `tests/e2e/touch.test.ts`, `tests/e2e/rejoin.test.ts`.

## The problem (docs/PLAN.md, "Now", line 9: "The game is always landscape")

The owner, 12 November: "The game shouldn't even display vertical- it should just always be
horizontal. Remove the notice about turning and just make it display that way."

Checked in the code on 12 November:

- The notice is `TurnPhone` (packages/client-web/src/ui/App.tsx:50-87, `#turn-phone`, the string
  `core-world.turn-phone` in modules/core-world/src/messages.ts:29), shown in mode `game` (:188)
  when `phoneUpright()` (:37-48): a touch device, `(orientation: portrait)`, and a screen whose
  short side is under 600, so a tablet held upright is drawn upright today. The game runs on
  underneath it.
- The page is two siblings in `<body>`: the canvas `#stage` and the overlay `#ui`, both
  `position: fixed; inset: 0` (packages/client-web/index.html:25-57, 78-79). The world's own
  overlays (names, bubbles, damage numbers, the quest arrow, the flash) are put just before `#ui`
  (`ui.before(...)`: game/overhead.ts:145, chat.ts:167, numbers.ts:132, quests.ts:108,
  fight.ts:257). `#ui` reads the notch through `--safe-*` made from `env(safe-area-inset-*)`
  (index.html:51-54), and the HUD's layout reads those back as numbers (ui/layout.ts:67-110)
  before placing each element with the pure table in packages/shared/src/ui/layout.ts, which
  needs no change.
- The installed app already asks for landscape in its manifest: `orientation: 'landscape'` for
  the game (modules/editor/src/web-app.ts:134, tested at modules/editor/test/web-app.test.ts:51).
  The Screen Orientation lock is asked only when the player turns on full screen
  (ui/Settings.tsx:474-482). An iPhone honours neither, so only drawing the game turned helps
  there.
- Every place that reads a pointer or the screen's size, with what each needs when the game is
  turned:
  - **positions and directions** (they must be read in the turned picture):
    TouchControls.tsx:145-148 (the D-pad) and :275-278 (the stick), window-drag.ts:38-49,
    targeting.ts:266-309 (a tap or a long press on the canvas, and the spot handed to the menus),
    ChatBox.tsx:305-306 (two boxes compared side by side), HoldTips.tsx:16 and :101-103,
    PlayerMenu.tsx:79-82, focus.ts:32 and :60 (a controller's moves between buttons),
    window-arrange.ts:72-110 and :147;
  - **the screen's size** (it must be the turned picture's): main.tsx:321 (the renderer),
    layout.ts:67-73, world.ts:1993-2032 (names, bubbles, numbers), players.ts:103,
    windows.ts:14-18 (which orientation's window spots), SkillsWindow.tsx:284, the CSS units and
    media query in GameScreens.tsx:130 and :140 and SkillsWindow.tsx:97 and :298, and the
    `(max-height: 500px)` query in InstallOffer.tsx:39-49;
  - **the keyboard**: ChatBox.tsx:428-440 lifts the chat by what the keyboard covers at the
    page's bottom;
  - **unchanged** (distances do not turn, and the browser's own hit test already sees the turned
    page): the slide checks at InventoryWindows.tsx:280-286, HoldTips.tsx:61-65,
    TouchControls.tsx:423-436 and targeting.ts:190-227, the pinch (game/touch.ts:269-276),
    `document.elementsFromPoint(e.clientX, e.clientY)` (InventoryWindows.tsx:301), and the mouse
    tooltips (InventoryWindows.tsx:271, ItemInfo.tsx:59), which never show on a touch device.

## What to build

### 1. When the game is turned (turn.ts)

A pure decision, `shouldTurn({ touch, width, height, mode })`: turned when the device's main
pointer is a finger (`isTouchDevice()`, platform/browser.ts:53), the page is taller than it is
wide, and the client is in mode `game` (the login and character screens included). Phones and
tablets alike ("always horizontal"). Never on a computer, whatever its window, and never in the
demo scenes (`?demo=`, mode `demo`, which other tests open upright). The website and the editor
are other pages with none of this code, so they are never turned; the e2e checks the editor.

### 2. Turning the picture (index.html, turn.ts, main.tsx)

- Wrap `#stage` and `#ui` in one root, `<div id="game">`, `position: fixed`. Everything that
  goes before `#ui` lands inside it with no change.
- Turned, `<html data-turned>` is set and the root is sized to the screen's long side by its short
  side and turned a quarter clockwise: `width: innerHeight px; height: innerWidth px;
transform-origin: 0 0; transform: translateX(innerWidth px) rotate(90deg)`. Clockwise, so a phone
  turned with its top to the left, as most games are held, shows the game upright. The transform
  makes the root the box that every `position: fixed` inside it fills. turn.ts writes these
  numbers from `innerWidth` and `innerHeight` on every `resize` and `orientationchange`, and
  mapping uses the same numbers. Its listener is added when main.tsx imports it, before anything
  else measures.
- The notch follows the turn. index.html gives `:root` the four device insets,
  `--inset-top: env(safe-area-inset-top, 0px)` and so on, and `#ui` makes `--safe-*` from
  them. Turned, they are mapped to the sides they now lie on: `--safe-left` from `--inset-top`,
  `--safe-top` from `--inset-right`, `--safe-right` from `--inset-bottom`, and `--safe-bottom`
  from `--inset-left`.
  Tests set `--inset-*` on the root to stand in for a phone's notch.
- The size-based CSS reads the game's size, not the page's: make `#game` a size container
  (`container-type: size`), then `cqh` for `vh` and `dvh` (GameScreens.tsx:130, SkillsWindow.tsx:97
  and :298) and `@container` for the `@media (max-height: 560px)` at GameScreens.tsx:140.
  InstallOffer's query (:39-49) reads `gameSize()`. The picture unturned must stay exactly as it
  is today (the existing e2e tests prove it).

### 3. Reading positions in the turned picture (turn.ts, then each place)

turn.ts gives, all as identity when not turned:

- `gameSize()`: `{ w, h }` of the picture (`innerHeight`, `innerWidth` when turned);
- `toGame(x, y)`: a page point in the picture (`{ x: y, y: innerWidth - x }` when turned), and
  `toPage(gx, gy)`, its inverse (`{ x: innerWidth - gy, y: gx }`);
- `toGameDelta(dx, dy)`: a movement (`{ x: dy, y: -dx }` when turned);
- `gameRect(el)`: an element's box in the picture, from its `getBoundingClientRect()` (left from
  `top`, top from `innerWidth - right`, width from `height`, height from `width` when turned).

Use them at every place in the first two lists above, and nowhere else. The stick's and the
D-pad's middle and radius do not change with a turn; only the finger's direction does. A turned
phone with the keyboard up has the keyboard along the picture's right side, not its bottom: no
keyboard lift while turned (the pure `keyboardLift`, layout.ts:461, stays as it is).

**Scrolling inside a window.** A phone window's body scrolls natively (`PHONE_BODY`,
touch-layout.ts:56-61, `touch-action: pan-y`). Find out with the e2e whether the browser scrolls a
turned body when a finger slides along the picture's up and down. If it does not, phone window
bodies scroll by one small shared pointer handler in touch-layout.ts that moves `scrollTop` by
`toGameDelta`, and touch-action follows the turn.

### 4. The notice goes (App.tsx, core-world messages.ts)

Remove `TurnPhone`, `phoneUpright` and the `core-world.turn-phone` string.

### 5. The installed app asks for landscape (turn.ts)

The manifest already says `landscape` (above): leave it. At start, when the page runs as the
installed app (`matchMedia('(display-mode: fullscreen)')` or `standalone`), call
`screen.orientation.lock?.('landscape')` once and ignore any refusal. Never in a browser tab,
where it only throws. The full-screen lock in Settings.tsx stays.

### 6. For tests, and the README

`mmorpgDebug.turn` (main.tsx:429): `{ turned(), toGame, toPage, gameRect }`. In the README,
replace "Phones held upright ask the player to turn them" (README.md:125-127) with how the
turned picture works and which side the notch maps to.

## Not in this block

Turning the editor or the website; a setting to allow a portrait game (the owner wants none); a
portrait HUD layout; the Android app (B11.1 locks it itself); the drop and throw-away of drop1
(another worker may have InventoryWindows.tsx open; this block does not touch it).

## Tests (each seen failing before the change)

- `packages/client-web/test/turn.test.ts`: `shouldTurn` (a phone and a tablet upright turned;
  sideways, a computer's narrow window and a demo not); `toGame` and `toPage` round trip at
  390 × 844 (picture (0, 0) is page (390, 0); picture (844, 390) is page (0, 844)); `toGameDelta`
  (a thumb moved down the upright page pushes right in the picture); `gameRect` of a known box;
  the inset mapping (page top 47 and bottom 34 become picture left 47 and right 34); the lock is
  asked when installed, its refusal ignored, and never in a tab.
- `tests/e2e/landscape.test.ts` (new; copy the setup and the `Fingers`, `middle`, `selfAt` and
  `drawnAt` helpers of tests/e2e/touch.test.ts:178-330, with `isMobile` and `hasTouch`). Upright
  390 × 844 and 430 × 932 with the notch (`--inset-top` 47, `--inset-bottom` 34), upright 360 × 740,
  sideways 844 × 390 with the notch (`--inset-left` 47, `--inset-right` 34) and an upright tablet
  820 × 1180. At each:
  - no `#turn-phone`, on the login screen and in the world; turned exactly when upright; the canvas
    fills the screen (its drawing size is the picture's);
  - each HUD control (`[data-slot]`, the Menu button, Pick, Action): the middle of its
    `gameRect`, through `toPage`, is where `document.elementFromPoint` finds that control, and it
    stays clear of the mapped notch;
  - a short trip: the stick pushed towards the picture's right walks the player right (`selfAt`
    x grows) and towards its top walks up; the Action button, tapped, attacks a training dummy
    beside the player; a tap where a monster is drawn (`drawnAt`, through `toPage`) targets it;
  - the bag opens with its button, a tap on a slot shows the item card and its Close works; a
    window with a long list (Skills or Settings) opens, a finger slide along the picture's up and
    down scrolls its body, and its close button closes it;
  - typing on the login screen (tap the field, type) works upright;
  - the editor's page at 390 × 844 by touch (`startApp('editor')`, tests/support/browser.ts:19) is
    not turned.
- `tests/e2e/hud-layout-sweep.test.ts`: the touch sweeps (:627, :669, :738) also run every phone
  and tablet of `PHONES` and `TABLETS` (:541-557) held upright, with their notch set on the
  device's sides through `--inset-*`. Each box is mapped into the picture (`gameRect`) before the
  overlap and off-screen checks (the boxes are read at :336-345 and :464-473), so no two elements
  meet and none leaves the picture at any interface and controls size.
- `tests/e2e/touch.test.ts:789-801` and `tests/e2e/rejoin.test.ts:666-683` test the notice today:
  each now checks that the phone held upright is turned with no notice and that the Action button
  is under its own turned spot, and that a computer's narrow window is not turned.

Run `pnpm vitest run packages/client-web/test tests/e2e/landscape.test.ts
tests/e2e/hud-layout-sweep.test.ts tests/e2e/touch.test.ts tests/e2e/phone-hud.test.ts
tests/e2e/rejoin.test.ts tests/e2e/frame-rate.test.ts tests/e2e/hud.test.ts`: the unturned game
on a computer and on a phone held sideways must look exactly as before.

## Done

`git fetch origin && git merge origin/claude/new-session-wqq51f` first (fix any conflict in your
own files); `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the tests above; the README;
screenshots of the upright 390 × 844 world, bag and a window with the notch, saved by the e2e;
push to `worker/land1` with your report in the last commit's message body, saying whether
scrolling needed its own handler.

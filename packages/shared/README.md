# @mmorpg/shared

Code that the server, the game and the editor all use: the binary codecs, the map grid, the
sprite definitions, the art manifests and the HUD layout table.

## The HUD layout table (`src/ui/layout.ts`, B5.9d)

One table says where every HUD element sits, per profile (`pc`, `phone`). The game draws
from it and the layout editor (B4.11) edits it; both call the same `place()`, so a preview
cannot drift from the game.

```ts
interface LayoutElement {
  id: string; // stable: the page's data-slot and the key of an override
  anchor: 'tl' | 't' | 'tr' | 'l' | 'c' | 'r' | 'bl' | 'b' | 'br';
  dx: number; // interface pixels from the anchor, towards the inside of the safe area
  dy: number;
  w: number | 'fill'; // the box at scale 1; 'fill' is the safe area's width
  h: number;
  scale: number; // 1 = the size above
  opacity: number; // 0 to 1
  visible: boolean;
  group?: string; // members of a group move together
}
interface Layout {
  profile: 'pc' | 'phone';
  ref?: { w: number; h: number }; // the safe area it was drawn for (see "fit")
  elements: LayoutElement[];
  groups: Record<string, { dx: number; dy: number }>; // a group's own move (screen directions)
}
```

- **Units.** Interface pixels: the overlay's own pixels, before the player's interface size
  (`--ui-scale`) zooms them. The screen is the overlay's size in the same pixels.
- **`dx`, `dy`.** From `l`/`tl`/`bl` a box moves right with `dx`; from `r`/`tr`/`br` it moves
  left. From `t` it moves down, from `b` up. On the middle of an axis positive is right or
  down. An editor shows these as "distance from the corner", so a drop is the same number.
- **`place(layout, id, screen, safe, overrides?)`** returns `{ x, y, w, h, scale, opacity,
visible }` in interface pixels from the screen's top left, or `null` for an id the table
  does not have. The box is always clamped inside the safe area (`safe` is the notch and
  rounded-corner insets, with the game's 12 px minimum already in it), so a bad entry or a
  bad override cannot leave the screen. A box bigger than the room sticks to the top left.
- **Fit.** `ref` is the safe area the table was drawn for. On a smaller safe area every size
  and distance shrinks by the same share (never below the share that fits), so a layout
  drawn for a roomy phone fits a small one without two elements meeting. `Placed.scale` is
  scale times fit: draw the element's own contents at that scale.
- **Groups.** Members of a group (`actions`: the Action button, the skill arc, Pick, the
  potions and the page switch; `top-left`: Menu and the level/HP/MP row) move together. A
  move is `layout.groups[name]` plus the override named after the group (`dx`, `dy`, screen
  directions), and it is clamped so every member stays on the screen.
- **Overrides.** `Record<id, Partial<{anchor, dx, dy, scale, opacity, visible}>>`: a player's
  own changes. The game reads them from the client's `useUi` store (`layoutOverrides`,
  empty until B4.11 fills it). An override for an unknown id is ignored, and a bad number
  or anchor in one is ignored.
- **Elements.** Phone: `menu`, `stats` (level, HP, MP), `shop`, `party`, `quest-tracker`,
  `boss`, `target`, `clear`, `hint`, `gold`, `chat-button`, `dungeon`, `dpad`, `exp`, `chat`
  (the last lines), `world` (notices and the portal and talk buttons), `chat-open` (the
  expanded chat), `action`, `arc-0` to `arc-4`, `pick`, `potion-0`, `potion-1`, `page`.
  Computer: `menu-bar`, `chat`, `world`, `target`, `boss`, `hint`, `quest-tracker`,
  `dungeon` (today's places; the bottom bar is full width and not placed).
- **Builders.** `phoneLayout({ chatLines })`, `pcLayout()`, `layoutOf(profile)`.
  The chat's height and the world bar's distance above it follow `chatLines` when the table
  is built, so nothing reads another element's size at run time.

The editor should store a layout as rows of `LayoutElement` plus `groups`, call `placeAll()`
for its preview, and refuse a drop that `overlaps()` a protected element (D-pad, Action and
the skill arc).

## Installing and updating the apps (`src/ui/pwa.ts`, `src/ui/splash.ts`, B9.3, B3.10c)

Plain logic over a small view of the browser (`PwaEnv`), so tests pass a fake one. The install
offer (`createInstallStore`, `installOffer`) and the service worker's registration are here.

- `registerServiceWorker(env, { url, scope, build, buildUrl, inPlay, onUpdating })` registers
  the worker and returns a handle. **A first install is not an update**: a worker counts as an
  update only when the registration already had an active worker of its own scope (a worker of
  another scope controlling the page does not make it one).
- `handle.settled` is the check behind the loading screen, run once at the start and never
  rejecting: the server's `build.json` is read fresh (3 s bound), a newer worker is looked for
  once (`registration.update`) and waited for (5 s bound), and the worker takes over with no
  prompt. When the server's build is newer than the page's own the page reloads once, the mark
  being one sessionStorage key per build and scope (no storage: no automatic reload). It
  resolves `'display'` (show the app) or `'reloading'`.
- After the start a page learns of a newer version from the worker's `updatefound`,
  `checkBuild()` (the game calls it when its connection comes back; the page calls it when it
  becomes visible, at most once a minute) or `markNewer()` (the server's `minClientBuild`).
  A page whose `inPlay()` is false applies it by itself (`apply()`, through the loading
  screen); one in play has `updateReady()` true, for the banner, and applies once
  `playChanged()` finds it no longer in play. The start check never asks `inPlay()`, so each
  app chooses its own rule for an open page: the game is in play in the world only; the editor
  is in play from the moment its first view shows (`packages/editor/src/pwa/updates.ts`), so it
  never reloads by itself once open and the bar asks (a form may hold a draft no mark tells
  of), while the start check behind its loading screen still takes a newer build silently.
- `retireRootWorker(env, appRoot)` unregisters a registration whose scope is `/`, only when
  the app's root is `/play/` (the website at the front moved the game there; the workers registered for `/` and the old `/client/` are retired).
- `splashControl(document)` sets the loading screen's status, name and bar and fades it away;
  `revealWhenReady({ splash, settled, first, giveUp })` takes it away when the check is over
  and the app's first screen is ready, and at the latest after `SPLASH_BOUND_MS` (12 s).
- A new worker that finishes installing after the start check's bound is taken with no prompt
  and no reload when the server's build is not newer than the page's; an automatic reload never
  happens under a player who has gone into play since it began (the bar waits); the loading
  screen's bound gives up only a start check still running; the page that comes back from an
  update reload says Updating (a sessionStorage flag, once). When the build number cannot be read,
  or the page already reloaded for that build, a late worker only takes over (no reload, no
  banner). A reload the leave prompt refused (the maker chose Stay) is noticed after 8 s and the
  update waits for the next moment the page is not in play. A first install does not call
  `registration.update()`. The page's own CSS give-up of the loading screen stops once the
  script has its own bound (`splash.keep()`).
- Tests: `test/pwa.test.ts`, `test/pwa-start.test.ts`, `test/splash.test.ts`.

# client-web

The game in a browser (design 2.8): the platform layers for `client-core` (storage,
clock, keyboard, sound), the Three.js stage that draws `render-core`'s map, objects and
paper-doll characters with the map's atmosphere, and the React overlay (the HUD, the game
screens, the settings window). `pnpm dev` serves it at `http://localhost:5173` against the
game server; the demos below need no server.

## Layout

| Path                       | What it does                                                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `src/main.tsx`             | Loads the art, builds the map and the stage, runs the game or a demo                                                       |
| `src/render/stage.ts`      | `Stage`: the WebGL renderer, the frame loop, the atmosphere and screen effects                                             |
| `src/render/pacing.ts`     | `FramePacer`: which screen refreshes draw, for the chosen frame rate                                                       |
| `src/render/probe.ts`      | `FrameProbe`: recent frames, for the overlay and the tests                                                                 |
| `src/settings.ts`          | The player's settings this device remembers                                                                                |
| `src/controls.ts`          | The client's key actions, key names, the keys the browser keeps, typing or playing                                         |
| `src/store.ts`             | The UI store (zustand): status, frame numbers, settings; `keyBindings`                                                     |
| `src/ui/*`                 | `App` (the HUD), `FrameOverlay`, `Settings`, `GameScreens` (log in, characters, HUD)                                       |
| `src/ui/GameWindow.tsx`    | The frame every in-game window shares: title bar, close, drag, front, place kept per window, Escape                        |
| `src/ui/window-arrange.ts` | Where windows open: a free place beside the others and clear of the HUD, else one at a time; the HUD under a window hidden |
| `src/ui/window-place.ts`   | The free-place geometry the arranger uses (pure, unit-tested)                                                              |
| `src/ui/MenuBar.tsx`       | The menu bar (a button and key for each window); one Menu button with a grid on a phone                                    |
| `src/ui/theme.ts`          | The windows' colours and fonts as CSS variables (`--ui-*`), set by the game's theme (B4.10)                                |
| `src/game/theme.ts`        | The game's theme from the server, the player's light or dark, applied to `#ui`; the fonts                                  |
| `src/game/*`               | `LiveWorld`: the world from the server, moved and drawn every frame; `DeviceContent`                                       |
| `src/platform/*`           | `BrowserStorage`, `browserClock`, `KeyboardInput`, `HowlerAudio`, `IndexedDbStore`                                         |
| `public/fonts/*`           | The title font, with its licence and credit                                                                                |
| `src/demo/*`               | The demo maps and the demo crowd                                                                                           |

## Character select (B3.1b)

Before a character plays or is deleted, the screen asks for the account's second password
once per session (accounts), or asks the player to set one where the game requires it.
`/api/accounts/me` says where the account stands; a ticket refused with
`second_password_required` asks again. Deleting then asks for the character's name. "I
forgot it" mails a link; its page (`/account/second-password?token=`) asks for the new
second password twice and sends it with the token, then shows the list, which asks for
the new one. Where it is optional, "Set a second password" offers one. Another
character starting to play from the same browser sends this one back to the list with the
server's reason.

## Sign-in and the account (B3.1c)

A new player plays at once; the character list says what waits for the confirmed email
(trading, mail, the auction house, the cash shop, password resets). The login screen shows
a plain text button per sign-in provider the game turned on ("Continue with Google"; no
logos: no art drawn in code). The provider sends the browser back to `/account/sign-in`,
which the page reads and cleans at once: a first sign-in answers the sign-up questions
(birth date, country, the terms and privacy policy, and an email when the provider gave
none it vouches for), and is told plainly when going on takes over an account that never
confirmed that email; an account with an authenticator app types its code; a refused or
cancelled sign-in comes back to the login with the reason. The account's settings are in the
settings window's **Account** tab (B2.19c; the character list's **Account** button opens it
there): the email (with a fresh confirmation link), the password set or changed by email, and
the sign-ins linked or removed, listing ones the game turned off since (they can go; the last
way in that works cannot). Linking from the world leaves it first, as Switch character does;
coming back from the provider opens the tab again. An account with no password deletes by signing in
again with a linked provider (after its authenticator code), or by a mailed link.
**Forgot your password?** on the login mails a link to a confirmed email; its
`/account/reset` page sets the new password and says what the reset removed because it was
set up before the email was confirmed.

## Account pages (B3.2b)

The page takes its title from the game's name in the server's settings
(`GET /api/accounts/sign-up`), as the legal pages and mails do (owner, game-name).
Sign-up asks a birth date and a country and links the terms and the privacy policy.
"Delete account" on the character list asks for the second password first, as deleting a
character does, then the password; signing in during the recovery window offers to keep
the account. `/account/delete` is the web page Google Play links to.

## Loading, updates and rejoining (B3.10b)

- **Title.** Login and character select show a real map of the game (core-world's title
  map, `GET /api/core-world/screens`) with every effect it has, the camera drifting over
  it, and the game's name in the title font, Pixelify Sans (credited in
  `public/fonts/pixelify-sans/CREDITS.md`; owner, title-loading-logo: "font logo for now").
  An uploaded logo (core-world's `titleLogo`) replaces the name with no rebuild. Without
  the route (core-world off, an old server) the starter field stays behind the menus.
- **Loading screens.** Entering the world, a map change and a rejoin onto another map show
  a card over the live scene: "Loading" and the region (the map's name, known from the
  portal before the map arrives), a progress bar (steps: connecting, entering, the map's
  data, its tileset and each object set, the characters; a download moves the bar by its
  bytes; it never moves back and ends full) and a tip (the map's own tips, else the general
  ones). A load from the device is over before the card fades in. While the art loads at
  start, the page says how far along. The title map does not hold up the menus: they show
  over the starter field until it is in.
- **Kept on the device.** A map's data is kept in IndexedDB by the hash `sessions.entered`
  and `sessions.map` name, and its tileset and object set images by the hash in their URL
  (`DeviceContent` over client-core's `ContentCache`). A second visit asks the server for
  nothing; only the map being entered is ever downloaded. The store keeps 128 MB and drops
  what was used longest ago. Where IndexedDB is missing or blocked, everything loads from
  the network as before.
- **Refresh prompt.** `vite build` numbers each bundle (`build-number.ts`: `CLIENT_BUILD`
  when a deploy sets it, else the minutes since 2026 began, so each build is higher; the dev
  server is 1) and writes the number to `build.json` beside it. Set the server's
  `minClientBuild` (the settings screen) to a build's number and older builds are refused
  with an update screen and a Refresh button; raising it while people play does what a new
  build does (below, "Updates by themselves"): a page not in the world loads the new
  version by itself, one in the world shows a banner and play goes on until they refresh,
  or until the link drops (coming back is refused).
  New content applies by itself: strings and tips at once, maps at the next map change.
  Content published while the client had no connection (in the menus, during a drop) is
  fetched when it connects: the strings route says which version it is for.
- **Rejoining.** A connection that drops (the server's end goes, nothing heard for 8
  seconds, the network goes offline, or on a phone the page goes to the background, which
  counts as a disconnect) keeps the scene on screen with "Connection lost. Coming back…";
  the character stands still. The client gets a new ticket with the same login cookie
  (password or provider sign-in alike, no new login and no second password), connects and
  sends the resume token, with client-core's `Rejoin` (one try at a time, backoff with
  jitter, paused while offline or in the background). The new token is kept as soon as the
  server answers. A link that closes while its map still loads is noticed once the map is
  in, and the client comes back again. Back in, the camera snaps to the
  server's position and the old movement client draws until the new one has its first
  snapshot. Past the server's window (`resumeMs`, 30 seconds from the drop) the player goes
  to character select with the reason; with the login gone, to the login screen. The
  token is also kept in sessionStorage, so a tab the phone reloads in the background comes
  back in place without the select screen.
- **Strings.** What the client itself says (the loading card, the update prompt, the phone
  prompt, the rejoin banner, the settings window) are string keys the server registers
  (core, core-world, sessions); the client has their English for before the table loads.
  The table loads in the player's language (see the settings window below).
- **Phones held upright** ask the player to turn them (owner, phone-orientation); a tablet
  or a narrow window on a computer does not. The Android app locks sideways itself (B11.1);
  pinch to zoom is the touch controls' (B5.9c, below).

## Test server and test plays (B4.8b)

- **A test server** (`SERVER_ROLE=test`, from `/healthz`) shows a "Test server" pill at the
  top of every game screen, so its players never take it for the live game. The live
  game shows nothing.
- **Play from here.** The editor opens the game with `#test-play=<id>.<code>`. The page
  takes the link out of the address, and once signed in (the same login as the editor)
  joins the test play (sessions' `POST /api/sessions/test-plays/:id/join`) and plays its
  test character, the second password asked first as for any character. A banner says it
  is a test play of unpublished changes while it lasts. When it ends (`test_play_ended`)
  the page goes back to the character list and says so.

## Character art: the index and the parts files (B2.16b)

The LPC library holds every item of the Universal LPC generator (about 18,700 parts, 140 MB
on disk), so the client never loads it whole. `assets/lpc/manifest.json` is a 40 KB index
(palettes, materials, the body types and the parts files of each). A look is drawn like this:

1. `createLpcLibrary` (render-core) reads the index at start-up.
2. `prepare(look)` fetches the parts file of each layer the look wears for its body type
   (`parts/male/hair_front.json`: the parts of one body type on one layer, packed small), then
   the sheets of those parts only. `ready(look)` is true once both are in. A parts file that
   fails to load is logged once and counts as empty.
3. Libraries over one manifest (one per sprite definition) share what is loaded.

Entering the world with a starting character fetches the index, six or seven small parts
files (about 150 KB), and the sheets of its parts: less than the 383 KB single manifest it
replaces (tests/e2e/lpc-startup.test.ts measures the bytes). Item pictures (the bag, loot on
the ground) read `parts/<body type>/icons.json`, one small file per body type. The demo crowd
and the stand-in looks wear the parts listed in `src/demo/lpc-starter.json` (the 103 items
the library had before), so they need no parts file but their layers' and look the same
however many parts the library holds.

The Sprites tab of the editor loads the parts of a body type when you pick it, and its
**Find a part** search lists them 40 to a page (`src/sprites/PartPicker.tsx` in the editor).

## Demos (no server)

The `?demo` routes run entirely in the browser; they only load the committed art from
`public/assets`. The non-demo page needs the game server.

| Address          | What it shows                                                                   |
| ---------------- | ------------------------------------------------------------------------------- |
| `?demo`          | The M2 field: 100 paper-doll characters and a button that swaps their equipment |
| `?demo=garden`   | The garden shot (B2.17) with every effect, 12 characters and a player           |
| `?demo=town`     | The town square (B2.18): houses, roofs, the cut-away; 8 characters and a player |
| `?demo=interior` | A room with furniture                                                           |

Options, added with `&`: `crowd=n` (that many characters), `effects=all` (the town with
every effect: the town's sun with the garden's fog, depth of field, shafts, glow, lamp
lights and particles), `fight` (everyone attacks every second or so), `atmosphere=off`,
`focus=x,y` (map pixels), `tiltshift=1`. The frame-rate check is
`?demo=town&crowd=100&effects=all&fight`: a town map, 100 characters fighting and every
effect.

### As static files

```sh
pnpm --filter @mmorpg/client-web build              # packages/client-web/dist, served at /
pnpm --filter @mmorpg/client-web build --base ./    # the same, for any folder of a site
```

Copy `packages/client-web/dist` to any web server and open `index.html?demo=town` (or
`<folder>/?demo=town`). It must be served over HTTP or HTTPS: opened as a file the browser
blocks the art and the scripts. `pnpm --filter @mmorpg/client-web preview` serves the build
locally. A static build has no debug handle (`window.mmorpgDebug` is in the dev server
only), so on a phone the overlay is the readout.

## The settings window (B2.19, B2.19b, B2.19c)

The **Settings** button (top right, in the demos and the game) opens one window with six
tabs: Graphics, Sound, Controls, Interface, Gameplay and Account (B2.19c), in two rows of
three so every tab is in sight at any screen and Interface size. Account shows only while
signed in (not on the login screen or in the demos). Each setting is in one tab only. Every change applies at once, with no reload, and is remembered on this device
(`localStorage`, keys under `mmorpg:`), never on the server or the account: a second device
keeps its own. Where the browser blocks storage (some private windows), everything still
works and is forgotten on reload. Anything stored that the client does not understand
reads as the default.

The smallest screens it is made for (B2.19d) are a phone held sideways at 740x360 and a
1280x720 computer, at every Interface and Controls size. When the window is short (under 400
interface pixels of room below its top: every phone at Interface 100 and above) its title and
Close sit in a narrow column beside the tabs instead of above them, so the settings keep at
least half the window (`tests/e2e/settings-small-screens.test.ts`). No smaller screen is
supported (the layout sweep holds none below these).

Effects are never a setting: every effect draws on every device (owner, 30 October); a
device that cannot hold 60 picks 30 instead. No quality preset, and no switch for fog,
light, glow, particles or shadows. Comfort switches only (owner, effect-comfort-settings).

| Tab       | Setting                                                                                                 | Choices                                          | Stored as (`mmorpg:` ...)                                       |
| --------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------- |
| Graphics  | Full screen                                                                                             | off (the browser's state; not on every browser)  | not kept                                                        |
| Graphics  | Frame rate                                                                                              | 30, 60 (default), 120 where offered              | `video.frame_rate`: `30`, `60`, `120`                           |
| Graphics  | Full native resolution                                                                                  | off (default): at most 2 pixels per point        | `video.resolution`: `capped`, `native`                          |
| Graphics  | Frame-rate overlay (its key)                                                                            | on in the demos, off in the game                 | `video.overlay`: `on`, `off`                                    |
| Graphics  | Comfort: blur the distance, less shake, no flashes                                                      | blur on, the others off (default)                | `comfort.depth_blur`, `comfort.shake`, `comfort.flashes`        |
| Graphics  | Save memory                                                                                             | on for phones, off for computers, until chosen   | `audio.low_memory`: `on`, `off`                                 |
| Sound     | All sound, music, effects                                                                               | 0 to 100% (default 100)                          | `audio.volume.<category>`: `0` to `1`                           |
| Sound     | Interface volume: coming soon (no interface sounds yet)                                                 | shown off at 0 and cannot be moved               | `audio.volume.interface` (kept for later)                       |
| Sound     | Silent while in the background                                                                          | on (default)                                     | `audio.background`: `mute`, `play`                              |
| Controls  | Keyboard/Mouse and Controller key bindings                                                              | two keys per action; one action per button       | `controls.keys`: the changed actions (JSON)                     |
| Controls  | Touch controls                                                                                          | Automatic (default), On, Off                     | `ui.touch`: `on`, `off`                                         |
| Controls  | Movement control (touch controls on)                                                                    | D-pad (default) or Joystick                      | `ui.move_control`: `dpad`, `stick`                              |
| Controls  | Controls size (touch controls on)                                                                       | 50 to 200%, in steps of 5                        | `ui.controls_size`: `50` to `200`                               |
| Interface | Interface size                                                                                          | 50 to 150%, in steps of 5                        | `ui.size`: `50` to `150`                                        |
| Interface | Colours, and the theme where players may pick one                                                       | Light, Dark (default), Follow my device          | `ui.color_mode`, `ui.theme`                                     |
| Interface | Language (only with two or more to pick)                                                                | the languages players may pick                   | `ui.language`: `en`, `fr`, `pt-BR`...                           |
| Interface | Chat lines on the screen (touch controls on)                                                            | 0 to 8 (default 5)                               | `ui.chat_lines`                                                 |
| Interface | Reset window positions, Install the app, the editor                                                     | buttons (the editor link for staff only)         | not kept                                                        |
| Gameplay  | Names: mine, other players, monsters; badges                                                            | the game's default (editor) until chosen         | `names.mine`, `names.others`, `names.monsters`, `names.badges`  |
| Gameplay  | Target rings (B5.5)                                                                                     | Standard (default), Shapes, Shapes high contrast | `comfort.target_rings`: `standard`, `patterns`, `high-contrast` |
| Gameplay  | Others may see my gear                                                                                  | on (default; the server keeps it)                | `social.share_gear`                                             |
| Gameplay  | Coming soon: damage numbers, monster HP bars, block trade requests, block party invites, block whispers | shown off and cannot be ticked                   | not kept                                                        |
| Account   | Switch character (in the world), Log out                                                                | buttons                                          | not kept                                                        |
| Account   | Email and its confirmation, password, sign-ins, second password, authenticator app, trusted devices     | the account's state, set on the server           | not kept                                                        |

Not in Settings any more: the Party button switch (there is no such button, B5.9h), Show
quest tracker (it is the switch at the top of the quests window, B2.19c), and the volume
sliders for surroundings and voices (they keep their volume, follow All sound and have no
slider). The Account tab is the account's one place: the character list has no Log out, Set a
second password or account card of its own, only an **Account** button that opens the tab
(its Delete account stays; the terms and the account-being-deleted screens keep their own Log
out, their other answer). **Log out** in the world takes the character out first (the world
connection closes, the other players stop seeing it, the world's scene goes), then signs out
to the login screen (`tests/e2e/log-out.test.ts`). In the Controls tab a phone (the touch
controls in use) shows the touch settings first, above the long key list.

- **Frame rate.** 120 is offered only when the screen refreshes at about 120 Hz or faster,
  measured from the browser's own frame callbacks over the last 120 refreshes, again every
  30, so a phone that changes its refresh rate is followed. A frame that runs past a refresh
  makes the browser skip one, so on a phone too slow for 60 most gaps are two refreshes: the
  refresh is the shortest gap that at least a tenth of them have, not the median. A stored
  120 on a slower screen draws at 60 (the window says so) until the screen allows 120.
- **Resolution.** Pixel art gains nothing above about 2 pixels per point, so by default the
  game draws at most 2 (a phone at 3 draws 2.25 times fewer pixels; the browser scales the
  picture up the rest of the way). Full native resolution draws at the screen's own ratio.
  The screen effects scale with the picture, so they look the same at either. Changing it,
  or moving the window to another screen, resizes the canvas and the effects' targets at
  once.
- **Comfort.** Blur the distance off stops the map's depth of field and tilt-shift
  (render-core's `PostPipeline.setDepthBlur`), whatever each map sets, so a map change does
  not bring it back. Fog, light and every other effect stay. Target rings (B5.5) picks the
  selection oval's style at once: Standard is one ring in the relation's colour; the two
  colour-blind styles give each relation its own shape (an enemy a notched ring, a friend
  a double ring, anyone else a dashed one), the second in colour-blind-safe colours over a
  dark edge. A kept name this build does not know draws the standard ring. Screen shake and
  flashes are not drawn yet, so the window has no switch for them: their values are kept
  already (`comfort.shake`: `reduced`, `full`; `comfort.flashes`: the same) and read from the
  store (`reduceShake`, `reduceFlashes`). B5.9b and B8.5 read them and add their switch to
  the Comfort group when they draw the effect. No switch for overhead or damage
  numbers until they exist (owner, overhead-and-damage-numbers).
- **Sound.** The page has one `HowlerAudio` (the demos too, though they play nothing); the
  store keeps the volumes and main.tsx hands each change to it, so what plays now follows
  the slider: the music, short sounds and loops. A muted category stays silent (design
  2.25): its short sounds stop and never start, and its loops (the wind of a map) stop and
  wait, taking no place among the sounds a fight needs, so moving a slider through 0 and
  back brings them back (or, past the most sounds at once, as soon as one ends). Switching
  save-memory on lets go of the sounds kept loaded at once.
- **Keys** (design 8.1; owner, pc-layout-and-keys: "any key can hold a skill or an item").
  Input is action-based: game code reads actions (`up`, `interact`, `overlay`), never keys,
  and client-core's `KeyBindings` says which key does which action, by `KeyboardEvent.code`
  (a key keeps its place on any layout; the window shows what it types on this keyboard
  where Chrome says). Pick a key's button, then press the new key: it goes to the action
  and leaves any action that had it (the window says which), so a key does one thing.
  Escape cancels; F5, F11, F12 and the system key are refused (the browser acts on them
  first). While the window waits, that key reaches nothing else; a click anywhere else (the
  game picture) or leaving the page stops the wait, and once done the key button lets go of
  the focus, so a key meant for the game is never bound by mistake. An action can be left
  with no key (No key), and Reset all keys puts every one back. Only the changed actions
  are stored, so an action a later block adds keeps its default key, unless the player
  already gave that key to something else. A bound key does its action and nothing else:
  `KeyboardInput` stops the browser's own use of it (a focused slider's step, a list's next
  item, Space on a button), so a control left focused never changes with the game's
  keys. Keys typed in a text box are typing, never actions. Tab moves the focus while a
  control has it (`movesFocus`: the sign-in screens and the windows work from the
  keyboard); with nothing focused (the player clicked the game) it is the game's when
  bound, as the target cycle key is. An action starts when the first
  of its keys goes down and ends when the last goes up, when the page loses the keyboard
  (Alt-Tab), or when its held key is given to another action: every press has one release.
  Listed now: the four moves, Talk or use a portal (E, the context key: it speaks to the
  nearest NPC in range when it is nearer than the portal, B6.6; its buttons name the key), the
  frame-rate overlay (F3), and the target keys (B5.5, under Targeting): Next target (Tab),
  Previous target (no key) and Clear the target (the key left of 1). **Later blocks** define their actions on the same list, with no
  change to the window: `keyBindings.define({ id: 'hotbar.1', label: '<string key>', group:
'<string key>', keys: ['Digit1'] })` (store.ts), then read them with the page's keyboard,
  `input.onPress(id, fn)`, `input.onRelease(id, fn)` (a charged skill's `skills.release`)
  or `input.isDown(id)`. The attack, the hotbar keys and the quick slots come with B5.9.
- **Language** (design 2.26.6). The client asks the server's string table in the player's
  choice, else in the game's default (`GET /api/strings/default`; owner: "set to English by
  default", never the browser's language); the server answers in the one asked for, in one of
  its language (`fr-CA` gets `fr`), or in the default, and
  says which and which languages the game has (`locale` and `locales`). Picking another loads its
  table and every screen draws again in it at once; the page's `lang`, dates, the window's
  numbers (`formatNumber`: 2,63 in French) and the country names and their order follow. A
  key with no translation falls back to the default language, then to the client's
  English. The game starts in English and shows **no language choice** (B2.19c): the editor's
  Settings, `editor`, **playerLocales** names the languages besides the default that players
  may pick; `locales` in the answer lists only the default and those (that have text), and the
  Interface tab shows the list only with two or more. Even then the game starts in the default
  until the player picks another there. The demos have only the client's English. The server's locale names are the game's, so `Intl` gets them through
  `intlLocale()` (`en_GB` is read as `en-GB`; a name that is no language tag gives the
  browser's own), and the choice is kept as the server named it.
- **The size sliders** (B2.19c). Interface size and Controls size (`SizeSlider` in
  `ui/Settings.tsx`) show the number beside the slider and apply it when the thumb is let go:
  while it is dragged only the number moves, so the window never moves, resizes or jumps
  under the pointer. The arrow keys, Home and End, and the - and + buttons (5 at a time) apply
  at once, so an exact value such as 75 is set with five presses. A drag with a mouse or a
  finger lets go of the focus when it ends, so the arrow keys walk the character again (they
  step the slider only when it was reached with Tab). `settings-tabs.test.ts` drags each
  slider, checks the window's box at every step, walks with the arrows after the drag, and
  sets 75 from the keyboard.
- **Interface size.** Zooms the HTML overlay (the HUD, the screens, this window) through
  `--ui-scale` on the page's root (`#ui`'s `zoom` in index.html), never the canvas, its pixel
  ratio or the camera (pinch to zoom is the touch controls'). Inside `#ui`, sizes are in `%` of it, not
  `vw` or `vh` (zoom would scale those too), and positions use `--safe-top` and the like,
  the safe-area insets divided by the scale, so a notch stays clear at every size. It goes
  from 50 to 150 and changes the interface only: windows, the HUD bars, chat, name tags,
  hints, the quest tracker. It never changes the phone controls (B5.9e).
- **The Action button talks, enters and opens on a phone** (B5.9h; as in TWOM, no separate
  E button). `World.pickContext()` makes the interact key's choice (node, NPC, event or
  portal, nearest first); the key uses it and each frame `publishContext()` writes it to
  `game/context.ts`. While something is in reach the Action button (`#touch-attack`, with
  `data-context="1"`) holds the `interact` action; otherwise it attacks. The text buttons in
  the world bar are for a computer only. Pick stands straight above Action, the page
  switch, the Menu button (with its face and "Menu"), the Chat button ("Chat") and the round
  D-pad (a disc with four bumps) follow the reference. The Party button and its setting are gone (Party is in the Menu).
- **The phone's proportions are TWOM's** (B5.9h). `PHONE` in `packages/shared/src/ui/layout.ts`
  holds sizes measured on the owner's screenshot as shares of the game view's height and drawn
  for a screen 390 high: Action 18.8%, D-pad 35%, a skill circle 14.1%, Pick 14.3%, Menu and
  Chat 13.5%, an HP bar 4.5%, a chat line 3.8%, a Slot circle 5.6%, the top bar to about 75%
  of the width. The layout grows or shrinks by `fit` (`fitOf`: growth follows the screen's
  height up to 1.5x, so a taller phone keeps the shares; Interface and Controls sizes then
  scale literally from there). The arc and the page switch may not climb into the Chat button,
  so the controls stop growing when their top meets it (`cap` in `useSlot`), and the Chat
  button shrinks rather than grow into the controls at a big Interface size. `phone-hud.test.ts`
  checks each part is within 10% of its reference share at 844x390 and 740x360.
- **The top row, the EXP bar and the chat lines are TWOM's too** (B5.9h). "LV 1" (cap height
  3.3% of the height, 4.5% right of Menu), then for HP and MP a small label box, a short bar
  (15.6% and 16% of the height wide, 4.2% tall: a share of the height, never of the width) and
  the numbers outside the bar, right after it, in the bar's colour (HP orange) with a dark
  outline; the two groups 12.5% apart (`PhoneBar` in `ui/Hud.tsx`). Gold: icon, then the
  number (cap 3.4%). The EXP bar (`ExpBar compact`) has ten segments with the percent inside
  its left end, is 1.7% tall, 2 px from the bottom edge, and runs from the chat lines' left
  edge (right of the D-pad) to just short of the arc's lowest circle; the chat lines (pitch
  3.6%, cap 2.5%) stand just above it with no box. The bar, the chat and the notices use the
  EXP bar's low bottom margin (`LOW` in `ui/layout.ts`); a notch's inset still wins.
  `phone-hud.test.ts` ("has TWOM's proportions") measures each of these against the reference.
- **Map coordinates on a phone** (B5.9h; owner: "remove the test server portion, that is map
  coordinates in twom"). `#map-coords` ("x, y" in tiles, from `game/coords.ts`, which the world
  updates as the player moves) is centred under the bars (`coords` in the layout table; text top
  7.5% of the height, cap 2.5%) in a faint rounded pill; the quest toast takes its row while it
  shows. The "Test server" pill (`#server-role`) is not drawn on a phone in play; a PC keeps it,
  left of the Settings button (the computer layout's `banner`, 130 from the corner).
- **The layout sweep** (`tests/e2e/hud-layout-sweep.test.ts`, run it after any client
  change): measures every HUD part on the page at 740x360, 844x390 and a notched 932x430,
  and (B5.9j) on tablets in the touch layout, 1024x768, 1180x820 and 1366x1024 (the last two
  with an iPad's 20 px home bar), each at Interface 50/80/100/120/150 by Controls
  50/100/150/200 (on a tablet the settings and quests windows also at Controls 50, 100 and
  200; at every tablet size it first checks the touch layout is on, `#touch` with its five
  arc buttons and `#touch-attack`, so a tablet that fell back to the PC layout fails), and on
  1280x720 and 1920x1080
  (every Interface size, with chat, the quest tracker and the settings and quests windows), and
  fails on any two parts overlapping by more than 2 px (a window with a window or with the HUD
  too) or any part off the screen; it also checks which windows are open (both side by side on
  a computer with room for them, else the last opened; one at a time on a phone). What keeps
  the windows apart is below (**Windows never overlap**). What keeps the parts apart is in
  `ui/layout.ts` (`phoneAdjusted`): the controls clear the EXP bar, the chat and notices
  start where the D-pad ends and stop short of the arc, the tracker stops short of the
  target frame, Clear stops short of the arc (a `w` override narrows an element), and the
  stats row stops short of the gold, drawn smaller where even its bars do not fit beside it
  (`statsRow`: a 4:3 tablet at a large Interface and Controls size, B5.9j). The row is sized
  from what it really holds (b59j2): the HUD measures its level and its HP and MP numbers after
  every draw (`setStatsContent`), so a high level, five-digit HP and MP or a shield's " +N"
  never push it into the gold, on a phone or a tablet; a `ResizeObserver` on its parts measures
  again when the numbers grow with no redraw (a font arriving).
- **Controls size** (B5.9e, only where the touch controls are on). The D-pad or stick, the
  Action button, the skill arc, Pick, the page switch and the Menu button (with
  the Shop spot under it) have their own size, 50 to 200, kept per device
  (`--controls-scale`, `controlsSize` in the store). They are laid out in their own
  space: `ui/layout.ts` measures the screen twice (`useScreen().controls` is the controls'),
  and an element whose id `isControl()` is placed in it and drawn with `zoom:
CONTROLS_ZOOM`, which is controls size over interface size, so inside the interface's
  zoom it comes to the controls size exactly. The phone layout's fit shrinks the controls
  on a small screen, so at 200% on an 844 by 390 phone they are larger than at 100 and all
  inside the screen. The bars and the quest tracker start where the Menu button ends, and
  the controls keep clear of the EXP bar, at every pair of sizes. At 50% a button is half
  the usual 44 pixels (22): that is the owner's range, small on purpose.
- **Windows never overlap** (B2.19c review; `ui/window-arrange.ts`, `ui/window-place.ts`).
  Every in-game window and the settings window opens where it opens (its home, or where the
  player put it) when that place is free; else it takes the nearest free place beside the open
  windows, clear of the HUD where the screen has room for that, its height cut to the free
  height (its body scrolls). With no room beside them (a large Interface size on a small
  screen) it opens where it opens and the others move beside it, or close where they cannot:
  one window at a time. A phone has room for one window only, so opening one closes the other,
  as phone MMORPGs do; it opens across the top below the Menu button, which stays in sight and
  in reach (its grid opens another window, which takes the place of the open one). After a resize or a new Interface or Controls size the window in front
  keeps a place and those behind it take one clear of it, or close. Whatever part of the HUD a
  window still covers (on a phone, or where no place clear of the HUD was free, or a target
  frame or notice that showed up later) is hidden while it does (`data-covered`) from the moment it shows up, never drawn
  under it. A window the player put somewhere (dragged by its title bar) keeps that place,
  unless another window is there; the HUD under it is hidden while it is open.
- **Show quest tracker** (B5.9e, B2.19c). The tracker's X closes it and the **Show quest
  tracker** switch at the top of the quests window brings it back (it is not in Settings);
  so does pinning a quest in the log. It stays closed after a reload.
- **The window.** It does not take the keyboard: the game's keys work while it is open
  (PC windows stay open beside play, owner pc-layout-and-keys), except while a key is being
  picked. With a mouse it moves by its title bar and never leaves the screen; on a phone it
  stays below the button and its body scrolls on a short screen, with every control at
  least 30 pixels tall. Escape closes it. Plain shapes and text only; its colours and fonts
  are CSS variables (`ui/theme.ts`, set in index.html) for the artist's skin to replace
  (owner, ui-skin): the pixel font for titles and numbers, the system font to read.
  `tests/e2e/settings-window.test.ts` checks each setting live and after a reload, with
  storage blocked, on a phone held sideways at 150% by touch, the drag, focused controls
  under the game's keys, the key wait stopped by a click, a later block's action, and the
  language against a server (and that the game plays on the page's one audio).
  `tests/e2e/portals.test.ts` uses the portal with a rebound key; `frame-rate.test.ts`
  checks the open window does not draw per frame and a kept 120 on a 60 Hz screen.

## Frame pacing

The browser calls back on every screen refresh; `FramePacer` says which refreshes draw:

- **Even multiples** (60 on 120 Hz, 30 on 60 Hz): every Nth refresh draws. Each decision
  counts from the last drawn refresh with half a refresh of slack, so jitter in the
  browser's timestamps never doubles or skips a frame, and nothing drifts. A screen within
  2% of a multiple counts as one (60 on a 118 Hz screen draws a steady 59, not 60 with a
  hitch).
- **Other screens** (60 on 75, 90 or 144 Hz, 30 on 144 Hz): a time accumulator keeps the
  rate on average; the gaps alternate between the two nearest whole refreshes, as they must
  (13.9 and 20.8 ms for 60 on 144 Hz). A refresh exactly half-way between two (60 on 90 Hz
  is 1.5 refreshes) keeps the rhythm.
- **A late frame** brings no burst of frames to catch up: the next one comes at least an
  interval less a refresh after it.
- **A phone too slow for the rate** (drawn frames that run past the next refresh): every
  callback that is due draws, but never sooner than 3/4 of the interval after the last one,
  so 30 stays a steady 30 even where 60 cannot be held.
- **A pause** (a hidden tab, where the browser stops calling back; effects pause with it,
  design 18.6) of more than a second: the first frame back moves the world by one frame,
  not by the whole pause.

The world (characters, camera, effects) moves by the real time since the last drawn frame,
so 30 and 60 show the same speeds. `Stage.timeScale` scales it (0 freezes everything, for
tests and pictures). Pacing is pure (timestamps in, decisions out), so
`test/pacing.test.ts` drives it with a fake clock: 30 on 60 Hz every 33.3 ms with no drift
over 20 seconds, 60 on 120 Hz every 16.7 ms, jitter, every rate on 75, 90, 100, 144 and
165 Hz screens (with exact timestamps and timestamps rounded as browsers do), a phone too
slow for 60, stalls and pauses.

## The frame-rate overlay

Top left, a line per reading, updated twice a second. F3 (the `overlay` action, rebindable
in the settings window) or the settings switch shows and hides it. It reads, for example:

```
60 fps · 1% low 58
worst 21.4 ms
2.1 ms cpu · p95 3.8 ms
62 draws · 180 bakes
101 characters
cap 60 · 120 Hz · 2x/3x
```

| Line                      | Meaning                                                                                                                                                                                                                                              |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `60 fps`                  | Frames drawn in the last second                                                                                                                                                                                                                      |
| `1% low 58`               | The slowest 1% of frames in the last 10 seconds, as a frame rate (the average of their frame times). A steady 60 keeps it near 60; any stutter pulls it down. This is the number that says whether the game holds its rate                           |
| `worst 21.4 ms`           | The slowest frame in the last 10 seconds: the time from the frame before it, as the player sees it (CPU and GPU together)                                                                                                                            |
| `2.1 ms cpu · p95 3.8 ms` | The script's time per frame (moving, baking looks, sending the draw calls, redrawing the HUD): the middle frame and the 95th percentile. The GPU's own time is not in it (browsers on phones cannot measure it); it shows in fps and the worst frame |
| `62 draws · 180 bakes`    | Draw calls in the last frame, every pass; paper-doll bakes finished so far (it stops growing once every look in view is baked)                                                                                                                       |
| `101 characters`          | Characters drawn                                                                                                                                                                                                                                     |
| `cap 60 · 120 Hz · 2x/3x` | The rate drawn at (`cap 60 (of 120)` when the screen cannot show the rate asked for), the screen's measured refresh rate, and the pixels drawn per point of the screen's own                                                                         |

**Checking on a phone** (the owner's Galaxy S25 Ultra): open
`<site>/?demo=town&crowd=100&effects=all&fight` in the phone's browser and hold it upright
or sideways. The first seconds are slower (shaders compile, and the characters' looks bake
as they first attack), and the overlay keeps them for 10 seconds: wait about 20 seconds,
until `bakes` stops growing. Then:

- At 60 (the default), **`fps` stays at 60 and `1% low` at 55 or more**: the game holds 60.
  A 1% low far below the fps means stutter; `worst` says how long the worst hitch was.
- On a 120 Hz screen the last line shows `120 Hz`, and the window offers 120.
- A weaker phone picks 30 in the window: then `fps` and `1% low` stay at 30.
- If fps drops while `cpu` stays low, the GPU is the limit (try full native resolution off,
  the default); if `cpu` is near the frame time (16.7 ms at 60), the script is.

Phone browsers in power-saving mode may hold every page to 30 or 60; the last line then
shows `60 Hz` (or `30 Hz`) on a 120 Hz screen.

**What redraws.** Each part of the HUD reads from the store only what it shows (zustand
selectors). The overlay's numbers (twice a second), the characters and the bakes redraw no
React component: `onFrameNumbers` (in `store.ts`) hands them, on each change, to the
overlay, which sets the text of its lines, and to `#hud`, which keeps them as attributes
for tests (`data-fps`, `data-cpu`, `data-draws` and the like) whether or not the overlay
shows. With the overlay hidden nothing runs for them but those attributes. The settings
button reads only whether the window is open; the open window reads the settings and the
screen's rates. A new string table (a publish, another language) draws the screens again
(`useStrings`).
Measured at 4x CPU throttling, the frames that carry the update went from a median of
9.7 ms to 7.9 ms (the other frames 7.3 to 7.4 ms).

## Frame budget and the checks

`Stage` records every drawn frame (`FrameProbe`: 1,200 frames, 10 seconds at 120): the time
between frames, the CPU time of the frame's work, its drawing and the HUD work it sets
off (the overlay's numbers, and React's redraws in the microtasks after the frame), and
the drawing part alone. The dev server's debug handle reads it:
`mmorpgDebug.stage.frameTimes('all' | 'draw' | 'frame')` gives frames, median, p95, p99 and
worst since `resetFrameTimes()`; `mmorpgDebug.ui` is the HUD's store.

The budget is a CPU time per frame under 8 ms on a desktop, which leaves room for the GPU
within 16.7 ms. `tests/e2e/frame-rate.test.ts` checks it on the town square with every
effect on and 100 characters (software GL here, so never real fps). A window whose times
miss a bound is measured again, up to three windows, since other work on a shared machine
only adds time to a frame. The times checked all come from one window: the first that fits,
or the last when none does. So the timing bounds hold in one whole window of up to three,
not in each, and a stall rarer than that can pass. The counts are the worst of all the
windows: the fewest frames; the most bakes, bakes given up, evictions and stale pictures;
the fewest and the most draw calls.

- walking: median and p95 under 8 ms, the p99 (where the slowest 1% starts) and the worst
  frame under 16.7 ms, every character drawn with the picture of what it does; under 80
  draw calls;
- fighting, after a warm-up that must end within a minute: median and p95 under 8 ms, the
  p99 and the worst frame under 16.7 ms; bakes finished and bakes given up each in fewer
  than a quarter of the frames, nothing evicted, at most 5 characters at a time waiting
  for the picture of what they do (an attack waits a few frames for its bake, never stuck on
  an old one); under 80 draw calls;
- the same with the CPU 4 times slower (Chrome's CPU throttling, a mid-range phone): at 60,
  the median and nine frames in ten within 16.7 ms, walking and fighting; at the 30 setting,
  over 20 seconds of fighting, the median and the slowest 1% within 33.3 ms. Not the p95 at
  60: 4 times slower, the rare slow frames (a garbage collection, a stall of the software
  GL) are 4 times longer too, and the fight's p95 ranged from 12 to 19.5 ms between runs of
  the same build while its p90 stayed between 10 and 14 ms. Throttling slows the page's
  script only; the software GPU is not slowed and its time is not in the CPU figure;
- pacing on a scripted screen: 60 on 60 Hz, 30 on 60 Hz, 60, 120 and 30 on 120 Hz, every
  frame exactly one interval after the last and the world moved by the screen's time; back
  from a hidden tab, a frame's move, not the pause's; a phone too slow for 60 (most frames
  run past a refresh) still finds 60 Hz and holds a steady 30;
- the settings window's display tab (live, after a reload, with storage blocked, on a phone
  by touch), the overlay, its key and rebinding it, and the resolution, on the smallest
  supported phone (740x360 held sideways, 3 pixels per point): the canvas and the screen
  effects' targets at 2 or 3 pixels per point (1480x720 or 2220x1080), live, after a reload,
  and when the window moves to a screen of another pixel ratio. Software GL draws 2220x1080
  with every effect slowly, so that test waits longer;
- the overlay's numbers redraw no component, shown or hidden, and its first line and
  `#hud`'s attributes hold the store's numbers as soon as the frame's work is done (React's
  commits are counted through a stand-in for the React DevTools hook).

Measured in this container (software GL, 640 x 360, the HUD redraw counted): walking
1.0 ms median, 3.4 to 3.7 ms p95, 6 to 7 ms at worst; fighting 1.0 ms median, 3.4 to 4.4 ms
p95, 6.3 to 7.5 ms at worst, 4 or 5 bakes in about 100 frames after a warm-up of about 20
seconds (it runs at about 12 drawn frames a second here, and the bake budget is per drawn
frame, so at 60 the warm-up is about 5 seconds); 4 times slower, 4.6 to 7 ms median, 10 to
14 ms p90 and 12 to 19.5 ms p95, and at the 30 setting a p99 of 18 ms over 20 seconds; 56
draw calls walking, 64 fighting. Before B2.19 the whole frame while fighting was 11.8 ms
median and 42 ms p95.

The frame code makes no objects in the steady state: the stage, the pacer, the probe, the
paper-doll layer, the sprite batches, the atmosphere and the keyboard reuse their objects
and arrays from frame to frame, and so does `LiveWorld`'s own code. Unit tests measure the
heap: pacing and recording a frame (`test/pacing.test.ts`), and 100 characters walking and
turning in render-core's `characters.test.ts`, each under 48 bytes a frame (an object or a
closure would be about 90; what is left is the engine boxing a number or two). Not yet free:
the movement client (`modules/movement`) hands `LiveWorld` a new list of entities and a new
position per character every frame, and the demo crowd's path finding (`demo/crowd.ts`) is
the demo's own work, not the game's.

## Combat on screen (B5.9b)

`game/fight.ts` (`Fight`) draws a fight from what the server says and decides nothing
(design 9.10). It listens on the newest connection, as the HUD does:

- **Monsters and summons** (`game/monsters.ts`): mobs' `mobs.info` and summons'
  `summons.info` say which monster or summon an entity is; its `sprite` text becomes a
  paper-doll look (B2.20 monster parts, parts the art lacks left off), a whole LPC sheet
  from `public/assets/lpc-monsters/monsters.json` (render-core's `SheetLayer`), or a
  stand-in. They do not wait for a paperdoll look, and are not counted as players nearby.
  Each has a name tag (`Lv.3 Slime`) under its feet and an HP bar over its head once hurt,
  targeted or a boss (`game/overhead.ts`: pooled elements under the HTML overlay, touched
  only when something moved or changed). HP comes with the info and every `combat.hit` and
  `combat.healed` (a monster healed home after a leash reset fills its bar again).
- **Attacks**: `combat.swing` plays every basic attack (the weapon type's animation, facing
  the swing), `skills.cast-start` every cast (the skill's casting animation, or
  `spellcast`), `skills.cast-release` a charged skill let go, and `skills.triggered` a
  proc's or a counter's look (a counter swings toward its target), so other players' and
  monsters' attacks show; the player's own attack key swings at once (design 2.6). Each new
  swing plays from its first frame, even the same attack again before the last one ended
  (`restart` on the layers), so fast attacks never freeze on a last frame or hide the
  weapon. Weapons show from an attack (render-core's rule).
- **Hits**: a spark (LPC art from `public/assets/lpc-effects/effects.json`: `hit`, `crit`,
  `block`, or the skill's own `hit` sprite) with particles and a light flash, a white flash
  on the body, and screen shake when the player is hit or hits (a skill's `screen_shake`).
  `combat.reaction` plays the flinch (`hurt`) and the blink; `combat.died` the death (a
  sheet's death strip, a paper doll's fall) and fades a monster's body within mobs' corpse
  time. The dead lie still even while the snapshot still moves them (drawn 100 ms behind);
  only `combat.revived` (or the player's own `combat.health`) stands them up. A body seen
  only after the death is told it lies dead then (combat's `DeathSight`).
- **Projectiles** fly level from `combat.projectile` (the owner's skill's `projectile`
  sprite, else `bolt`, or `slime-ball` for a monster; art that plays once flies as the bolt)
  with a trail of sparks; `combat.projectile-end` explodes (`explosion`, a shake nearby) or
  fizzles. **Telegraphs** from `combat.telegraph`, decoded with combat's own
  `TELEGRAPH_SHAPES` (render-core's `TelegraphLayer`).
- **Status looks** from `status-effects.looks`: the status's colour (or its category's),
  its looping effect (`poison`, `burn`, `stun`, `sleep`, `curse`, `shield`) over the
  holder, a stealthed holder faded (never hidden), an invincible one golden.
- **Comfort** (owner, effect-comfort-settings): **Less screen shake** (`comfort.shake`) makes
  every kick a quarter; **No flashes** (`comfort.flashes`) drops the white hit flash and the
  red screen-edge flash on a hard hit. Both are in the settings window's Comfort group and
  apply at once. Every other effect stays on for everyone.

A map change clears what plays on the ground; leaving the world clears everything. What
the server tells once per sight (which monster, statuses, who lies dead) is kept across a
map change or a rejoin (the new connection may have told it already), then forgotten once
an entity stays off the screen for three sweeps (about three seconds; entity ids are never
reused); a new connection's statuses and deaths replace the old one's. A frame makes no
objects: maps are walked with callbacks made once, positions go to the effect layer in an
object (`EffectLayer.moveTo`).

`window.mmorpgDebug.world.fightStats`, `drawnBodies()` (kind, animation, opacity and tint
as drawn) and `fight.bodyOf(entity)` / `fight.overheads.tag(entity)` give tests what
shows. Tests: `test/fight-screen.test.ts` (each message frame by frame, the comfort
switches, and no objects per frame), `test/fight.test.ts` (which monster or summon),
`test/fight-art.test.ts` (the art files), and `tests/e2e/combat-screen.test.ts` (the
done-when: one fight in the browser shows each of these, within the frame-rate budget).
Damage numbers and the target panel are the HUD's (B5.9).

## Targets (B5.5)

With targeting on the server, a tap or a click on the game picks what is under it
(`game/targeting.ts`): a ray from the camera onto the ground at the player's height
(render-core's `P2DCamera.pick`), then the drawn entity whose body is nearest, within 28
pixels of a point 20 pixels north of its feet (a standing sprite's middle as the tilted
camera shows it). Empty ground sends 0, which clears only when the game says so. The
server decides and answers every tap with `targeting.target`; the selection oval
(render-core's `TargetRing`) is drawn flat under that entity in the colour it sends and the
player's ring style, and follows it each frame where its body is drawn (it reads the
world's map of drawn entities, kept in place, and builds nothing). A refused tap or a lost
target shows a short notice. One tap on an enemy is enough, the server keeps hitting it;
the attack key (J) swings once along the facing (B5.9). `window.mmorpgDebug.world.target` gives the target,
how many answers came, what the last tap asked for, and the oval's state and position to
tests (`tests/e2e/targeting.test.ts`).

## The bag and equipment windows (B6.2)

With inventory on the server, `ui/InventoryWindows.tsx` shows the bag (I), the equipment
(U) and, while a storage keeper has it open, storage: PC's classic layout (owner,
pc-layout-and-keys), windows that stay open beside play and move by their title bar, kept
where the player left them while the page lasts. Both keys are rebindable in the settings
window. Double-click a bag item to wear it (or, with storage open, to store it) and a worn
item to take it off; drag between bag slots to move, merge or swap, onto an equipment slot
to wear, and let go over the world to drop (a stack asks how many; the item lands at the
player's feet, B5.7). Escape, or letting go over any other screen, drops nothing. Each slot's frame
has the item's grade colour. Icons are artist art only: the item's own icon from the asset
library, else one frame of the LPC sheet its look wears; nothing is drawn in code. Hover
shows the name, grade, level, rolled stats, scroll slots and binding. `game/inventory.ts`
is the windows' store; the module's client half (`@mmorpg/module-inventory/client`) keeps
what the server says and makes each request's id. The server decides everything: a refusal
shows under the slots for a few seconds, and the bag as it is comes after it. Tested in
`tests/e2e/inventory.test.ts`.

Using items (B6.3): double-click a potion, a scroll or a book (the item view says it is
`usable`) to use one (`inventory.use`); drag it onto a skill bar slot to keep it at hand
(the slot stores the item id, `skills.hotbar-set`). A skill bar key or a touch quick slot
holding an item uses its first stack (`inventory.use-item`, through `Hud.setItemUse`, set
as the player enters the world); the slot shows the item's name and how many the bag holds,
shaded at none, and sweeps its cooldown group's wait when the use row has one
(`inventory.used`; potions have none, owner combat-potions). A refused use says why in the
world bar wherever the player is looking (`refused.use` in the inventory client), and a
mastery book's roll says how it went (`skills.master-rolled`). Tested in
`tests/e2e/item-use.test.ts` (PC: the drag, the key, the bag) and `tests/e2e/touch.test.ts`
(the touch quick slot). Not built yet: putting an item on a touch quick slot from the bag
by touch (the drag is mouse only; B6.12's windows).

## The HUD (B5.9)

The PC classic layout (owner, pc-layout-and-keys: MapleStory style), in plain shapes until
the artist's skin exists (owner, ui-skin; bars, outlines and flashes are the only things
drawn, never pictures). A touch screen (its main pointer a finger, or the touch controls
forced on) keeps the phone layout: the level and the resource bars in a row along the top,
the EXP bar along the bottom edge, and no skill bar (the touch controls hold the skills, B5.9c;
the layout is described under Touch controls).

- **The bottom bar** (`ui/Hud.tsx`, `#hud-bar`): the level, a bar per resource in HUD order
  (characters' `characters.resources`: label, colour, value and maximum; HP's value from
  `combat.health` too), the skill bar, and the EXP bar along the bottom edge
  (`characters.progress`: EXP, EXP to the next level and the share). The world's own bar
  (name, portal button, Leave) sits above it.
- **The skill bar** (`#skill-bar`): the first 12 of the hotbar's 15 slots (`skills.hotbar`) with each
  skill's name (icons are artist art; the 496-icon set comes later), its key, a cooldown
  that sweeps away (`skills.cooldown`; a CSS animation with its length and a negative delay
  fixed as it appears, so a redraw never shortens it and nothing redraws per frame), the
  charges left of a skill with more than one (counted back up as each recharges), and a
  shade while the player lacks what a cast costs (`skills.bar`: cost, resource, percent).
  Keys: the actions `hotbar.1` to `hotbar.15` (`hotbar.1` to `hotbar.12` on 1 to 0, minus and
  equals by default; the last three, which touch reaches as the third bar, have no key until
  one is given in the Keys tab) and
  `attack` (J: Ctrl closes the tab with W in a browser, and Space would click a focused
  button), defined in the game only (`HUD_ACTIONS`), so the settings window lists them and
  any key can take them. A press casts (`skills.cast`, the facing and the snapshot tick);
  an active skill held casts again at the server's pace (after `skills.cast-end`, a `busy`
  or `cooldown` refusal's wait, or its cooldown; any other refusal stops it and says why),
  and never sooner than 100 ms after the last cast of any key (`CAST_GAP_MS`: the message
  allows 10 a second, and a skill that ends in the tick it starts would run past it); a
  quick tap that only the gap holds back still casts, once. A charged or channelled skill
  is let go with the key (`skills.release`). An item's key uses it (B6.3, below). Drag a
  slot onto another to swap them (one
  `skills.hotbar-swap`, so the server moves what is stored in both at once), or off the bar
  to empty it; in a form the server keeps the slots the form swaps until it ends.
- **Damage numbers** (`game/numbers.ts`): one per `combat.hit` and `combat.healed`, rising
  and fading over the target where it is drawn (owner, overhead-and-damage-numbers,
  combat-hit-tiers-display). A multi-hit skill shows a stack: each number takes the lowest
  row its target has free (at most 8), so a long fight starts again at the bottom as
  numbers fade. Styles: `normal`, `critical`, `taken` (on the player), `miss` and `block`
  (words), `heal` (never critical) and `dot` (damage that is not a hit). They are font
  numbers in the game's font with a coloured outline from text shadows (`FontNumbers`);
  `DamageNumbers.setFace` takes another `NumberFace`, so drawn digits can replace them
  without rebuilding anything. A pool of 48 elements under the HTML overlay; with nothing
  showing a frame does nothing.
- **The death box** (`#death`): on `combat.health` with `dead`, the EXP the death cost
  (`characters.died`), a countdown when the game wakes the player by itself, and a button
  that asks to wake up (`characters.respawn`), named for where the server says it wakes
  ("Wake up in town" by default; the map's start on a map with no town). While dead the
  client sends no walking and no casts.
- **The target panel** (`#target-panel`): the chosen target's level and HP (targeting's
  `targeting.target`, then each hit and heal), edged in its relation's colour. Only when the
  game switches targeting's `targetPanel` on (off by default: owner, 14 November).

`game/hud.ts` keeps it all in its own store (`useHud`), so only the HUD redraws.
`window.mmorpgDebug.world.hud` and `.numbers` (with `shown`, a count per style) are there
for tests (`tests/e2e/hud.test.ts`).

## Items on the ground and the pick-up key (B5.7)

With loot on the server, `game/loot.ts` (`GroundLoot`, one group in the scene) draws what
lies on the player's map as loot's client half (`@mmorpg/module-loot/client`) keeps it:
each item stands on the ground with its own art (its icon, else one frame of the LPC sheet
its look wears), gold as the money bag from the LPC items sheet and an item with no art as a
box from it (`public/assets/lpc-items`, credited; nothing is drawn in code). A new drop hops
as it lands. The player's own drops have a plain ring under them until anyone may take them.
The HUD (`ui/LootHint.tsx`, in the world bar) offers the nearest item the player may take,
with the pick-up key: `pickup`, Z by default (MapleStory's), rebindable in the settings
window; a tap takes one, and held down it takes one after another. The button does the
same (`useLoot`'s `pick`, for a touch button too). Notices say what was gained (EXP from a kill, gold, an
item) or why a pickup was refused. LiveWorld only hands it the connection's client, the map's
grid and the player's spot each frame. Tested in `tests/e2e/loot.test.ts`.

## First-time hints (B9.0)

With hints on the server, LiveWorld listens for `hints.show` (`@mmorpg/module-hints/client`)
from the moment it connects and queues the hints in `game/hints.ts` (`useHints`, each id
once). `ui/HintBox.tsx` shows the first at the top of the screen, under the target panel:
"Tip" and the text in the player's language, with a **Got it** button; each goes by itself
after 14 seconds, and leaving the world empties the queue. The server sends each hint once
per character. Tested in `tests/e2e/demo.test.ts`.

## NPCs and the dialogue box (B6.6)

With npcs on the server, `game/npcs.ts` (`Npcs`) draws the NPCs as npcs' client half
(`@mmorpg/module-npcs/client`, `NpcClient`) knows them: `npcs.info` says which entity is
which NPC as this player sees it. The world draws each like a monster (B5.9b): its `sprite`
text becomes a paper doll like a player's or a whole LPC sheet (render-core's `SheetLayer`),
a stand-in when the art lacks it; an NPC this player does not see (its placement's
condition) is not drawn at all. NPCs are not players nearby. Over each: its name tag in the
NPCs' yellow (`NPC_TAG_COLOR`; design 8.2, neutral targets are yellow; monsters' are white,
bosses' orange) under the feet, and its marker over the head (`game/overhead.ts`'s
`MARKER_LOOKS`: a speech bubble, `!` for a quest to take, a grey `?` for one in progress, a
gold `?` for one to hand in; plain shapes and the font, owner engine-drawn-shapes), in
their own layer (`#npc-tags`), touched only on a change.

- **Talking**: a click or a tap on an NPC speaks to it (`Targeting.onPick` takes the tap
  before any target is asked for, with or without targeting on the server). The context key
  (`interact`, E) speaks to the nearest NPC in its talk range when it is nearer than the
  portal the player stands in, else uses the portal; while the box shows it turns the page.
  The world bar offers the nearest NPC: "Talk to Mira (E)" (`ui/TalkHint.tsx`; design 8.1's
  context button, a tap on a phone). The nearest is found every frame with no new objects.
  An animal (`talk: false` in its `npcs.npc` row, E15) is drawn like any NPC but is not clickable:
  a tap on it is taken and does nothing, and the context key and the hint never offer it.
- **The dialogue box** (`ui/Dialogue.tsx`, `#dialogue`; owner, dialogue-portraits): the
  NPC's own sprite drawn larger beside the text, MapleStory style (the first idle frame
  facing the player, from its LPC sheet or its paper doll composed with the published
  sprite definition, `composeFrame`; twice its size on PC, one and a half on a phone, pixels
  kept sharp), its name, the greeting page by page (a blank line starts a page; Next, Back),
  the role buttons on the last page ("Storage", from the role's label), and Close. Escape
  closes it; it does not take the keyboard. A role button asks for the role
  (`npcs.role`) and closes the box: the role's window opens (inventory's storage window).
  The server closes it when the player walks away, changes maps or dies. On a PC it sits
  above the world bar; on a phone it covers the bottom of the screen, under the player (the
  touch controls are not needed while talking, as in MapleStory's phone game), and its text
  scrolls.
- **The API for events** (`game/dialogue.ts`; B6.8, B6.9 build on it): `dialogue.show(speaker,
pages, { choose, done, closed })` opens a dialogue (a speaker's entity, name and look; pages
  of text, each with its choices) and gives its id; `dialogue.add(id, pages)` and
  `dialogue.goTo(id, page)` move a talk on; `next`, `back`, `choose(id)` and `close(by)` are
  what the box's buttons call. One shows at a time: a new one replaces the old, whose
  `closed` hears `game`. `pagesOf(text)` splits a text at blank lines.

- **Guards and escorts** (B7.1b): they are drawn like any NPC, with their look. A guard or an
  escort comes with its HP in `npcs.info`; `Fight` passes every hit's and heal's HP to
  `Npcs.setHp` (and a stand-up to `revived`), so its name tag gets the HP bar once it is hurt,
  and the bar goes while it lies dead (fading as monsters do). A quest's escort goal is the
  quest arrow's target (quests' `point`). An escort other players do not escort has `shown`
  false and is not drawn for them.

`window.mmorpgDebug.world.npcs` (`shown()`: each NPC with its tag, marker, HP fraction and
whether its bar shows; `counts`) is there for tests. Tested in `test/npcs.test.ts` (the dialogue API, drawing, tags and
markers, the nearest, a talk from greeting to role button) and `tests/e2e/guards.test.ts`
(B7.1b: a guard's tag, its fight with a monster, its HP bar when hurt and its death and return; an
escort for a quest, seen only by its player, the arrow, its bar, the quest done) and `tests/e2e/npcs.test.ts`
(the done-when: NPCs made with the editor's routes, the wander, the tags and markers, the
context key over a portal, a click, the portrait, the Storage button opening storage, and a
phone tap with the box on the screen).

### Saved looks (B4.6b)

An NPC's, event's or monster's look text can be `look:<key>`, a look built in the editor.
The server sends the text as written; the client loads `/api/paperdoll/looks` (key to typed
code) as a world loads (`src/game/saved-looks.ts`; a test play loads the drafts' looks with
`?drafts=1`) and reads the text through `readLook`, so it draws exactly what the typed code
would. A look that is missing draws a stand-in. When the server is on new content
(`core.updated`) the looks are loaded again, what was read from the old ones is read
again, and every NPC, event or monster naming a saved look is drawn again, so a look
published or edited while you are in the world shows without signing in again.

## Map events (B6.8)

`game/events.ts` (`Events`) draws the map events the server names (`EventClient` from
`@mmorpg/module-events/client`; events' README) with their active page for this player: an
`object:<set>/<object>` look on an `ObjectLayer` per image (the art comes in `events.info`:
the image's URL, its size and the object's rectangles, so no whole object set is
downloaded), flat on the ground for `below`, drawn over characters for `above`; a sprite look
as an NPC's (the world draws it like a monster); nothing for an empty look. A page change
(a chest opened, a key picked up) swaps the drawing at once. Events are not players nearby.

- **Solid pages** go to the prediction (`MovementClient.setObstacles`) as the server blocks
  the player with them, so walking into a shut door stops on the screen too.
- **Using one**: the context key (`interact`, E) uses the nearest of the NPC in talk range,
  the event the action key reaches and the portal stood by; the context button says "Check
  Chest (E)" (`#event-act`, in `ui/TalkHint.tsx`, after the NPC's); a click or a tap on an
  event uses it (`Targeting.onPick`; events drawn as objects are picked by their square,
  `Targeting.pickExtra`). A refusal or a failed run shows in the world bar.
- `window.mmorpgDebug.world.events` (`shown()`: each event with its page, look, whether it
  blocks and the object drawn; `counts`) is there for tests. Tested in
  `tests/e2e/events.test.ts` (the done-when: a chest one player opens stays shut for
  another, who taps it open on a phone; a door that stops a player without the key, on
  their screen too, drawn open for the one with the key, who walks through it).

## Chat (B7.3)

With chat on the server, LiveWorld makes chat's client half (`@mmorpg/module-chat/client`,
`ChatClient`) on each connection, and `game/chat.ts` (`Chat`, the store `useChat`) keeps
what the chat box shows: each line once (by its id and time, so history sent again after a
rejoin shows once; history of a map gone to goes where its time puts it), the player's
channels and the longest line from `chat.channels`, and refusals as red lines (`chat.error.*`
in the player's language). `ui/ChatBox.tsx` draws it (owner, ui-skin: plain styled windows
until the artist's skin, B6.12):

- **On a computer** (`#chat`): at the bottom left above the HUD bar, and above the world bar
  (portal button, Leave) when a narrow window would put the two together. Enter anywhere in the
  game (not in a text box, not on a button) puts the cursor in the text box; Enter sends
  and gives the keys back to the game; Escape leaves the box with the draft kept (and closes
  no window). Tabs (All and each channel) filter the lines; the channel picker says where
  the player speaks (map, world, the groups the player is in, modules' channels); whispers
  go by `/w name` or by clicking a speaker's name, which puts `/w name ` in the box. Each
  channel has the colour the server gives. Keys typed in the box are text: `isTyping`
  keeps them from every game action, so typing `wasd` never walks.
- **On a phone** (B5.9d): the last lines show at the bottom as faint text with no box
  (`#chat-peek`); tapping them or the round Chat button (`#touch-chat`, top right, with the
  number of lines that came while closed) expands the chat upward in the middle
  (`#chat-window`: the tabs, the lines, the picker, the text box and a Send button); tapping
  outside or Close folds it back (`tests/e2e/phone-hud.test.ts`).
- **Bubbles** (`Bubbles`, `#chat-bubbles`): a live map line puts a bubble over the
  speaker's head (`BUBBLE_HEIGHT` map pixels over the feet) for the server's `bubbleMs`; a
  newer line replaces it; history never makes one. Plain styled boxes in the game's reading
  font, pooled, moved only when the speaker moves, with no objects made per frame.

`window.mmorpgDebug.world.chat` (`bubbles.texts()`, `counts`) is there for tests. Tested in
`test/chat.test.ts` and `tests/e2e/chat.test.ts` (two players on a computer: a map line with
its bubble over the speaker's head, typing that does not walk, a whisper from a clicked
name; a phone player opening the window from the Chat button and talking back).

### Events talking (B6.9)

`game/event-dialogue.ts` (`EventDialogue`) turns the server's `events.dialog` messages into
the dialogue box (B6.6's `dialogue.show`, `add` and `goTo`): one box for a whole run, text
pages with the speaker's own sprite beside them (an NPC's look, or an event's sprite; an
event with no sprite shows its name only), a question with its choices on one page, and a
number box (`DialoguePage.input`, `dialogue.submit`). Next on the last page, a choice or a
number answers the run (`events.answer`); closing the box answers -1; the server closes the
box when the run ends. `{name}` places are filled from the values the server sends. Tested in
`test/event-dialogue.test.ts` and `tests/e2e/events-dialogue.test.ts` (an NPC's event with two
pages and a choice that gives an item, on a PC and a phone).

## Quests (B7.1, B8.19)

The server runs quests: `QuestClient` (`@mmorpg/module-quests/client`) keeps the log, the NPC's
offer, the arrow and the latest toast or refusal; `useQuests` (game/quests.ts) holds them for
the windows (ui/QuestWindow.tsx). The server decides every rule.

- **Quest log** (the L key, rebindable; the tracker's title button on a phone): the quests
  ready, going, failed and done with their steps (each objective counted from the bag or
  the kills), rewards, Track and Give up. It moves by its title bar on a PC; on a phone it
  opens at the top right under the menu like the bag and its buttons are 36 pixels tall.
- **An NPC's quests**: the NPC's **Quests** button opens the offer (`#quest-offer`): new quests
  with Accept, quests going, quests to hand in with Hand in (and a choice of reward to pick
  first). It closes when the player walks away or changes maps.
- **Tracker** (`#quest-tracker`): the pinned quests with their objectives, at the right on a
  PC and at the left under the bars on a phone; a quest ready to hand in says so. A toast
  (`#quest-toast`) says what just happened to a quest.
- **Arrow** (`QuestPointer`, `#quest-arrow`): a plain triangle in a ring round the player
  pointing at the target the server named while the player is on that map; hidden when
  the target is near. `window.mmorpgDebug.world.questArrow.shown()` reports it (tests).
- Markers over NPC heads (ready, new, in progress) are npcs' (above).

## Parties (B7.5)

With parties on the server, LiveWorld makes parties' client half
(`@mmorpg/module-parties/client`, `PartyClient`) on each connection, and `game/party.ts`
(`Party`, the store `useParty`) keeps what the window shows: the party the server last sent
(members with level, HP percent, map and away mark), the invites held (ended on the client's
own clock too), and notices (refusals and news) as HUD lines. `ui/PartyWindow.tsx` draws it:

- **The window** (`#party-window`): P on a computer (rebindable in the settings window, listed
  with the game keys), the Party entry in the Menu grid on a phone, (`PHONE_WINDOW`, scrolls inside). It stays open beside play and can be dragged. Each member
  (`.party-member`) shows the name in the party colour (`#7fd6ff`, as chat's party tab), level,
  an HP bar (`.party-hp`, `data-hp`) and an away mark; the leader also has Make leader and Remove
  per member, Disband and the loot rule; everyone has the invite field and Leave. Every button only
  asks: the server decides and answers with the new state or a refusal.
- **The invite prompt** (`#party-invite`, Accept and Decline): at the top of the screen
  wherever the player is, whether or not the window is open.
- **Name tags**: each member of the party on the player's map is drawn with its name, level
  and a small HP bar over its head in the party colour (`Party.tags`, the same pooled
  `Overheads` as monsters').

`window.mmorpgDebug.world.party` (`tagOf(entity)`, `counts`) is there for tests. Tested in
`modules/parties/test/client.test.ts` and `tests/e2e/parties.test.ts` (two players form a party
with the window, share a kill's EXP, see HP and level follow damage and the name tag; a phone
player joins from the Party button and is removed).

## Name tags and the player menu (B7.6b)

With `players` on the server, LiveWorld makes the players client
(`@mmorpg/module-players/client`) on each connection, and `game/players.ts` (`Players`) draws
and asks:

- **Name tags**: every player's name in a small dark box under their feet, the player's own
  too, in the same overhead layer as the monsters' tags (`#player-tags`). Colours: one's own,
  other players, party members and friends (`playerTones`: each module adds who it colours),
  a staff role's own text and box colours, or a worn label ring's colour and a frame picture
  (nine-slice). A guild line shows under the name when a guilds module gives the fact `guild`,
  the level can be written before the name, and badges sit beside the name (`playerBadges`:
  modules say how an id looks, the editor's rows can change it). The look is the game's
  (editor: Settings, `players`); the text scales with the interface size. Each player can
  hide their own name, other players' names, monster names and badges in the settings window
  (Display, Names); until they choose, the game's default holds. "Others may see my gear" is
  there too.
- **Targeting rules (B5.5b)**: with targeting on, the own swing plays when the server
  swings, never at the key press (only the server knows the weapon's reach, and it swings
  at once when an enemy is in it, so the wait is one round trip; without targeting the key
  swings at once); `combat.attack-refused` shows "No target" or "Too far away"
  (the server sends it once a second at most). A tap or click on a friendly player
  selects them (the ring is the friend colour); a tap or click on the one already selected
  opens the player menu, as do a long press (500 ms, finger held still) or a right click
  on any friendly player, which leave the target as it is, and a tap on a friend the server
  will not select (too far, down), so the menu stays reachable for anyone on screen; Tab cycles enemies only.
- **The player menu**: click (computer) or tap (phone) another player (the second time, once
  they are the selected target). A small menu opens
  next to them (`#player-menu`); on a phone a sheet near the bottom with finger-sized buttons.
  It shows the name and level and only the entries that apply now. Entries are a registry
  (`playerActions` in `game/player-menu.ts`): a module adds an entry with a check, so the menu
  names none; today profile, whisper (chat), add and remove friend, block and unblock
  (friends) and party invite (parties); guilds, trade, fame, duel and report add theirs when
  they are built (report shows only when a hook registers it). The server checks every
  action: the menu only hides. A click on a player selects them, a click on the selected player opens the menu, and
  nothing is attacked by it; a click on a monster does what it did. Escape, a click outside or walking away closes it.
- **Profile** (`#profile-window`): name, level, job, guild, the look drawn from the paperdoll
  and worn gear unless the player turned that off; the server answers only for a player on
  the same map or a friend.

`window.mmorpgDebug.world.players` (`tagOf(entity)`, `playerOf(entity)`) and
`mmorpgDebug.playerActions` / `playerBadges` are there for tests. Tested in
`test/player-menu.test.ts` (the registries) and `tests/e2e/player-menu.test.ts` (two players on
a computer and a phone).

## The side on the name tag (B8.1)

When the server runs `factions`, a small `FactionClient` (`@mmorpg/module-factions/client`)
keeps the sides it sends as the character enters and the side of each body in view
(`factions.tag`, side 0 when the body leaves view). `Factions` (`src/game/factions.ts`) draws
the side's name in its colour over every body that has a side, the player's own included,
above a party member's name. The server decides who has which side; the client only draws.
`window.mmorpgDebug.world.factions.tagOf(entity)` is there for tests; unit tests are
`test/factions.test.ts` and `modules/factions/test/client.test.ts`.

## Stats, skills and item tooltips (B6.12)

`game/player-windows.ts` keeps the stats and skills windows' state (`usePlayerWindows`) and
asks the server over HTTP: `GET /api/characters/:id/stats` and `/allocate` and `/reset-ap`,
`GET /api/classes/:id/advancement` (the base stat minimums of the jobs the character can
advance into), `GET /api/skills/:id/window` and `/learn`. The skill bar is told over the
existing `skills.hotbar-set` message. The server decides every spend and learn; the windows
only show what it answers and read again after each action, as the level changes and (the
stats) every 3 seconds while open.

- **Stats** (`ui/StatsWindow.tsx`, `#stats-window`): C on a computer (rebindable, listed with
  the game keys), the Stats button (`#equipment-stats`) in the equipment window (the phone's world bar has no room). Level, EXP, gold,
  `#stats-ap` (`data-ap`), the stats in their groups (`.stat-row[data-stat]`), with `+` and
  `+5` buttons for allocatable stats (`.stat-add`, `.stat-add-many`) and what one AP adds. A
  job's base stat minimum shows beside the stat (`.stat-needs`, `data-short`) in red while
  the stat is short of it. A reset button (`#stats-reset`, asks twice) shows only when the game
  sets `windowResetGold`. A stat's tooltip lists its base and modifiers.
- **Skills** (`ui/SkillsWindow.tsx`, `#skills-window`): K or the Skills button
  (`#equipment-skills`, beside Stats in the equipment window). A tab for each job of the lineage (`.skills-tab`, the newest first) with the
  points left in it (`#skills-points`). Each skill (`.skill-row[data-skill]`) shows its level of
  the maximum, a Learn or Raise button (`.skill-learn`, off while the server would refuse, with
  the reason as its title), the prerequisites (`.skill-prereq`, `data-met`) and a tooltip
  (`data-tip`) with the description, cost and what the next level changes. A learned skill is
  dragged onto a skill bar slot on a computer; on a touch screen its card's "Put on the skill
  bar" (`.card-bar`) opens the bar menu with it, and "Skill bar" beside the points
  (`#skills-edit-bar`) opens the menu to take things off. B5.4e: the window has a fixed size; the tabs, points
  and hint stay put and only the list (`#skills-list`) scrolls, by wheel and by finger, with
  neither reaching the world. The server lists only the skills of each job's tab, and not the
  ones not learned unless the game's `showUnlearned` setting says so. A skill without icon art
  shows the first letter of its name in a frame; names wrap, never cut. A click or tap on a
  row opens its card (`#skill-card`: icon, name, kind, master level, description, cost, what
  raises it, `.card-current` "Current level N" or "Not learned" with that level's numbers,
  `.card-max` "Max level M" with the highest level's, numbers named as in the editor's level
  table); beside the window on a computer (no bar button: the row is dragged), in place of the
  list on a phone, where `.card-bar` opens the bar menu and `.card-close` is "Back". Pressing the row
  again or the card's close hides it.
- **The bar menu** (`ui/BarMenu.tsx`, `game/bar-menu.ts`, `#bar-menu`, B5.9k): on a touch
  screen, the one way onto the skill bar. The skills window's `.card-bar` and the bag card's
  "Put on bar" open it with the thing in hand; `#skills-edit-bar` opens it with nothing in hand.
  It shows the three bars side by side (`.bar-menu-bar`), each with its five round buttons
  (`.bar-menu-button`, `data-slot`, `data-kind`, `data-ref`) where the arc's circles stand
  around Action on the screen (read from `phoneLayout()`), the Action button's place as a faint
  ring and the bar's number where the page switch is, each button showing what its slot holds.
  A tap puts the thing in hand on that button over whatever was there (`skills.hotbar-set`);
  Take off (`#bar-menu-off`) makes a tap empty a filled button, and with nothing in hand the
  menu is only that. The bars are as large as the window's room allows, a button at most 80
  screen pixels. The X or Escape closes it and the window it came from opens again (not when
  another window's opening closed it). A computer has no menu.
- **Item tooltips** (`game/item-tooltip.ts`): hovering an item shows `#item-tip`: name, grade,
  level, description, each stat, and for equipment the change against the worn piece of the
  same type (green for a gain, red for a loss, `data-tone`). A finger held on the slot shows the
  same text plain (`data-tip`, HoldTips).
- **Storage** is the bag's window while a keeper has it open (B6.2, `#inventory-storage`); it
  already has the slots, gold and fee, so B6.12 adds nothing to it.

Tested in `packages/client-web/test/item-tooltip.test.ts`, `modules/skills/test/skills.test.ts`,
`modules/characters/test/stats.test.ts` and `tests/e2e/player-windows.test.ts` (a computer
spends AP, sees the minimum, resets, learns skills by job, drags one to the bar and compares
gear; a phone spends AP, learns and puts a skill on the ring with two taps).

## Touch controls (B5.9c) and the phone HUD (B5.9d)

On a touch screen the game takes the arrangement of TWOM's phone game (owner, 8 November),
in our own art and style (landscape only: `TurnPhone` asks a phone held upright to turn).
A computer keeps the classic layout and its keys (owner, pc-layout-and-keys); nothing here
changes them.

```
 [Menu face] LV 1  HP 25/25  MP 10/10                       gold  $
 [Shop]                [target]  [Clear]                     (Chat)
 [Party, if on]
 [tracker]                                              [Slot 1 < >]
                                                            (s)(s)
                                                         (po)(s) (s)
 [D-pad]   chat line / chat line / chat line ...      (pick)(po)(ATTACK)
 ===================== EXP  0.00% =================================
```

- **One layout table.** Every place comes from `packages/shared/src/ui/layout.ts` (see
  that package's README for the format) through `ui/layout.ts`: `useSlotProps(id)` gives a
  component its `data-slot` and its style, measured against the overlay's size and the safe
  area (a probe element reads the `safe` insets back as numbers; a resize, a new interface
  size and `orientationchange` measure again). No HUD component writes `left` or `bottom`
  itself, and nothing reads another element's size: what must follow another element reads
  the table. A player's own changes are `useUi().layoutOverrides` (empty until B4.11). On
  a safe area smaller than the table was drawn for (560 by 268 interface pixels) every size
  and distance shrinks together (`fit`), so the whole HUD fits a 780 by 360 phone at the
  largest interface size. Tests find elements by `data-slot`.
- **Top left**: the round Menu button (`#menu-button`, `data-slot="menu"`) shows the
  player's face, cropped from the character's own drawing (`paintSelfHead`, next to
  `paintSelf`; a plain round button until the art is in) and opens the 3-column grid
  (Stats, Equipment, Bag, Skills, Quests, Party, Friends, Mail, and **Settings**: Settings
  has no button of its own on a phone in the world). Beside it in one row, no box: the
  level (`#hud-level`), the HP bar and the MP bar with numbers (`data-slot="stats"`). Under
  Menu the Shop spot (`data-slot="shop"`) and the Party spot (`party`); the quest tracker
  (`#quest-tracker`) is beside them (its phone place only; its code is B5.9e's).
- **The HUD button registry** (`ui/hud-buttons.ts`): `registerHudButton('shop', { icon,
label, open })` puts a round button in the Shop spot and returns the function that takes
  it out. With nothing registered the spot stays empty and draws nothing. The cash shop
  (B7.11) will register its button here, as a module's client code; there is no cash shop
  yet, only NPC shops. (Tests register one through `mmorpgDebug.hudButtons`.)
- **Top right**: the gold (`#hud-gold`, the money bag icon of the loot art, read again every
  two seconds from the stats route) and under it the round Chat button (`#touch-chat`).
  `DungeonHud`, the boss bar, the target frame, `#touch-clear` (beside the target frame) and
  the hint box have their own places in the table, so nothing overlaps.
- **Bottom left**: the D-pad (`#touch-dpad`) in place of the stick: four arrows round a
  middle; a finger on an arrow walks that way, on a corner or between two arrows the
  diagonal, sliding the thumb turns the walk, holding keeps walking (`dpadVector`, eight
  ways, a diagonal as long as a straight walk). It feeds the same `touchInput.steer` as the
  stick. The Interface tab's "Movement control" (D-pad, Joystick; `ui.move_control`) brings
  the stick (`#touch-stick`, same place) back.
- **Bottom centre**: the chat's last lines (`#chat-peek`, about five; "Chat lines on the
  screen", 0 to 8, `ui.chat_lines`) as faint text with a soft shadow and no box, over the
  world's notices and the portal and talk buttons (`#world`, wrapping upward), over the thin
  EXP bar (`#hud-exp`, `ExpBar compact`, with its percent) along the very bottom edge. New
  lines show without opening anything. Tapping the lines or the Chat button opens the
  expanded chat upward in the middle (`#chat-window`: tabs, history, channel picker, input and
  Send; it reuses `Lines`, `Tabs` and `Input`); tapping outside it (`#chat-backdrop`) or its
  Close folds it back. The phone's keyboard: the window lifts by how far the visual viewport
  is shorter than the page (`useKeyboardLift`) and shrinks above it, so the input stays in
  sight.
- **Bottom right** (as TWOM's): the large Action button (`#touch-attack`, 72 px: crossed
  swords over the word "Action", the same translucent round style, no coloured ring) in the
  corner; exactly five skill circles (`arc-0` to `arc-4`, 44 px) round it from the left to
  straight above; Pick (`#touch-pickup`: an up arrow over "Pick up") straight above Action;
  and the page switch (`#touch-page`: the word "Slot" with the page in a small circle,
  `#touch-page-now`, and the next page's number in a small circle above it,
  `#touch-page-other`, which a tap goes to, round to the first) left of the arc. There are no
  potion circles: the potions are bar slots 6 and 7, the first two circles of the arc's
  second page. Page n of the arc shows bar slots n times 5 and on; the page is kept per device (`ui.skill_page`). The server tells the client how
  many slots the bar has (`skills.hotbar` carries `size`, the `hotbarSlots` setting), and
  touch pages reach all 15 (three pages of five, the actions `hotbar.1` to `hotbar.15`);
  buttons past the bar (a game whose `hotbarSlots` is under 15) are dimmed and do nothing. On a touch screen (phone or tablet) there are no text context
  buttons with key names: Action talks, enters and opens, and Pick up picks up (its
  `data-near` is 1 while an item is in reach); notices are in `#world`, above the chat lines,
  beside the arc.
- **No Party button on the screen** (and no setting for one, B5.9h): Party opens from the menu.

- **When they show** (`ui/touch-layout.ts`): the settings window's Controls tab has
  "Touch controls": Automatic (the default: on where the screen's main pointer is a finger,
  `pointer: coarse`), On or Off, kept on the device (`ui.touch`). The phone layout of the
  HUD (B5.9) follows the same choice. The turn-the-phone prompt and the phone's background
  rule still ask the device itself, so forcing touch on changes neither.
- **One input** (`game/touch.ts`): the touch screen is an input device like the keyboard
  (design 2.8). `TouchInput` holds the stick's vector and the actions the buttons hold;
  `Inputs` joins it with the keys (the vectors add up to at most full speed, and a key and
  a finger on the same action make one press and one release). The game reads actions
  only, so it cannot tell a finger from a key. Every press has its release: a finger the
  system takes, the page hidden or losing the focus, or the controls going away all end
  what was held.
- **The stick** (a setting; the D-pad is the default): analog, any direction, with a small
  dead zone; a half push walks at about half speed and facing follows, as with keys. It keeps
  steering when the thumb slides past its rim.
- **The attack button**: holds `attack` (one swing, as the attack key) and `target.engage`:
  the server keeps hitting the chosen enemy, or the nearest one (the cycle key's pick),
  until it falls or the player walks away (owner, combat-targeting-input). One press; a
  held button sends nothing more.
- **The skill arc** is five skill bar slots (a page: slots 1 to 5, then 6 to 10, ...), and
  the potions are slots 6 and 7 (`hotbar.6`, `hotbar.7`: the second page's first two circles), with the same cooldown sweep, charges, shade and lit
  state as the PC skill bar. An attack skill, a charge or a channel acts as the finger goes
  down and repeats or is let go as a held key does (owner, combat-fight-rhythm); a buff, a
  toggle or an item acts on a quick tap. An item on a slot is used through
  `Hud.setItemUse`, which inventory's item use fills (B6.3: `inventory.use-item`, a potion
  drinks at once), and shows how many the bag holds.
- **Press and hold** (`ui/HoldTips.tsx`): a finger held still for 450 ms on a tap button
  (a potion, Pick up, a skill cast once) shows its tooltip (name, level, cost) and then does
  nothing when lifted, so a player can read it first. Action and repeating skills are held to
  play, so they never show one. The same works for anything with a `title` or `data-tip`
  (no hover-only interactions, design 2.15.2). The browser's long-press menu and text
  selection never open on the game.
- **Targets**: a tap on the game picks as before (B5.5), and a thumb on the stick or a
  button does not spoil it: each finger on the game is followed on its own, and two at once
  are a pinch, never a tap. A tap where there is no target (the ground) clears it, and so
  does a tap on the target again (owner, 14 November); nothing else, no walking there. The
  target panel and its Clear button show only when the game switches targeting's
  `targetPanel` on (off by default, on every device: the monster's own name and HP bar show),
  in their slot at the top. Monsters can be tapped once they are drawn (B5.9b).
- **Readable in both themes** (owner, 14 November): every touch control and round HUD
  button (Menu, Chat), the HP and MP tags and the map coordinates are drawn in one pair
  (`control` in `ui/theme.ts`, the theme's button colours): a solid fill and the ink of the
  label and the ring, which contrast in light and dark; lit or open, the two swap. Nothing is
  see-through, so the world never shows through a button.
- **Pinch to zoom**: two fingers on the game move the camera nearer or farther within the
  mouse wheel's range. Never the interface size.
- **The pick-up button** holds the `pickup` action that loot's pick-up key has (B5.7).
- **Size and the safe area**: the controls have their own size (Controls size, B5.9e; the
  interface size no longer changes them) and sit inside the safe-area insets. At 100% on a
  780 by 360 phone, and at 200% on an 844 by 390 one, every control is on the screen.
- **Phone-sized windows** (`PHONE_WINDOW`, `PHONE_BODY` in `ui/touch-layout.ts`): in the
  touch layout a window opens at the top right under the menu, never wider than the screen
  nor taller than what is left below, and its body scrolls. The bag and equipment windows
  use it; the player windows (B6.12) are meant to.
- **Dragging and fitting windows** (B5.9e; `ui/GameWindow.tsx`, `ui/window-drag.ts`,
  `ui/windows.ts`). Every game window, and the settings window, is dragged by its title bar
  with a mouse or a finger (pointer events, `touch-action: none` on the bar; a press on a
  button in the bar is the button's). It stays whole on the screen, under the menu bar at the
  top; if the screen shrinks or turns, the CSS places keep at least part of it in view. The
  place is kept per window, per device and per orientation (`mmorpg.window-spots.landscape`
  and `.portrait` in the browser's storage; the older single key is read as landscape). A
  window is never taller than the screen below its top: its frame is a column whose body
  scrolls (wheel, finger). "Reset window positions" is in the settings window's Interface tab.
  A phone window that is the width of the screen (no `phoneWidth`) moves up and down only,
  and a window that opens full screen on a small phone stays so where the screen is too small.

The controls are plain shapes and text until the artist's skin exists (owner,
engine-drawn-shapes, ui-skin). Not built here: moving the controls or the joystick's side
(design 8.1 says touch layouts are editable; left for B6.12's window work), a chat button
(chat is B7.x), and an icon on each button (artist art). `window.mmorpgDebug.touch` is the
touch input. Tested in `tests/e2e/touch.test.ts` (on a phone by touch only: walk, attack,
cast and drink; the PC layout and the setting; every control at 150% on a small phone;
multi-touch, the ground tap and pinch) and `test/touch.test.ts`.

## Themes (B4.10)

The look of every window comes from a theme: the server's `/themes/theme` (module `themes`)
says which theme the game uses, and `game/theme.ts` puts its colours and fonts on `#ui` as
`--ui-*` variables, with `data-theme` and `data-mode` attributes for tests. The windows read
them through `ui/theme.ts` (`theme.panel`, `theme.button`, `theme.barHp` and so on, `mix` for a
see-through panel), so no window holds a colour of its own, except what is drawn over the world
(damage numbers, touch controls, the boss bar, the loading title). The HP and MP bars take the
theme's bar colours; any other bar keeps the colour its resource gave it. Without a server
(the demos) the look is Classic.

The Interface tab of the settings window has **Colours**: Light, Dark or Follow my device
(`ui.color_mode`, dark until the player chooses), and, when the game marks themes available,
a **Theme** list (`ui.theme`) of those. Both apply live and are remembered on the device; in
the world `attachThemes` (`game/theme.ts`) also keeps them on the server per character
(`themes.choose`, `themes.chosen`), so they follow the character to any device. The fonts are declared by `game/theme.ts` from `@mmorpg/module-themes/client`
(`fontFaceCss`), so a font downloads only when a theme uses it. Tests:
`tests/e2e/ui-themes.test.ts`, `tests/e2e/settings-window.test.ts`.

## The game as an app a phone installs (B9.3)

Getting to the editor (B9.3b): an installed phone app has no address bar, and `/editor/` is
inside the game's scope, so the game is the one app on a phone. The settings window's Interface tab shows
**Open the editor** (`EditorLink` in `ui/Settings.tsx`, `core.editor.open`) to an account the
server's `GET /api/editor/access` says has a view, edit, publish or settings right; it goes to
`/editor/` in the same window. Players, and servers without the editor, show nothing. The
installed game also leaves `game.appRuns` in storage (`markGameAppRuns`), so the editor in a
browser tab knows the game app is there. The game's service worker leaves `/editor/` alone
(`tools/pwa`), so an editor address opened in the game app loads the editor.

The server serves the web app manifest and the icons (`/api/editor/app/game.webmanifest`,
`/api/editor/app/icon/*`, from the editor's Phone app settings); `index.html` links them and sets
`theme-color`, the apple meta tags and the apple-touch-icon. The game installs full screen and
sideways.

- `src/pwa/index.ts` (imported first by `main.tsx`, so the browser's early install prompt is not
  missed): the install store, the service worker's registration, `useInstallOffer`,
  `useUpdateReady`, `refreshApp`. The logic is in `packages/shared/src/ui/pwa.ts` and tested there.
- `ui/InstallOffer.tsx`: the **Install the game** button where the browser has
  `beforeinstallprompt`, and on iPhone and iPad Safari a card with the two steps (Share, then Add
  to Home Screen; lucide's Share icon). On the login screen it has an **x** and stays dismissed
  (localStorage `game.installDismissed`); in the settings window (the Interface tab) it is always
  there to be found. Never inside an installed app (display-mode standalone, fullscreen or
  minimal-ui, or iPhone's `navigator.standalone`). Its text is `INSTALL_STRINGS`
  (`core.install.*`).
- The service worker (`tools/pwa/service-worker.js`, written by `vite build` as `sw.js` with the
  build number, plus `offline.html`) keeps only the shell, in the cache `game-shell-<build>`: the
  files of `bundle/` and `fonts/`. Those are cache-first. A page comes from the network, with the
  offline page when the server cannot be reached. The API, `/assets/*` (game content), the
  WebSocket, other writes, requests with a token or a query and answers with a cookie are never
  touched or kept; B3.10b's IndexedDB cache stays the only content store. A new build installs
  beside the old one and waits until a page sends `skip-waiting` (see "Updates by themselves");
  the build before keeps its cache and answers too, so a page still open on it goes on loading
  its scripts, styles and fonts, and the builds before that are deleted when the new worker
  activates. `brand/` (the loading screen's art) is part of the shell.
- **The loading screen and updates by themselves (B3.10c).** `index.html` carries Painter's
  loading screen inline (markup and style, put there by `tools/loading`, so it shows before
  any script): Kichi the tuxedo cat (the credited frames in `assets/brand/kichi`, copied to
  `brand/kichi/` by the build, whole-number scales, pixelated) as the logo and the walking
  mascot over a bar, the name (the game's own name, from the server's manifest, once known; empty
  before), one status line, the build. It follows `prefers-color-scheme`, follows the player's own light or
  dark choice, stands the cat still on its first frame for reduced motion, leaves by itself
  after 20 seconds if no script ever runs, takes the 1x frames on a short screen (under 520 px high) and fits
  phones, iPads and PCs. It goes (fades) once the first screen is ready to draw (sign-in,
  character list, or what says why there is none) and the start check is done, and at the
  latest after 12 seconds. The start check (`registerServiceWorker(...).settled` in
  `packages/shared/src/ui/pwa.ts`) reads `build.json` beside the page fresh (3 s bound),
  registers the worker, looks for a newer one once and waits up to 5 s for an install; a newer
  worker takes over at once, and when the server's build is newer than the page's own (the
  page came from a cache) the page reloads once (a mark per build in sessionStorage: never a
  second time; with no storage, never by itself). Offline, no worker, `?sw=off`, the dev
  server: it ends at once and the game displays. **No prompt on opening**: the banner is only
  for a page already open when a build arrives, learning of it from the worker's
  `updatefound`, from `build.json` read again when the connection comes back after a drop and
  when the page becomes visible (at most once a minute), or from the server's
  `minClientBuild`. A page not in the world (sign-in, character list, creation) then loads
  it by itself through the loading screen (status Updating); a page in the world shows the
  banner (`#update-banner`), Refresh applies it, and it applies by itself the next time the
  page is not in the world. A first install for a new scope is not an update, even when the
  worker of another scope controls the page. With the website at the front, the game's page
  at `/client/` unregisters the worker an earlier version registered for `/` (the website's
  front page does the same in its generated script); never the editor's, Painter's or its own.
- Registered only in a production build, on https or localhost. Skipped with `?sw=off` for a visit (an
  installed worker keeps running), and a build made with `VITE_SERVICE_WORKER=off` writes no
  `sw.js` and unregisters a worker an older build left. The dev server never
  registers it.
- Tests: `tools/pwa/service-worker.test.ts` (the worker's rules, run in a sandbox),
  `tools/loading/vite-plugin.test.ts`, `packages/shared/test/pwa.test.ts`,
  `pwa-start.test.ts` and `splash.test.ts`, `tests/e2e/web-apps.test.ts` (Chromium: manifests,
  Chrome's installability check, worker, offline page, install offers) and
  `tests/e2e/web-update.test.ts` (the loading screen at phone, iPad and PC sizes, a new build
  taken behind it, the banner only in the world, the worker at `/` retired).

## Controller support (B5.9g)

Gamepads work through the browser's Gamepad API (the standard mapping: Xbox, PlayStation,
Switch Pro and generic pads). `platform/gamepad.ts` (`GamepadPoller`) reads them once a frame
in `main.tsx`'s frame loop and feeds client-core's `GamepadInput`, which `Inputs` combines
with the keys and the touch screen, so game code reads the same actions. The pad that was
used last drives; a toast says when one connects or goes (`LiveWorld.announce`). The layout
(`padBindings` in `store.ts`, kept under `controls.pad`) is described in client-core's README.
`game/pad.ts` has the button names by kind of controller (`core.pad.btn.<kind>.<button>`), the
game's default layout merged over the engine's (`GET /api/controls/layout` from the `controls`
module, fetched at start and as the player enters the world: `loadGameLayout`) and `usePad`
(a controller was the last thing used, so `actionKey` in `ui/keys.ts` gives the HUD's slots
button names such as `A` or `LT+X`, and key names after the mouse or keyboard). The right
stick's cursor moves the target to the nearest monster, NPC or player drawn that way
(`Targeting.cursor`, `game/pad-target.ts`).

The settings window's Controls tab has two pages (`ui/ControllerTab.tsx`): Keyboard/Mouse (the
key list as before) and Controller: the slots as boxes in the shape of a controller, with CSS
lines, the L and R quick slots above, Move and Cursor on the sticks, D-Pad Slots, and a tile
for every action (all `KeyBindings` actions, grouped as the key list groups them, plus the
controller's own). A tile is dragged onto a slot, or picked and then the slot; a slot dragged
onto another swaps them. Nothing is kept until Confirm; Default, Clear all and Cancel work on
the page's copy. Icons are lucide-react's (`ui/pad-icons.ts`).

While any `role="dialog"` window is open and the pad was used last, the pad is in its menu
mode (`ui/focus.ts`): the D-pad and sticks move a visible focus ring (`data-pad-focus`)
between the controls of the front window, A uses the control (sliders and lists change with
left and right), B sends the Escape every window closes on, LB and RB switch the tabs and
Start opens the pad menu (`ui/PadMenu.tsx`: the menu bar's windows and Settings). Tests:
`test/gamepad.test.ts`, `tests/e2e/controller.test.ts` (a fake pad: `navigator.getGamepads` is
replaced in the page).

## At `/` or at `/client` (W0w)

With the server's website mode on, the game is served at `/client/`. One build serves both: `src/game/app-base.ts` reads
the base from the page's own address, so the emailed links (`/client/account/verify`), the cleaned address after them
and the service worker's scope (`/client/`, never the website's pages) follow. Its files stay at the paths the pages ask
for (`/bundle/...`, `/assets/lpc/...`).

## Sign in with Kichi (K6)

On a game hosted on the Kichi hub the login screen shows `#kichi-sign-in` ("Sign in with Kichi") first and the largest button, above the email and password form (`KichiButton` in `ui/GameScreens.tsx`); the other providers follow. When the creator turned email and password off (`passwordSignIn: false` from `GET /api/accounts/oauth/providers`) only the buttons show.

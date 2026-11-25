# Running the engine from source (developers)

This is for people working on the engine's code. To host or play the game, use the
KichiCreator Server app instead: [docs/server-app.md](server-app.md).

## From source

Requirements: Node 22, pnpm 10, and Docker (or a local PostgreSQL 16).

```sh
pnpm install
pnpm dev            # Postgres in Docker, the server and the browser client, reloading on change
curl localhost:3000/healthz
```

Without Docker, point `DATABASE_URL` at your own Postgres 16 and run
`pnpm --filter @mmorpg/core dev`. Copy `.env.example` to see every setting.

A server is a test server unless `SERVER_ROLE=live` (B4.8b): build and try the game on a
test server, with **Play from here** in the map editor, then move it to the live server as
one file with the editor's **Transfer** tab (admins with two-step sign-in).

To put the game online, the repository's `Dockerfile` builds one image with the server, the
game client and the editor on one port, and `railway.json` deploys it on Railway on every
push: see [Deploy on Railway](deploy.md) (B9.0b).

### Try it in two browsers (M3)

1. With `pnpm dev` running, run `pnpm db:seed` once in another terminal, then restart
   `pnpm dev` so the server loads it. The seed publishes the starter field as map 1 and a
   starting kit that places new characters on it. On an empty database,
   `GAME_WORLD=opening pnpm db:seed` publishes the real game instead (modules/opening: the
   Beginner, the five stats, weapon types, the EXP table and the monster kit so far), and
   `GAME_WORLD=demo pnpm db:seed` the demo world (a town, a meadow and ruins with monsters,
   the Warrior, gear and hints; modules/demo-world). New characters start in that game's
   first map.
2. Open http://localhost:5173 and choose **Create an account**.
3. You play at once (B3.1c: play first). Development sends no email: the server log prints
   the mail, and its `/account/verify?token=…` link confirms the address, which trading,
   mail, password resets and editor roles will need. Sign-in with Google, Discord and others appears on
   the login screen once a provider is turned on under **Settings → accounts → signIn**.
4. Create a character (choose body, skin, hair and shirt) and press **Play**. Walk with WASD
   or the arrow keys. Other players see you as you were made.
5. Do the same in a second browser or a private window with another email. Each player sees
   the other walk.

`http://localhost:5173/?demo` shows the M2 demo instead: 100 paper-doll characters on the
starter field, no server needed. The other demos (the garden, the town square, a room), the
settings menu (frame rate 30, 60 or 120, resolution, the frame-rate overlay) and how to
build the demos as static files for a phone are in the
[client's README](../packages/client-web/README.md).

### The editor (M4)

M4 acceptance (`tests/e2e/m4.test.ts`): a designer builds a map from scratch, links it to
the starter field with portals both ways, gives the new text its English, publishes, and a
player walks from the field into the new map, across it and back.

1. Give your account an editor role:
   `pnpm console accounts.role '{"email":"you@example.com","role":"publisher"}'`
   (`designer` edits; `publisher` also publishes and rolls back). Staff roles count only
   once the account's email is confirmed: open the link from the mail in the server log, or
   run `pnpm console accounts.verify '{"email":"you@example.com"}'`.
2. Open http://localhost:5174 and log in with the same account.
3. **Content** lists every content type the enabled modules register. Pick one, then a row
   or **New row**; the form is generated from the type's schema. Saving a row someone else
   changed since you opened it shows both versions. Maps need their edit lock.
4. **Maps** lists the maps and creates new ones. A map opens in the map editor under its
   edit lock: tiles (brush, rectangle, fill, autotile), height and ramps with a live 3D
   preview, collision, regions, portals, undo and redo (Ctrl+Z, Ctrl+Y), copy and paste
   (Select, then Ctrl+C and Ctrl+V at the pointer), a minimap, and Save (Ctrl+S) for the
   chunks that changed. Tool keys: B, R, F, A, E, I, H, P, C, G, S, O, J, U, W.
   Buildings (B2.18): the **Roof** tool (U) builds a house over the footprint you drag:
   choose hip or gable (and which way a gable's ridge runs), the walls' height, the pitch
   (pixels the roof rises per tile) and the roof's height (lower than the pitch allows leaves
   a flat cap or deck), the roof tiles for slopes, eaves and the flat top, and the wall tile
   (its wall face makes the walls; "None" puts a roof over open ground that players walk
   under; its gables close in the roof tile's own wall face). It raises the footprint, clears
   ramps, decorations and upper tiles on it, makes it solid and lays the roof as one undo
   step; a footprint dragged past the map's edge stops at the edge. Shift-drag takes roofs
   off. The **Wall** tool (W) puts the chosen tile at the foot of a building's front (south)
   wall: a door or a window, whose upper half the tileset stacks on it (the **Walls** paint
   layer works with every tile tool). Doors lead somewhere through a portal placed with the
   Portal tool on the street in front of them, such as into the house's room, a map of its
   own whose walls are raised ground topped with the dark wall top. The 3D preview lights the
   map with its sun, so slopes show their shades; the **Roofs** and **Walls** overlays show
   them on the 2D map.
   The **3D view** choice in the map bar puts the live 3D view **beside the map** (the default:
   58% of the map's centre at first, to the right of the 2D canvas, with a handle that drags,
   moves with the arrow keys, resets on a double-click and has a button to fold the view away;
   folded, it draws nothing until shown again), **in the side panel** (at its top, above the minimap), or **off**. Its overlay has
   **Follow the pointer** (the camera looks at the tile under the pointer, else the map view's
   centre) and **Reset camera**. The side panel's left edge drags to resize it (220 to 720 px)
   and its Minimap and On this map sections fold; the browser remembers all of these.
5. **Assets** uploads images and sounds (checked by their contents, not their names), tags
   and previews them, and makes a tileset from an image: choose the cell size, then mark
   tiles solid, give them a height, a ramp, a wall face, a tile stacked above it on walls,
   animation frames or an autotile border. A map picks its tileset in the map editor, and painting a flagged tile applies its
   flags. **Object sets** import an atlas made elsewhere (the PNG and its JSON, such as
   `packages/client-web/public/assets/lpc-objects/demo-objects`) or pack chosen images into
   one; mark each object solid or flat. The map editor's **Object** tool places them (Shift-click
   removes one); a solid object paints collision under its foot, kept by Save. The game draws a
   map's own tileset and its objects once published.
6. **Sprites** edits the sprite definition (frame size, animations with rows, frames, timing,
   loop, fallback and whether they are attacks, and the layer draw-order tables per animation
   and direction) next to a previewer: put any LPC part and palette on any layer (for either
   body type), pick an animation and direction, play or scrub frame by frame,
   hide layers and see the draw order.
7. **Stats** lists the stat definitions with their formulas, opens one in the generated form,
   and shows a test character's values from the drafts, following the level and base values
   you set.
8. **Classes** shows the job tree; a job opens in the generated form with its growth and
   AP-gain tables, beside the job lived level by level from the drafts (job, EXP, AP, and
   each stat's average and range), advancements included.
9. **Audio** keeps the sound library (upload OGG, MP3 or WAV, play at the sound's volume and
   pitch) and the playlists, edited in the generated form and played as the game plays them,
   track after track with the playlist's crossfade.
10. **Text** lists every string the game shows (module strings and the string keys content
    names), each locale's text, and what is missing per locale; translate in place, add a
    locale, or filter to what is missing.
11. **Publish** shows what changed since the live version with author and time, validates,
    publishes, and rolls back to any of the last 20 versions.
12. **Settings** (B4.2c, `admin` only, with two-step sign-in: the tab offers to set it up)
    is all configuration in one place: every module's settings (the legal names and contact
    are under **accounts**), the server's config over its environment (rate limits,
    maintenance, mail, proxy hops; some are marked "applies after a restart"), and secrets
    such as the mail password and the sign-in providers' client secrets (each provider shows
    its redirect address to copy into its console), which are entered, replaced or cleared
    but never shown. A
    saved change applies at once and goes in the audit log. Secrets need `SECRETS_KEY` in
    the server's environment (`openssl rand -base64 32`); keep it safe, since without it the
    stored secrets cannot be read. The database address and the key stay in the
    environment.

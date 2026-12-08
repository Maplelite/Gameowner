# v83 stack (Cosmic server + browser client)

This repo runs a Global MapleStory v83 server and plays it in a browser. Both
halves are upstream projects, added here as pinned submodules:

| Path | Upstream | What it is |
| --- | --- | --- |
| `cosmic/` | [P0nk/Cosmic](https://github.com/P0nk/Cosmic) | v83 server emulator (Java 21 + MySQL, AGPL-3.0) |
| `web-client/` | [nmnsnv/maplestory-wasm](https://github.com/nmnsnv/maplestory-wasm) | v83 client compiled to WebAssembly, serves the page and bridges WebSockets to the server's TCP ports (AGPL-3.0) |

Clone with submodules:

```bash
git clone --recurse-submodules <repo-url> gameowner
cd gameowner
```

## Ports

| Port | Service |
| --- | --- |
| 8000 | browser client page (`web-client/web/server.py`) |
| 8080 | WebSocket → TCP proxy (`web-client/web/ws_proxy.py` → `127.0.0.1:8484`) |
| 8765 | asset streaming for the client (`web-client/web/assets_server.py`) |
| 3000 | gateway: page + assets + game socket on one port (`deploy/gateway.py`) |
| 8484 | Cosmic login server |
| 7575-7577 | Cosmic channels (world 0) |

## Run it with Docker (recommended)

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

Then open <http://localhost:8000/web/index.html>. The database is created
automatically (`cosmic`), schema and seed data are applied by Cosmic on first
start.

## Run it natively on Linux

Requirements: Java 21, MySQL 8 (empty root password, database `cosmic`), Python 3.9+.

```bash
# 1. database
mysql -uroot -e "CREATE DATABASE IF NOT EXISTS cosmic CHARACTER SET utf8mb4;"

# 2. server (first build takes a few minutes)
cd cosmic
JAVA_HOME=/path/to/jdk-21 ./mvnw -Dmaven.test.skip clean package
JAVA_HOME=/path/to/jdk-21 java -Dwz-path=./wz -jar target/Cosmic.jar

# 3. client services (page, proxy, asset streaming, single-port gateway)
deploy/web.sh up     # creates deploy/.venv and starts all four
# or by hand: python3 web-client/web/server.py, web/ws_proxy.py --ws-port 8080,
#             web/assets_server.py --port 8765 --directory .
```

`web-client/web/config.json` may be left as-is (all `null`): the page then talks
to the assets server on `8765` and the proxy on `8080` of the same host.

## Game assets are not included

The WASM client renders from `.nx` files that cannot be redistributed. To play,
put your own v83 `.nx` set in `web-client/assets/` and build the client once:

```bash
cd web-client
./scripts/docker_build_wasm.sh      # or ./scripts/build_wasm.sh with Emscripten + CMake
```

The upstream README explains how to convert v83 `.wz` files to `.nx`
(`./scripts/wz-converter/convert.sh`). Server-side data (`cosmic/wz/`) ships with
Cosmic, so the server runs without any extra download.

## Client assets and build

The browser client needs a set of `.nx` files that are made from the game's
binary `.wz` archives. Cosmic's `cosmic/wz/` folder cannot be used for this: it
is server-side XML with canvas sizes but no bitmap data, so nothing can be
rendered from it.

```bash
# 1. convert your own v83 client .wz files (plus a v153+ UI.wz) to .nx
deploy/nx.sh /path/to/v83/Client     # builds NoLifeWzToNx, writes web-client/assets/*.nx

# 2. build the WASM client (Emscripten 4.0.21, as in web-client/docker/builder.Dockerfile)
./deploy/patch-client.sh                        # our mobile hooks (idempotent)
cd web-client && ./scripts/build_wasm.sh -j4     # writes build/JourneyClient.{js,wasm}
```

Emscripten comes from `.cache/tools/emsdk` (`emsdk install 4.0.21 && emsdk
activate 4.0.21`); CMake is available as `deploy/.venv/bin/cmake`. The page
loads `/build/JourneyClient.js` and streams the `.nx` files from
`web-client/assets/` through the asset server, so both steps are required before
the client can show a login screen.

Where the archives come from: the Internet Archive keeps the GMS setups by
version range (`GMSSetup93-133`, `GMSSetup146-157`, `GMSSetup158-169`,
`GMSSetup170-178`, `GMSSetup179-183`) and the v83 client set (`wzData`, or
`GMSSetup146-157/GMS0153` for a full v153 client). Each setup is a WinZip split
archive: the `.exe` plus `.z01`–`.z04` parts. The archives are a ZIP stream, so
individual `.wz` files can be pulled out of the part that holds them without
extracting the whole client.

The minimum is the game archives (Base, Character, Effect, Etc, Item, Map, Mob,
Morph, Npc, Quest, Reactor, Skill, Sound, String, TamingMob) from v83 plus one
newer `UI.wz`. `UI.wz` must be **v154–v168**: v153 has no
`Login.img/WorldSelect/BtChannel/layer:bg` node (the client logs a warning and
stops after login), and v169+ crashes the client with `length_error: vector`
when logging in. The v170–v178 packages do not contain `UI.wz` at all.

The whole set can also be a modern one; see the next section.

## Modern (v154) assets

`deploy/import-v154.sh` replaces the client's assets with a full GMS v154 set,
so every map, mob, NPC, item, skill and song the client draws is modern data:

```bash
deploy/import-v154.sh               # downloads, converts and installs into web-client/assets
cd web-client && ./scripts/build_wasm.sh -j4
```

It pulls each `.wz` out of `GMSSetup146-157/GMS0154` on the Internet Archive with
HTTP range requests (`scripts/wzpick.py`), converts it with the same
`NoLifeWzToNx` build `deploy/nx.sh` uses, deletes the `.wz` again and moves the
`.nx` into `web-client/assets/`. Sizes on disk after a full import: Map 3.4 GB,
Mob 2.7 GB, Skill 1 GB, Character 0.9 GB, Effect 0.7 GB, Npc 0.5 GB, UI 0.4 GB,
the rest under 0.2 GB each.

`Sound.nx` stays v83: the v154 archive converts to 1.6 GB and the client stalls
opening it (it fetches the first chunk and never asks for another), so only the
music is older than the rest.

Two things make modern ids work in the v83 client:

* `scripts/wzpick.py` resolves entry offsets inside the self-extracting first
  part: they are relative to the zip stream after the `.exe` stub, not to the
  file, so it locates a real local header first and derives the base from it.
* `SkillData` reads a skill from the image of `id / 10000` rather than the first
  three digits, which is the same thing for 7 digit v83 ids (1001004 →
  `100.img`) and the only thing that works for 8 digit modern ids (23101001 →
  `2310.img`).

The v83 server keeps its own `cosmic/wz` XML, so gameplay stays v83: the modern
id range is bigger than the server's data, and modern-only stances, weapons and
body layers log `Unhandled ...` warnings while everything v83 knows renders. The
asset list is fine as-is; only the server-side data is a v83 subset.

Verified against a running stack (Cosmic + the WASM client in headless Chromium):
login, world and channel select, character select and entering a field render
from the v154 set, the character walks, and a mob fight works. Fields checked:
101020000 (modern tiles plus its Slime mobs) and 101010102 "The Tree That Grew
III", where a Dark Stump next to the spawn portal showed its HP bar and a damage
number when the character attacked. The custom mobile page (`/web/mobile/`) boots
on the same assets, logs in and reaches the world select with its stick and pads.

### v83 images that v154 deleted

A v154 `Map.nx` only holds the fields that existed in 2014 (2252 of the
server's 5262), so most of the v83 server's maps came up black: the client draws
a field from `Map.nx` alone. `scripts/nxmerge.py` writes an NX file that is the
union of the modern one and the v83 one, with the modern image winning wherever
both have the same name, and `deploy/merge-v83.sh` applies it to `Map.nx`:

```bash
deploy/merge-v83.sh                 # Map only, from downloads/wz-v83/83
FILES="Map Npc" deploy/merge-v83.sh # any other category as well
```

`deploy/import-v154.sh` calls it at the end of an import, so a full modern asset
set is merged without a second command.

It needs a v83 `.nx` set (`deploy/nx.sh` writes one from a v83 client; set
`V83_DIR` if it lives somewhere else). The merged `Map.nx` is 3.5 GB: the 17.7
million nodes and 75,715 bitmaps of both files, with 3,761,668 nodes and 1,711
bitmaps coming from v83. `deploy/merge-v83.sh` records which v83 file it used in
`<file>.nx.merged-v83` and skips a file that is already merged, so re-running it
is cheap.

The result is that 101030404 "East Rocky Mountain V" — a black screen with a
plain v154 `Map.nx` — is in the map file again with its v83 tiles, as is every
other field the server knows. `Map` is the only default because it is the only
file that loses a lot: measured against the server's data, Mob, Skill, Item,
String, Character and Reactor miss at most a handful of event-only images (28
mobs, 3 reactors, 2 Etc images), and merging `Npc` adds 10 images, because the
v83 client set only covers 1620 of the server's 6962 NPC ids either way.

### Modern maps and mobs on the server, balanced to pre-Big Bang

The client draws the modern set; the server reads its own v83 XML. Modern
content therefore exists server-side only if it is converted and added, and the
balance target is v83: a level 30 mob from 2014 must hit, take and reward like a
level 30 mob from 2009. Two pieces do that.

`scripts/nx2xml.py` writes the XML the server reads for any image in a `.nx`
file (tree, ints, floats, strings, vectors, canvas sizes; no pixels or audio):

```bash
python3 scripts/nx2xml.py --nx web-client/assets/Map.nx \
    --image Map/Map1/100020300.img --out data/server-wz/Map.wz/Map/Map1
```

`scripts/prebb.py` measures the pre-Big Bang curve from the complete v83 mob set
(`downloads/wz-v83/83/Mob.nx`) and rewrites converted mobs to it:

```bash
python3 scripts/prebb.py derive        # writes data/balance/prebb.json
python3 scripts/prebb.py apply --mobs data/server-wz/Mob.wz
```

```text
wrote data/balance/prebb.json: 300 levels (1-300, measured to 131), boss x6.05 hp, x3.69 exp
  lv 1   hp 8       exp 3      pad 12    acc 20   eva 0
  lv 30  hp 870     exp 60     pad 100   acc 75   eva 12
  lv 70  hp 15000   exp 270    pad 245   acc 130  eva 26
  lv 100 hp 58192   exp 2911   pad 468   acc 204  eva 37
  lv 120 hp 115000  exp 5750   pad 605   acc 215  eva 41
```

`data/balance/prebb.json` is the balance definition: per-level medians of hp,
exp, physical and magic damage, both defences, accuracy and avoidance, measured
from the 353 v83 field mobs at levels 1-131. Only non-boss field mobs feed the
curve. Expedition bodies (`88xxxxx`) and event or PQ content (`9xxxxxx`) are
left out, and so are bosses wherever their id sits, because Papulatus and
Pianus (`85xxxxx`) are bosses inside the field id range: taken as field mobs
they put 13 million HP and 47355 exp on level 120. Bosses use a measured 6.05x
hp and 3.69x exp over the same-level field mob instead.

A level with one or two mobs is interpolated between the closest levels that
have at least three, so a lone odd mob (the level 69 field mob with 60000 HP
between mobs of 13000 and 15000) cannot lift every level above it. Levels past
the measured range keep going at the growth rate of the curve's last 30 levels
instead of being clamped to a single top row: level 150 has 218822 hp, level
200 695642 and level 250 2211474, against 141000 at the measured top (131).
`apply` keeps the modern level, body, attacks, element and drops and moves only
those stats. It also repairs what later wz versions changed: the `mobType`
string (`"1N"`) becomes an int, and `maxMP`, `undead`, `eva`, `PDDamage` and
`MDDamage` are filled in.

`deploy/import-server-content.sh` does a map at a time: it finds the map image,
converts it, converts the mobs, npcs and reactors that map spawns when the
server lacks them, rebalances the new mobs, and copies into `cosmic/wz` only
what is not there yet.

```bash
deploy/import-server-content.sh 100020300 100020400
# restart the server afterwards
```

A mob the server already has keeps its v83 stats, which is the point: a modern
map that spawns the level 7 mob `1210100` gets the v83 level 7 mob, and only
mobs that did not exist in v83 are rebalanced to the curve.

`tools/MapPlayProbe.java` loads a map the way a player entering it does
(`MapFactory.loadMapFromWz`), spawns everything the map lists and checks every
spawn and the spawn portal against the map's footholds:

```bash
cd cosmic
javac -nowarn -proc:none -cp target/Cosmic.jar -d ../tools ../tools/MapPlayProbe.java
java -Dwz-path=./wz -cp target/Cosmic.jar:../tools MapPlayProbe 100020300
map 100020300: foothold x -5040..0 y -1585..0
  spawn portal 0 at (-2893,-1561) ground=true
  mob 2220100 'Blue Mushroom' lv 20 hp 350 at (-4589,-1106) on foothold=true
  ...
  58 mobs spawned, 58 of them on a foothold
```

`tools/MapProbe.java` reads the result back through the server's own wz reader
(run it from `cosmic/`, it needs `config.yaml`):

```bash
cd cosmic
javac -nowarn -proc:none -cp target/Cosmic.jar -d ../tools ../tools/MapProbe.java
java -Dwz-path=./wz -cp target/Cosmic.jar:../tools MapProbe 100020300 2220110
100020300 (Map/Map1/100020300.img): portals 5, life 30, reactors 0, bgm Bgm00/RestNPeace
mob 2220110.img: lv 15, hp 250, exp 26, pad 82, mad 0, acc 45, eva 5, boss 0
```

Rates are the other half of the balance. World 0 (Scania) runs at 1x exp, meso,
drop, boss drop, quest, fishing and travel in `cosmic/config.yaml` instead of
Cosmic's 10x defaults.

Still v83 numbers: items, drops, skills, quests and mob attacks come from the
server's `Item`, `Character`, `Skill`, `Quest` and `Mob` XML, a modern map's
drops that point at items the server does not have are not imported, and maps
are added by id list rather than wholesale.

## Mobile UI

`ui/mobile/index.html` is our own game shell. `deploy/web.sh up` mirrors it into
`web-client/web/mobile/`, so it is served at
`http://localhost:8000/web/mobile/` next to the stock page at `/web/index.html`.
It is a single self-contained file: no build step and no extra dependencies.

On a phone it gives you a virtual stick (left/right walk, up/down climb), nine
action pads, a text dock for the login form and chat, fullscreen, and a rotate
hint in portrait.

The nine pads are configurable: the sliders button in the top bar opens **Key
config**, where you pick a slot and then the key it sends (arrows, Alt/Ctrl/Shift,
Enter/Esc/Space/Tab/Backspace, A-Z, 0-9). Layouts are stored per device in
`localStorage`, default to JUMP/ATK/MENU/CHAT plus five empty slots, and Reset
restores that. Taps are forwarded to the game as mouse presses, and the dock
replays typed text as the `keydown`/`keypress` events GLFW expects. On a desktop
it hides the pads and shows the keyboard legend instead.

Two switches are explicit and nothing is inferred from the hostname, the
protocol or the window width:

| Switch | What it does |
| --- | --- |
| `?preview=1` | page, asset stream and game socket all on this origin (what `deploy/gateway.py` serves), pads on |
| `?touch=1` | pads on, endpoints as `config.json` says |
| `PreviewMode: true` in `config.json` | the same as `?preview=1` for every load |

A coarse pointer still turns the pads on by itself, so a phone or tablet works
without a flag; `?touch=0` overrides that. The gateway's `/` redirect already
carries `?preview=1`, so a preview URL is playable as it is.

The game needs three endpoints (the page on 8000, the asset stream on 8765 and
the game proxy on 8080), but a hosted preview publishes one port per chat.
`deploy/gateway.py` puts all three behind that port: plain HTTP is forwarded to
the page server, a WebSocket whose first message is JSON goes to the asset
server, and any other WebSocket goes to the game proxy. Page and both sockets
then share the page's own HTTPS origin, and `/` redirects to
`/web/mobile/?preview=1`.

`deploy/web.sh up` starts it along with the other three (`GATEWAY_PORT`, 3000 by
default) and `deploy/web.sh down` stops it; run it by hand to put it on another
port:

```bash
deploy/gateway.py --port 3000     # page on 8000 must be up already
```

A pad is a real held key: keep your finger down and the client keeps receiving
the key down, which is how you hold an arrow to walk or keep attacking. To fire a
skill or use an item from a pad, drag it out of the in-game skill book or
inventory and drop it on the pad. The pad then shows `SKILL` or `ITEM` and the
dropped id in **Key config**, and pressing it triggers exactly that action; an
empty pad picks up a key from the number row so it is usable straight away.

The game still renders at 800x600; the shell only scales the canvas. Two
quirks are baked in because the client depends on them: touch has to send a
mouse move before the press (otherwise every tap lands at the cursor's last
position), and the boot loader listens to `console.log` because the asset layer
reports progress there rather than through `Module.print`.

## Classes

`data/classes/` holds the class definitions we add on top of v83, one file per
class. Each file lists the class's job tiers and every skill with the numbers we
want (damage per line, lines, targets, MP, range, duration, cooldown) plus the
modern skill id the name and icon come from. `scripts/classdata.py check` guards
the file and `scripts/classdata.py icons` pulls the skill icons out of a modern
`Skill.nx`:

```bash
python3 scripts/classdata.py check data/classes/mercedes.json
python3 scripts/classdata.py icons data/classes/mercedes.json \
    downloads/v154full/Skill.nx data/classes/icons
```

The modern wz data itself is not in the repository (see above). `scripts/wzpick.py`
pulls a single `.wz` out of a split GMS setup on the Internet Archive without
downloading the whole client, and `scripts/nxread.py` reads the converted `.nx`
so names, ids and icons can be inspected:

```bash
python3 scripts/wzpick.py list Skill String          # central directory of GMS0154
python3 scripts/wzpick.py get String.wz String.wz    # one file, over HTTP ranges
python3 scripts/nxread.py list downloads/v154full/String.nx Skill.img
```

Skill ids follow the v83 layout: a skill lives in `<id / 10000>.img`, so
`23101001` belongs to job `2310`. `wzId` keeps the id the icon and name were
taken from when the two differ.

## Hosting on a Linux server

### PIC must be off while using the browser client

`cosmic/config.yaml` has to run with `ENABLE_PIC: false`. The browser client
sends a hard-coded PIC of `1010` when a character is selected and offers no way
to type a different one, so with PIC enabled the login server rejects the
selection and the client sits on the character screen: the Start button reacts,
but no channel connection is ever opened. With PIC off the server reports PIC as
disabled, the client selects the character directly and connects to the channel.

Run the stack on the server (Docker or native, as above), then point the client
at the machine's public address:

```bash
./deploy/host.sh game.example.com          # or a public IP
./deploy/host.sh game.example.com --tls    # behind a TLS proxy
```

That writes `web-client/web/config.json` with the proxy and asset-server
addresses and prints the checklist. Open ports **8000**, **8080** and **8765**
to players (8484/7575-7577 stay private behind the proxy).

For a permanent install, copy the units to systemd:

```bash
sudo cp deploy/systemd/*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now gameowner-cosmic gameowner-web-page gameowner-web-proxy gameowner-web-assets
```

The units assume the repo is at `/opt/gameowner`, the JDK at
`/opt/gameowner/jdk-21`, the venv at `deploy/.venv` and a `gameowner` user; edit
the paths if yours differ. `journalctl -u gameowner-cosmic -f` follows the
server log.

## Logging in

Automatic registration is on: type any new username/password at the login
screen to create an account. The seeded admin account is `admin` / `admin`,
PIN `0000`, PIC `000000`.

## Configuration

Server rates, worlds, channels and features live in `cosmic/config.yaml`
(`exp_rate`, `meso_rate`, `drop_rate`, `channels`, ...). Restart the server
after editing it.

## Legacy game

`legacy-game/` holds the earlier hand-written TypeScript game. Nothing in the
v83 stack uses it; it is kept only for reference.

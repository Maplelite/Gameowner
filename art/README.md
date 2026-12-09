# Map art

Every tile and every map object sprite from `web-client/assets/Map.nx`, saved as
PNG. 3,948 tile images and 49,834 object images, 53,782 files in total.

## Layout

```
art/tile/<set>/<unit>/<frame>.png
art/obj/<set>/<group>/<image>/<frame>.png
```

For example `art/tile/GL_NLCrenew.img/enH0/0.png` is frame 0 of tile `enH0`
in set `GL_NLCrenew`, and `art/obj/darkMage.img/bossRoom/back/0/0.png` is
frame 0 of the `back` object in the `bossRoom` group.

Frames are the image's own frame names (`0`, `1`, `2`, ... for tiles, `0`,
`E0`, `E1`, ... for objects). The PNG is the canvas at its natural size, with
transparency kept.

`index.json` lists every file:

```json
{"kind":"obj","file":"obj/darkMage.img/bossRoom/back/0/0.png","image":"0",
 "group":"darkMage.img/bossRoom/back","frame":"0","width":1024,"height":768}
```

## Browse it

`browse.html` is a page that reads `index.json` and shows the images as
thumbnails. The search box matches any part of the path, so `bush` finds every
object that has `bush` in its name. Click an image to see it at full size, to
download it, or to copy its path.

The page loads `index.json` and the PNGs with `fetch`, so it needs a web server.
From the repository root:

```bash
python3 -m http.server 8010            # then open http://localhost:8010/art/browse.html
```

`art/browse.html` is one file with no build step and no dependencies. A tile or
object over one million pixels is not loaded as a thumbnail, because it would
use too much memory. Click it to load it in the viewer.

### Published page

`.github/workflows/pages.yml` copies `art/` to GitHub Pages on every push to
`main`. After that push, the same page opens on a phone at:

```
https://maplelite.github.io/Gameowner/art/browse.html
```

The site is 883 MiB and 53,782 files, under the 1 GB Pages limit but close to
it. Do not add the `Back/` backgrounds there.

## Rebuild

```bash
python3 scripts/extract_map_art.py              # add missing files
python3 scripts/extract_map_art.py --force      # rewrite all files
python3 scripts/extract_map_art.py --only tile  # tiles only
```

The script reads the NX file directly. It needs `scripts/nxread.py` and the
LZ4 shared library (`liblz4.so.1`).

## Notes

* Tiles are map floor pieces. Objects are the props a field places: trees,
  houses, signs, and also many large background pieces the map data uses.
* The placement point of each image (`origin`) is not in this asset set, so
  `index.json` gives only the name, size and frame.
* Map backgrounds (`Back/`) are not here: they are 5.6 GB of raw pixels.
* These files come from the game's own assets. Do not use them outside a
  MapleStory fan project.

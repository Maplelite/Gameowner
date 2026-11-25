# App icon

`icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and `apple-touch-icon.png` are made
by `tools/make-icons.cjs`, with nothing drawn: "KC" over "PAINTER", set in **Press Start 2P**
(`font/press-start-2p-latin-400-normal.woff2`, from npm `@fontsource/press-start-2p` 5.3.0),
Copyright 2012 The Press Start 2P Project Authors, SIL Open Font License 1.1 (`font/OFL.txt`),
used unmodified, in KichiCreator's colours (its website's night #1b1f2a and lamp gold #e7c35a),
over a faint paw print: Tabler Icons' filled **paw** (`../icons/paw-filled.svg`, MIT, unchanged).

# Loading screen

`slime.png` is copied unchanged from the KichiCreator game's monster art
(`packages/client-web/public/assets/lpc-monsters/slime.png` in mmorpgmaker), from **[LPC]
Monsters** by **Charles Sanchez (CharlesGabriel), bagzie, bluecarrot16**, commissioned by
Pierre Vigier (pvigier), CC-BY-SA 3.0 and GPL 3.0:
https://opengameart.org/content/lpc-monsters. The loading screen shows its walk to the right
(row 4, four 64 px frames).

# Workspace background

`paw-trail.svg` places four copies of the **paw** icon (filled) from
[Tabler Icons](https://tabler.io/icons) 3.51.0 (npm `@tabler/icons`), MIT License, Copyright
(c) 2020-2026 Paweł Kuna (licence in `../icons/LICENSE`), as a diagonal trail. The icon's paths
are unchanged; only their placement and turn are new. The app shows it faintly behind the
canvas.

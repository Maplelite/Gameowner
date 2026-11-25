# Requests from mmorpgmaker to the pixeleditor session

**Closed (owner, 11 November, 12:07 pm PST: "Pixeleditor is done- you are the admin the swap is for you to make. Pixel editor did all its going to do.").** pixeleditor is finished; these are done here by the admin instead (PLAN W0k, W0z).

The website (the Kichi Game Hub and the Kichi Creator Hub) and Painter come from the owner's
pixeleditor repository (Maplelite/pixeleditor), copied into `vendor/pixeleditor/` at a pinned
commit and never edited here. What the engine side needs changed in those pages is asked here,
for the owner to pass to the pixeleditor session (or for that session to read from this file).

## P1. Kichi is the Carysaurus tuxedo cat (owner, 11 November 2026)

The owner: "For the loading stuff and logo on website I actually want to use this cat- this is
Kichi." And: "Not kichi in the test game, this is kichi creator mascot." So this is KichiCreator's mascot (the website, the hubs, loading), not a character in the test game. The cat is **Black Tuxedo Cat Sprites with Animations** (free version) by Carysaurus,
https://carysaurus.itch.io/black-tuxedo-cat-sprites, in this repository at `assets/brand/kichi/`:

- `Tuxedo-Idle.png`: 576 x 48, 12 frames of 48 x 48, standing, facing right.
- `Tuxedo-Run.png`: 288 x 48, 6 frames of 48 x 48, running, facing right.

Wanted: the website's logo and its loading animation use this cat in place of today's LPC cat
(`hub/assets/kichi-icon.png` and `hub/assets/monsters/kichi-tuxedo.png`): the logo from an idle
frame, the loading animation from the run or idle frames, scaled by whole numbers only so the
pixels stay sharp. Credit it in `hub/assets/CREDITS.md` and show the credit line where Kichi
appears: "Kichi the cat: Black Tuxedo Cat Sprites by Carysaurus (carysaurus.itch.io)".
Licence (from the artist's other cat packs; to be confirmed on the tuxedo page): use in free and
commercial projects with credit; the files may not be redistributed or resold as assets, so they
are used only as the site's mascot, never offered as art to game makers.

Once it lands in pixeleditor, mmorpgmaker syncs `vendor/pixeleditor/` to that commit.

## P2. The help section reads the engine's guides (PLAN W0z)

The creator hub's `#/docs` page (today a fixed list in `hub/src/pages/docs.js`) shows the
engine's guides from mmorpgmaker's `docs/guide/`, served by the game server (for example
`GET /api/docs` for the list and `GET /api/docs/<id>` for one guide as Markdown or HTML), each
only once it is published. The engine side builds the routes in W0z.

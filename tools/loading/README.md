# tools/loading

The loading screen of the game and the editor (B3.10c), the design of Painter's `#splash`: the
logo, the name, a track with the walking mascot above a bar, one status line and the build.
`vite-plugin.ts` puts the markup and the style into the app's `index.html` (so it shows before
any script loads) and copies the files to `brand/` beside the bundle, with `brand/CREDITS.md`:
Kichi the tuxedo cat (`assets/brand/kichi`, Black Tuxedo Cat Sprites by Carysaurus, unchanged;
the logo is the first idle frame and the mascot the run frames, scaled by whole numbers, pixelated,
the 1x frames on a screen under 520 px high) and the Press Start 2P font (OFL). It follows
`prefers-color-scheme` (or the player's own light or dark choice, read by a tiny inline script from the
localStorage key in `colorModeKey`, the game's only; dark when none is stored) and
`prefers-reduced-motion` (the cat stands on its first frame). With no script at all (the bundle gone
or throwing) the style alone takes the screen away after 20 seconds, so it can never stay for ever. The script side (status, name, fade, the
bound) is `packages/shared/src/ui/splash.ts`.

Options: `name` (HTML, empty for the game until its manifest names it), `label`, `build`,
`colorModeKey` (optional).

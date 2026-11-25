# Block gsite: a game's website is the game's own site, never a copy of the hub

Owner, 14 November, with a phone screenshot of a new hosted game's address (aok.kichicreator.com):
"WHY IN THE FFUUUUUUCK IS THE GOD DAMN GAME WRBSITE THE SAME AS THE FUCKI G HUB". The game's address
showed the hub's front page: "Pixel worlds, made by players", "Play games made by players", "Browse all
games", "Make a game", "1 game, 0 playing now, Free to play", a Spotlight list with the game in it.

The cause: every server with a website (website: true) serves packages/website/index.html at /, the hub's
own app; on a server that is not the hub front (a hosted game, a creator's own game) it shows the hub's
front page with "this server's one game" as its only card (packages/core/src/net/website.ts `card`,
website-hosted.ts header). The engine also has a game website app of its own, game.html with
src/gamesite/ (PLAN H7x: home, news, play, guides, wiki, rankings, community, support, terms, privacy,
themed in the console's Website tab), but no server serves it at a game's address, and its data comes from
a hub API (/api/sites/current) that the game's server does not have.

Owner, minutes later: "EVERY GAME GETS ITS OWN CUSTOMIZABLE WEBSITE NOT A GOD DAMN COPY OF MY WEBSITE"
and "Its a god damn tangled mess". So the hub's site and each game's site are two separate things, and
no route below may show a game inside the hub's app.

What to build:

1. Every game gets its own customizable website: the game website app (packages/website/game.html with
   src/gamesite/), which its makers edit in the console's Website tab (its theme, its sections, its news,
   guides, wiki, rankings, community, support, terms and privacy pages). At a game's own address (a hosted
   game on the hub, and a creator's own game server with its website), `/` serves that app, never
   index.html. index.html (the hub's app) is served only by the hub front (kichicreator.com).
2. The game website app gets its data from the game's own server: add the read routes it needs there (the
   site's theme and sections from the Website tab, news, guides, wiki pages, rankings, the game's name,
   cover, version, players online, playable or why not), replacing the /api/sites/current call to a hub
   API the game's server does not have. The Website tab's settings live with the game (each game has its
   own database) and are saved through the game's server; find where the Website tab saves today and move
   it there if it is elsewhere. A new game starts with a plain default site (its name, cover, Play, an
   empty news list) that its makers then customize.
3. Nothing of the hub on a game's site: no "Play games made by players", "Pixel worlds, made by players",
   "Browse all games", "Make a game", hub game or player counts, Spotlight, "Kichi Game Hub", the hub's
   nav (Games, News, Docs, Create, Find a game, Lumens) or the hub's footer. The one link to the hub is the
   Kichi account (sign in, account page), as one Kichi account already does.
4. The creator console (Games, Account, Admin, each game's panel at #/app/...) lives only at the hub
   (kichicreator.com). Owner, 14 November, with a screenshot of aok.kichicreator.com/#/app/games/...
   showing "buzzardmustard's games", Games, Account, Admin and the game's panel on the game's address:
   "What the FUCK". At a game's address, #/app and every other route of the hub's app is not served; a
   link to manage the game goes to the hub's address for it (kichicreator.com/#/app/games/<id>).
5. What a game's site does today moves into the game website app and keeps working, with its tests: one
   Kichi account (signed in from the hub, the game's Account page showing the Kichi account, sign out),
   the account pages a mail links to (confirm, reset, new device: #/account/...), Forgot your password,
   /play, /editor/, /painter/, the old /client links, maintenance and offline states. Port these into the
   game website app; do not serve the hub's app for them. The hub front is unchanged.
6. Tests that fail today: an e2e in Chromium at a PC and a phone size that opens a hosted game's address
   and checks that the game website app is served (its own markup), that the game's name, Play and a
   section set in the Website tab show, and that none of the hub's texts or nav above are there, and
   that aok-style addresses with #/app/games/... and #/app/admin show no part of the console; then that
   a change saved in the Website tab shows on that game's site and not on another game's. Run the e2e files
   that load a game's website (hub-kichi-sign-in, hub-account-mail, hub-beta-path, website, web-apps,
   hub-game-panel), updating their selectors to the game website app, and the layout check that no element
   leaves the screen at the phone and PC sizes.

Add nothing else. Ask nothing: where a detail is open, take the plain choice a player expects of a game's
own website and write it in the PR notes.

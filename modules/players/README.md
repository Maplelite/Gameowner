# players

Who is on the player's map, for name tags and the player menu (B7.6b), and a profile on
request. Social layer; requires `characters` and `core-world`; `classes`, `inventory` and
`paperdoll` are optional (a profile shows a job, worn gear and the look when they are there)
(Review D76). It keeps nothing in the database: the roster of each map is rebuilt as players
arrive, and the player's "others may see my gear" choice lives as long as the player is in
the world (the setting `shareGear` is what it is until the player says otherwise).

## What it sends

- `players.roster`: the players on the map (the player too) with their name, level, the
  **facts** other modules added, and how the tag looks: a staff role's text and box colours,
  a label ring's frame and colour, and badge ids. A full list on arriving on a map, then
  changes only. Facts are read again every `factsMs`.
- `players.style`: the game's name tag look (the settings below), as the player enters and
  whenever the settings change.
- `players.profile` answers `players.profile-ask`: name, level, job, the facts, the look
  (paperdoll's wire form) and worn gear when the player allows it. Never an account, email,
  gold or bag. Refused (a string key, no data) for a player who left, and for a player on
  another map unless a profile check lets the viewer through. `players.profile-ask` is
  limited to 2 a second and `players.share-gear` to 1 a second (the security audit lists both).

## Extension points (the api)

Other modules add to a player; players names none of them:

- `addFact(key, provider)`: a small labelled value (`party` from parties, `guild` when guilds
  are built). The client's menu checks read them.
- `addProfileCheck(key, check)`: a way to be allowed to look at a profile from another map
  (friends adds "they are friends", Review D77).
- `addBadge(key, provider)`: a badge id beside the name (honor ranks, B8.1b). The client's
  `playerBadges` registry says how each id looks; the editor's `badges` rows can change that.
- `addTagStyle(key, provider)`: a worn label ring's frame picture and name colour (B6.13).

## Settings (the editor's Settings screen)

- `nameTags`: the colours of one's own name, other players, party, friends and the guild
  line; text size; the box colour and how solid it is; show the level; show the guild; and
  what shows by default (own name, other players' names, monster names). A player can still
  hide each in the settings window.
- `staff`: each staff role (admin, gm, designer, publisher, any other role) with its own name
  colour and box colour and an optional badge id. The first listed role a player has decides.
  Other clients receive only the colours (and the badge id), never the role or the account.
- `badgesOn`: badges for the whole game on or off; `badges`: how each id looks (a short mark
  or a picture from the asset library, and a colour). Each faction's rank badge has its own id,
  so each is edited on its own (the ranks come with B8.1b). A player can hide badges too.
- `shareGear`, `factsMs` (read at start, so a change applies after a restart; the settings
  screen says so). The others apply at once when saved.

## Tests

`test/players.test.ts`: the roster, facts, the tag look, staff colours (the role never sent),
badges and rings, profiles (gear shared or kept back, private data absent, another map refused,
a friend allowed through the real friends module), the rate limit.
`tests/e2e/player-menu.test.ts` is the browser test (computer and phone).

# The website redesign (owner, 17 November)

The owner's chosen design for the game's website (`packages/site`), drawn as a mockup on
claude.ai before it is built: https://claude.ai/artifact/HyfAnPVfwAh7MKAdx2PmtT (private to the
owner). The artboards "Alternative: mobile, Kakele-style flow" and "Mobile: menu open" are the
approved ones; "Game homepage redesign (own-game)" is an older desktop try. The owner asked for the
layout of https://kakele.io/ on a phone, kept in our own theme and art.

## The mockups in this repository

`docs/site-redesign/` holds every mobile page as a plain HTML file, opened in a browser at phone
width: `home.html`, `menu.html`, `news.html`, `rankings.html`, `events.html`, `guide.html`,
`forums.html`, `signin.html`, `signup.html`, `account.html` and `admin.html`, with their art in
`art/` (credits in `art/CREDITS.md`). They are mockups to build `packages/site` from, not the site.

## What the owner asked for

- No repeated scroll frames. The scroll art is used once, for "Ready to play?" at the bottom, with
  room above and below its content.
- The whole page sits on the village (the town map, `assets/art/town.webp`), with no dark fade.
  Only the screenshots band has a dark background.
- The game's name: **KichiTale** large in gold pixel letters, with **New world; 2nd chance** small
  below it. Never the two run together as one title.
- **Play now** is large black pixel text with a pulsing gold glow (the game name's gold, `#f2cf63`),
  at the top and in "Ready to play?". No box. The pulse stops under `prefers-reduced-motion`.
- Wood is never stretched over a large area: the stretched plank looks bad. The top bar is the
  framed plank from the scrolls-and-blocks sheet; text over the village goes in small dark boxes.

## The page, top to bottom (mobile)

1. Top bar: the framed wooden plank, "KichiTale", and a Menu button.
2. Hero over the village: the name and subtitle, the glowing Play now, "Free · in your browser ·
   PC & phone", a Make an account link, and the status (online, players, version) as small tags.
3. "See the world": swipeable screenshots of the game on a dark band, with page dots.
4. Notice board (keep it as it is): pinned paper notes on the plank board; news in cream with a red
   pin, events in green with a green pin. News and events share the board; no separate events box.
5. About the game: the heading and one line in small dark boxes, then a rail of six hanging shop
   signs (Fight, Gear up, Loot, Craft, Quest, Party up), each name and caption in a small box.
6. "Ready to play?": the one scroll, with the glowing Play now.
7. Footer: hanging cloth banners for Discord (blue), Reddit (orange) and the newsletter, each with
   its pixel icon, then Terms, Privacy and the copyright, on a see-through dark strip.

## The menu

A side drawer from the right (where the Menu button is), dark wood, its header the same plank as
the top bar with a gold Close button. The page stays visible, dimmed, on the left. Inside: the wood
plank links (Home in gold when current; News; Events, Rankings, Guide and Forums with a SOON tag),
then **Admin panel** in gold with an OWNER tag, shown only to the owner (as the Admin link is today,
`state.tools.server`), then Sign in and Sign up side by side. No Play now in the menu.

## The art and its credits (add to `packages/site/assets/CREDITS.md` when built)

| Art                        | From                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------- |
| Hanging shop signs         | Tuomo Untinen, `lpc-hanging-signs.png` in `assets/lpc-packs/lpc-submissions-merged`                   |
| Sealed scroll (newsletter) | Tuomo Untinen, `items1.png` in `assets/lpc-packs/lpc-submissions-merged`                              |
| Top bar plank              | `ui/scrollsandblocks.png` in `assets/lpc-packs/lpc-farming-tilesets-magic-animations-and-ui-elements` |
| Discord and Reddit icons   | Pixel icons the owner supplied in the chat (17 November); not yet in the repository                   |
| Village, plank, scroll     | The site's own art, already credited in `packages/site/assets/art/CREDITS.md`                         |

## The other pages (mobile, 17 November)

Every page shares the top bar, the village background and the banner footer. Forms and lists sit
on pinned paper notes; groups of them on the plank notice board. Names and numbers in the mockups
are placeholders in brackets.

- **News**: the notice board as a page, with All, News and Events filters and "Older news".
- **Rankings** (C5 in docs/team/plan.md; B7.13): boards for Level, Class, Fame, Honor, PK, Quests,
  Professions, Guilds, Dungeons and Citizens; a search note (name, class, world, as rankings are per
  world: owner-answers "worlds"); the top 10 with each character's sprite (made from the game's own
  LPC parts), rank, class, guild and level, gold, silver and bronze for the first three; Previous and
  Next. When signed in, "Your characters" at the bottom of each board shows the player's own
  characters with their rank there, highlighted.
- **Events**: Now on, Coming up and Past; each event a note with when and its rewards.
- **Guide**: a search box, "Start here: Your first hour", and topic notes (Classes, Skills, Maps,
  Monsters, Items, Quests).
- **Forums**: New topic, and the categories as notes with topic counts and the latest topic.
- **Sign in** and **Make an account**: the forms on a pinned sheet.
- **Your account**: Play now, your details, a "Your tools" board (Editor, Painter, Admin panel),
  Sign out and Delete your account.
- **Admin panel** (owner only): Game and Website tabs; Status, Announce, Updates, Backups, Players
  online and Log as pinned cards on the board.

## Status (owner: "push current and pause", 17 November)

Mobile mockups done for every page. Next: the desktop versions, then building it into
`packages/site`. Nothing is built yet.

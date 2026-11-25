# titles

Titles under a character's name (C5; owner, 18 November).

- Content `titles.title`: the title's text and colour, and how it is earned (`rule`): the top
  places of a board (`board`, `top`; checked each day, lost on dropping out), a level reached
  (`level`), a number of quests done (`quests`), one quest done (`quest`), a boss defeated (`boss`),
  or given by an item, an event or a game master (`given`, the effect `titles.grant`, the command
  `titles.grant`). All but board titles are kept for good.
- The boards are level, class (a job's level board), fame, honor, PK, quests and professions; each
  owner module gives its top places (characters `ranks.top`, pvp `top`, quests `top`, crafting
  `top`).
- A player shows one earned title, or none (`titles.show`, in the Character window); players reads
  it as the name tag's `title` fact, and chat reads the news (`onNotice`).

Tables: `titles_earned`, `titles_shown`. Gameplay layer.

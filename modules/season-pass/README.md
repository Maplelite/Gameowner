# season-pass

A free seasonal pass (owner, 18 November).

- Content `season-pass.season`: a season's name (its theme), the day it starts (UTC), how many days
  it runs (61, two months), its levels (50), the pass EXP per level and the points each level
  gives. Seasons may not overlap.
- Content `season-pass.reward`: an item on a season's list, its price in points and how many times
  a character may take it.
- Content `season-pass.quest`: a quest (daily, weekly or seasonal) and the pass EXP it gives each
  time it is done while a season runs.
- Play gives a little pass EXP too (monsters `killExp`, crafting `craftExp`), up to `playCap` a day.
- The window opens from the Quests window; points buy rewards into the bag in one transaction.

Tables: `season_pass_progress`, `season_pass_claims`. Gameplay layer.

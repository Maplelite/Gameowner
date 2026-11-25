# hot-time

Scheduled boosts on a weekly calendar (owner, 18 November).

- Content `hot-time.slot`: the day of the week and the minute it starts (UTC, so every player sees
  the same moment), how long it lasts (an hour by default), and its boosts in percent: EXP, drops
  and gold from monsters, and crafting EXP. Two hot times with the same boost may not overlap.
- EXP, drops and gold reach loot as a rate source; crafting EXP is read with `percent('craft')`.
- Players are told when one starts and ends: a banner, a chat line (chat reads `onAnnounce`) and a
  pill on the HUD while it is on. The website's Events page reads `GET /api/hot-time/schedule`.
- The editor's Hot time tab is the weekly calendar (click to add, drag to move, a default week of
  four a day at 00:00, 06:00, 12:00 and 18:00 UTC).

Settings: `enabled`, `announce`. Gameplay layer.

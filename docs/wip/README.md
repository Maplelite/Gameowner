# Saved work in progress

Blocks still in their worktrees are saved here as patches, so a lost container loses nothing and
the branch itself stays green. First written when the owner paused the build on 30 October;
refreshed at check-ins while a block is open.

| Block              | Patch                      | Base commit | State when paused                                                                                                                |
| ------------------ | -------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------- |
| B4.2b bulk editing | [b4.2b.patch](b4.2b.patch) | `fe355ed`   | 31 October, 15:40 UTC: built, reviewed and fixed (24 findings; quick tier 778 passed); its full run waits for the frame-time fix |

To resume a block, in a fresh worktree:

```sh
git worktree add -b wip/b2.19 /home/user/wt/b2.19 b18790d
cd /home/user/wt/b2.19 && git apply --binary /home/user/mmorpgmaker/docs/wip/b2.19.patch
# B2.20: apply b2.20.patch, then b2.20-step2.patch, on 9ded888
pnpm install --offline
```

then run the block's build workflow again with the work already in place (the implementer
continues from it), followed by the review and fix steps and the full checks.

Also paused:

- The hourly scheduled task "MMORPG Maker: hourly check-in" is disabled and the 15-minute
  timer is deleted. To resume, recreate only the 15-minute timer; the owner wants no hourly timer.
- The monster sprite download: the script is `tools/art/fetch_monsters.py` with its list in
  `tools/art/monster-finds.json` (run with `python3 -I`, output to a new empty folder such as
  `assets/monster-packs`); `tools/art/contact_sheets.py` then lays each pack's sheet
  beside an LPC character for the look check. The partial download was removed.

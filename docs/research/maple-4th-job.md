# MapleStory 4th job skills: research (31 October)

Research for B5.4d (master levels the classic way) and the sample game's last job (B9.1b). Two researchers (classic and modern MapleStory), a fact-checker for each, and one agent comparing with the engine. Sources are cited inline. Owner decision: "Use the classic MapleStory way with mastery books for last job".

## Classic MapleStory (checked)

MapleStory 4th job skills: how they were acquired in GMS before Big Bang (v.49 to v.92, Jan 2008 to Dec 2010). Corrected report.

SOURCE KEYS (cited inline by tag)

- [GMSDATA] GMS client data (WZ extracts) served by the maplestory.io API, which I read directly. The tag maps to a URL like this:
  - "[GMSDATA v92 quest 6110]" is https://maplestory.io/api/GMS/92/quest/6110
  - "job 112" is https://maplestory.io/api/GMS/92/job/112/skillbook
  - "item N" is https://maplestory.io/api/GMS/92/item/N
  - "npc N" is https://maplestory.io/api/GMS/92/npc/N
  - Swap the version number in the URL for other versions.
  - Versions checked: 49 (Jan 2008), 52, 62, 63 to 83, 88, 92 (the last pre-BB version), 93 and 95.
  - Limits: this shows what the GMS client contained, which can run ahead of what was live. Drop tables, shop prices and NPC-script rewards (such as SP or AP at advancement) are server-side and not in it.
  - How I read it: "invisible" means the skill is hidden until learned. A visible skill's masterLevel is the cap you get at advancement.
- [BBB] Hidden Street "Before Big Bang" skill book list (read via Wayback with curl): https://web.archive.org/web/20230205030110/https://bbb.hidden-street.net/items/useable-items/skill-book
  - Monster pages: https://web.archive.org/web/2012/http://bbb.hidden-street.net/monster/manon and .../monster/griffey
  - Skill pages, for example: https://web.archive.org/web/2012/http://bbb.hidden-street.net/character/skill/heros-will
- [ENG08] Engadget, "MapleStory introduces 4th Job tier, mounts, new village", 24 Jan 2008: https://www.engadget.com/2008-01-24-maplestory-introduces-4th-job-tier.html
- [ENG-PIR] Engadget, "MapleStory set to be boarded, mateys", 15 Nov 2008 (excerpt only): https://www.engadget.com/2008-11-15-maplestory-set-to-be-boarded-mateys.html
- [MSU10] msupdate, "Top 15 Global MapleStory Updates", 27 Nov 2010: https://msupdate.wordpress.com/2010/11/27/msu-msupdates-top-15-global-maplestory/
- [MSU13] msupdate, January 2013 "This month in our past": https://msupdate.wordpress.com/2013/01/05/gms-this-month-in-our-past-january-2013-edition/
- [MSW] MapleStory Wiki, Mastery Books: https://maplestorywiki.net/w/Mastery_Books
- [MSW-CRD] MapleStory Wiki, Class Release Dates: https://maplestorywiki.net/w/Class_Release_Dates
- [MSW-V49] https://maplestorywiki.net/w/Update:_GMS_v49
- [MSW-V52] https://maplestorywiki.net/w/Update:_GMS_v52
- [MSW-V84] https://maplestorywiki.net/w/Update:_GMS_v84
- [DTQ] DigitalTQ patch history: https://www.digitaltq.com/maplestory-patch-history-what-came-when
- [NEO72] Neoseeker, "[GMS] v.72 Released" (excerpt only): https://www.neoseeker.com/forums/22593/t1383180-gms-72-released-maple-achievements-temple-of-time/
- [AYU-FAQ] Ayumilove 4th Job FAQ, 11 Sep 2008, no server named: https://ayumilovemaple.wordpress.com/2008/09/11/4th-job-advanement-guide-faq/
- [AYU-WAR] Ayumilove "Dummies Guide to Warrior 4th Job Skill Book Quest", 17 Sep 2008. One section is labelled MSEA: https://ayumilovemaple.wordpress.com/2008/09/17/dummies-guide-to-warrior-4th-job-skill-book-quest/
- [AYU-SB] https://ayumilovemaple.wordpress.com/category/guide/skill-book-guide/
- [AYU-DL] Drop list. The page now says "updated 15 Dec 2020" and names no server: https://ayumilove.net/maplestory-4th-job-skill-book-mastery-book-drop-list/
- [ROY] MapleRoyals guide (private server built on v.62 data): https://royals.ms/forum/threads/zancks%E2%80%99-4th-job-skill-mastery-book-guide.16552/
- [MTW] MapleTip wiki, excerpts only: https://wiki.mapletip.com/wiki/Fourth_Job_Advancement
- [V80] Official v.80 notes. The page is dated 12/9/2009: https://web.archive.org/web/20121028084348/http://maplestory.nexon.net:80/news/updates/update-notes/00Egw/aran-update-v-80-update-notes
- [V93] Official v.93 Big Bang notes. The page is dated 12/5/2010: https://web.archive.org/web/20121210175950/http://maplestory.nexon.net:80/news/updates/update-notes/00Em8/v-93-big-bang-update-notes
- [WIKIA10] Wikia Hero's Will, 8 Jun 2010: https://web.archive.org/web/20100608165432/http://maplestory.wikia.com/wiki/Hero's_Will
- [SUSHI] maplesushi, 28 Jul 2010, no server named: https://maplesushi.wordpress.com/2010/07/28/dual-blade-4th-job-skillbooks-and-mastery-books/
- [WHEELS] Wheels1 Marksman guide (excerpt): https://forums.mapletip.com/index.php?%2Ftopic%2F137513-wheels1s-marksman-guide%2F=
- [SW-BUILDS] StrategyWiki Warrior Builds (excerpt only): https://strategywiki.org/wiki/MapleStory/Warrior/Builds

ACCESS AND RELIABILITY NOTES

- Blocked:
  - maplestory.fandom.com and strategywiki.org returned 402 or 403, including through curl.
  - Live hidden-street.net returned 403.
  - maplelegends.com was unreachable.
  - WebFetch cannot reach web.archive.org, but curl can, so all Wayback pages here were read through curl.
  - The Wayback CDX index went offline partway through my checks.
  - I did not try to get around any block.
- The most authoritative source here is [GMSDATA]: GMS's own client files for each version. Where a claim rests on it alone, I mark it "(GMS client data only)".
- BBB is region-mixed. Its "Maple Hero" naming is not evidence of MapleSEA, though. GMS itself used that name:
  - In the client, the items are "[Skill Book] Maple Hero" and "[Mastery Book] Maple Hero (20/30)" from v.49 through v.83 [GMSDATA v49 item 2280003, v49 item 2290096, v83 item 2290096].
  - The official v.80 notes also list "[Skill Book] Maple Hero" and "[Mastery Book] Maple Hero 20/30" [V80].
  - The items are renamed "Maple Warrior" by v.88 [GMSDATA v88 item 2280003].
- Drop tables are not in client data. Every monster source below rests on BBB, AYU-DL or ROY, and none is GMS-verified.
- I created or edited no files. The tool harness saved one oversized command output (BBB book-list text) on its own at /root/.claude/projects/-home-user-mmorpgmaker/2431ab81-61c7-5c55-ac75-b48c6c71ab70/tool-results/bz7dwlo6n.txt

TIMELINE (GMS)

- 4th job and Leafre: v.0.49 "4th Time's the Charm", 23 Jan 2008 ([MSU13]; [MSU10]; [MSW-V49], whose page is dated 23 Jan 2008; [ENG08], which reports the "official release" on 24 Jan 2008; [DTQ]).
  - The MSW v49 page text mentions Leafre and mounts but not 4th job.
  - The 4th job quests and skills are already in the v.49 client [GMSDATA v49 quest 6320, 6153, 6304].
- Horntail: opened in v.0.52, 19 Mar 2008 ([MSW-V52]; [DTQ]).
  - [MSU10] lists Horntail under v.49, and the mob is in the v.49 client as "Horned Tail" [GMSDATA v49 mob 8810003]. So it shipped in the client before the fight opened.
- Pirates: v.0.62 ([DTQ]; [MSU10]). The date conflicts:
  - 12 Nov 2008 per [MSW-CRD], with an Engadget news item on 15 Nov 2008 [ENG-PIR].
  - 15 Oct 2008 per [MSU10].
  - The Pirate 4th job quests are in the v.62 client [GMSDATA v62 quest 6940, 6330, 6400].
- New: Maple Warrior's max level went from 20 to 30, and Hero's Will's from 1 to 5, between client v.69 and v.70 [GMSDATA v49, v62, v69, v70 job 112].
  - [DTQ] calls v.0.70 the "4th Anniversary Update".
  - The exact v.70 date is UNCONFIRMED (around May to June 2009).
- Temple of Time and Pink Bean: v.0.72, 24 Jun 2009 ([MSU10]; [NEO72], excerpt; [DTQ] puts the Temple of Time at v.0.72).
  - The [NEO72] header said Pink Bean was "soon to follow", so the boss may have opened after 24 Jun.
  - The Maple Warrior 30 book first appears in the v.72 client [GMSDATA v72 item 2290125].
- Cygnus Knights: v.0.73, 29 Jul 2009 ([MSW-CRD]; [MSU10]).
- Aran: v.0.80. The official notes are dated 9 Dec 2009 [V80]; the release was 10 Dec 2009 ([MSW-CRD]; [MSU10]).
- Evan: v.0.84, released 31 Mar 2010 ([MSW-CRD]; [MSU10]; the [MSW-V84] events start 31 Mar). 8 Apr 2010 is only the date on the MSW notes page.
- Dual Blade: v.0.88, 21 Jul 2010 ([MSW-CRD]; [MSU10]; [DTQ]).
- Big Bang: v.0.93. The official notes page is dated 5 Dec 2010 [V93]. The often-cited go-live date of 7 Dec 2010 is UNCONFIRMED.

1. THE 4TH JOB ADVANCEMENT

- Requirements: level 120 and a 3rd job. The start quests require level 120 and the 3rd-job IDs ([GMSDATA v92 quest 6900, 6910, 6920, 6930, 6940]; [ENG08]).
  - The "all 3rd job SP spent" rule is UNCONFIRMED. Only [AYU-FAQ] states it, and it would live in a server-side NPC script.
- Step 1: an introduction letter from the 3rd job instructor in El Nath. That is Tylus, Robeira, Rene, Arec or Pedro ([GMSDATA v92 quest 6900, 6910, 6920, 6930, 6940]; [ENG08]; [AYU-FAQ]).
  - GMS item names differ by class: "Certificate of Switch" for warriors, "Recommendation Letter for Job Adv." for magicians and thieves, and "Recommendation Letter for 4th Job Advancement" for pirates [GMSDATA v92 items 4031342, 4031510, 4031516, 4031859].
- Step 2: the 4th job instructor in Minar Forest, Leafre. Each NPC's GMS role text reads "4th Job - [Class] Instructor" [GMSDATA v92 npc 2081100 to 2081500]:
  - Harmonia, Warrior (also [BBB] excerpt).
  - Gritto, Magician (also [MTW]).
  - Legor, Bowman (also [BBB] excerpt).
  - Hellin, Thief. Blade Lords (job 433) also go to Hellin [GMSDATA v92 quest 6930].
  - Samuel, Pirate.
  - Hellin and Samuel are now confirmed.
- Step 3 (new detail): three "truth" story quests with the instructor (about Zakum, "Holycolas", and "a lake stopped in time") [GMSDATA v92 quest 6901 to 6903] (GMS client data only).
- Step 4: the "Hero's Quality" quest. Bring the Heroic Star and the Heroic Pentagon ([GMSDATA v92 quest 6904]; [ENG08]).
  - Each class has its own copies of the two items, for example 4031343/4031344 for warriors and 4031860/4031861 for pirates [GMSDATA v92 items].
  - They are hunted from Manon and Griffey ([AYU-FAQ]; [MTW]).
  - Which monster drops which item is still UNCONFIRMED. The quest-drop pages are not archived, and the BBB Manon and Griffey drop lists do not show quest drops [BBB monster pages].
- Alternative to hunting: the quest "Tatamo's Suggestion". Chief Tatamo trades both items for a "Secret Spell Scroll" ([GMSDATA v92 quest 6905; item 4031348]).
  - [ENG08] and [AYU-FAQ] call it the "Secret Letter of Spell", sold for 10,000,000 mesos on Eos Tower 44F (two sources).
  - The quest text only says "the merchants in another town have the secret magic book".
  - Removal: [SW-BUILDS] (excerpt) says it was removed "after Ascension", which is post-Big Bang and outside this period. The date is UNCONFIRMED.
- What you receive:
  - Core skills at master level 10. Explorer branches get 3, which matches [AYU-FAQ]'s "3 core skills". Buccaneer and Corsair get 4, Blade Master 5 and Aran 3 [GMSDATA v92 job skillbooks] (the counts beyond 3 are GMS client data only).
  - Maple Warrior: every instructor offers a quest called "Maple Warrior Skill Book" with no requirements. It rewards "[Skill Book] Maple Warrior", named "[Skill Book] Maple Hero" in GMS until about v.83 ([GMSDATA v92 quest 6320 to 6325]; [GMSDATA v49 quest 6320 to 6323]; [AYU-FAQ]).
  - The quest is with Harmonia, Gritto, Legor, Hellin (thieves and Dual Blades), Samuel, or Maha for Aran ([GMSDATA]; [V80]).
  - Aran is not "different": only the NPC differs.
  - The 3 SP and 5 AP at advancement are still UNCONFIRMED: [AYU-FAQ] only, and server-side.
- The skill tab:
  - Core skills are capped at 10.
  - The others are hidden at 0 until a skill book or quest unlocks them ([MSW]; [AYU-FAQ]; [GMSDATA v92 job skillbooks, "invisible" flag]).

2. SP AFTER 4TH JOB

- 3 SP per level before Big Bang (DigitalTQ: https://www.digitaltq.com/maplestory-fighter-crusader-hero-pre-big-bang-skill-build-guide ; https://www.maplestoryclassicworld.com/guides/pre-big-bang-mechanics , excerpt).
- SP could only fill a skill up to its current master level.
- Corrected arithmetic, using max levels from [GMSDATA v92]:
  - Levels 121 to 200 give 240 SP, plus whatever advancement grants (unconfirmed).
  - Maxing a whole v.92 tab needs 245 SP for Dark Knight, both Arch Mages, Bowmaster, Marksman, Night Lord, Shadower, Blade Master and Aran.
  - It needs 255 for Bishop, Buccaneer and Corsair, 275 for Hero and 295 for Paladin.
  - Before v.70, Maple Warrior capped at 20 and Hero's Will at 1, so each tab needed 14 SP less (231 to 281). Several branches could then max everything by level 200.
  - The old estimate of "about 270 to 300" was too high for most classes.
- Unspent SP while waiting for books: plausible but still UNCONFIRMED.

3. MASTER LEVELS

- Max levels [GMSDATA v92 job skillbooks]:
  - Most 4th job skills max at 30 (also [BBB] skill pages, for example Rush, Enrage, Hurricane, Big Bang).
  - Exceptions at 10: Advanced Charge, Beholder, Resurrection and Battleship.
  - Exceptions at 20: Holy Charge, Divine Charge, Super Transformation, Speed Infusion, Wrath of the Octopi, Bullseye and Hypnotize.
  - Exceptions at 25: Aura of the Beholder and Hex of the Beholder.
  - Exceptions at 5: Hero's Will, and Pirate's Rage (the Buccaneer's version).
  - Maple Warrior was 20 before v.70 and 30 from v.70.
  - Only Hero's Will at 5 has a second source ([BBB]; [WIKIA10]). The rest are GMS client data only.
- Starting master levels:
  - Visible core skills start at 10 [GMSDATA].
  - Hidden skills start at 0. Each quest reward or skill book sets them to 10 ([GMSDATA v92 quest rewards, "masterLevel": 10]; [BBB] "Master Level of the skill increased by 10").
  - Exceptions: the Bahamut quests step it 10, 15, 20, 25, 30 [GMSDATA v92 quest 6120 to 6124]. The Beholder Aura and Hex quests set 25 directly [GMSDATA v92 quest 6293, 6297].
- Hero's Will:
  - Max level 1 in GMS v.49 to v.69, and 5 from v.70 [GMSDATA v49, v62, v70, v83 job 112]. BBB and the June 2010 Wikia show the later value of 5 ([BBB]; [WIKIA10]).
  - Learned for every 4th job class through Carta's quest chain: "Carta's sin", "A Piece of Will" (40 Pieces of Courage), "Carta's Worn Bracelet", "Making a Mithril Bracelet" (Eurek the Alchemist) and "Regained Will Power" [GMSDATA v92 quest 6300 to 6304].
  - The reward is "Firm Hand", which says it "will allow the character to acquire Hero's Will" [GMSDATA v92 item 2280002].
  - Second source: [AYU-WAR] describes the same Chief Tatamo to Carta chain under the MapleSEA name "Awakening". The chain is in the v.49 client [GMSDATA v49 quest 6304].
  - It still needed a quest after Big Bang ([MSW]; [GMSDATA v93/v95, still hidden]).
- Skills with no mastery book. The v.92 item list has no book for any of these [GMSDATA v92 item search "Mastery Book"]:
  - Bahamut, raised by quests ([GMSDATA]; [ROY]; [AYU-DL]).
  - Resurrection and Battleship, whose quest gives 10, which is their max (now [GMSDATA] plus [ROY]).
  - Advanced Charge and Beholder (max 10).
  - Aura and Hex of the Beholder.
  - Hero's Will and Pirate's Rage.
- Skills with a 20 book only: Holy Charge, Divine Charge, Super Transformation, Speed Infusion, Wrath of the Octopi, Hypnotize and Bullseye (GMS client data only).
- Maple Warrior:
  - Book quest gives 10. The 20 book drops from Horntail Head B ([BBB]; [AYU-DL]). Before v.70 that was the cap.
  - From mid-2009 a 30 book dropped from Pink Bean ([BBB]; [WHEELS]; the item appears in the client from v.72 [GMSDATA v72 item 2290125]).

4. MASTERY BOOKS

- What they did: they raised the master level, not the skill level. GMS item text: "This increases the master level of #cRush# up to 20 with 70% of chance" [GMSDATA v92 item 2290004]; also [BBB] and [AYU-FAQ].
  - Exception: the Dual Blade Cash Shop books also grant +1 skill level [GMSDATA v88 items 5620000 to 5620005].
- Success rates: 20 book 70%, 30 book 50%.
  - The GMS client "success" field reads 70 and 50 in v.49 and v.92 [GMSDATA v49 item 2290096; v92 items 2290004, 2290005].
  - Also [MSW], [BBB] and [AYU-FAQ].
- Skill level needed: 5 for the 20 book and 15 for the 30 book.
  - GMS text reads "Condition : Skill level above 5" and "Skill level above 15" [GMSDATA v92 items 2290004, 2290005, 2290096, 2290125].
  - Pirate books read "At least Level 5/15 in this skill" [BBB]. [AYU-FAQ] says "at least 5/15".
- New: Dual Blade books follow different rules ([GMSDATA v92 items 2290153 to 2290161]; [BBB]):
  - The Blade Master 30 books (Sudden Raid, Thorns, Mirrored Target, Monster Bomb, Venom) and the Blade Lord's Mirror Image 30 go straight from 10 to 30. They succeed 50% of the time and need "Skill Lv. 10 or above".
  - The Dual Blade 20 books (Slash Storm, Tornado Spin, Flying Assaulter) are 50%, not 70%.
  - So "you had to land the 20 book first" is true for Explorers, Pirates and Aran, but not Dual Blades.
- Is a failed book used up? Still UNCONFIRMED.
  - [SUSHI] says "If failed, the mastery level stays at 10."
  - MapleRoyals players treat failures as lost books (https://royals.ms/forum/threads/make-mastery-books-more-rare-and-increase-its-success-rate-to-100.148033/, private server).
- Class- and skill-specific: each book names one skill and one job or class, for example "Class : Hero" (Brandish, Enrage), "Job : 4th Advancement Warrior" (Rush, Achilles, Monster Magnet) and "All 4th Advancement Jobs" (Maple Warrior) ([GMSDATA v92 items 2290000 to 2290017, 2290096]; [BBB]).
- Trading:
  - Mastery books carry no trade block.
  - Skill books and quest unlock items are untradeable and one-of-a-kind [GMSDATA v92 items 2280000 to 2280031: tradeBlock true, only true]; also [AYU-SB], [ROY] and [AYU-FAQ].
- Where they came from (not GMS-verifiable: drops are server-side):
  - [BBB] is quoted correctly in the original:
    - Zakum3 20 books: Enrage, Genesis, Triple Throw, Snipe (also Berserk, Blizzard, Meteor Shower, Concentrate, Hamstring, Sanctuary, Smoke Bomb, Mana Reflection).
    - Zakum3 30 books: Infinity, Power Stance (also Bow Expert, Concentrate, Crossbow Expert, Venom).
    - Horntail Head B: the Maple Warrior 20 book, plus 30 books for Enrage, Genesis, Triple Throw, Snipe, Time Leap and Air Strike (also Berserk, Blizzard, Meteor Shower, Concentrate, Heaven's Hammer, Smoke Bomb, Smokescreen).
    - Pink Bean 30 books: Maple Warrior, Brandish, Genesis, Triple Throw, Sharp Eyes, Barrage, Boomerang Step (also Berserk, Blizzard, Meteor Shower).
    - Other monsters, PQ and GQ as stated in the original.
  - [AYU-DL] agrees on these:
    - Maple Warrior 20 from Horntail.
    - Genesis, Triple Throw, Snipe and Enrage: 20 from Zakum, 30 from Horntail.
    - Brandish 20 from Dark Wyvern or Crimson Guardian; Brandish 30 from Papulatus.
    - Infinity 20 from Papulatus; Infinity 30 from Zakum.
    - Hurricane 20 from Nest Golem.
    - Boomerang Step 20 and Sharp Eyes 30 from Skelosaurus.
    - Time Leap 30 and Air Strike 30 from Horntail.
  - [AYU-DL] conflicts with [BBB] on these:
    - Big Bang 30: Right Pianus (AYU) vs Crimsonwood Keep PQ (BBB).
    - Rush 20: Left Pianus or Dark Cornian (AYU) vs Elderwraith (BBB).
    - Barrage 20: Manon or Blue Dragon Turtle (AYU) vs Dodo (BBB).
    - Barrage 30: Papulatus (AYU) vs Pink Bean (BBB).
    - Hurricane 30: Papulatus (AYU) vs Leviathan or Lyka (BBB).
    - Boomerang Step 30: Papulatus (AYU) vs Krexel or Pink Bean (BBB).
    - Dragon's Breath 30: Right Pianus (AYU) vs Lilynouch (BBB).
  - Treat single-monster claims as version- and region-dependent.
- Cash Shop:
  - The GMS v.88 and v.92 clients contain Dual Blade cash mastery books: Slash Storm 20, Tornado Spin 20, Mirror Image 30, Flying Assaulter 20, Sudden Raid 30 and Thorns 30. They are 100%, grant +1 skill level and are "only once per character" [GMSDATA v88 items 5620000 to 5620005]. [SUSHI] also lists Sudden Raid 30 and Thorns 30 in the Cash Shop at 100% and +1 SP.
  - The price of 8,900 NX is [SUSHI] only, so UNCONFIRMED.
  - [BBB] also lists 50% versions of four Dual Blade books from Kerning City Gachapon. That is unconfirmed for GMS.
  - Evan: these were Cash Shop mastery books, not skill books: Magic Guard to 20, Magic Booster to 15 and Critical Magic to 15, each 100% ([GMSDATA v88 items 5620006 to 5620008]; [MSW-V84] packages at 2,000 to 4,700 NX). These are not 4th job skills.
  - No Explorer, Pirate or Aran cash mastery book exists in the GMS client cash range 5620000 to 5620010 up to v.92 [GMSDATA v88, v92]. This is now confirmed rather than unconfirmed.
- NPC sales:
  - None before Big Bang.
  - Generic Mastery Book 20/30 at 100% (7m and 10m mesos, later 3m and 5m) came with the RED update [MSW]. RED Part 1 is GMS v.143, 4 Dec 2013 (https://ayumilove.net/maplestory-update-notes-gms-v143/).
- Events: none found, UNCONFIRMED.

5. SKILLS LEARNED ONLY BY QUEST OR SKILL BOOK (they start at master level 0). GMS v.92 quest data unless noted; the explorer quests are already in v.49.

- All classes:
  - Maple Warrior: the "Maple Warrior Skill Book" quest at the instructor (section 1).
  - Hero's Will: Carta's chain (section 3). The exact NPCs are now confirmed: Chief Tatamo, Carta, Eurek the Alchemist.
- Warriors:
  - Rush (all warriors): "Manji's Test" [GMSDATA v92 quest 6110]; [AYU-WAR].
    - The "[Storybook] Indecipherable Book" drops from Taurospear [BBB].
    - Manji has you kill 200 "Charging Taurospear" at the Sanctuary entrance in Sleepywood. The reward is "[Skill Book] Rush".
  - Power Stance (all warriors): "The Plot to Kidnap Tylus!", "Spiruna's advice", then "Protecting Tylus" (reward "Tylus's Trust"). It gives master level 10 directly ([GMSDATA v92 quest 6190 to 6192]; [AYU-WAR]).
  - Enrage (Hero), Berserk (Dark Knight) and Heaven's Hammer (Paladin) all come from one chain ([GMSDATA v92 quest 6150 to 6153]; [AYU-WAR]):
    - Wiz the Librarian, then "The Great Warrior, Sayram", then "Griffey's Necklace", "Singing Shield" and "Sayram's Skill".
    - "Sanctuary" is the MapleSEA name; the GMS skill is Heaven's Hammer.
    - Berserk is now two-sourced.
    - New: in client data, Enrage also requires Advanced Combo Attack level 25 [GMSDATA v49 to v92 job 112] (GMS client data only).
  - New: Guardian (Hero and Paladin): Moose's "A Shield's True Power". Kill 200 Black Kentaurus; it also gives a shield ([GMSDATA v92 quest 6180]; [AYU-WAR] calls it "Blocking").
  - New: Holy Charge and Divine Charge (Paladin): Harmonia's "The Holy Knight's Sword" and Taeng's "Whereabouts of the Grail" ([GMSDATA v92 quest 6280, 6281]; [AYU-WAR]).
  - New: Aura and Hex of the Beholder (Dark Knight): Mr. Bouffon and Flo chains, 500 drop items each, giving master level 25 ([GMSDATA v92 quest 6290 to 6297]; [AYU-WAR] names Flo).
  - Advanced Charge (Paladin) and, new, Advanced Combo Attack (Hero): skill books ([GMSDATA v92 items 2280007, 2280008]). The Zakum drop is per [BBB] and [AYU-WAR].
- Magicians:
  - Infinity: "[Skill Book] Infinity" [GMSDATA v92 item 2280004]. Dropped by Crimson Balrog the Kidnapper ([BBB]; MapleTip thread, about Jan 2008: https://forums.mapletip.com/index.php?/topic/116785-arch-mage-infinity-skill-book/ , excerpt).
  - Fire Demon (F/P): "Burning Book of Fire" to Gritto, then Grendel, Robeira and Vogen ("The Lava Mug"), ending with the "Lava Bottle" ([GMSDATA v92 quest 6270 to 6273, item 2280000]; [BBB]).
  - Ice Demon (I/L): "Frozen Book of Ice" through the same NPCs, ending with "Ancient Ice Powder" ([GMSDATA v92 quest 6260 to 6263, item 2280011]; [BBB]).
  - New: Elquines (F/P) and Ifrit (I/L): Alcaster's "End of Attributes" chain, ending with "Switching Attributes" [GMSDATA v92 quest 6220 to 6225, 6310 to 6315] (GMS client data only).
  - Resurrection: "[Storybook] Black book" to Gritto, then Carta, then the "Resurrection" quest with The Rememberer ([GMSDATA v92 quest 6130 to 6134]; [BBB]).
  - Bahamut: Raul the Knight (Dragon Squad Leader), five quests taking it from 10 to 30 ([GMSDATA v92 quest 6120 to 6124]; [ROY]; [AYU-SB]).
  - Genesis, Blizzard and Meteor Shower: one chain, Robeira, then Wiz, then Shammos. It is not a conflict between NPCs. The final Shammos quest takes "Life Roots" for Genesis, "Cold Heart of a Wolf" for Blizzard and "Eye of Fire" for Meteor Shower ([GMSDATA v92 quest 6160 to 6169]; [ROY] says quest). Now resolved.
  - Angel Ray: skill book [GMSDATA v92 item 2280009]. The Zakum drop is per [BBB], [AYU-SB] and [ROY].
- Bowmen:
  - Dragon's Breath: skill book [GMSDATA v92 item 2280005]. Dropped by Crimson Balrog the Kidnapper ([BBB]; [ROY]).
  - Concentrate (Bowmaster) and, new, Snipe (Marksman) come from the same Wiz chain ([GMSDATA v92 quest 6100 to 6108]; [BBB] Ancient Book; [AYU-DL] says Snipe is "Available from Quest"):
    - The "[Storybook] Ancient Book" (Cold Shark) goes to Wiz.
    - The chain runs through Athena Pierce, Rene, Shammos, The Rememberer and the Insignificant Being.
    - It ends with killing 300 "Jr. Balrog in Another World".
  - Hurricane (Bowmaster) and, new, Piercing Arrow (Marksman): "The Bowman's Inner Eye". Legor sends you to Athena Pierce with "Athena Pierce's Old Gloves" ([GMSDATA v92 quest 6250, 6251]; [ROY] for Hurricane). Now confirmed.
  - Phoenix (Bowmaster): Kumo. Bring "Phoenix's Egg", then defeat Phoenix ([GMSDATA v92 quest 6240, 6241]; [AYU-SB]; [ROY]).
  - New: Frostprey (Marksman): Yaku. Bring "Freezer's Egg", then defeat Freezer [GMSDATA v92 quest 6242, 6243] (GMS client data only).
- Thieves:
  - Triple Throw (Night Lord): skill book [GMSDATA v92 item 2280010]. The Zakum drop is per [BBB], [AYU-SB] and [ROY].
  - Taunt (both): skill book [GMSDATA v92 item 2280006]. Dropped by Crimson Balrog the Kidnapper ([BBB]; [ROY]).
  - Ninja Storm (Night Lord): the "[Storybook] Unknown Letter" (Dual Ghost Pirate) leads to the "Unknown Thief", then "Maple marble" and "Three winds", finishing with Hellin ([GMSDATA v92 quest 6230, 6231]; [BBB]; [AYU-SB]).
  - Smokescreen (Shadower): the "Formula for Black Cloud" (Lucida) goes to Hughes the Fuse ("Black Clouds..."), with Porter's battery, and rewards the "Black Cloud Machine" ([GMSDATA v92 quest 6210, 6212, item 2280001]; [BBB]).
  - New: Ninja Ambush (both): Hellin, then the Dark Lord. "The Night Warrior" has you kill 6 Dark Lord's Disciples [GMSDATA v92 quest 6140, 6141] (GMS client data only).
  - New: Assassinate (Shadower): Arec, then Shawn ("A Peculiar Request" to "Arec and Shadower") [GMSDATA v92 quest 6200 to 6202] (GMS client data only).
- Pirates (all GMS client data; [ROY] agrees on the first five):
  - Battleship (Corsair): Kyrin's "How to Improve Your Strength" (6370).
  - Demolition (Buccaneer): Kyrin's "Body of Steel", killing 150 Blue Dragon Turtles (6350).
  - Snatch (Buccaneer): Kyrin's "Presence of Mind", killing 150 Red Dragon Turtles (6340).
  - Air Strike (Corsair): Bart, then Lord Jonathan, "Jonathan's Court" (6400).
  - Super Transformation (Buccaneer): Kyrin (6330).
  - Time Leap (Buccaneer): Rolonay and Papulatus, "The Study of Space-Time Transformation" to "A New Revelation" (6360 to 6363).
  - Battleship Cannon and Battleship Torpedo: Kyrin, Spirit Vikings and Gigantic Spirit Vikings (6380, 6390).
  - Hypnotize (Corsair): Shulynch, then Delli, "Mission Free the Monsters" (6410).
  - Sources: [GMSDATA v92 quests as numbered]; [ROY].
  - The Pirate quests are present from v.62 [GMSDATA v62 quest 6330, 6400].
- Aran (v.80):
  - Final Blow, High Defense, Combo Tempest and Combo Barrier come from skill books ([GMSDATA v92 items 2280013 to 2280016], untradeable and one-of-a-kind; [V80]).
  - The Zakum3 drop is per [BBB] only.
  - The 20 and 30 mastery books are listed in [V80], [GMSDATA v92 items 2290126 to 2290139] and [BBB].
- Dual Blade (v.88):
  - "[Skill Book] Final Cut" and, new, "[Skill Book] Chains of Hell" ([GMSDATA v92 items 2280030, 2280031]; [BBB]).
  - The Zakum drop is [SUSHI] only, UNCONFIRMED.
- At Big Bang, corrected: the GMS v.93 and v.95 clients unhide every quest-learned 4th job skill at master level 10. But these stay hidden [GMSDATA v93, v95 job skillbooks]:
  - Maple Warrior and Hero's Will (Pirate's Rage for Buccaneers).
  - The Zakum skill-book skills: Advanced Combo, Advanced Charge, Angel Ray, Triple Throw.
  - Dual Blade's Final Cut and Chains of Hell.
  - All four Aran skill-book skills.
  - So [MSW]'s "all 4th job skills given by default except Hero's Will" overstates the Dec 2010 change. [V93] does not mention it.

6. EXAMPLES BY CLASS FAMILY (starting master level, then the path to 30)

- Warrior, Hero:
  - Brandish: starts at 10 ([GMSDATA v92 job 112]; [ROY]).
    - 20 book from Crimson Guardian or Dark Wyvern ([BBB]; [AYU-DL]).
    - 30 book from Papulatus ([BBB]; [AYU-DL]); Krexel or Pink Bean per [BBB] only.
  - Enrage: starts at 0. The Wiz/Sayram chain gives 10 (section 5), and it needs Advanced Combo at level 25 (client data).
    - 20 book from Zakum; 30 book from Horntail ([BBB]; [AYU-DL]).
  - Rush: starts at 0. Manji's Test gives 10.
    - 20 book: Elderwraith per [BBB], or Left Pianus and Dark Cornian per [AYU-DL]. The sources conflict.
    - 30 book: Right Pianus ([AYU-DL]; [ROY]).
- Magician, Bishop:
  - Genesis: starts at 0 ([GMSDATA v92 job 232], hidden). Shammos's "Genesis" quest gives 10.
    - 20 book from Zakum; 30 book from Horntail ([BBB]; [AYU-DL]); Pink Bean per [BBB].
  - Big Bang: starts at 10 ([GMSDATA]; [ROY]).
    - 20 book from Dark Wyvern or Left Pianus ([AYU-DL]; [ROY]).
    - 30 book: Crimsonwood Keep PQ ([BBB]; [ROY]) vs Right Pianus [AYU-DL]. Conflict.
  - Infinity: starts at 0; skill book.
    - 20 book from Papulatus ([BBB]; [AYU-DL]); Krexel per [BBB].
    - 30 book from Zakum ([BBB]; [AYU-DL]).
- Bowman:
  - Sharp Eyes: starts at 10 ([GMSDATA]; [ROY]).
    - 20 book from sharks or Pianus [AYU-DL].
    - 30 book from Skelosaurus ([BBB]; [AYU-DL]); Pink Bean per [BBB].
  - Dragon's Breath: starts at 0; skill book.
    - 20 book from Pianus or Jr. Newtie [AYU-DL].
    - 30 book: Lilynouch [BBB] vs Right Pianus [AYU-DL]. Conflict.
  - Hurricane (Bowmaster): starts at 0, then "The Bowman's Inner Eye" gives 10 ([GMSDATA]; [ROY]). Now resolved.
    - 20 book from Nest Golem ([BBB]; [AYU-DL]).
    - 30 book: Leviathan or Lyka [BBB] vs Papulatus [AYU-DL]. Conflict.
  - Snipe (Marksman): starts at 0, then the Wiz chain gives 10 ([GMSDATA]; [AYU-DL]).
    - 20 book from Zakum3; 30 book from Horntail ([BBB]; [AYU-DL]).
- Thief:
  - Triple Throw (Night Lord): starts at 0; skill book.
    - 20 book from Zakum3; 30 book from Horntail ([BBB]; [AYU-DL]); Pink Bean per [BBB].
  - Boomerang Step (Shadower): starts at 10 ([GMSDATA v92 job 422]; [ROY] lists no prequest). Now confirmed.
    - 20 book from Skelosaurus ([BBB]; [AYU-DL]); Lyka per [BBB].
    - 30 book: Krexel or Pink Bean [BBB] vs Papulatus [AYU-DL]. Conflict.
- Pirate (GMS since v.62):
  - Barrage (Buccaneer): starts at 10 ([GMSDATA]; [ROY]).
    - 20 book: Dodo [BBB] vs Manon or Blue Dragon Turtle [AYU-DL].
    - 30 book: Pink Bean [BBB] vs Papulatus [AYU-DL]. Both conflict.
  - Time Leap (Buccaneer): starts at 0, then the Rolonay and Papulatus quests give 10 (GMS client data only).
    - 20 book from Zakum [AYU-DL]; 30 book from Horntail ([BBB]; [AYU-DL]).
  - Air Strike (Corsair): starts at 0, then "Jonathan's Court" gives 10 ([GMSDATA]; [ROY]).
    - 20 book from Zakum ([AYU-DL]; [ROY]); 30 book from Horntail ([BBB]; [AYU-DL]; [ROY]).

7. HOW IT FELT TO PLAYERS
   Books, not levels, decided how strong a 4th job character was. Books for key attacks and for Maple Warrior came only from Zakum, Horntail or, after mid-2009, Pink Bean. Every attempt was a 70% or 50% gamble, or 50% for every Dual Blade book.

- Until v.70 (about mid-2009), Maple Warrior stopped at 20, so the Pink Bean "MW30" chase only existed for the last year and a half before Big Bang ([GMSDATA v69/v70 job 112]; [MSU10]).
- An early-2009 MapleSEA price list shows the spread (http://thestoryofmaple.blogspot.com/2009/03/maplestory-fornax-masterbook-prices.html):
  - Genesis 30 at 650m, "Maple Hero" 20 at 388m, Storm Arrow 20 at 400m, Triple Throw 30 up to 550m.
  - Holy Shield 20 and Ice Demon 20 at 500k.
  - Single source, MapleSEA.
- The MapleRoyals guide shows the same pattern: Genesis 20 at about 300m, Genesis 30 at about 1b, and many books marked "worthless" [ROY]. That is a private server.
- [MSW] says the books "were difficult to obtain".
- GMS market prices: none found, UNCONFIRMED. The April 2010 Hidden Street thread excerpt is too thin to rely on (https://www.hidden-street.net/forum/threads/42342-Cash-Shop-Mastery-Books).

STILL UNCONFIRMED (fewer than two usable sources)

- SP and AP granted at 4th job advancement (3 SP and 5 AP per [AYU-FAQ]; server-side).
- The "all 3rd job SP spent" requirement.
- Which of Manon or Griffey drops the Star and which the Pentagon.
- When the Secret Spell Scroll shortcut was removed (it was post-Big Bang per [SW-BUILDS]).
- Whether a failed mastery book is used up.
- The exact v.70 date, and the day Pink Bean opened after v.72.
- The Big Bang go-live day (notes dated 5 Dec 2010).
- The Pirates release day (12 Nov vs 15 Oct 2008).
- The 8,900 NX Dual Blade book price, the Zakum drop for Dual Blade skill books, and the Kerning City Gachapon Dual Blade books.
- Every monster drop source. None is GMS-verifiable, and seven conflict between [BBB] and [AYU-DL].
- Event-sourced books before Big Bang.
- Actual GMS market prices.
- Single-sourced facts from GMS client data alone. These are primary data, but only one source:
  - Ninja Ambush, Assassinate, Frostprey, Piercing Arrow, Elquines and Ifrit quests; Time Leap, Super Transformation, Battleship Cannon/Torpedo and Hypnotize quests.
  - The Enrage requirement of Advanced Combo 25.
  - The max levels other than Hero's Will.

Changes

1. Hero's Will: it had a max of 1 in GMS v.49 to v.69 and 5 only from v.70. How it was learned is now confirmed and named: Carta's quest chain gives "Firm Hand". Why: GMS client data per version, plus [AYU-WAR]. The original stated 5 for the whole period.
2. Maple Warrior: it capped at 20 until v.70, and the 30 book existed only from v.72 (June 2009). Why: GMS client data v.49 to v.92.
3. Maple Warrior skill book: changed from "the instructor grants it" to a no-requirement quest called "Maple Warrior Skill Book" at every instructor. Aran's Maha quest is the same mechanism, so I removed the claim that Aran was "different". Why: GMS quest data 6320 to 6325, [V80].
4. "Maple Hero" is not MapleSEA-only. GMS item names and the official v.80 notes used it until about v.83. Why: [GMSDATA], [V80].
5. Evan release: 31 Mar 2010, not 8 Apr; 8 Apr is only the date on the notes page. Aran: notes dated 9 Dec, release 10 Dec 2009. Big Bang notes are dated 5 Dec 2010, so the 7 Dec go-live is marked unconfirmed. Pirates: v.62 with conflicting days. Horntail: v.52 on 19 Mar 2008, and Pink Bean v.72 on 24 Jun 2009, both added. Why: [MSW-CRD], [MSU10], [MSW-V52], [V80], [V93].
6. Hellin (Thief) and Samuel (Pirate) instructors are now confirmed, and Blade Lords go to Hellin. Why: GMS NPC data and quests 6930, 6940.
7. Advancement flow corrected:
   - The three "truth" story quests and "Hero's Quality" are added.
   - Each class has its own copies of the Star and Pentagon.
   - The GMS item name is "Secret Spell Scroll". Price and location are confirmed by [ENG08] plus [AYU-FAQ].
   - Core-skill counts per class are added (3, 4 or 5).
8. Starting master levels resolved:
   - Genesis, Blizzard, Meteor Shower and Hurricane start at 0, unlocked by quest.
   - Boomerang Step starts at 10.
   - The "Wiz vs Robeira/Shammos" conflict is one chain.
   - Hurricane, Berserk, Demolition, Snatch, Air Strike and Battleship quests are now confirmed with NPC names.
   - "Sanctuary" is GMS "Heaven's Hammer".
9. Added skills the original missed:
   - By quest: Guardian, Holy Charge and Divine Charge, Aura and Hex of the Beholder, Elquines, Ifrit, Snipe, Piercing Arrow, Frostprey, Ninja Ambush, Assassinate, Time Leap, Super Transformation, Battleship Cannon and Torpedo, and Hypnotize.
   - By skill book: Advanced Combo Attack and Chains of Hell.
   - Why: GMS quest and item data.
10. Max-level exceptions widened: 10, 20, 25 and 5 caps, the full list of skills with no mastery book, and the 20-book-only skills. Why: GMS skill and item data.
11. SP arithmetic corrected from "270 to 300" to 245 to 295 per class (v.92), or 231 to 281 before v.70. Why: computed from GMS max levels.
12. Mastery books:
    - Rates and conditions are now confirmed from GMS item data.
    - Dual Blade exception added: its 30 books go 10 to 30 at 50% with level 10 needed, and its 20 books are 50%.
    - Tradeability is confirmed by trade-block flags.
13. Cash Shop:
    - The Dual Blade cash books are confirmed in the v.88 client: six books, 100%, +1 skill level.
    - The Evan Cash Shop items were mastery books, not "skill books".
    - No Explorer, Pirate or Aran cash book exists through v.92.
14. Big Bang: the claim "all except Hero's Will became default" is corrected. Maple Warrior, the Zakum skill-book skills, the Dual Blade books and the Aran books stayed hidden in v.93 and v.95 client data.
15. Drop data: confirmed that [BBB] was quoted correctly, cross-checked against [AYU-DL], marked agreements and the seven conflicts, and flagged that no drop is GMS-verifiable.

## After the classic era (checked)

MapleStory 4th job skills: how they are learned and raised, from Big Bang to today (GMS) — checked and corrected

Scope and labels

- The server is GMS unless a line says otherwise. Each fact gives its version and date.
- [2 src] means two independent sources agree. [1 src] means only one source was found. [unconfirmed] means not verified, or the sources conflict.
- Some sources could not be reached in this check either:
  - The Fandom wiki returned HTTP 402.
  - StrategyWiki, Hidden Street (bbb./bc.hidden-street.net), NamuWiki, the Business Wire pages and Nexon's Maple Guide page (general-post/5601) returned 403 or rendered empty.
  - web.archive.org and reddit.com are blocked from this environment.
  - Anything seen only in a search snippet is marked "snippet".
- Official GMS notes were read as text through g.nexonstatic.com/maplestory/cms/v1/news/<id>. They are cited by their nexon.com URL.
- Dates differ by a day between sources because Nexon posts notes Tuesday in US time and patches go live on Wednesday UTC.
  - The community log https://github.com/meymink/Maplestory-Patch-Logs lists the date the notes were posted.
  - This report uses the "live on" date from the official notes where one exists.

1. Before Big Bang (the starting point)

- At 4th job (level 120), only a few "core skills" per class could take SP, up to level 10. "Non-core" skills started at 0 and first needed a skill book.
  - Quote: "Initially, you can only allocate up to 10 points in your core skills and up to 0 points in your non-core skills."
  - Source: a 2008 guide that names no server; a commenter mentions Scania, a GMS world. https://ayumilovemaple.wordpress.com/2008/09/11/4th-job-advanement-guide-faq/ [1 src for the core/non-core split]
  - The MapleStory Wiki gives the broader version: "a majority" of 4th job skills could only reach level 10 with SP (https://maplestorywiki.net/w/Mastery_Books).
  - A NamuWiki snippet (KMS) says skills did not exist after the 4th job advancement and had to be learned through quests or boss skill books.
- Core skills per class (same 2008 guide, which uses pre-rename names) [1 src]:
  - All Explorers: Maple Warrior.
  - Hero: Monster Magnet, Achilles, Brandish.
  - Paladin: Monster Magnet, Achilles, Blast.
  - Dark Knight: Monster Magnet, Achilles, Beholder.
  - F/P Arch Mage: Quantum Explosion, Mana Reflection, Medusa Eyes.
  - Bishop: Quantum Explosion, Mana Reflection, Holy Shield.
  - Bowmaster: Sharp Eyes, Bow Mastery, Hamstring.
  - Night Lord: Fake, Claw Venom, Soul Javelin.
  - Shadower: Fake, Dagger Venom, Boomerang Step.
- There were three kinds of book (same guide) [1 src]:
  - Skill book: unlocks levels 1–10 of a non-core skill; untradeable. Most came from fetch quests; some dropped from bosses, for example "Triple Throw (Zakum) or Angel Ray (Zakum)".
  - Storybook: dropped by non-boss monsters such as Lucidas or Grim Phantom Watches, and started the skill book quest.
  - Mastery Book 20 or 30.
- Non-core warrior examples (https://ayumilovemaple.wordpress.com/2008/09/17/dummies-guide-to-warrior-4th-job-skill-book-quest/) [1 src]:
  - Rush: storybook from Taurospears, quest from Manji in Perion.
  - Stance: "Green Paper" storybook from the Crimson Balrog, handed to the 4th job instructor.
  - Awakening: quest from Chief Tatamo in Leafre.
- Mastery Books raised the cap from 10 to 20, then 20 to 30. The level 20 book worked 70% of the time and the level 30 book 50%. A failure did not harm the skill.
  - Sources: https://maplestorywiki.net/w/Mastery_Books and the 2008 guide above ("Level 20 mastery guides have only a 70% chance of success", "level 30 mastery guides have only a 50% chance of success"). A Hidden Street snippet gives the same rates. [2 src]
- New: the skill needed at least 5 SP before using a level 20 book, and at least 15 SP before a level 30 book.
  - Sources: the 2008 guide; the rule's later removal in KMS 1.2.319 and GMS v.209 (section 3). [2 src]
- Where books dropped (pre-RED names) [1 src]:
  - Maple Warrior 20 from Horntail.
  - Papulatus: Angel Ray 30, Blast 30, Boomerang Step 30, Bow Expert 20, Brandish 30, Fire Demon 30.
  - Horntail: Berserk 30, Blizzard 30, Concentrate 30, Enrage 30, Genesis 30.
  - Source: https://ayumilove.net/maplestory-4th-job-skill-book-mastery-book-drop-list/
  - A MapleRoyals private-server guide (2014) also lists Zakum, Horntail and Papulatus as book sources. It supports the pattern only, since it is not official GMS: https://royals.ms/forum/threads/zancks%E2%80%99-4th-job-skill-mastery-book-guide.16552/
- Some skills were capped at 10 and could not use books (https://maplestorywiki.net/w/Mastery_Books) [1 src].
- 4th job was at level 120 until November 2012 (the 2008 guide; https://ayumilove.net/maplestory-update-notes-gms-v123/) [2 src].

2. Big Bang (GMS, phase one on 7 December 2010)

- Date: Engadget wrote on 8 December 2010 that "Phase one began yesterday" and said the rollout would come in three phases (https://www.engadget.com/2010-12-08-maplestorys-big-bang-update-takes-a-bow.html).
  - A snippet of the r/Maplestory wiki says "This patch occurred on December 7th 2010".
  - The MapleStory Wiki gives July 2010 for KMS (https://maplestorywiki.net/w/MapleStory:_Big_Bang). [2 src]
- Client version 0.93 (https://www.digitaltq.com/maplestory-patch-history-what-came-when; a snippet also says "version 93") [1 src plus a snippet]
- Skills: whether Big Bang made 4th job skills automatic is [unconfirmed]. The MapleStory Wiki contradicts itself:
  - Its Mastery Books page says "With the Big Bang Update, all 4th Job Skills were given by default with the exception of Hero's Will" (https://maplestorywiki.net/w/Mastery_Books).
  - Its RED page puts the change at RED: "Classes no longer require skill-specific skill books; they will be automatically learned upon advancing to 4th job", and says this includes Hero's Will (https://maplestorywiki.net/w/MapleStory:_RED).
  - A July 2011 MapleSEA blog lists quest-unlocked 4th job skills: Hero's Will, Rush, Power Stance, Bahamut, Phoenix, Time Leap and others. Its Brawler section was translated from JMS. It may be repeating older material, so it does not settle the GMS question (http://maplesecrets.blogspot.com/2011/07/maplestory-4th-job-skill-quests.html).
- Mastery Books stayed after Big Bang, still one book per skill for 10→20→30 (https://maplestorywiki.net/w/Mastery_Books) [1 src].
  - Their success rates after Big Bang are [unconfirmed].
  - With the Chaos update, Mystery Mastery Books replaced the regular book drops from monsters and bosses (same page) [1 src].
- Rejected claim (kept): some snippets say Big Bang created universal Mastery Book 20/30 at 100%, sold for 7M/10M. Four sources put that at RED instead: GMS v.143 notes, MapleSEA RED notes, and the MapleStory Wiki's RED and Mastery Books pages.
- SP and master levels: no source was found for 4th job SP or master-level changes made by Big Bang itself [unconfirmed].
  - By November 2012 GMS had a "combined SP system" (Explorers, Aran, Cannoneer, Dual Blade) and a "separated SP system" (Jett, Resistance, Heroes classes, Mihile) (https://ayumilove.net/maplestory-update-notes-gms-v123/) [1 src]. Whether Big Bang created that split is [unconfirmed].

3. Changes between Big Bang and today

v.123 Tempest (28 Nov 2012): job advancement levels lowered

- 3rd job moved from level 70 to 60 and 4th job from 120 to 100, except for Evan and Cygnus Knights.
- Combined-SP classes got 4 extra SP at job advancement. Separated-SP classes now got 5/4/4/4 SP at 1st/2nd/3rd/4th job. Classes whose levels moved had their SP reset.
- Sources: https://ayumilove.net/maplestory-update-notes-gms-v123/ ; https://maplestorywiki.net/w/MapleStory:_Tempest (no per-server dates) ; https://maplestorywiki.net/w/MapleStory:_Season_2. The change is [2 src]; the GMS date is [1 src].

New: Cygnus Awakening (GMS from v.141, 4 Sep 2013)

- Cygnus Knights had been capped at 120. The KMS rework (January 2013) put their job advancements at the same levels as everyone else (10, 30, 60, 100).
  - Sources: https://maplestorywiki.net/w/MapleStory:_Cygnus_Returns ; https://orangemushroom.net/2013/01/30/kms-ver-1-2-187-cygnus-returns-striker/ (snippet)
- The GMS v.141 date comes only from the patch log above [1 src].
- Cygnus 4th job skills did not use Mastery Books. Sources (snippets): StrategyWiki Cygnus pages; https://ayumilove.net/maplestory-dawn-warrior-skill-build-guide/ ("they do not require any Mastery Book"). [2 src, snippets]

Mystery Mastery Books

- These gave a random Mastery Book.
- Added with the Chaos update (https://maplestorywiki.net/w/Mastery_Books) [1 src].
- Already in GMS v.132 (3 Apr 2013) as rewards: Hot Days event, level 70 class quests, Dungeon Fighter Pilgrimage (https://ayumilove.net/maplestory-update-notes-gms-v132/) [1 src].

v.143 RED Part 1: First Impact (live 4 Dec 2013)

- "All the Mastery Books are combined" into Mastery Book 20 and Mastery Book 30. They work 100% of the time and cost 7,000,000 and 10,000,000 mesos, sold by Illiad (Leafre) and Luna (Henesys).
- Dual Blade 2nd/3rd job books were sold by Taeha for 100,000 mesos.
- Sources: https://ayumilove.net/maplestory-update-notes-gms-v143/ ; https://maplestorywiki.net/w/MapleStory:_RED ; https://maplestorywiki.net/w/Mastery_Books. The change is [2 src]. The live date is [1 src]; the patch log says Nexon posted the notes on 2 Dec 2013, and RED: Zero followed as v.144 on 16 Dec 2013.
- MapleSEA got RED on 14 May 2014. Its books were sold by Booklerman in Leafre (https://www.maplesea.com/updates/view/red_patch_notes).

Hero's Will and Maple Warrior

- MapleSEA RED notes: "Hero's Will and Maple Warrior Skills are now automatically added upon completion of the 4th job advancement for Explorers." (https://www.maplesea.com/updates/view/red_patch_notes)
- The MapleStory Wiki's RED page says the same for Hero's Will, and adds "The new Mastery Books include Maple Warrior" (https://maplestorywiki.net/w/MapleStory:_RED).
- The GMS v.143 skill lists give "Hero's Will New – Master Level (5)" and "Maple Warrior New – Master Level (10)" (seen in the Hero and Paladin entries) (https://ayumilove.net/maplestory-update-notes-gms-v143/).
- So: [2 src] that RED made them automatic, explicit for MapleSEA; inferred for GMS.

v.157 Shining Star (live 3 Dec 2014): 4th job SP reworked

- "SP acquisition for 4th job has been adjusted to 255 total SP". All 4th job SP is earned by level 140, with none after that.
- Levels ending in 0, 3, 6 or 9 give double SP. Every 10 levels starting at 111, 121 and 131, base SP goes up by 1. Zero and Evan were excluded.
- Master levels were raised. Examples: Dawn Warrior Equinox Cycle 20→30, Blaze Wizard Flame Barrier 10→20, Night Walker Shadow Stitch 10→20.
- Mastery Book prices were cut to 3,000,000 (Book 20) and 5,000,000 (Book 30).
- Source: https://ayumilove.net/maplestory-update-notes-gms-v157/
- Corroboration:
  - KMS ("Touch of the Coordinator: Star Force", 24 Jul 2014): "now you get all your 4th job SP from level 100 to 140" (https://orangemushroom.net/2014/07/18/maplestory-coordinators-invitation/).
  - The price cut is also at https://maplestorywiki.net/w/Mastery_Books.
  - The change is [2 src]. The GMS live date is [1 src]; the patch log gives 30 Nov 2014 as the notes' post date.

v.168 Reboot (live 2 Dec 2015): more ways to get books

- Clearing Fantastic Theme Park or Crimsonwood Citadel gives a Mastery Book.
- Mastery Books were added to the World Merged PQ and Cross Hunter coin shops.
- Luden's Mastery Book now gives one Book 20 and one Book 30.
- Sources: https://ayumilove.net/maplestory-update-notes-gms-v168/ ; https://maplestorywiki.net/w/Mastery_Books [2 src]. The GMS date is [1 src].

v.200 Black Mage: Gathering of Heroes (14 Nov 2018): book rewards and Mastery Boxes

- Mastery Books given through gameplay went from 13 to 16, with Spell Traces as an alternative reward (https://ayumilove.net/maplestory-update-notes-gms-v200/) [1 src].
- The date has a second source: Nexon's press release of 14 Nov 2018 (https://www.ansa.it/sito/notizie/economia/business_wire/news/2018-11-14_1141903332.html) [2 src].
- MapleSEA v.180 (same day) turned "Mastery Books from completing various contents" into Mastery Boxes. A box lets you raise a chosen skill to 20 or 30, or take 500 Spell Traces (https://ayumilove.net/maplestory-update-notes-msea-v180/ ; https://maplestorywiki.net/w/Mastery_Books).
- The GMS v.200 notes on ayumilove do not mention Mastery Boxes, so when they reached GMS is [unconfirmed]. That they existed in GMS is confirmed by the v.233 refund table (official).

v.209 Glory: Strengthened Alliances (live 20 Nov 2019): master levels fixed so all SP fits (was [unconfirmed] in the original)

- Official GMS notes, under "Growth Improvements":
  - "Adjusted the master level for some skills so there will no longer be remaining Skill Points or be short on Skill Points."
  - "For jobs that had their master level adjusted, Skill Points have been partially reset only to make up for the differences."
  - "Level requirements for skills when using Mastery Book removed."
  - Source: https://www.nexon.com/maplestory/news/update/4378 (live date: "V.209 – Glory: Strengthened Alliances is live on November 20!")
- KMS equivalent: 1.2.319 Glory (3 Jul 2019), "Skills have been adjusted to allow you to max out all 1st~4th job skills". KMS reset SP for affected advancements, and Mastery Book 20 could now be used at 1 SP (https://orangemushroom.net/2019/07/03/kms-ver-1-2-319-maplestory-glory-borderless/).
- The Nexon forum bug thread (December 2019 to January 2020) is from players. It quotes the KMS notes (maplestory.nexon.com/news/update/553) and reports Xenon and Cygnus SP shortfalls after the GMS patch (https://forums.maplestory.nexon.net/discussion/26622/update-glory-update-maxing-all-skills).
- [2 src: official GMS plus KMS]

v.233 Destiny: Remastered (live 15 Jun 2022): Mastery Books removed

- Official: "All 4th Job skills can now reach max level without the use of Mastery Book items."
- Books were "removed from each town's General Store, Iliad, content shops, event coin shops, etc."
- Leftover books can be sold:
  - Tradeable Book 20: 1.5M. Tradeable Book 30: 2.5M.
  - Mystery Mastery Book: 500k.
  - Dual Blade Training Book: 50k.
  - Untradeable Mystery Special, Andy's and Silent Crusade Mastery Books: 2.5M each.
- Or used for Spell Traces:
  - Untradeable Book 20: 200. Untradeable Book 30: 400.
  - Mastery Box: 500.
  - Luden's Mastery Book: 600.
- The Maple Guide [4th Job Advancement] mission reward became 3,000 Spell Traces.
- Sources:
  - https://www.nexon.com/maplestory/news/update/4803/v-233-destiny-remastered-patch-notes ("now live on June 15"; the patch log gives 14 Jun as the post date)
  - https://mmos.com/news/maplestory-destiny-remastered-update-announce (8 Jun 2022: "will also remove the Mastery Book requirements for 4th Job skills", launching June 15)
  - [2 src]
- The MapleStory Wiki says most servers removed books with the Destiny update, and ChinaMS later with Ignition (https://maplestorywiki.net/w/Mastery_Books).

v.267 MapleStory x One-Punch Man (17–18 Mar 2026): SP refunds

- Under "General Skill Changes": "Changed SP distribution so that when a skill at its master level is modified, Skill Points are applied only to that skill instead of resetting all skills." (https://www.nexon.com/maplestory/news/all/36809) [1 src, official]
- The notes' body says "coming soon on March 18, 2026"; the page metadata says 17 Mar 2026, 16:00 UTC.

4. Hyper Skills (level 140 and up)

Introduction: v.132 Hyper Evolution (3 Apr 2013)

- Needs 4th job and level 140 or higher. New skills unlock every ten levels up to 200.
- Three categories, each with its own points: Passive Stat Boost, Passive Skill Boost, Active Attack/Buff. "All skills Master Level = 1."
- A reset cost "anywhere between 100,000 to 10,000,000 mesos".
- Source: https://ayumilove.net/maplestory-update-notes-gms-v132/ [1 src for GMS]
- Hyper Skills were planned as part of Tempest but released in this later minor patch (https://maplestorywiki.net/w/MapleStory:_Tempest). MapleSEA launched them on 24 Apr 2013 (https://www.gamedeveloper.com/press-release/maplesea-season-2-is-here, snippet).
- New: the original system gave 6 stat points, 5 passive points and 3 active points (https://ayumilove.net/maplestory-hyper-stats-guide-2015/) [1 src].
- New: the original active skills unlocked at levels 150, 170 and 200 (the old-to-new table in MapleSEA v.180, https://ayumilove.net/maplestory-update-notes-msea-v180/) [1 src].

How they are acquired today

- At level 140 the system unlocks. Hyper Skills use their own points, not regular SP.
  - Sources: https://grandislibrary.com/content/progression-guide ; https://www.maplesea.com/wiki/GettingStarted/CharacterStats (MapleSEA) [2 src]
  - The Nexon Maple Guide cited in the original (https://www.nexon.com/maplestory/general-post/5601) could not be read in this check.
- Passive points come at levels 140, 150, 165, 180 and 190 (5 total). Active skills unlock at 140, 160 and 190 (3).
  - Sources: Grandis Library and the MapleSEA wiki (above); a player reply at https://forums.maplestory.nexon.net/discussion/28286/hyper-skill-point-passive (June 2020)
  - GMS v.200 (14 Nov 2018) lists the combined point levels "140, 150, 160, 165, 180, and 190" (https://ayumilove.net/maplestory-update-notes-gms-v200/). [2+ src]
- Schedule change (GMS v.200, 14 Nov 2018) [1 src for GMS, MapleSEA in support]:
  - GMS gives only the new levels.
  - MapleSEA v.180 (same date) says "Total amount of SP awarded remains the same". It gives the full old→new mapping:
    - Passive skills: 143/149→140, 155/162→150, 168/177→165, 183/189→180, 195→190.
    - Active skills: 150→140, 170→160, 200→190.
  - Source: https://ayumilove.net/maplestory-update-notes-msea-v180/
- You cannot learn every passive. Hero has 9 passive Hyper Skills but only 5 points:
  - Advanced Combo Attack: Reinforce 140, Opportunity 150, Boss Rush 180.
  - Advanced Final Attack: Reinforce 140, Ferocity 165, Opportunity 180.
  - Raging Blow: Reinforce 150, Spread 165, Extra Strike 190.
  - Source: https://maplestorywiki.net/w/Hero/Skills [1 src for the list]
  - The quote "It is intended that you cannot max out everything" comes from a forum member, not Nexon staff (forum link above). The 9-versus-5 point is [2 src].
- Hero's active skills: Cry Valhalla (140, needs Raging Blow at 30+), Rising Rage (160), Epic Adventure (190) (https://maplestorywiki.net/w/Hero/Skills) [1 src].
- How they extend 4th job skills: the passives directly upgrade 4th job skills, for example "Raging Blow - Reinforce" or "Advanced Combo Attack - Boss Rush" (https://maplestorywiki.net/w/Hero/Skills ; the v.233 skill list) [2 src].
- Resetting: press [Reset] in the Hyper Skill window. Cost ladder: 100,000 mesos the first time, then 1M, 2M, 5M, and 10M from the 5th reset on.
  - Source: the Nexon Maple Guide, live 26 Aug 2020, as cited in the original. I could not re-read it. [1 src]
  - The 100k–10M range matches v.132, and MapleSEA says only that "Hyper Skill reset costs increase the more times you reset."
  - Whether the ladder is still current in GMS is [unconfirmed].
- Stat-boost Hyper Skills (for example Hyper Strength +50) existed from 2013. Hyper Stats, a separate point system from level 140, came with GMS v.168 Reboot (2 Dec 2015) (https://ayumilove.net/maplestory-update-notes-gms-v168/) [1 src].
  - KMS developer notes (June 2015): "After the Hyper Stat system is added, the Hyper Skill system will be integrated within it" (https://ayumilove.net/maplestory-reboot-updates-developer-notes/).
  - The 2015 Hyper Stats guide describes the old stat tab as existing only "in regions that have yet to implement the Reboot Patch".
  - The stat Hyper Skills were therefore most likely folded into Hyper Stats with GMS v.168, but no GMS note says so [unconfirmed].
  - GMS v.264 (11 Nov 2025) is listed with "Hyper Stats Fee Removal". That is about Hyper Stats, not Hyper Skills. Source: the patch log above, titles only [1 src].

5. 5th job: V Matrix (brief)

- 5th job arrived in mid-December 2016:
  - "V.179 – V: 5th Job is live on December 15!" (https://ayumilove.net/maplestory-update-notes-gms-v179/)
  - A Nexon press release dated 16 Dec 2016 says it arrives "today" (https://www.cosmocover.com/newsroom/the-biggest-updates-of-2016-arrive-today-in-maplestory-and-riders-of-icarus). [2 src for December 2016]
  - Version number conflict: Nexon's own URL for "v.179" is "V: Lucid" (https://www.nexon.com/maplestory/news/update/4252/updated-v-179-v-lucid-patch-notes, patch log date 3 Jan 2017). The 5th job patch's version number is [unconfirmed].
- Needs level 200 and the Temple of Time questline. Nodes come from opening Nodestones and go into the V Matrix window (ayumilove v.179).
- How it extended 4th job skills before June 2026:
  - Boost Nodes were "A Node that boosts the damage of three of your earlier skills. The skills which get boosted are random", and "the order of the skills matter". This comes from a volunteer forum moderator in March 2019, not Nexon (https://forums.maplestory.nexon.net/discussion/comment/92242/) [1 src].
  - Skill Nodes went to rank 25, or 30 with Matrix Points.
  - A boosted skill reached 50, or 60 with Matrix Points, by equipping two Boost Nodes for it (https://grandislibrary.com/content/progression-guide, undated) [1 src].
  - Matrix slots: 25 from v.223 (June 2021), 30 from v.255 (November 2024) (https://maplestorywiki.net/w/V_Matrix) [1 src].
- New: v.269 Ride the Lightning (live 17 Jun 2026) revamped the V Matrix.
  - The official notes list "V Matrix Revamp" in their table of contents (https://www.nexon.com/maplestory/news/update/41138/v-269-ride-the-lightning-patch-notes).
  - The MapleStory Wiki gives the details [1 src]:
    - "Nodestones now grant V Points to upgrade Nodes."
    - "Each job receives a fixed amount of Nodes."
    - Every player gets 6 Boost Nodes, each enhancing 1 to 4 skills.
    - Job and Common Nodes go to level 30, Boost Nodes to level 60.
    - Source: https://maplestorywiki.net/w/V_Matrix
  - MapleSEA made the same rework on 3 Jun 2026. Core Gemstones give V Points, and "Enhanced Cores" boost 4th Job-and-below skills and Hyper Skills up to level 60 (https://www.maplesea.com/updates/view/v251_Content/).
  - So the revamp is [2 src, one of them MapleSEA]. The "random three skills, order matters" description is out of date for GMS.
- 5th job uses no regular SP. It sits on top of how 4th job skills are learned; it does not replace it.

6. 6th job: HEXA Matrix and Sol Erda (brief)

- GMS v.246 New Age: 6th Job (official: "now live on November 15", 2023). 6th job opened "November 29 at 12:00 AM UTC".
  - Needs level 260, the "[Convergence] True Form" and "5th Job: Record of Power" quests, and 5th job advancement.
  - Node types:
    - Skill Node: a new Origin skill.
    - Mastery Node: "4th Job or lower skill will either be enhanced or replaced once activated".
    - Boost Node: "5th Job skill will be enhanced once activated".
    - Common Node: "available at a later date", so not at launch.
  - Nodes go to rank 30. "Mastery Nodes and Boost Nodes can be activated when certain 5th Job skills reach a specific level."
  - 1,000 Sol Erda Energy makes 1 Sol Erda, with a cap of 20. Sol Erda Fragments are also used.
  - Hero's first Mastery Node is HEXA Raging Blow.
  - Sources: https://www.nexon.com/maplestory/news/all/5341 ; https://mmos.com/news/maplestory-new-age-update-now-live (30 Nov 2023) [2 src]
- New: GMS v.252 GO WEST! (official: "now live on July 17th", 2024) added the 2nd Mastery Node: "New Mastery Nodes have been added for all jobs". For Hero this is HEXA Rising Rage.
  - Sources: https://www.nexon.com/maplestory/news/update/17655 ; the patch log lists "New Mastery Node" [1 src official, plus the log]
- GMS v.261 MapleStory x DAVE THE DIVER ("coming soon on July 16, 2025") added the 3rd and 4th Mastery Nodes.
  - Hero 3rd: HEXA Beam Blade and Rending Edge. Hero 4th: HEXA Puncture, HEXA Final Attack and HEXA Cry Valhalla (https://www.nexon.com/maplestory/news/all/28137) [1 src official, plus the log].
- KMS 1.2.398 (19 Dec 2024) added the 3rd and 4th Mastery Cores together (https://orangemushroom.net/2024/12/19/kms-ver-1-2-398-maplestory-next-3rd-4th-mastery-cores/). That the cores exist is [2 src]. KMS's Hero skill names were not checked.
- Note: "4th Job or lower" in practice includes Hyper active skills. Rising Rage and Cry Valhalla are Hyper Skills (see section 4).
- v.271 (September 2026) added new Common Nodes for all classes (https://patchbot.io/games/maplestory/articles/1364-v271-maplestory-x-frieren-beyond-journeys-end-patch-notes) [1 src].

7. Today (GMS, as of v.271, about 9 Sep 2026)

- Latest patch: v.271 MapleStory x Frieren. Massively OP (10 Sep 2026) says it launched Wednesday, September 9; PatchBot says September 8.
  - Sources: https://massivelyop.com/2026/09/10/maplestorys-september-patch-comes-with-spanish-language-support-faster-leveling-and-a-new-collab/ ; PatchBot above [2 src]
  - No v.272 was found as of 30 Oct 2026.
- Books: no 4th job skill has needed a Mastery Book since v.233 (15 Jun 2022) [2 src].
  - The patch log's headline bullets for v.257 to v.270 do not mention Mastery Books returning, and the v.271 PatchBot text does not mention them either. This is a headline-level check of the full notes, not a full read [partly confirmed].
- Quests and skill books:
  - Explorers' Hero's Will and Maple Warrior have been automatic since RED (explicit for MapleSEA, inferred for GMS).
  - No current source was found naming a GMS 4th job skill that is still unlocked by a quest or skill book [unconfirmed, by absence of evidence].
  - In KMS Reboot (2015), the Cygnus Maple Warrior equivalent was "acquired through a quest and does not require Mastery Books" (https://orangemushroom.net/2015/06/24/kms-ver-1-2-238-maplestory-reboot-character-balancing/). Its GMS status today is [unconfirmed].
  - The 4th job advancement itself is still a quest at level 100, started from the Maple Guide's "Job Advancement Quest" button. Sources: https://grandislibrary.com/content/progression-guide ; v.267 notes "Added a description explaining the Resistance 4th Job Advancement quest progression" [2 src].
- Remaining gates are prerequisites between skills. Example: Hero's Puncture needs Advanced Combo at 20+, and Enrage needs it at 30+ (https://maplestorywiki.net/w/Hero/Skills) [1 src].
- SP today (corrected) [2 src]:
  - 3 SP per level.
  - From level 101, levels ending in 0, 3, 6 or 9 give double SP.
  - Base SP also goes up by 1 after levels 110, 120 and 130. GMS v.157 words this as starting at 111, 121 and 131.
  - That makes 255 SP for 4th job, all earned by level 140. "When you reach Level 140, you'll obtain all possible SP to max out all 1st - 4th Job Advancement skills."
  - Sources: https://www.maplesea.com/wiki/GettingStarted/CharacterStats ; https://ayumilove.net/maplestory-update-notes-gms-v157/ ; Grandis Library ("All characters can max all 1st - 4th Job skills")
- Past 4th job, the skills keep growing through:
  - Hyper Skill passives (140+).
  - V Matrix Boost Nodes (200+; fixed nodes and V Points since v.269, June 2026).
  - HEXA Mastery Nodes (260+): 1st in v.246, 2nd in v.252, 3rd and 4th in v.261, so four per class.

Changes

- Section 1:
  - Replaced "most skills could reach 10 with SP". Pre-Big Bang, only each class's core skills (plus Maple Warrior) were open to level 10. Non-core skills started at 0 and needed a skill book, often started by a storybook quest.
  - Added per-class core skills and warrior quest examples.
  - The 70%/50% rates are now [2 src]. Added the 5/15 SP rule for using books, and concrete boss drop examples.
- Section 2:
  - The Big Bang "all skills given by default" claim is now marked as conflicting with the same wiki's RED page.
  - Corrected the 2011 blog: it is MapleSEA-focused, not "mostly unnamed"; only the Brawler section came from JMS.
  - Added Engadget's three-phase note, and that Mystery Mastery Books replaced monster and boss book drops.
- Section 3:
  - Resolved the GMS "max all skills" change, which the original left [unconfirmed]. It is v.209 Glory: Strengthened Alliances, live 20 Nov 2019, from official notes. GMS used a partial SP reset and removed the Mastery Book level rule.
  - Removed the line about "the RED of 2014 in the request". The user's request never mentioned it; it is now just the MapleSEA date.
  - Added the MapleSEA RED vendor (Booklerman).
  - Added the full v.233 refund table (Luden's 600 Spell Traces, Mystery 500k, Dual Blade 50k, special books 2.5M) and a second source for 15 Jun 2022.
  - The v.267 date now carries the official 18 March body date next to the 17 March metadata, and the quote's location in the notes is given.
  - Added Cygnus Awakening and that Cygnus skills never used books.
  - Noted that GMS v.200 does not mention Mastery Boxes, so their GMS start date is unconfirmed.
- Section 4:
  - The "Nexon forum reply" is from a regular member, not Nexon.
  - Added the 2013 point split (6/5/3) and the old active levels (150/170/200).
  - Completed the MapleSEA v.180 old→new table.
  - The reset cost ladder is downgraded to [1 src]; the Nexon guide could not be re-read.
  - Added the KMS 2015 note that stat Hyper Skills were folded into Hyper Stats; GMS timing is still [unconfirmed].
  - Listed Hero's 9 passives with their levels.
- Section 5:
  - Major miss: v.269 (17 Jun 2026) revamped the V Matrix. Fixed nodes, V Points from Nodestones, 6 Boost Nodes of 1–4 skills, Boost max level 60. The original's "random three skills, order matters, rank 25/30" is the pre-2026 system.
  - The Boost Node quote is from a volunteer moderator.
  - Flagged the v.179 version-number conflict with Nexon's "v.179 V: Lucid" URL.
- Section 6:
  - Added the missing 2nd Mastery Node, v.252 (July 2024; Hero: HEXA Rising Rage). Without it, "four per class" did not add up.
  - Common Nodes were not available at v.246 launch.
  - Mastery Nodes also cover Hyper active skills.
  - Added the full requirement quests for 6th job.
- Section 7:
  - Corrected the SP rule. Base SP also rises by 1 after 110, 120 and 130; the original said "3 per level, or 6", which contradicted its own v.157 section.
  - Dated v.271 (about 9 Sep 2026) and noted no v.272 was found.
  - Noted that the "no Mastery Books since" check was at headline level.
- Dates: flagged that the community patch log gives notes' post dates, which are often a day or more before the official live date.

## The engine today and what B5.4d changes

MapleStory 4th job skill learning compared with the engine's skills module

Scope: I only read files. Nothing was edited, and no tests or database commands were run. docs/PLAN.md changed while I was reading (now at commit 78886c6), so its line numbers below are from that version.

0. The classic model being compared

- You earn SP every level and spend it in the skill window.
- Many 4th job skills have a master level (a cap) of 10 out of a maximum of 30.
- A Mastery Book raises the cap to 20, and another to 30. Each book has a success rate and needs the skill to be at a certain current level. The levels themselves are still bought with SP.
- Some skills start with a cap of 0 and need a book before any level can be learned.

1. What the engine does today

1.1 Content fields

- `max_level`: `z.number().int().positive().default(1)` (modules/skills/src/content.ts:224).
- `master_level`: "Levels past max_level that only a skill book unlocks; 0 for none." Default 0 (content.ts:225-226). It counts extra levels above `max_level`. It is not a lower cap.
- `book`: "Learned from a skill book (items), not with points from the skill window." Default false (content.ts:232-233).
- The level table may have up to `max_level + master_level` rows (content.ts:254-256).
- The README says the same: "`master_level` (levels only a skill book opens)" (modules/skills/README.md:14-15), and "`learn(..., { fromBook: true })` (items' skill books) is free and also opens the master levels" (README.md:144-145).

1.2 `learn()` (modules/skills/src/skills.ts:209-263)

- The comment says: "a book skill is learned only from its book (`fromBook`), free" (skills.ts:209-212). The signature is `options: { fromBook?: boolean }` (skills.ts:213-217).
- If a skill has `book` set and `fromBook` is not passed, it is refused as `book_only` (skills.ts:220). The message is "That skill is learned from a skill book." (modules/skills/src/index.ts:93).
- Both ways of learning check the job lineage, `required_level` against the character's level, and the prerequisites (skills.ts:221-231).
- The cap: `const cap = skill.max_level + (options.fromBook ? skill.master_level : 0);` (skills.ts:232-233). At `current >= cap` it is refused as `max_level` (skills.ts:234-235).
- The cost: `const cost = options.fromBook ? 0 : skill.sp_per_level;` (skills.ts:237). SP is taken from the skill's own tier in the same transaction (skills.ts:238-246).
- The result is always one more level: a new row at level 1, or `level + 1` guarded by the current level (skills.ts:247-253).

1.3 The questions, answered

- **Who sets the cap:** no one, per character. It is worked out from content on every call. Which number applies depends only on whether the caller passed `fromBook` (skills.ts:233).
- **Does a book raise a cap or grant a level:** it grants one level per use (skills.ts:247-253). Nothing is raised that lasts beyond the call.
- **Does it cost SP:** no. Book levels are free (skills.ts:237). The skill window also cannot buy the levels a book opens: without `fromBook` the cap is `max_level`, so a skill above `max_level` is refused (skills.ts:233-235).
- **Success rate:** none. There is no random roll anywhere in `learn` (skills.ts:213-263).
- **Required current skill level:** none. Only job, character level and prerequisites are checked (skills.ts:221-231).
  - A side effect: there is no check that `current >= max_level` before the book path. A book used on a normal skill below its maximum gives a free level within the normal range, so it works like a free skill point (skills.ts:233-237).
- **Where per-character caps are stored:** nowhere.
  - `character_skills` holds only `(character_id, skill_id, level)` (modules/skills/src/migrations.ts:30-35).
  - `character_skill_points` holds `(character_id, tier, points >= 0)` (migrations.ts:24-29).
  - `learned()` reads only `skill_id, level` (skills.ts:98-105), and the in-memory cache maps skill to level (skills.ts:47-48).

1.4 Can a player reach the book path at all? Not yet.

- The HTTP learn route calls `service.learn(id, body.data.skill)` with no options (index.ts:380-395, the call is at 390).
- skills registers no effect handler. Only combat (modules/combat/src/index.ts:137-170) and status-effects (modules/status-effects/src/index.ts:69-108) call `registerEffect`.
- There is no items or inventory module in `modules/`. B6.1 and B6.3 are still open (docs/PLAN.md:185, 187).
- The only caller is a test: a book skill with max 1 and master 1 gets two free levels, then hits `max_level` (modules/skills/test/skills.test.ts:52, 135-139).

1.5 What already matches classic

- Skill points:
  - Each level gained adds the current job's `sp_per_level` to that job's tier (skills.ts:265-276).
  - Each advancement adds `sp_on_advance` (skills.ts:278-282).
  - The classes defaults are 3 and 1 (modules/classes/src/content.ts:33-34).
  - Points are locked to their tier (README.md:135-141; skills.ts:236-246).
- The skill window route returns only the points per tier and `{ skill, level }`, with no cap or maximum (index.ts:362-377). A search of `packages/` found no client skill window.
- How the numbers line up: the engine's `max_level` is the classic starting cap (10), and `max_level + master_level` is the classic maximum (30). A classic 10/30 skill today would be `max_level 10, master_level 20`, and levels 11 to 30 would take 20 separate free book uses.

2. The design's own text compared with the engine

The design says:

- "Each skill has levels from 1 to its max level. Top-tier skills start with a lower master level, raised by a skill book item (with an optional success rate)" (docs/design/v1.4/03-system-boundaries.md:657).
- Acceptance: "a skill book that raises its master level, using only the editor" (03:669-671).
- "Skills have levels (1 to master level), prerequisites, and a master level that can be raised by a special item or quest." (docs/design/v1.4/06-world-and-characters.md:262-263).
- Learning rules: "max level, optional higher master level, and whether it comes from a skill book." (06:382-383).
- Item use: "teach or raise a skill (skills)" (docs/design/v1.4/04-registries-and-modules.md:118-119). Inventory runs the effects and consumes the item in one transaction (04:120-122). A missing handler means the item is not consumed (04:123). Acceptance includes a skill book made in the editor (04:130). Also "Skill books that teach or raise skills" (docs/design/v1.4/07-items-social-world.md:25).
- SP is "spent in the current job's skill tree" (06:260-261).

Mismatches:

- **M1, the design contradicts itself.** 03:657 says the master level starts lower and is raised. 06:383 says "optional higher master level", which is what the engine built (content.ts:225-226). The engine follows 06:383 and breaks 03:657 and 06:262.
- **M2, no stored per-character master level.** "Raised" (03:657, 06:262-263) needs a stored value per character. None exists (migrations.ts:30-35), and the cap is recomputed on each call (skills.ts:233).
- **M3, the book grants a level instead of raising the master level.** Design: it raises the master level (03:657, 03:670-671). Engine: +1 level per book (skills.ts:247-253).
- **M4, the opened levels cannot be bought with SP.** Under the design (06:260-262) they would be. In the engine, book levels are free (skills.ts:237) and the window stops at `max_level` (skills.ts:233-235).
- **M5, no success rate.** Not in `learn` (skills.ts:213-263). There is also no item data yet that could carry one (PLAN.md:185-187 open).
- **M6, no way for a quest to raise the master level.** 06:263 asks for it. The service has no method for it (the public methods are at skills.ts:68-292), and skills registers no effect a quest reward could run.
- **M7, no steps such as 10 to 20 to 30.** There is one fixed number per skill and no book target (content.ts:226), so a "level 20 book" and a "level 30 book" cannot be told apart.
- **M8, a book used on a normal skill gives a free level** (skills.ts:233-237). The design does not describe this.
- **M9, "teach or raise" has only one mode** (04:118-119, 07:25). `book: true` makes every level book-only and free (skills.ts:220, 237). There is no "the book teaches level 1, then SP" mode and no "the book raises the cap" mode.
- **M10, the name "skill book" means two things.** In the design it is the tab holding all skills of one job tier (03:656). In the engine `book` means "taught by an item" (content.ts:232-233); tabs come from `job` (content.ts:220-221).
- **M11, the skill window data is short.** The design wants tabs, tree links and tooltips for the current and next level (03:662; 06:489-490). Classic also shows level and master level. The route sends neither the cap nor the maximum (index.ts:362-377). This one is partial, since the design does not say outright that the master level is shown.
- **Not in the design either:** the required current skill level for a mastery book. 03:657 mentions only the success rate.

3. What would have to change: classic model and "the book teaches the skill" model side by side

3.1 Content data (`skills.skill`, schema version 3 to 4; migrations at content.ts:198-214)

- **Both models:**
  - `max_level` becomes the true maximum (30).
  - `master_level` becomes the starting cap: optional, defaulting to `max_level` (no cap). 0 means locked until a book.
  - Migrating a version 3 row: new `max_level` = old `max_level + master_level`, and new `master_level` = old `max_level`. This keeps the current numbers exactly. Only test rows use these fields today (skills.test.ts:52; a search found no other users).
  - Validation: `master_level <= max_level`, and level rows `<= max_level` (replacing content.ts:254-256).
- **Classic:** that is all; the cap steps belong to the books.
- **"Book teaches the skill":** replace the `book` boolean with an enum, for example `learned_by`, which also clears up M10:
  - `points`: the old `false`.
  - `book_first`: the book gives level 1, then SP buys the rest.
  - `book_each`: the old `true`, every level from a book.
- **Database:** migration 0004 is needed because `skills_defs` has typed columns (migrations.ts:16-23). Either add `learned_by text` or change the type of `book`.

3.2 Per-character data

- **Classic:**
  - Add `ALTER TABLE character_skills ADD COLUMN master_level integer`, where NULL means the content's starting cap.
  - Allow rows with `level = 0` (a cap-0 skill opened by a book before any level) with `CHECK (level >= 0)`. Alternatively, a separate table `character_skill_masters (character_id, skill_id, master_level)`, which also needs a line in `purge` (skills.ts:285-292).
  - `learned()` (skills.ts:98-105) and the cache (skills.ts:47-48) would carry `{ level, master }`. Cast and hotbar already treat level 0 as not learned (skills.ts:143, 188).
- **"Book teaches the skill":** no new column, unless a book can also set a cap. In that case it reuses the same column.

3.3 Learn rules (skills.ts)

- **Classic:**
  - The cap is the character's `master_level`, or the content's `master_level`, or else `max_level`.
  - `learn()` always costs `sp_per_level`. At the cap it is refused with a new code, `master_level` ("Raise its master level first."), separate from `max_level`. The free `fromBook` path is removed (skills.ts:233, 237).
  - A new `raiseMasterLevel(char, skill, { to, requiredSkillLevel, successPercent }, rng)`:
    - Checks: the job (as at skills.ts:222), `to <= max_level`, cap `< to` (else refused as `master_level_reached`), and level `>= requiredSkillLevel` (else refused as `skill_level_too_low`).
    - Then a roll. The random source can be passed in for tests.
    - On success, one atomic upsert guarded by `cap < to AND level >= req`. It returns `raised` or `failed`.
    - A new event next to `skillLearned` (packages/sdk/src/standard-events.ts:133).
  - The order 10 to 20 to 30 comes for free: a level 30 book that needs skill level 15 cannot be used while the cap is still 10.
- **"Book teaches the skill":**
  - For `book_first` skills, `learn()` refuses only the step from 0 to 1 as `book_only` (narrowing skills.ts:220). Levels 2 up to the cap are bought with SP.
  - A new `teach(char, skill, { level: 1, masterLevel? })`: free, keeps the job, level and prerequisite checks (skills.ts:221-231), and is refused as `already_learned` when the skill is already at or above that level.
  - `book_each` keeps today's free +1 per book (skills.ts:233-253).
- **Both:** the strings and HTTP statuses for the new codes (index.ts:87-123). SP resets in B3.3b (PLAN.md:152) should refund levels and keep the master level, as classic does.

3.4 Item side

- Today there is no items module. Item use rows are planned in design 2.20.4: use conditions, cooldown group, a consumed flag, and an effect list (04:116-119).
- **Effect handlers registered by skills** (the "teach or raise a skill (skills)" of 04:118-119):
  - **Classic mastery book:** `skills.raise-master { skill, to: 20|30, required_level: 5|15 (0 for a cap-0 skill), success_percent }`.
  - **Skill book:** `skills.teach { skill, level: 1, master_level? }`. `book_each` skills would use a +1 `skills.raise`.
  - The character comes from `context.data.characterId`, the same way conditions get it (modules/classes/README.md:56-57; modules/characters/src/index.ts:231).
- **Conditions registered by skills**, so a use row can refuse before anything runs:
  - `skills.level { skill, min?, max? }` and `skills.master-level { skill, below }`.
  - Conditions are synchronous (packages/sdk/src/registries.ts:13-18), and skills keeps the levels of characters in the world in memory (skills.ts:107-110).
  - Character level and class requirements on the book can use the existing `characters.level` (characters/src/index.ts:227-238) and `classes.job` (classes/README.md:53).
- **Consumed on a failed roll, kept when refused.** The effect system cannot express this today:
  - `EffectDef.apply` returns `void` (registries.ts:52-56).
  - `run()` only reports which effects were applied or skipped (registries.ts:77-81; packages/core/src/registries/effects.ts:90-107).
  - Needed: an optional result such as `{ refused: { messageKey } } | { failed: { messageKey } }`. Inventory would consume the item unless the result is "refused".
  - Effects also receive no database transaction (`EffectContext`, registries.ts:44-49), while the design wants the check, the effects and the consume in one transaction (04:120-122). So inventory should lock the item first, run the effect, then consume. That way one book cannot raise the cap twice in a race.
- **Publish checks:** `validateEffects` only checks parameters (effects.ts:68-87). "The skill exists, `to` is at most its `max_level` and above its master level, and `required_level` is below `to`" needs a check that can read content, for example an optional content-aware validate hook on `EffectDef`.
- **Also to keep in mind:** books sold for real money with a random roll fall under the published odds rule in B7.11 (PLAN.md:220). The item rows themselves are made with the generated editor forms (04:130; 03:669-671).

3.5 Skill window

- **Server:** `GET /api/skills/:id` adds `master` and `max` for each skill, and lists skills that have a cap but level 0 (index.ts:362-377).
- **Client** (B6.12, the skills window, PLAN.md:198):
  - Show "level / master level", for example 10/10.
  - Disable the + at the cap and show "needs a Mastery Book".
  - Show a locked look for cap-0 skills and for `book_first` skills not yet taught.
  - Tooltips for the current and next level (03:662).

3.6 Tests

- **Rewrite** skills.test.ts:52 and 135-139, which test the old `fromBook` behaviour.
- **Classic:**
  - A 10/30 skill: SP buys levels 1 to 10, and level 11 is refused as `master_level` with the SP kept.
  - Raising to 20 below skill level 5 is refused and the cap is unchanged.
  - With the roll forced to succeed, the cap becomes 20 and SP buys levels 11 to 20.
  - The level 30 book is refused at skill level 14 and works at 15.
  - A failed roll leaves the cap unchanged.
  - Two books used at once raise the cap only once.
  - A cap-0 skill: the window refuses level 1; a book with required level 0 opens it; then SP buys level 1.
  - The master level survives leaving and re-entering the world (the reload at skills.ts:112-130), and a purged character's rows go.
- **"Book teaches the skill":** the window refuses level 1; `teach` gives level 1; SP buys level 2; teaching again is refused as `already_learned`.
- **content.test.ts:**
  - A version 3 row migrates correctly: max 10 + master 20 becomes max 30 with master 10, and `true` becomes `book_each`.
  - A `master_level` above `max_level` fails publish.
- **Effects and conditions:** test them through `ctx.effects.run` with `data.characterId`, so no items module is needed.
- **Disable test:** with skills off, the effect handler is missing and the item is not consumed (04:123).
- **B6.3:** a mastery book is consumed on a failed roll, kept when refused, and two uses at once raise the cap only once.
- **B6.12:** Playwright checks that the window shows 10/10 greyed out, then 10/20 after a book.

3.7 Which plan block each part belongs in, and rough size

- **New addition "B5.4d Master levels and books", extending B5.4 (PLAN.md:169).**
  - Covers: the content version 4 fields and migration, database migration 0004, the learn rules, `raiseMasterLevel` and `teach`, the two effects and two conditions, the route fields, the strings, the README and the tests.
  - It goes in the "Additions to finished blocks" table, which is built before open blocks, oldest first (PLAN.md:144-146).
  - It could be folded into B5.4c (PLAN.md:159). But B5.4c is about skill kinds and extends B5.4b, so a separate row keeps its "done when" clear.
  - Size: small, about 350 to 450 lines including roughly 200 lines of tests. That is about half of an average block.
  - Suggested "done when": a 10/30 skill buys 10 levels with SP; a mastery book raises the cap to 20 at its success rate; the new levels are bought with SP; a `book_first` skill is taught by its book.
- **SDK effect result (refused or failed):** tiny, about 30 to 50 lines plus registry tests. Put it in B5.4d if that is built first, otherwise in B6.3.
- **B6.1 items** (PLAN.md:185): nothing specific to skills. Use rows already carry effect lists.
- **B6.3 item use** (PLAN.md:187): respect the effect result, lock the item before running the effect and consume after, and add the mastery book to the acceptance. Small, about 50 to 100 lines plus tests.
- **B6.12 player windows** (PLAN.md:198): show the master level and the locked states. Small.
- **B3.3b SP reset** (PLAN.md:152): one rule (keep the master level on reset) and one test.

# Cash shop (B7.11)

**Owner, 20 November:** only the Beta Box for the beta (one costume box). Gender Change takes
off what has no art for the other body: nobody wears the other body's clothes. Race Change
needs no race at creation: a race is a set of character parts (a head and its ears and skin),
and only races whose parts can wear the male and female clothes and the hair are offered.

**Owner, 18 November (docs/team/plan.md, "Cash shop costumes"; confirmed 20 November), replacing
the costume boxes of version 4 below:** base costumes are sold one by one and come in a random
colour, each colour its own item (e.g. "Wizard Hat (Navy)"), with a few marked rare colours at half
the chance and every chance shown; themed boxes hold several costumes (about 10) in every colour.
A Dye ticket, used at a dye NPC's window, recolours a costume to a random other colour (Costume
Dye (Random), and one per common colour; rare colours only from random rolls). The engine treats
costumes and boxes as one kind: a set of prizes, some marked rare, rolled when bought or opened.
Purchased items can be sold or traded until worn, then account bound; earned items (pass
rewards and the like) are bound to the character (owner, 20 November).

[Design contents](design.md) · [PLAN.md](../PLAN.md), B7.11 · [Owner answers](../owner-answers.md)

Version 4, 8 November 2026: several costume boxes of about 50 cosmetics each, the 5
best-looking in each a little rarer; MapleStory-style stylers in sets of 5 (hair style, hair
colour, face, eye colour) with one choose-from-10 premium styler per type; skin colour, gender
and race change; no Belgium rule; ideas from The World of Magic (TWOM) for the owner's yes or
no. Version 3 had one box with every cosmetic. Version 2 had the owner's five earlier
answers (purely random boxes with duplicates; every shop item tradable, a cosmetic account
bound once worn; the same packs for every age; no parental consent). Approved by the owner
(8 November, 11:15 am PST: "I approved v4"); the ideas in section 8 stay out of the plan until
the owner says yes to each. The rules parts are research, not legal advice: points marked **(lawyer)** are
checked by a lawyer before launch.

What the owner asked (8 November):

- "I want it VERY VERY VERY similiar to maplestory classic- same type of items"
- "For the shop- for the cosmetics I only want the loot box style from maplestory classic. That
  way you can skip the equip shop menu and only offer the boxes. We need different faces/ eye
  colors"
- Earlier: label and chat rings are part of costumes (B6.13); faces and eye colours are B6.14.
- On version 1's list: "Maplestory gives duplicates. Ita purely random. Cosmetics can be
  traded/sold until they have been equipped and then they become account bound."; "All items
  from shop can be sold/traded"; "Dont change packs for under 16"; "No parental consent."
- On version 2: "No- make loot boxes entirely random and contain all cosmetics."
- On version 3: "Loot box should contain approx 50 items each- loot boxes should have their own
  items. Better looking stuff should be slightly more rare- make the top 5 best looking a lower
  %. Remove rule for Belgium. Add the hair/face tickets back- but do it like maplestory. Sets of
  5 hairstyles per random ticket style (Hair Styler A, B, C, D and so on.) same with colors and
  eyes. Make 1 more expensive ticket that let's you choose from 10 styles/ choose color/ choose
  face but different styles than the other stylers. Make 1 more for each type- not just 1 more.
  Also skin color change and race change. And gender change. Look at THE WORLD OF MAGIC
  cosmetics for inspiration."

The model is the Global MapleStory Cash Shop of about 2010, read from that game's own client
data. The engine builds the shop; the test game fills it with rows.

## What to approve

Each line is the recommended default, used unless the owner says otherwise; "your answer" marks
the owner's own rule.

1. **Lumens** (or Moonstones, or Cash): 1,000 = $1 / €1 / £0.90, so classic prices carry over;
   packs of 1,000 to 100,000, no bonus on big packs; **Bonus Lumens** (like Maple Points) only
   from events, codes and apologies.
2. **Costume boxes (your answer):** several boxes, each with its own cosmetics, about 50
   (costume pieces: hat, outfit, shoes, gloves, cape, weapon look, face and eye accessories;
   label rings and chat rings). A cosmetic is in one box only. A new box is a new theme
   (for example a Lantern Festival Box), as TWOM's lettered and themed costume boxes.
   2,000 Lumens; 11 for 20,000.
3. **Odds (your answer):** in each box the 5 best-looking cosmetics, which you mark in the
   editor, have half the chance of the others. With 50: the 45 others 2.11% each (1 in 47.5),
   the top 5 1.05% each (1 in 95). Every chance is shown before buying, in the shop and on a
   public page; each open stands alone, so duplicates come, as in MapleStory; no pity and no
   guarantee.
4. **Stylers, like MapleStory (your answer):** random tickets in lettered sets of 5: **Hair
   Styler A, B, C, D ...** (5 hair styles each), **Hair Color A, B, C ...** (5 colours each),
   **Face Styler A, B, C ...** (5 faces each) and **Eye Color A, B, C ...** (5 eye colours
   each). Using one gives one of its own 5 at random: the 4 others 22.5% each and the
   best-looking 10%, as TWOM's New Mood face tickets. A styler never gives the look you already
   have (it rolls again). Each ticket shows its 5 on your own character before you use it.
5. **Premium stylers, one per type (your answer):** **Royal Hair Styler**, **Royal Hair
   Color**, **Royal Face** and **Royal Eye Color**: you choose 1 of 10, and those 10 are found
   in no random styler.
6. **Look changes (your answer):** **Skin Color** (choose any skin colour the game offers),
   **Gender Change** (the other body; your hair, face and costumes carry over where the art
   has them for that body, and the ticket lists before use anything that would come off) and
   **Race Change** (choose any race the game offers at creation; a look only, no stats).
7. **Wins (your answer):** a box prize is an item in the cash locker that can be sold for gold
   or traded until it is first worn; then it is account bound in the account's wardrobe for
   all its characters ("Wear now" binds at once, after a warning). Stylers, premium stylers and
   look changes work as in MapleStory: the ticket is an item (tradable) until used, and using it
   changes the character at once; every look a character gets this way also stays in the
   account's wardrobe, so any character of the account can switch back to it free.
8. **The rest are direct buys at classic prices:** resets, megaphones, charms, slots and name
   change (owner: no EXP or drop coupons and no Gachapon tickets).
9. **Gold trading (your answer):** everything from the shop can be sold for gold or traded while
   it is an item: boxes, stylers, tickets, coupons, consumables, megaphones, slot and
   name-change items, costume, ring and look items, and what Bonus Lumens or codes bought;
   nothing is bound on purchase. The only binding is point 7 (and a used ticket is gone). A
   default you can drop: an item bought with paid Lumens waits 3 days before its first sale or
   trade, so a stolen card cannot become gold at once.
10. **Gifts:** paid Lumens only, to a character on your own side (like mail), with a note and the
    second password; up to 20,000 Lumens ($20 / €20 / £18) a day.
11. **Age (your answers):** no age rules in the shop: every player allowed to play (13 and up, 16
    where a European country requires it) buys the same boxes and stylers, with no parent's
    consent, no spending cap and no birth date asked, as in MapleStory; the terms and the first
    purchase only say "If you are under 18, ask a parent or guardian before buying" (section 4).
12. **Launch:** no pass or subscription (classic had none); no real money in the open beta (free
    test Lumens, wiped at launch); payments are built last.

## 1. How it works for a player

- **Opening it.** Phones: the Shop button under the round Menu button (the spot B5.9d leaves).
  PC: a Shop button on the bottom bar and in the menu bar, and a key the player can bind. The
  balance shows beside the gold. The shop is a window over the game (classic took you out of
  the world).
- **Tabs, like classic without the equip menu:** Event (new, sale and limited items, and Best:
  each tab's top 5 this week), Boxes (in place of classic's Equip tab), Use, Etc, Pet (once pets
  exist) and Package. A search box. Days and weeks (Best, limits, the gift cap) follow the
  game's reset at 00:00 UTC. Badges: New, Sale, Hot, Event, Limited. A limited item
  shows its end date, never a countdown.
- **Try-on.** Tap any cosmetic in a box's list, or any of a styler's 5 (or a premium styler's
  10), and it appears on your own character, over your current look; "Default" puts your look
  back.
- **Wish list.** A heart on any item keeps it in a private list of 10.
- **Gifts.** "Gift" on any item: the name of a character on your own side (no mail between
  the factions, owner's answer) and a note of up to 70 characters (word filtered). The gift
  goes into their cash locker and a mail tells them who sent it. Not to your own account. The
  giver's account must be 7 days old, with a confirmed email where email confirmation is on
  (B3.1f).
- **Coupon codes.** A Redeem button takes a code from an event or a stream: Bonus Lumens,
  items or a package, once per account, until its end date.
- **Cash locker** (classic Cash Inventory). Everything bought or gifted lands here, shared by
  the account's characters in that world (200 places). "Move to character" puts an item in the
  bag; an unused item can go back. Boxes open from the locker or the bag.
- **Opening a box.** The prize shows on your character and lands in the cash locker as an item.
  "Wear now" puts it on and binds it to the account (the window says so first); otherwise it
  stays an item to wear later, sell or trade. A styler is used from the bag: it shows its 5,
  then changes the character at once, as in MapleStory.
- **Expiry.** Lumens and unopened boxes never expire; looks are permanent. Only time
  items run out.
- **Trading for gold** (owner: "All items from shop can be sold/traded"). Every shop item, while
  it is an item, sells on the market (both sides) and trades or mails within a side: boxes,
  stylers, tickets, consumables, megaphones, slot and name-change items, costume, ring and
  look items, also those bought with Bonus Lumens or from codes. Nothing is bound on
  purchase. A cosmetic becomes account bound when first worn or applied (owner: "Cosmetics can
  be traded/sold until they have been equipped and then they become account bound"): it then
  stays in the account's wardrobe for all its characters and moves only between them. An item
  bought with paid Lumens can first be sold or traded 3 days after purchase (a default,
  section 7).
- **Purchase history.** One window lists every top-up, buy, gift, refund and code, with dates.

## 2. The catalogue, tab by tab

Prices in Lumens. Everything is an item that can be sold for gold or traded (owner); a cosmetic
becomes account bound when it is first worn or applied.

### Boxes (costumes; classic's Equip tab is gone)

| Box                                                       | What you get                                | Lumens               |
| --------------------------------------------------------- | ------------------------------------------- | -------------------- |
| A costume box per theme (Lantern Festival Box, and so on) | one of its own ~50 costume pieces and rings | 2,000; 11 for 20,000 |

- Each box shows **every** cosmetic in it, its chance and a preview on your own character
  before you buy; its 5 best-looking are marked.
- A cosmetic belongs to one box. Retired boxes leave the shop; their cosmetics stay tradable.

### Stylers (Beauty tab)

| Ticket                     | What you get                                                | Lumens |
| -------------------------- | ----------------------------------------------------------- | ------ |
| Hair Styler A, B, C, D ... | one of that styler's 5 hair styles (keeps your hair colour) | 2,100  |
| Hair Color A, B, C ...     | one of its 5 hair colours                                   | 2,100  |
| Face Styler A, B, C ...    | one of its 5 faces                                          | 2,100  |
| Eye Color A, B, C ...      | one of its 5 eye colours                                    | 1,800  |
| Royal Hair Styler          | the hair style you choose from its own 10                   | 5,700  |
| Royal Hair Color           | the hair colour you choose from its own 10                  | 4,500  |
| Royal Face                 | the face you choose from its own 10                         | 5,100  |
| Royal Eye Color            | the eye colour you choose from its own 10                   | 4,900  |
| Skin Color                 | the skin colour you choose, from all the game offers        | 1,800  |
| Gender Change              | the other body                                              | 6,900  |
| Race Change                | the race you choose, from all the game offers at creation   | 9,900  |

- Random stylers: 4 looks at 22.5% and the best-looking at 10% (TWOM's New Mood odds); never
  the look you already have. A style is in one styler only; the Royal 10 are in no random
  styler. A styler's styles must have art for every body the game offers (LPC hair and faces
  do).
- Gender Change keeps the hair, face, eye colour and costumes where the LPC art has them for
  the other body; anything without art comes off into the bag, and the ticket lists it first.
- Race Change needs races: a `race` creation category (B6.14) whose options set the head,
  ears and skin colours allowed; a game without races does not sell it. Race is a look only.
- Faces, eye colours and hair come from B6.14 and the full LPC import (B2.16b). Creation offers
  a few, the gold salon some, the stylers the rest.

### Use

| Item                    | What it does                                                      | Lumens             |
| ----------------------- | ----------------------------------------------------------------- | ------------------ |
| AP Reset Scroll         | all stat points back, to spend again (owner: full resets)         | 3,100              |
| SP Reset Scroll         | all skill points back; master levels kept                         | 4,900              |
| Megaphone               | your line in big letters to everyone on your map; level 10 and up | 300; 11 for 3,000  |
| Super Megaphone         | a banner line to the whole world                                  | 1,300; 5 for 5,200 |
| Item Megaphone          | a Super Megaphone with an item anyone can tap to see              | 1,300              |
| Avatar Megaphone        | your character and 3 lines at the top of every screen, 10 seconds | 1,700; 5 for 7,500 |
| Weather effects (later) | your message with snow or petals over the map for 30 seconds      | 300                |
| Chalkboard (later)      | a sign over your head, 1 day                                      | 1,000              |
| Item Tag (later)        | your name on an item                                              | 1,800              |

World chat stays free; megaphones are louder (a banner, no wait between lines) and have a report
button. Weather and chalkboard wait for credited art.

### Etc

| Item                       | What it does                                                | Lumens           |
| -------------------------- | ----------------------------------------------------------- | ---------------- |
| Safety Charm               | kept in the bag; one is used up on death and no EXP is lost | 700; 5 for 3,200 |
| Wheel of Destiny           | revive where you fell                                       | 500              |
| Bag Expansion              | +4 places in one bag tab (up to 96)                         | 4,000            |
| Storage Expansion          | +4 storage places                                           | 4,000            |
| Friend List Expansion      | +5 friends                                                  | 2,000            |
| Character Slot Coupon      | +1 character slot (3 can be bought, 6 in all)               | 6,900            |
| Name Change Coupon         | a new name, level 10 and up; the old name is held 30 days   | 10,000           |
| Facial expressions (later) | an expression on a key, from LPC expression art             | 1,000            |

### Pet (once pets exist, B7.9 and B7.9b)

Pets 4,900 to 6,900; Pet Name Tag 2,100; pet skills: Gold Magnet 2,400, Item Pouch 2,400, Auto
HP and Auto MP Pouch 1,800 each. Direct buys, as in classic.

### Package

Contents always listed, about 10% off: AP and SP Reset pack 7,200; a pet starter pack (pet,
Gold Magnet, Item Pouch, Name Tag); megaphone packs. Box bundles are the "11 for" prices above.

## 3. The currency and money

- **Name:** Lumens (recommended), Moonstones or Cash. Name and rate are a game setting.
- **Packs** (EUR and GBP include VAT; US sales tax is added at checkout where a state charges
  it):

| Lumens  | USD  | EUR  | GBP    |
| ------- | ---- | ---- | ------ |
| 1,000   | $1   | €1   | £0.90  |
| 5,000   | $5   | €5   | £4.50  |
| 10,000  | $10  | €10  | £9     |
| 25,000  | $25  | €25  | £22.50 |
| 50,000  | $50  | €50  | £45    |
| 100,000 | $100 | €100 | £90    |

- **No bonus on bigger packs:** every item's real price stays one simple number, refunds are
  exact, and the EU guidance on currencies is easy to meet. (Alternative: +5% to +10% on the two
  biggest packs.)
- **Real money beside every price:** "3,100 Lumens (about $3.10)", in the player's currency.
- **No forced leftovers:** on the web, an item's Buy button can top up exactly what is missing
  (at least $1 / €1 / £0.90) and buy in one step. The Android app has packs only. **(lawyer)**
- **Wallet:** one per account, for all characters and platforms. Paid and Bonus Lumens are
  shown apart. Bonus Lumens pay first when they cover the whole price; gifts take paid only.
- **Ledger:** every change is a new row, never edited: top-up, buy, gift, code, refund,
  chargeback, staff grant. A top-up carries the payment's order number, so it is credited
  exactly once even if the payment notice comes twice.
- **Owner, 11 November, about 6:05 pm PST:** the same checkout as a creator buying a plan on the
  website, on KichiCreator's one Xsolla account, with the game's logo shown beside KichiCreator's
  (hub-plans.md, changes of 11 November, item 6). The lines below are rewritten to that when the
  shop is built.
- **Payments:** on the web (later also the PC app; iPhone players use Safari), Xsolla's own
  checkout window. In the Android app, Google Play Billing only. Both are checked on the server
  before Lumens are added. Xsolla (merchant of record on the web) and Google take the money,
  handle VAT and send receipts. The owner stays the game's seller, by name, on the store page,
  receipts and terms, and is personally liable (owner's answer: no company). **(lawyer)** In
  the later hub launcher the shop shows only a notice (owner, 31 October).
- **Refunds (owner's rule):** only where the law or the store requires. Refunded Lumens are
  taken back even below zero, and the shop stays locked until the balance is back to zero.
  Items bought with them are taken back if still unmoved in the locker; otherwise they stay.
- **EU and UK 14-day right to cancel:** the checkout asks the buyer to agree that the Lumens
  arrive at once and that this ends the right to cancel, the usual rule for digital content,
  so there is no general 14-day refund. If the lawyer finds unspent Lumens must still be
  refundable, they are, and nothing else. **(lawyer)**
- **Chargebacks (owner's rule):** the shop locks at once and the account is suspended until a
  moderator reviews it. The US regulator's 2023 order against Epic forbade locking the accounts
  of people who dispute a charge; it binds only Epic, so the owner's rule stands unless the
  lawyer advises suspending only when the moderator finds fraud. **(lawyer)**

## 4. Random boxes and the rules

**Odds in plain numbers.** Every box and styler shows each prize's chance as "1 in N" and as a
percent, before buying: in the shop, on its tooltip and on a public odds page, with the full
list in it. Every open is logged, and a monthly check compares
real results with the stated odds. Odds changes are dated on the odds page.

**Example box, 50 cosmetics:**

| Prize                       | Chance each       |
| --------------------------- | ----------------- |
| 45 cosmetics                | 2.11% (1 in 47.5) |
| The 5 best-looking (marked) | 1.05% (1 in 95)   |

**Example styler:** 4 hair styles 22.5% each, the best-looking 10%.

**Purely random** (owner: "Maplestory gives duplicates. Ita purely random."). Each open stands
alone and the odds never change with what you own or have opened, so duplicates come; there is
no pity and no guarantee of any kind. An unwanted duplicate is still an item until it is worn:
sell it for gold or trade it.

**Countries.** The same shop everywhere (owner: "Remove rule for Belgium"). **(lawyer)**
Belgium counts paid random boxes as gambling, and the Netherlands once counted tradable box
prizes against them (its highest court overturned that in 2022); the lawyer checks before
launch.

**Age** (owner: "Dont change packs for under 16", then "No parental consent."). The shop has no
age rules. Every player allowed to play (13 and up, or 16 where a European country requires it,
the owner's minimum-age answer) buys the same way: the same box, no parent's
consent, no spending cap, and no birth month or year asked for the shop. This is MapleStory's
way: its shop has no consent step or cap; age is handled at the account (a minimum age per
country; under it, Nexon's family pages let a parent manage a child account); the PC game is
rated E10+ by the ESRB; odds are published with each box update.

- The terms of service and the shop's first-purchase notice say "If you are under 18, ask a
  parent or guardian before buying". It costs nothing and is what most games do.
- Any player can set their own monthly limit, or turn spending off, in the settings; the shop
  sets none.
- **(lawyer)** The UK industry principles ask for a parent's consent for paid random items under
  18; PEGI rates a game with paid random items 16 whatever the game's own rule; EU guidance
  leans towards spending off by default for minors; and the US regulator's 2025 order against
  the Genshin Impact maker (binding only that company) bars selling them to under-16s without a
  parent's consent.

**Notices.**

- Google Play: odds before every paid random purchase (Play's rule); the age rating form says
  the game has paid random items, which under PEGI's 2026 rules (for games rated from June
  2026, as reported) gives PEGI 16 in Europe. Checked when the game is rated.
- ESRB: "In-Game Purchases (Includes Random Items)"; the age rating is unchanged.
- The website and the sign-up page say "This game sells random items" before anyone plays.
- No countdowns on paid items, no "only 3 left" pressure, no messages urging a child to buy.
- Apple's rules apply only to a future iPhone app.

**Still moving (lawyer before launch):** the EU Digital Fairness Act (the Commission's proposal
is expected about 11 November 2026 and is not law until agreed), Spain's minors bill and the
UK loot box review.

## 5. What the editor needs

A **Cash shop** tab in the Database window:

- **Tabs:** tabs and sub-tabs with order, icon and label, with a live preview of the shop grid.
- **Entries:** an item or a package, price, sale price and dates, limits per account (day,
  week, ever), badges, gift allowed, web and Play availability. The
  real-money price shows as you type.
- **Packs:** Lumens, the USD, EUR and GBP prices, the Xsolla item code and the Play product id.
- **Boxes:** name, price, picture, dates; its cosmetics (about 50, a warning outside 40 to 60),
  picked from the costume and ring rows with pictures; exactly 5 marked best-looking; each
  chance worked out by the function the server rolls with; every cosmetic previewed on a test
  character; an odds view to publish. Publishing is refused when a cosmetic is in two boxes,
  a box does not have exactly 5 marked, or its odds are not published.
- **Stylers:** each lettered styler's 5 (hair styles, hair colours, faces or eye colours) with
  the best-looking marked; each Royal styler's 10; prices. Publishing is refused when a style is
  in two stylers, a Royal style is also in a random one, or a styler does not have exactly 5
  (10 for Royal).
- **Look changes:** prices of Skin Color, Gender Change and Race Change; the races come from the
  `race` creation options.
- **Binding:** each costume and ring prize binds to the account on first wear (B6.3b's Bound
  option: on equip, to the account), and a look item when applied; with a warning for a shop
  item that is untradable, bound on pickup or bought by NPC shops.
- **Looks:** each face, eye colour, hair style and hair colour says where it can be had
  (creation, salon, styler, Royal styler), with pictures per body type (B6.14's field).
- **Ring styles** (B6.13): frame picture, stretch margins and colours, with a live preview.
- **Coupon codes:** make a batch (prefix, count, uses, dates, reward) and export it. Codes stay
  out of the content diff and the game transfer file, like secrets.
- **Settings:** currency name and rate; Xsolla and Play keys as secrets; the
  trade hold on paid purchases (3 days, 0 for none); the notice-only switch.
- **Test purchase:** one button runs the whole path in Xsolla's and Play's test modes on a test
  account and shows the ledger rows it wrote.
- Not in the editor: the ledger, refunds and chargeback reviews belong in the admin console
  (B8.9).

## 6. How it maps to the engine

| Part                                      | What exists now                                                                                                                                                                                                                                                                                                                                                                        | Built by                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Wallet, ledger, history, chargeback hold  | gold log `modules/characters/src/gold.ts`; tokens are per character (`modules/inventory`), so not usable; `modules/security` only flags                                                                                                                                                                                                                                                | B7.11c; console B8.9, B7.4b                       |
| Catalogue, limits, sales, Best, wish list | NPC shops `modules/shops` (limits, request ids to copy); reset clock in `packages/sdk/src/services.ts`                                                                                                                                                                                                                                                                                 | B7.11d; B7.11e (window)                           |
| Cash locker                               | account storage and the item ledger in `modules/inventory`                                                                                                                                                                                                                                                                                                                             | B7.11d                                            |
| Gifts                                     | system mail `MailApi.sendSystem` (`modules/mail`, B6.4)                                                                                                                                                                                                                                                                                                                                | B7.11d                                            |
| Try-on                                    | `CharacterPortrait`, `CreatorStage` (`packages/client-web/src/ui/CreationPreview.tsx`), `fitLook`                                                                                                                                                                                                                                                                                      | B7.11e; B6.13 (equipment)                         |
| Expiry                                    | `expires_after_s`, `expires_at`, `inventory.add` with `expiresAt` (B6.3b)                                                                                                                                                                                                                                                                                                              | exists                                            |
| Boxes, odds, roll log                     | loot tables give 0 to many, not exactly one; odds pattern `modules/enhancement/src/odds.ts`                                                                                                                                                                                                                                                                                            | B7.11f; B7.11g (Gachapon)                         |
| Costumes, rings, wardrobe                 | costume kind, `items.costumes`, `collection.addToWardrobe` (`modules/items/src/collection.ts`); two ring slots in the sample                                                                                                                                                                                                                                                           | B6.13; B7.11f (prize to locker, wear to wardrobe) |
| Tradable until worn, then account bound   | item flags `bound_on_equip` with `bind_to: 'account'` (`modules/items/src/content.ts`) bind an item when first worn, as `bound` and `boundAccount` on the instance (`modules/inventory`, B6.3b); transfer, mail and shared storage move account-bound items only between the account's characters; a look item is used up when applied and its look unlocked in the account's wardrobe | exists; B7.11f, B7.11g (look items)               |
| Faces, eye colours, hair                  | salon `changeAppearance` (`modules/characters/src/service.ts`), `characters.creation-option`; no look items yet                                                                                                                                                                                                                                                                        | B2.16b, B6.14; B7.11g (pools)                     |
| Name change, megaphone text, chosen look  | `inventory.use` carries only request, tab and slot (`modules/inventory/src/messages.ts`); `characters.rename`                                                                                                                                                                                                                                                                          | B7.11a                                            |
| Resets, slots, charms                     | `characters.reset-ap`, `skills.reset-sp`, `inventory.expand`, `inventory.expand-storage`, `friends.expand`, `characters.add-slot`, `loot.rate`, `deathCharms`, `characters.revive`                                                                                                                                                                                                     | rows only                                         |
| Megaphones                                | chat `channels.register` and `notice` (`modules/chat`)                                                                                                                                                                                                                                                                                                                                 | B7.11j                                            |
| Pets and pet items                        | none                                                                                                                                                                                                                                                                                                                                                                                   | B7.9, B7.9b                                       |
| Payments                                  | secrets (`packages/sdk/src/secret.ts`), HTTP routes; no raw request body yet                                                                                                                                                                                                                                                                                                           | B7.11b, B7.11k, B7.11l; B11.1                     |
| Coupon codes                              | none; `HttpRoute.rateLimit`                                                                                                                                                                                                                                                                                                                                                            | B7.11i                                            |
| Selling for gold                          | `tradable`, `auctionable` (`modules/items/src/content.ts`), on for every shop item; `sellable: 'no'`, since NPC shops read only the item row (`shopTakes`, `modules/shops/src/stock.ts`) and would buy a worn, bound costume (classic NPCs bought no cash items)                                                                                                                       | B7.10                                             |
| Shop button                               | phone spot (B5.9d); `packages/client-web/src/ui/MenuBar.tsx` on PC                                                                                                                                                                                                                                                                                                                     | B5.9d, B7.11e; B7.12 (sizing)                     |

**B7.11 in parts, in build order** (each small enough for one builder, each with its editor piece
and tests). Parts a to j run on Lumens given by staff; the payment parts k and l come last
(billing waits, PLAN.md).

- **B7.11a** Use with player input: the use message carries checked data (a name, a chosen
  look, a line of text) with client prompts; rename and look change join the use's transaction.
- **B7.11b** Raw request bodies on chosen HTTP routes (packages/core, packages/sdk), so signed
  payment notices can be checked. Can run beside a.
- **B7.11c** New `modules/cash-shop`: wallet with paid and bonus balances, the ledger, negative
  balance with the shop locked, a minimal account hold for chargebacks, a player's own monthly
  limit, the history window, a staff grant command, records kept without the name after an
  account purge.
- **B7.11d** Catalogue and locker (server and editor): tabs, entries, packages, sales, limits,
  badges, Best; buying into the locker (a new place in the item ledger), moving to and from a
  character; gifts within a side; the trade hold on items bought with paid Lumens (a setting).
- **B7.11e** The shop window (client): tabs, search, wish list, try-on on one's own character,
  the Shop button and key, the first-purchase notice, notice-only mode.
- **B7.11f** Boxes and odds: one weighted pick from the box's own cosmetics (the 5 marked at
  half weight), each open on its own (no pity); one odds function for server, client, editor
  and the public page; roll log; result screen (the prize as a tradable item in the locker,
  Wear now with a binding warning); prizes bound to the account on first wear (B6.3b) and put
  in the wardrobe; expiring costumes refused at the wardrobe; a paid or earned mark on each box.
- **B7.11g** Stylers and look changes: lettered random stylers of 5 (4 at 22.5%, the marked one
  at 10%, never the current look), Royal stylers of 10 chosen by the player, Skin Color, Gender
  Change (with the list of what comes off) and Race Change (needs B6.14's `race` options); each
  a tradable ticket until used, then a change to the character at once, the look also kept in
  the account's wardrobe.
- **B7.11i** Coupon codes: batches, the Redeem window, a limit on wrong tries, the batch maker.
- **B7.11j** Megaphones: a banner channel, item and avatar megaphones, the client ticker, word
  filter and report.
- **B7.11k** Web payments: Xsolla checkout and its signed notices (user check, payment, refund,
  chargeback), each handled once by order number; "pay exactly what is missing"; a reconcile
  job after a backup restore; Xsolla's test mode.
- **B7.11l** Play payments: Play Billing server check, acknowledge, Play's live notices and
  voided purchases; a platform flag; Play's test mode. The Android app side waits for B11.1.

The test game's rows (catalogue, the box's price) then go in `modules/opening`, which the content
creator can fill once d, f and g exist. Box contents need B6.13's costumes and rings and B6.14's
faces and eye colours; the mechanism is built and tested with sample rows first.

## 7. Open points

Each has a default, used unless the owner says otherwise.

- **Gifts across the two sides?** No: a gift follows mail's rule and stays within a side (owner's
  answer: no trade or mail between the factions). It could open later, since gifts come from the
  shop and the market already joins the sides.
- **One wallet across worlds?** Yes, one per account; the locker is per world, since items
  belong to a world's economy.
- **Selling Lumens themselves for gold?** No; only items are traded.
- **Hold on new real-money purchases** (a default you can drop): an item bought with paid Lumens
  can be sold or traded 3 days after purchase, so a stolen card cannot be turned into gold at
  once (MapleStory holds trades for a few days after a first purchase too). It only delays the
  first sale; it never stops trading.
- **Codes and new accounts:** items from codes are tradable (owner), so the Redeem button asks
  what gifts ask: an account 7 days old, with a confirmed email where confirmation is on.
- **Pets:** permanent (classic pets became dolls after 90 days), direct buys, not boxes.
- **Scissors of Karma and Item Guard:** not at launch.
- **Friendship rings:** no (classic tied them to a partner; the game has no marriage).
- **Beta buyers:** if the owner wants real money in the beta after all, every Lumen bought then
  is given back in full at launch.
- **Salon per town:** classic coupons belonged to a town salon with its own list. Here stylers
  are used anywhere from the bag; town salons (gold) can offer their own lists later.

## 8. Ideas from The World of Magic (for your yes or no)

Read from the TWOM wiki and Com2uS's published rate pages (8 November). None of these is in the
plan until you say yes.

- **Costume coins:** an unwanted costume (a duplicate) is sold to a costume trader NPC for
  costume coins (1 for a normal one, 10 for one of the 5 best-looking), and coins plus gold buy a
  box. TWOM uses this so duplicates are never worthless.
- **Colour boxes for one piece:** one glove or boot in 10 colours, one colour very rare (TWOM's
  Glove and Boot boxes: one colour at 0.1%).
- **Wings and back decorations** as the top prizes of some boxes (TWOM's most valuable looks).
- **Hair dye that keeps the style's own colours:** TWOM's Basic Hair Dye picks among a style's 3
  default colours, its Mystic dye among 5 special ones; ours could follow the same split.
- **A closet that keeps worn costumes as permanent looks** (TWOM's Dress closet, 2021): ours
  already does this with the account wardrobe.
- Not taken: TWOM's costumes with HP bonuses and costume gems (power for money), and limited
  sale periods with countdowns.

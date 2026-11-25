# mail

Mail (design 2.22): the one mailbox for players and systems. Players mail gold and items to
another character on their side; modules send system mail (quest rewards that did not fit,
level gifts waiting for room, auction payouts, GM gifts) whose items are made when the player
takes them. Gameplay layer; requires `characters`, `inventory` and `items`; uses `npcs` when it
is on, for the mailbox role (Review D48). chat adds its word filter to player mail when both
are on.

## Where an item is

An item is in exactly one place: a bag, a mail, or a bag again. Sending takes the items out
of the bag (`removeInstance`, in the send's own transaction) and keeps each as a stack
(`mail_attachments.stack`: the item, quantity, grade, rolled stats, binding and instance id).
A claim adds them back through `add`, so the same sword with the same stats returns with its
instance id, and the item ledger shows `character -> mail:<id> -> character`. System mail
items are only a definition (`{ item, quantity }`): they are rolled when the player takes
them, so nothing is lost to a changed roll, and the ledger has no line for what never
existed.

## Item services (B6.3b)

A stack keeps `expiresAt` and `boundAccount` through the mail, so an expiring item's clock
runs on in a mail, and an account-bound item stays bound. An item that has run out is left
out of the window and of a claim (the rest of the mail is still given, and the mail counts as
taken), and the job `mail.items` (every 15 s) deletes the attachment with a ledger line
(`item-expired`, to `gone`). Account-bound items can be mailed to another character of the
sender's own account only (their definition may be untradable); character-bound items never. A one-of-a-kind item a recipient already holds
stays in the mail: the claim is refused (`unique_held`) until they have none.

## Player mail

`mail.send { request, to, subject, body, gold, attachments: [{ tab, slot, quantity }] }`, or
`MailApi.sendPlayer`. One transaction: the request id, the gold and the postage (`postage`, 10) through characters' gold helper, the mail in the other box, the items out of the bag.
Refused with nothing changed: mail between players turned off, an account that has not
confirmed its email (`verifiedOnly`, asks the `accounts.verified` condition; play first,
sign-up), no subject, text too long, a name nobody has, yourself (another character of the
same account is allowed), a block (characters' guards, kind `mail`), a send check refusing
(below), a blocked word, too many items (`maxAttachments`, 5), an empty slot, a quantity out
of range, an item that is untradable, a quest item or bound, gold that is not a whole amount
between 0 and `maxGold`, too little gold, and a full mailbox (`capacity`, 100). A request id
that applied already changes nothing.

Other modules add to what a send checks:

- `addSendCheck(name, (from, to) => refusalKey | undefined)`: `factions` (an optional
  dependency, Review D56) refuses mail across sides here with `factions.error.other_side`
  (owner, faction-separation: player mail stays within one side, shared land too; system mail
  goes to anyone). The checks run before the guards, so the refusal says why.
- `addTextCheck(name, (text) => text | null)`: chat's word filter. Blocked: refused; masked
  words are starred out.

## System mail

`MailApi.sendSystem({ recipient, template?, sender?, subject?, body?, params?, gold?, items?,
expireDays?, onExpire?, returnTo?, request?, source? }, { tx? })`. Text is string keys (with
`params`) unless `localized: false`. A `mail.template` (content: sender, subject, body, gold,
items, `expire_days`, `on_expire`) fills what is not given. `request` sends it once for a
character (a quest reward asks with its own id). With the caller's `tx` the mail is part of
that transaction (a reward that does not fit goes to mail in the same transaction that notes
it as given); the player hears of it within five seconds, or at once when the caller runs
`notify`. A full mailbox keeps system mail waiting, out of sight and with its time not yet
running; it moves in as room is made (a delete, an expiry, entering the world).

- inventory's level gifts: a gift the bag has no room for is mailed (inventory's overflow
  registry, which mail fills; inventory never depends on mail).
- Events and GMs: the command `mail.send { template, character?, request? }` (in an event,
  the run's player) and `mail.open { character? }`. Quests (B7.1) call `sendSystem`.

## Claiming

`mail.claim { request, id }`, `mail.claim-all { request }`, or `MailApi.claim`. One
transaction: the request id, the mail's row locked, `claimed_at` checked, the items added to
the bag (all or none), the gold added, `claimed_at` set. A full bag refuses with inventory's
words and keeps the mail whole. Two claims at once (two tabs, two devices) give it once: the
second waits for the lock and is refused `already_claimed`; the same request id twice is
`repeated`. Claim all takes each mail in its own transaction, oldest first, and stops at a
full bag, saying why. A mail with gold or items is deleted only after they are taken.

## Expiry

Mail has `expireDays` (30). Its `expires_at` is the daily reset after that many days (the
reset clock's `nextDaily`), and `expire` runs at `reset.daily` (and once at start, for resets
missed while down). Unclaimed mail with gold or items goes back to its sender once, as a
returned mail with the same items in the sender's box (player mail always; system mail when
its rule is `return` and it names `returnTo`); a returned mail, a taken mail, a letter with
nothing attached, and mail whose sender is gone are deleted, each item that came from a bag
written to the item ledger as gone (`mail-expired`). A mail made during a pass waits for the
next reset. A claim and an expiry take the same row lock, so they never both win.

## The window

`mail.window` (the box, its room, the player's gold, the limits for the compose form and the
items' pictures), `mail.letter` (the text of a mail read), `mail.badge` (unread count, and
whether some arrived just now: the new-mail notice), `mail.done` and `mail.refused` (the
request's answer, refusals as string keys `mail.error.*` with parameters). The client sends
`mail.open`, `mail.close`, `mail.read`, `mail.claim`, `mail.claim-all`, `mail.delete` and
`mail.send`; a mail request needs the window open. An NPC with the `mail` role opens it
(`npc.interacted`); so does `mail.open`; and the menu does (the Mail key, M at first, and the
Mail button in the bag window, on a phone too) unless `requireMailbox` says mail is only for a mailbox. It closes on a
map change and when the player leaves the world. `MailClient` (`@mmorpg/module-mail/client`)
keeps it for the browser.

## Events and privacy

`mail.received` (standard event, global) comes once for each new mail, for the opt-in push
notifications of B8.21. Mail is player data (`docs/legal/play-data-safety.md`):
`character.purged` deletes the character's box, log and request ids, writes the items in it to
the item ledger as gone, and unlinks the mail it sent (`sender_id` and `return_to` become
null; no name is stored in mail, the window reads it from characters). Request ids older than a
day are forgotten.

## Tables

`mail_templates` (content), `mail_messages`, `mail_attachments`, `mail_log` (gold and items
moved, for support) and `mail_requests`.

## Settings

`playerMail`, `capacity`, `maxAttachments`, `postage`, `maxGold`, `subjectMax`, `bodyMax`,
`expireDays`, `verifiedOnly`, `requireMailbox`.

## Not built

Cash on delivery (the design does not ask for it), a partial claim of one mail (all or none),
mail to a whole guild or party, and a block against one sender's system mail.

import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** What the window needs to draw an item: its name (a string key), icon and the first look part. */
const itemView = c.object({
  id: c.u32,
  name: c.string,
  icon: c.string,
  part: c.string,
  kind: c.string,
  level: c.u16,
  /** For the item card: what gear it is, its text, stats, needs and worth. */
  equipType: c.string,
  description: c.string,
  stats: c.array(c.object({ stat: c.string, value: c.f32 })),
  minimums: c.array(c.object({ stat: c.string, value: c.f32 })),
  value: c.u32,
});

const param = c.object({ key: c.string, value: c.string });

const attachmentView = c.object({ item: c.u32, quantity: c.u32, grade: c.string });

/** Who sent a mail: a player, or the game (a system mail). */
export const SENDERS = ['player', 'system'] as const;

const mailView = c.object({
  id: c.f64,
  /** Index in SENDERS. */
  from: c.u8,
  /** A player's name, or for system mail a string key or plain text (`localized`). */
  sender: c.string,
  /** Whether sender, subject and the letter are string keys to translate. */
  localized: c.bool,
  subject: c.string,
  params: c.array(param),
  gold: c.f64,
  items: c.array(attachmentView),
  read: c.bool,
  /** The gold and items were taken (or there were none to take). */
  claimed: c.bool,
  /** This mail came back from a player who did not take it. */
  returned: c.bool,
  /** When it was sent and when it goes, in milliseconds; 0: it stays. */
  sent: c.f64,
  expires: c.f64,
});

export type MailItemView = CodecType<typeof itemView>;
export type MailView = CodecType<typeof mailView>;

/**
 * The mailbox window, sent when it opens and again after every change (and with `open`
 * false when it closes): the mail in the box, its room, the player's gold, the limits the
 * compose form needs, and the items' pictures.
 */
const windowPayload = c.object({
  open: c.bool,
  gold: c.f64,
  capacity: c.u32,
  /** Mail waiting for room, not shown yet. */
  queued: c.u32,
  /** Whether this player can write mail. */
  canSend: c.bool,
  postage: c.f64,
  /** The gold tax on gold sent (B7.6c), in hundredths of a percent. */
  taxRate: c.u32,
  maxItems: c.u8,
  maxGold: c.f64,
  subjectMax: c.u16,
  bodyMax: c.u16,
  mail: c.array(mailView),
  defs: c.array(itemView),
});

export type MailWindow = CodecType<typeof windowPayload>;

export const windowMessage = defineMessage('mail.window', windowPayload, { direction: 'server' });

/** A mail's text, sent when the player reads it. */
export const letterMessage = defineMessage(
  'mail.letter',
  c.object({
    id: c.f64,
    body: c.string,
    localized: c.bool,
    params: c.array(param),
  }),
  { direction: 'server' },
);

/** The new-mail notice: how much is unread, and whether some arrived just now. */
export const badgeMessage = defineMessage(
  'mail.badge',
  c.object({ unread: c.u32, fresh: c.bool }),
  { direction: 'server' },
);

/** What was done: sent, taken, all taken, deleted, or the request had applied already. */
export const DONE_KINDS = ['sent', 'claimed', 'claimed-all', 'deleted', 'repeated'] as const;
export type DoneKind = (typeof DONE_KINDS)[number];

export const doneMessage = defineMessage(
  'mail.done',
  c.object({
    request: c.string,
    /** Index in DONE_KINDS. */
    kind: c.u8,
    /** Mails taken (claim all), else 1. */
    count: c.u32,
    /** Gold paid (sent, with postage) or received (taken). */
    gold: c.f64,
  }),
  { direction: 'server' },
);

/** A request the server refused: its id, a string key (`mail.error.*`) and the parameters. */
export const refusedMessage = defineMessage(
  'mail.refused',
  c.object({ request: c.string, messageKey: c.string, params: c.array(param) }),
  { direction: 'server' },
);

const OPS = { direction: 'client' as const, rateLimit: { perSecond: 10, burst: 20 } };

const attach = c.object({ tab: c.string, slot: c.u16, quantity: c.u32 });

/** Writes a mail. Every request carries a request id: the same id twice applies once. */
export const sendMessage = defineMessage(
  'mail.send',
  c.object({
    request: c.string,
    to: c.string,
    subject: c.string,
    body: c.string,
    gold: c.f64,
    attachments: c.array(attach),
  }),
  OPS,
);

/** Takes the gold and items of one mail. */
export const claimMessage = defineMessage(
  'mail.claim',
  c.object({ request: c.string, id: c.f64 }),
  OPS,
);

/** Takes everything that can be taken, one mail at a time, until the bag is full. */
export const claimAllMessage = defineMessage(
  'mail.claim-all',
  c.object({ request: c.string }),
  OPS,
);

export const deleteMessage = defineMessage('mail.delete', c.object({ id: c.f64 }), OPS);

/** Reads a mail: marks it read and asks for its text. */
export const readMessage = defineMessage('mail.read', c.object({ id: c.f64 }), OPS);

/** Opens the mailbox from the menu. */
export const openMessage = defineMessage('mail.open', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

export const closeMessage = defineMessage('mail.close', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

import {
  standardEvents,
  type MessageDef,
  type ModuleContext,
  type Queryable,
  type Transaction,
} from '@mmorpg/sdk';
import { CharacterFailure, type CharactersApi } from '@mmorpg/module-characters';
import {
  InventoryFailure,
  refusalKey,
  type InventoryApi,
  type ItemStack,
  type LedgerLine,
} from '@mmorpg/module-inventory';
import { ItemFailure, type ItemsApi } from '@mmorpg/module-items';
import { templates, type ExpireRule } from './content.js';
import { MailFailure } from './errors.js';
import {
  badgeMessage,
  doneMessage,
  DONE_KINDS,
  letterMessage,
  refusedMessage,
  windowMessage,
  type DoneKind,
  type MailItemView,
  type MailView,
  type MailWindow,
} from './messages.js';
import type { MailSettings } from './settings.js';

/** The longest a player's request id may be. */
export const MAX_REQUEST = 64;
/** Mail handled in one pass of the expiry job. */
const EXPIRE_BATCH = 500;
/** The key of the per-mailbox advisory lock: sends and moves into one mailbox take turns. */
const BOX_LOCK = 'mail-box:';

/** A stack in a mail; `bag`: it came out of a player's bag (so its going is in the ledger). */
export type MailStack = ItemStack & { bag?: boolean };

/** A system mail (design 2.22): what modules send with `sendSystem`. */
export interface SystemMail {
  /** The character who gets it. */
  recipient: number;
  /** A `mail.template` key: its text, gold, items and expiry fill what is not given here. */
  template?: string;
  /** Who it is from: a string key or a plain name; empty: "The game". */
  sender?: string;
  subject?: string;
  body?: string;
  /** The values `{like_this}` in the text. */
  params?: Record<string, string | number>;
  /** Whether sender, subject and body are string keys to translate (default true). */
  localized?: boolean;
  gold?: number;
  /** Items, made when the player takes them (a stack with stats or an instance id keeps them). */
  items?: ItemStack[];
  /** Days it waits; empty: the setting's. */
  expireDays?: number;
  /** `return`: it goes back to `returnTo` at expiry, once; else it is deleted. */
  onExpire?: ExpireRule;
  returnTo?: number;
  /** Sent once: the same request id for the same character is not sent again. */
  request?: string;
  /** Which module sent it, for the log. */
  source?: string;
}

export interface Sent {
  id: number;
  /** It waits for room in a full mailbox. */
  queued: boolean;
  /** The request id had sent it already. */
  repeated: boolean;
}

/** A player's mail to write. */
export interface PlayerMail {
  to: string;
  subject: string;
  body: string;
  gold: number;
  attachments: { tab: string; slot: number; quantity: number }[];
}

/** What a request did. */
export interface Done {
  repeated: boolean;
  /** Mails taken (claim all), else 1. */
  count: number;
  /** Gold paid or received. */
  gold: number;
  /** A refusal that stopped a claim-all part way: told after the done message. */
  stopped?: { key: string; params: Record<string, string | number> };
}

/** Adds to what a send checks: a refusal string key, or nothing to allow it. */
export type SendCheck = (from: number, to: number) => string | undefined;
/** The text after the check (a word filter), or null to refuse it. */
export type TextCheck = (text: string) => string | null;

type Row = {
  id: string;
  character_id: string;
  kind: string;
  sender_id: string | null;
  sender: string;
  localized: boolean;
  subject: string;
  body: string;
  params: Record<string, string | number>;
  gold: string;
  return_to: string | null;
  returned: boolean;
  queued: boolean;
  notified: boolean;
  lifetime_days: number;
  request: string | null;
  source: string;
  created_at: Date;
  expires_at: Date | null;
  read_at: Date | null;
  claimed_at: Date | null;
};

type AttachmentRow = {
  message_id: string;
  stack: MailStack;
};

const num = (v: string | number | null): number => Number(v);

/** What to insert for a new mail. */
interface Deliver {
  recipient: number;
  kind: 'player' | 'system';
  senderId: number | null;
  sender: string;
  localized: boolean;
  subject: string;
  body: string;
  params: Record<string, string | number>;
  gold: number;
  items: MailStack[];
  returnTo: number | null;
  returned: boolean;
  days: number;
  request: string | null;
  source: string;
  /** Take the items of this older mail instead of `items` (a return). */
  adopt?: number;
}

const MS_DAY = 86_400_000;

/**
 * Mail (design 2.22): the one mailbox for players and systems. Every move of gold or items
 * is one database transaction with inventory's and characters' helpers, so an item is in
 * exactly one place: a bag, a mail, or a bag again. A claim locks the mail's row and sets
 * `claimed_at` in the same transaction as the bag and the gold, so two claims at once
 * (two tabs, two devices) give it once. Expiry runs at the daily reset.
 */
export class MailService {
  private readonly sendChecks = new Map<string, SendCheck>();
  private readonly textChecks = new Map<string, TextCheck>();
  /** Characters whose mailbox window is open. */
  private readonly windows = new Set<number>();
  /** Of those, the ones that opened it at a mailbox (an NPC or an event). */
  private readonly atBox = new Set<number>();
  private readonly tails = new Map<number, Promise<unknown>>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => MailSettings,
  ) {}

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }
  private inv(): InventoryApi {
    return this.ctx.modules.api<InventoryApi>('inventory')!;
  }
  private items(): ItemsApi {
    return this.ctx.modules.api<ItemsApi>('items')!;
  }

  // ---------------------------------------------------------------- hooks other modules add

  /**
   * Adds a check to every player mail: factions refuse mail across sides (B8.1). It returns
   * a string key to refuse with, or nothing to allow. The function returned takes it away.
   */
  addSendCheck(name: string, check: SendCheck): () => void {
    if (this.sendChecks.has(name)) throw new Error(`${name} is already registered`);
    this.sendChecks.set(name, check);
    return () => {
      if (this.sendChecks.get(name) === check) this.sendChecks.delete(name);
    };
  }

  /** Adds a check to the subject and text of player mail: chat's word filter. */
  addTextCheck(name: string, check: TextCheck): () => void {
    if (this.textChecks.has(name)) throw new Error(`${name} is already registered`);
    this.textChecks.set(name, check);
    return () => {
      if (this.textChecks.get(name) === check) this.textChecks.delete(name);
    };
  }

  // ---------------------------------------------------------------- plumbing

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId) conn.send(def, payload);
    }
  }

  /** Runs one player's requests one after another, so they are answered in order. */
  private serial<T>(characterId: number, fn: () => Promise<T>): Promise<T> {
    const before = this.tails.get(characterId) ?? Promise.resolve();
    const run = before.then(fn, fn);
    const tail = run.catch(() => {});
    this.tails.set(characterId, tail);
    void tail.then(() => {
      if (this.tails.get(characterId) === tail) this.tails.delete(characterId);
    });
    return run;
  }

  private async lockBox(tx: Queryable, characterId: number): Promise<void> {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `${BOX_LOCK}${characterId}`,
    ]);
  }

  /** The first time this character used this request id (false: it applied already). */
  private async firstRequest(tx: Queryable, characterId: number, request: string) {
    const rows = await tx.query(
      `INSERT INTO mail_requests (character_id, request) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING 1`,
      [characterId, request],
    );
    return rows.length > 0;
  }

  private expiryFor(days: number, from = new Date()): Date {
    return this.ctx.resetClock.nextDaily(new Date(from.getTime() + days * MS_DAY));
  }

  private async log(
    tx: Queryable,
    event: string,
    m: Pick<Row, 'id' | 'character_id' | 'sender_id' | 'gold'>,
    stacks: MailStack[],
  ): Promise<void> {
    await tx.query(
      `INSERT INTO mail_log (message_id, character_id, sender_id, event, gold, items)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        m.id,
        m.character_id,
        m.sender_id,
        event,
        m.gold,
        JSON.stringify(stacks.map((s) => ({ item: s.item, quantity: s.quantity ?? 1 }))),
      ],
    );
  }

  // ---------------------------------------------------------------- delivering

  /**
   * Puts a mail in a mailbox, in the caller's transaction. A full mailbox refuses it
   * (`refuse`, player mail) or keeps it waiting (`queue`, system mail and returns).
   */
  private async deliver(
    tx: Transaction,
    m: Deliver,
    mode: 'refuse' | 'queue',
  ): Promise<Sent & { row?: Row }> {
    await this.lockBox(tx, m.recipient);
    if (m.request !== null) {
      const [dup] = await tx.query<{ id: string; queued: boolean }>(
        'SELECT id, queued FROM mail_messages WHERE character_id = $1 AND request = $2',
        [m.recipient, m.request],
      );
      if (dup) return { id: num(dup.id), queued: dup.queued, repeated: true };
    }
    const [counted] = await tx.query<{ n: string }>(
      'SELECT count(*) AS n FROM mail_messages WHERE character_id = $1 AND NOT queued',
      [m.recipient],
    );
    const full = num(counted?.n ?? 0) >= this.settings().capacity;
    if (full && mode === 'refuse') throw new MailFailure('mailbox_full');
    const [row] = await tx.query<Row>(
      `INSERT INTO mail_messages
         (character_id, kind, sender_id, sender, localized, subject, body, params, gold,
          return_to, returned, queued, lifetime_days, request, source, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [
        m.recipient,
        m.kind,
        m.senderId,
        m.sender,
        m.localized,
        m.subject,
        m.body,
        JSON.stringify(m.params),
        m.gold,
        m.returnTo,
        m.returned,
        full,
        m.days,
        m.request,
        m.source,
        full ? null : this.expiryFor(m.days),
      ],
    );
    const id = num(row!.id);
    if (m.adopt !== undefined) {
      await tx.query('UPDATE mail_attachments SET message_id = $1 WHERE message_id = $2', [
        id,
        m.adopt,
      ]);
    } else {
      for (const [position, stack] of m.items.entries()) {
        await tx.query(
          'INSERT INTO mail_attachments (message_id, position, stack) VALUES ($1, $2, $3)',
          [id, position, JSON.stringify(stack)],
        );
      }
    }
    return { id, queued: full, repeated: false, row: row! };
  }

  /**
   * Sends a system mail (design 2.22): quest rewards that do not fit, gifts waiting for
   * room, auction payouts, GM compensation. The items need not exist yet: they are made when
   * the player takes them. With the caller's `tx` the mail is part of it and nothing is told
   * until `notify` (also run every few seconds); else it commits and the player hears at once.
   */
  async sendSystem(mail: SystemMail, options: { tx?: Transaction } = {}): Promise<Sent> {
    const s = this.settings();
    const template = mail.template
      ? this.ctx.content.snapshot().get(templates, mail.template)
      : undefined;
    if (mail.template && !template) throw new Error(`mail template ${mail.template} not found`);
    const gold = mail.gold ?? template?.gold ?? 0;
    if (!Number.isSafeInteger(gold) || gold < 0) throw new Error(`bad mail gold ${gold}`);
    const items: MailStack[] = [
      ...(template?.items.map((i) => ({ item: i.item, quantity: i.quantity })) ?? []),
      ...(mail.items ?? []),
    ];
    for (const i of items) {
      if (!Number.isInteger(i.quantity ?? 1) || (i.quantity ?? 1) < 1) {
        throw new Error(`bad mail item quantity ${i.quantity}`);
      }
    }
    const subject = mail.subject ?? template?.subject ?? '';
    if (!subject) throw new Error('a mail needs a subject');
    const onExpire = mail.onExpire ?? template?.on_expire ?? 'delete';
    const returnTo = onExpire === 'return' ? (mail.returnTo ?? null) : null;
    const deliver: Deliver = {
      recipient: mail.recipient,
      kind: 'system',
      senderId: null,
      sender: mail.sender ?? template?.sender ?? 'mail.sender.system',
      localized: mail.localized ?? true,
      subject,
      body: mail.body ?? template?.body ?? '',
      params: mail.params ?? {},
      gold,
      items,
      returnTo,
      returned: false,
      days: mail.expireDays ?? (template?.expire_days || s.expireDays),
      request: mail.request ?? null,
      source: mail.source ?? '',
    };
    if (!(await this.chars().service.get(mail.recipient))) {
      throw new MailFailure('no_character');
    }
    const run = async (tx: Transaction): Promise<Sent> => {
      const sent = await this.deliver(tx, deliver, 'queue');
      if (!sent.repeated) {
        await this.log(
          tx,
          sent.queued ? 'queued' : 'sent',
          {
            id: String(sent.id),
            character_id: String(mail.recipient),
            sender_id: null,
            gold: String(gold),
          },
          items,
        );
      }
      return { id: sent.id, queued: sent.queued, repeated: sent.repeated };
    };
    if (options.tx) return run(options.tx);
    const sent = await this.ctx.db.transaction(run);
    await this.notify(mail.recipient);
    return sent;
  }

  /**
   * Sends a player's mail (design 2.22): one transaction takes the gold and postage from
   * the sender, takes the items out of the bag and puts them in the mail. Refused with the
   * reason when the name is unknown, the other side may not be mailed, the box is full, an
   * item cannot be mailed or the gold is short.
   */
  async sendPlayer(senderId: number, request: string, input: PlayerMail): Promise<Done> {
    const s = this.settings();
    if (!s.playerMail) throw new MailFailure('disabled');
    if (!(await this.verified(senderId))) throw new MailFailure('unverified');
    let subject = input.subject.trim();
    let body = input.body.replace(/\r\n?/g, '\n').trim();
    if (subject.length === 0) throw new MailFailure('no_subject');
    if ([...subject].length > s.subjectMax) {
      throw new MailFailure('subject_long', { max: s.subjectMax });
    }
    if ([...body].length > s.bodyMax) throw new MailFailure('body_long', { max: s.bodyMax });
    if (!Number.isSafeInteger(input.gold) || input.gold < 0 || input.gold > s.maxGold) {
      throw new MailFailure('bad_gold');
    }
    if (input.attachments.length > s.maxAttachments) {
      throw new MailFailure('too_many_items', { max: s.maxAttachments });
    }
    for (const check of this.textChecks.values()) {
      const a = check(subject);
      const b = body ? check(body) : '';
      if (a === null || b === null) throw new MailFailure('filtered');
      subject = a;
      body = b;
    }
    // A name is 3 to 12 letters (characters); a longer one is no one's.
    const name = input.to.trim();
    const target = name.length > 64 ? undefined : await this.chars().service.findByName(name);
    if (!target) throw new MailFailure('unknown_name');
    if (target.id === senderId) throw new MailFailure('to_self');
    for (const check of this.sendChecks.values()) {
      const key = check(senderId, target.id);
      if (key) throw new MailFailure('refused', {}, key);
    }
    if (!this.chars().guards.check(senderId, target.id, 'mail')) throw new MailFailure('refused');
    const accounts = this.chars().service;
    const sameAccount =
      (await accounts.accountOf(senderId)) === (await accounts.accountOf(target.id));
    // The bag slots become instances; gear on the body is not in the bag, so it is "empty".
    const bag = await this.inv().contents(senderId);
    const picks: { instance: number; quantity: number }[] = [];
    const seen = new Set<string>();
    for (const a of input.attachments) {
      const at = `${a.tab}/${a.slot}`;
      if (seen.has(at)) throw new MailFailure('bad_item');
      seen.add(at);
      const held = bag.find((i) => i.place === 'bag' && i.tab === a.tab && i.slot === a.slot);
      if (!held) throw new MailFailure('empty');
      if (!Number.isInteger(a.quantity) || a.quantity < 1 || a.quantity > held.quantity) {
        throw new MailFailure('bad_quantity');
      }
      const def = this.items().item(held.itemId);
      // Bound to the account (B6.3b): it goes to the account's other characters only.
      const own = held.bound && held.boundAccount && sameAccount;
      if (!def || def.kind === 'quest' || (held.bound && !own) || (!def.tradable && !own)) {
        throw new MailFailure('bad_item');
      }
      picks.push({ instance: held.id, quantity: a.quantity });
    }
    const paid = input.gold + s.postage;
    let sent: Sent | undefined;
    try {
      sent = await this.ctx.db.transaction(async (tx) => {
        if (!(await this.firstRequest(tx, senderId, request))) return undefined;
        if (paid > 0) await this.pay(senderId, -paid, 'mail-sent', tx);
        const d = await this.deliver(
          tx,
          {
            recipient: target.id,
            kind: 'player',
            senderId,
            sender: '',
            localized: false,
            subject,
            body,
            params: {},
            // The gold tax (B7.6c) leaves the game; the rest arrives.
            gold: input.gold - this.chars().gold.tax(input.gold),
            items: [],
            returnTo: senderId,
            returned: false,
            days: s.expireDays,
            request: null,
            source: 'player',
          },
          'refuse',
        );
        const stacks: MailStack[] = [];
        for (const [position, p] of picks.entries()) {
          const taken = await this.inv().removeInstance(senderId, p.instance, p.quantity, {
            tx,
            reason: 'mail',
            other: `mail:${d.id}`,
          });
          const stack = taken.value;
          // Gone since the check (a trade, a drop) or bound: the whole send is undone.
          if (!stack) throw new MailFailure('empty');
          if (stack.bound && !(stack.boundAccount && sameAccount)) {
            throw new MailFailure('bad_item');
          }
          const kept: MailStack = { ...stack, bag: true };
          stacks.push(kept);
          await tx.query(
            'INSERT INTO mail_attachments (message_id, position, stack) VALUES ($1, $2, $3)',
            [d.id, position, JSON.stringify(kept)],
          );
        }
        await this.log(
          tx,
          'sent',
          {
            id: String(d.id),
            character_id: String(target.id),
            sender_id: String(senderId),
            gold: String(input.gold),
          },
          stacks,
        );
        return { id: d.id, queued: d.queued, repeated: false };
      });
    } finally {
      // The bag in memory and the client follow what committed (or did not).
      if (picks.length > 0) await this.inv().changed(senderId);
    }
    if (!sent) return { repeated: true, count: 1, gold: 0 };
    await this.notify(target.id);
    return { repeated: false, count: 1, gold: paid };
  }

  // ---------------------------------------------------------------- checks

  /** Whether the account confirmed its email, when there is a rule about it. */
  private async verified(characterId: number): Promise<boolean> {
    if (!this.settings().verifiedOnly || !this.ctx.conditions.has('accounts.verified')) {
      return true;
    }
    let accountId: number;
    try {
      accountId = await this.chars().service.accountOf(characterId);
    } catch {
      return false;
    }
    return this.ctx.conditions.evaluate({ condition: 'accounts.verified', params: {} }, null, {
      data: { accountId },
    });
  }

  /** Gold through characters' helper, in the caller's transaction. */
  private async pay(characterId: number, delta: number, reason: string, tx: Queryable) {
    try {
      await this.chars().gold.change(characterId, delta, reason, tx);
    } catch (err) {
      if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
        throw new MailFailure('not_enough_gold', { amount: -delta });
      }
      if (err instanceof CharacterFailure && err.code === 'not_found') {
        throw new MailFailure('no_character');
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------- claiming

  /**
   * Takes a mail's gold and items into the character (design 2.22): one transaction that
   * locks the mail, refuses when `claimed_at` is set, puts the items in the bag (all of
   * them or none, so a full bag keeps the mail), adds the gold and sets `claimed_at`. Two
   * claims at once: one gives it, the other is refused `already_claimed`.
   */
  async claim(characterId: number, id: number, request?: string): Promise<Done> {
    let touched = false;
    try {
      return await this.ctx.db.transaction(async (tx) => {
        if (request !== undefined && !(await this.firstRequest(tx, characterId, request))) {
          return { repeated: true, count: 1, gold: 0 };
        }
        const [m] = await tx.query<Row>(
          `SELECT * FROM mail_messages WHERE id = $1 AND character_id = $2 AND NOT queued
           FOR UPDATE`,
          [id, characterId],
        );
        if (!m) throw new MailFailure('no_mail');
        if (m.claimed_at !== null) throw new MailFailure('already_claimed');
        const all = await this.stacksOf(tx, id);
        // Expiring items (B6.3b) that ran out in the mail are gone, not given.
        const stacks = all.filter((st) => !this.inv().expired(st));
        const gold = num(m.gold);
        if (gold === 0 && all.length === 0) throw new MailFailure('nothing_to_claim');
        await this.gone(
          tx,
          id,
          all.filter((st) => !stacks.includes(st)),
          'item-expired',
        );
        if (stacks.length > 0) {
          touched = true;
          await this.inv().add(
            characterId,
            stacks.map(({ bag: _bag, ...stack }) => stack),
            { tx, reason: 'mail', other: `mail:${id}` },
          );
        }
        if (gold > 0) await this.pay(characterId, gold, 'mail-claimed', tx);
        await tx.query(
          `UPDATE mail_messages SET claimed_at = now(), read_at = coalesce(read_at, now())
           WHERE id = $1`,
          [id],
        );
        await tx.query('DELETE FROM mail_attachments WHERE message_id = $1', [id]);
        await this.log(tx, 'claimed', m, stacks);
        return { repeated: false, count: 1, gold };
      });
    } finally {
      // The bag in memory and the client follow what committed (or did not).
      if (touched) await this.inv().changed(characterId);
    }
  }

  /**
   * Takes every mail that has something, oldest first, each in its own transaction, until
   * the bag is full. Mail taken meanwhile (another tab) is skipped.
   */
  async claimAll(characterId: number, request: string): Promise<Done> {
    const rows = await this.ctx.db.query<{ id: string }>(
      `SELECT m.id FROM mail_messages m
       WHERE m.character_id = $1 AND NOT m.queued AND m.claimed_at IS NULL
         AND (m.gold > 0 OR EXISTS (SELECT 1 FROM mail_attachments a WHERE a.message_id = m.id))
       ORDER BY m.id`,
      [characterId],
    );
    let count = 0;
    let gold = 0;
    let stopped: Done['stopped'];
    // A mail this player can never take now (a one-of-a-kind item already held, an item
    // that expired) is passed over, and the first such refusal is told like a stop.
    let passed: Done['stopped'];
    for (const r of rows) {
      try {
        const done = await this.claim(characterId, num(r.id), `${request}:${r.id}`);
        if (!done.repeated) {
          count += 1;
          gold += done.gold;
        }
      } catch (err) {
        const why = this.refusalOf(err);
        if (!why) throw err;
        if (why.key === 'mail.error.already_claimed' || why.key === 'mail.error.no_mail') continue;
        if (why.key === 'inventory.error.unique_held' || why.key === 'inventory.error.expired') {
          passed ??= why;
          continue;
        }
        stopped = why;
        break;
      }
    }
    stopped ??= passed;
    if (count === 0 && stopped) throw new MailFailure('refused', stopped.params, stopped.key);
    if (count === 0 && rows.length === 0) throw new MailFailure('nothing_to_claim');
    return { repeated: false, count, gold, ...(stopped ? { stopped } : {}) };
  }

  private async stacksOf(q: Queryable, id: number): Promise<MailStack[]> {
    const rows = await q.query<AttachmentRow>(
      'SELECT message_id, stack FROM mail_attachments WHERE message_id = $1 ORDER BY position',
      [id],
    );
    return rows.map((r) => r.stack);
  }

  // ---------------------------------------------------------------- reading and deleting

  /** Marks a mail read and sends its text. */
  async read(characterId: number, id: number): Promise<void> {
    const [m] = await this.ctx.db.query<Row>(
      `UPDATE mail_messages SET read_at = coalesce(read_at, now())
       WHERE id = $1 AND character_id = $2 AND NOT queued RETURNING *`,
      [id, characterId],
    );
    if (!m) throw new MailFailure('no_mail');
    this.sendTo(characterId, letterMessage, {
      id,
      body: m.body,
      localized: m.localized,
      params: paramList(m.params),
    });
    await this.sendBadge(characterId, false);
  }

  /** Deletes a mail whose gold and items are taken (or that had none). */
  async delete(characterId: number, id: number): Promise<Done> {
    await this.ctx.db.transaction(async (tx) => {
      const [m] = await tx.query<Row>(
        `SELECT * FROM mail_messages WHERE id = $1 AND character_id = $2 AND NOT queued
         FOR UPDATE`,
        [id, characterId],
      );
      if (!m) throw new MailFailure('no_mail');
      const stacks = await this.stacksOf(tx, id);
      if (m.claimed_at === null && (num(m.gold) > 0 || stacks.length > 0)) {
        throw new MailFailure('unclaimed');
      }
      await tx.query('DELETE FROM mail_messages WHERE id = $1', [id]);
    });
    await this.promote(characterId);
    return { repeated: false, count: 1, gold: 0 };
  }

  /** Mail waiting for room moves into the box as room is made. */
  async promote(characterId: number): Promise<number> {
    const moved = await this.ctx.db.transaction(async (tx) => {
      await this.lockBox(tx, characterId);
      const [counted] = await tx.query<{ n: string }>(
        'SELECT count(*) AS n FROM mail_messages WHERE character_id = $1 AND NOT queued',
        [characterId],
      );
      const room = this.settings().capacity - num(counted?.n ?? 0);
      if (room <= 0) return 0;
      const rows = await tx.query<{ id: string; lifetime_days: number }>(
        `SELECT id, lifetime_days FROM mail_messages WHERE character_id = $1 AND queued
         ORDER BY id LIMIT $2`,
        [characterId, room],
      );
      for (const r of rows) {
        await tx.query(
          `UPDATE mail_messages SET queued = false, notified = false, expires_at = $2
           WHERE id = $1`,
          [r.id, this.expiryFor(r.lifetime_days)],
        );
      }
      return rows.length;
    });
    if (moved > 0) await this.notify(characterId);
    return moved;
  }

  // ---------------------------------------------------------------- expiry

  /**
   * Expiry on the reset clock (design 2.22): mail whose time is up goes. Unclaimed player
   * mail (or a system mail with a `return` rule) goes back to its sender once, with its gold
   * and items; anything else is deleted with its attachments, each item written to the item
   * ledger as gone. Runs at the daily reset, and once at start for resets missed while down.
   */
  async expire(now = new Date()): Promise<{ returned: number; deleted: number }> {
    let returned = 0;
    let deleted = 0;
    // Mail this pass makes (a return) waits for the next reset.
    const [last] = await this.ctx.db.query<{ id: string }>(
      'SELECT coalesce(max(id), 0) AS id FROM mail_messages',
    );
    const upTo = num(last?.id ?? 0);
    for (;;) {
      const ids = await this.ctx.db.query<{ id: string }>(
        `SELECT id FROM mail_messages WHERE NOT queued AND expires_at <= $1 AND id <= $3
         ORDER BY id LIMIT $2`,
        [now, EXPIRE_BATCH, upTo],
      );
      if (ids.length === 0) break;
      let progress = 0;
      for (const { id } of ids) {
        const result = await this.expireOne(num(id), now);
        if (result === 'returned') returned += 1;
        if (result === 'deleted') deleted += 1;
        if (result !== 'skipped') progress += 1;
      }
      if (progress === 0) break;
    }
    return { returned, deleted };
  }

  private async expireOne(id: number, now: Date): Promise<'returned' | 'deleted' | 'skipped'> {
    let recipient = 0;
    let target = 0;
    const result = await this.ctx.db.transaction(async (tx) => {
      const [m] = await tx.query<Row>(
        `SELECT * FROM mail_messages WHERE id = $1 AND NOT queued AND expires_at <= $2
         FOR UPDATE SKIP LOCKED`,
        [id, now],
      );
      if (!m) return 'skipped' as const;
      recipient = num(m.character_id);
      const stacks = await this.stacksOf(tx, id);
      const gold = num(m.gold);
      const content = m.claimed_at === null && (gold > 0 || stacks.length > 0);
      const back = m.return_to === null ? null : num(m.return_to);
      if (content && !m.returned && back !== null && (await this.chars().service.get(back))) {
        // Back to the sender, once: the same attachments move to a new mail in their box.
        const literal = m.kind === 'player';
        await this.deliver(
          tx,
          {
            recipient: back,
            kind: 'system',
            senderId: null,
            sender: 'mail.sender.returned',
            localized: true,
            subject: literal ? 'mail.returned.subject' : m.subject,
            body: literal ? 'mail.returned.body' : m.body,
            params: literal ? { subject: m.subject } : m.params,
            gold,
            items: [],
            returnTo: null,
            returned: true,
            days: this.settings().expireDays,
            request: null,
            source: 'return',
            adopt: id,
          },
          'queue',
        );
        await this.log(tx, 'returned', m, stacks);
        await tx.query('DELETE FROM mail_messages WHERE id = $1', [id]);
        target = back;
        return 'returned' as const;
      }
      if (content) await this.gone(tx, id, stacks, 'mail-expired');
      await this.log(tx, content ? 'expired' : 'removed', m, content ? stacks : []);
      await tx.query('DELETE FROM mail_messages WHERE id = $1', [id]);
      return 'deleted' as const;
    });
    if (result === 'skipped') return result;
    await this.promote(recipient);
    if (result === 'returned') await this.notify(target);
    return result;
  }

  /** Writes the item ledger for mail items that leave the game. */
  private async gone(tx: Queryable, id: number, stacks: MailStack[], reason: string) {
    const lines: LedgerLine[] = stacks
      .filter((s) => s.bag)
      .map((s) => ({
        instance: s.instanceId ?? null,
        item: s.item,
        quantity: s.quantity ?? 1,
        from: `mail:${id}`,
        to: 'gone',
        reason,
      }));
    if (lines.length > 0) await this.inv().ledger.record(tx, lines);
  }

  // ---------------------------------------------------------------- telling players

  /** Unread mail in the box. */
  async unread(characterId: number): Promise<number> {
    const [row] = await this.ctx.db.query<{ n: string }>(
      `SELECT count(*) AS n FROM mail_messages
       WHERE character_id = $1 AND NOT queued AND read_at IS NULL`,
      [characterId],
    );
    return num(row?.n ?? 0);
  }

  private async sendBadge(characterId: number, fresh: boolean): Promise<void> {
    this.sendTo(characterId, badgeMessage, { unread: await this.unread(characterId), fresh });
  }

  /**
   * Tells players of mail that has arrived and nobody was told of: the `mail.received`
   * event for each (opt-in push, B8.21), the badge, and the window when it is open. Run
   * after a send, when a character enters the world and every few seconds, so mail sent
   * inside another module's transaction is heard of once that commits.
   */
  async notify(characterId?: number): Promise<number> {
    const rows = await this.ctx.db.query<{
      id: string;
      character_id: string;
      kind: string;
      carries: boolean;
    }>(
      `UPDATE mail_messages SET notified = true
       WHERE NOT notified AND NOT queued ${characterId === undefined ? '' : 'AND character_id = $1'}
       RETURNING id, character_id, kind,
         (gold > 0 OR EXISTS (SELECT 1 FROM mail_attachments a WHERE a.message_id = mail_messages.id))
           AS carries`,
      characterId === undefined ? [] : [characterId],
    );
    const who = new Set<number>();
    for (const r of rows) {
      const id = num(r.character_id);
      who.add(id);
      this.ctx.events.emit(standardEvents.mailReceived, {
        characterId: id,
        mailId: num(r.id),
        sender: r.kind === 'player' ? 'player' : 'system',
        attachments: r.carries,
      });
    }
    for (const id of who) {
      await this.sendBadge(id, true);
      if (this.windows.has(id)) await this.send(id);
    }
    return rows.length;
  }

  /** A character entered the world: waiting mail moves in, and the badge shows. */
  async entered(characterId: number): Promise<void> {
    await this.promote(characterId);
    await this.notify(characterId);
    await this.sendBadge(characterId, false);
  }

  // ---------------------------------------------------------------- the window

  /** Characters with the mailbox window open. */
  openIds(): number[] {
    return [...this.windows];
  }

  /**
   * Opens the mailbox. From a mailbox (an NPC or an event, `atMailbox`) it always opens;
   * from the menu only when the setting lets it.
   */
  async open(characterId: number, atMailbox = false): Promise<void> {
    if (!atMailbox && this.settings().requireMailbox && !this.atBox.has(characterId)) {
      throw new MailFailure('not_open');
    }
    this.windows.add(characterId);
    if (atMailbox) this.atBox.add(characterId);
    await this.send(characterId);
  }

  close(characterId: number): void {
    const was = this.windows.delete(characterId);
    this.atBox.delete(characterId);
    if (was) this.sendTo(characterId, windowMessage, emptyWindow());
  }

  /** The window is only for those who opened it (and at a mailbox, when the setting says). */
  requireOpen(characterId: number): void {
    if (!this.windows.has(characterId)) throw new MailFailure('not_open');
  }

  left(characterId: number): void {
    this.windows.delete(characterId);
    this.atBox.delete(characterId);
  }

  /** The mailbox as the window shows it. */
  async view(characterId: number): Promise<MailWindow> {
    const s = this.settings();
    const rows = await this.ctx.db.query<Row>(
      `SELECT * FROM mail_messages WHERE character_id = $1 AND NOT queued
       ORDER BY id DESC LIMIT $2`,
      [characterId, s.capacity],
    );
    const ids = rows.map((r) => num(r.id));
    const atts = ids.length
      ? await this.ctx.db.query<AttachmentRow>(
          `SELECT message_id, stack FROM mail_attachments WHERE message_id = ANY($1)
           ORDER BY message_id, position`,
          [ids],
        )
      : [];
    const byMail = new Map<number, MailStack[]>();
    for (const a of atts) {
      const list = byMail.get(num(a.message_id)) ?? [];
      list.push(a.stack);
      byMail.set(num(a.message_id), list);
    }
    const names = new Map<number, string>();
    for (const r of rows) {
      if (r.sender_id === null || names.has(num(r.sender_id))) continue;
      names.set(num(r.sender_id), (await this.chars().service.get(num(r.sender_id)))?.name ?? '');
    }
    const [queued] = await this.ctx.db.query<{ n: string }>(
      'SELECT count(*) AS n FROM mail_messages WHERE character_id = $1 AND queued',
      [characterId],
    );
    const itemIds = new Set<number>();
    const mail: MailView[] = rows.map((r) => {
      // An item that ran out in the mail is not shown (the sweep deletes it).
      const stacks = (byMail.get(num(r.id)) ?? []).filter((st) => !this.inv().expired(st));
      for (const st of stacks) itemIds.add(st.item);
      const player = r.kind === 'player';
      return {
        id: num(r.id),
        from: player ? 0 : 1,
        sender: player ? (names.get(num(r.sender_id)) ?? '') : r.sender,
        localized: !player && r.localized,
        subject: r.subject,
        params: paramList(r.params),
        gold: num(r.gold),
        items: stacks.map((st) => ({
          item: st.item,
          quantity: st.quantity ?? 1,
          grade: st.grade ?? '',
        })),
        read: r.read_at !== null,
        claimed: r.claimed_at !== null || (num(r.gold) === 0 && stacks.length === 0),
        returned: r.returned,
        sent: r.created_at.getTime(),
        expires: r.expires_at?.getTime() ?? 0,
      };
    });
    const canSend = s.playerMail && (await this.verified(characterId));
    return {
      open: true,
      gold: await this.chars().gold.balance(characterId),
      capacity: s.capacity,
      queued: num(queued?.n ?? 0),
      canSend,
      postage: s.postage,
      taxRate: Math.round(this.chars().gold.tax(1_000_000) / 100),
      maxItems: s.maxAttachments,
      maxGold: s.maxGold,
      subjectMax: s.subjectMax,
      bodyMax: s.bodyMax,
      mail,
      defs: await this.itemViews(characterId, itemIds),
    };
  }

  /** Sends the window to a character who has it open. */
  async send(characterId: number): Promise<void> {
    if (!this.windows.has(characterId)) return;
    this.sendTo(characterId, windowMessage, await this.view(characterId));
  }

  private async itemViews(characterId: number, ids: Iterable<number>): Promise<MailItemView[]> {
    const body = (await this.chars().service.appearance(characterId)).body ?? '';
    const out: MailItemView[] = [];
    for (const id of ids) {
      const def = this.items().item(id);
      if (!def) continue;
      out.push({
        id,
        name: def.name,
        icon: def.icon,
        part: (def.look.find((l) => l.part)?.part ?? '').replaceAll('{body}', body || 'male'),
        kind: def.kind,
        level: def.level,
        equipType: def.equip_type,
        description: def.description,
        stats: def.stats.map((x) => ({ stat: x.stat, value: x.base })),
        minimums: def.stat_minimums.map((x) => ({ stat: x.stat, value: x.min })),
        value: def.value,
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- requests

  /** The string key and parameters that explain a refusal, or undefined for a fault. */
  refusalOf(err: unknown): { key: string; params: Record<string, string | number> } | undefined {
    if (err instanceof MailFailure) {
      return { key: err.key ?? `mail.error.${err.code}`, params: err.params };
    }
    if (err instanceof InventoryFailure || err instanceof ItemFailure) {
      return { key: refusalKey(err), params: err.params };
    }
    return undefined;
  }

  /**
   * A player's request: the window follows it, and a refusal goes back with its string key.
   * Anything else is logged, not told. A player's requests run one at a time.
   */
  request(characterId: number, request: string, kind: DoneKind, run: () => Promise<Done>) {
    return this.serial(characterId, async () => {
      try {
        this.gate(characterId);
        const done = await run();
        this.sendTo(characterId, doneMessage, {
          request,
          kind: DONE_KINDS.indexOf(done.repeated ? 'repeated' : kind),
          count: done.count,
          gold: done.gold,
        });
        if (done.stopped) {
          this.sendTo(characterId, refusedMessage, {
            request,
            messageKey: done.stopped.key,
            params: paramList(done.stopped.params),
          });
        }
      } catch (err) {
        const why = this.refusalOf(err);
        if (!why) {
          this.ctx.log.error('a mail request failed', { characterId, err: String(err) });
          return;
        }
        this.sendTo(characterId, refusedMessage, {
          request,
          messageKey: why.key,
          params: paramList(why.params),
        });
      }
      await this.send(characterId).catch((err: unknown) =>
        this.ctx.log.error('sending the mailbox failed', { characterId, err: String(err) }),
      );
    });
  }

  /** A request needs the window open (and a mailbox, when the setting says so). */
  private gate(characterId: number): void {
    this.requireOpen(characterId);
    if (this.settings().requireMailbox && !this.atBox.has(characterId)) {
      throw new MailFailure('not_open');
    }
  }

  // ---------------------------------------------------------------- privacy

  /**
   * A character is gone for good (`character.purged`): its mailbox goes with the items in
   * it (each written to the item ledger as gone), mail it sent no longer names it, and its
   * request ids and log go.
   */
  async purgeCharacter(characterId: number): Promise<void> {
    this.windows.delete(characterId);
    this.atBox.delete(characterId);
    await this.ctx.db.transaction(async (tx) => {
      const held = await tx.query<AttachmentRow & { id: string }>(
        `SELECT m.id, a.message_id, a.stack FROM mail_messages m
         JOIN mail_attachments a ON a.message_id = m.id
         WHERE m.character_id = $1 AND m.claimed_at IS NULL ORDER BY m.id, a.position`,
        [characterId],
      );
      for (const r of held) await this.gone(tx, num(r.id), [r.stack], 'purged');
      await tx.query('DELETE FROM mail_messages WHERE character_id = $1', [characterId]);
      await tx.query('UPDATE mail_messages SET sender_id = NULL WHERE sender_id = $1', [
        characterId,
      ]);
      await tx.query('UPDATE mail_messages SET return_to = NULL WHERE return_to = $1', [
        characterId,
      ]);
      await tx.query('DELETE FROM mail_log WHERE character_id = $1', [characterId]);
      await tx.query('UPDATE mail_log SET sender_id = NULL WHERE sender_id = $1', [characterId]);
      await tx.query('DELETE FROM mail_requests WHERE character_id = $1', [characterId]);
    });
  }

  /**
   * Attachments whose item expired (B6.3b) go, each written to the item ledger as gone.
   * A mail's view and its claim already leave them out, so this only clears the rows.
   */
  async sweepItems(now = Date.now()): Promise<number> {
    return this.ctx.db.transaction(async (tx) => {
      // Stacks carry their time as `expiresAt` (epoch ms) once they have been in a bag.
      const rows = await tx.query<AttachmentRow & { id: string }>(
        `DELETE FROM mail_attachments
         WHERE (stack->>'expiresAt') IS NOT NULL AND (stack->>'expiresAt')::numeric <= $1
         RETURNING id, message_id, stack`,
        [now],
      );
      for (const r of rows) await this.gone(tx, num(r.message_id), [r.stack], 'item-expired');
      return rows.length;
    });
  }

  /** Request ids older than a day are forgotten. */
  async sweepRequests(): Promise<void> {
    await this.ctx.db.query(`DELETE FROM mail_requests WHERE at < now() - interval '1 day'`);
  }
}

const paramList = (params: Record<string, string | number>) =>
  Object.entries(params).map(([key, value]) => ({ key, value: String(value) }));

function emptyWindow(): MailWindow {
  return {
    open: false,
    gold: 0,
    capacity: 0,
    queued: 0,
    canSend: false,
    postage: 0,
    taxRate: 0,
    maxItems: 0,
    maxGold: 0,
    subjectMax: 0,
    bodyMax: 0,
    mail: [],
    defs: [],
  };
}

import type { MessageDef } from '@mmorpg/sdk';
import {
  badgeMessage,
  claimAllMessage,
  claimMessage,
  closeMessage,
  deleteMessage,
  doneMessage,
  DONE_KINDS,
  letterMessage,
  openMessage,
  readMessage,
  refusedMessage,
  sendMessage,
  windowMessage,
  type MailItemView,
  type MailView,
} from './messages.js';

/**
 * The browser half of mail: its messages, its strings and a small client that keeps the
 * mailbox the server last sent (mail, room, limits), the letters read, the unread count and
 * the answer to the latest request. It only asks: every limit, refusal and expiry is the
 * server's. No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { MAIL_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface MailNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

export interface MailState {
  open: boolean;
  gold: number;
  capacity: number;
  queued: number;
  canSend: boolean;
  postage: number;
  /** The gold tax in hundredths of a percent (B7.6c). */
  taxRate: number;
  maxItems: number;
  maxGold: number;
  subjectMax: number;
  bodyMax: number;
  mail: MailView[];
  defs: Map<number, MailItemView>;
  /** The text of mail read this visit, by id. */
  letters: Map<number, { body: string; localized: boolean; params: Record<string, string> }>;
  /** Mail not read yet (shown on the mail button even with the window shut). */
  unread: number;
  /** New mail came in since the player last looked. */
  fresh: boolean;
  /** The latest refusal: its string key and parameters. */
  refused: { messageKey: string; params: Record<string, string>; at: number } | null;
  /** The latest thing done. */
  done: { kind: (typeof DONE_KINDS)[number]; count: number; gold: number; at: number } | null;
  /** A request is on its way: another is not sent until it is answered. */
  busy: boolean;
}

/** How long a sent request holds back the next without an answer (its answer may be lost). */
const ANSWER_MS = 3000;

const params = (list: { key: string; value: string }[]) =>
  Object.fromEntries(list.map((p) => [p.key, p.value]));

/**
 * The player's mailbox on this client. One request goes out at a time: a double click on
 * Take sends the first and ignores the second (the server refuses a second claim of the
 * same mail as well, and applies a request id once).
 */
export class MailClient {
  private state: MailState = {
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
    defs: new Map(),
    letters: new Map(),
    unread: 0,
    fresh: false,
    refused: null,
    done: null,
    busy: false,
  };
  private readonly listeners = new Set<(state: MailState) => void>();
  private requests = 0;
  private readonly session = Math.random().toString(36).slice(2, 10);
  private waiting: { request: string; at: number } | null = null;

  constructor(private readonly net: MailNet) {
    net.on(windowMessage, (m) => {
      this.state = {
        ...this.state,
        open: m.open,
        gold: m.gold,
        capacity: m.capacity,
        queued: m.queued,
        canSend: m.canSend,
        postage: m.postage,
        taxRate: m.taxRate,
        maxItems: m.maxItems,
        maxGold: m.maxGold,
        subjectMax: m.subjectMax,
        bodyMax: m.bodyMax,
        mail: m.mail,
        defs: new Map(m.defs.map((d) => [d.id, d])),
        letters: m.open ? this.state.letters : new Map(),
        // Looking at the box is looking at the news.
        fresh: m.open ? false : this.state.fresh,
      };
      if (!m.open) this.waiting = null;
      this.changed();
    });
    net.on(letterMessage, (m) => {
      const letters = new Map(this.state.letters);
      letters.set(m.id, { body: m.body, localized: m.localized, params: params(m.params) });
      this.state = { ...this.state, letters };
      this.changed();
    });
    net.on(badgeMessage, (m) => {
      this.state = { ...this.state, unread: m.unread, fresh: m.fresh || this.state.fresh };
      this.changed();
    });
    net.on(doneMessage, (m) => {
      this.answered(m.request);
      this.state = {
        ...this.state,
        refused: null,
        done: { kind: DONE_KINDS[m.kind] ?? 'sent', count: m.count, gold: m.gold, at: Date.now() },
      };
      this.changed();
    });
    net.on(refusedMessage, (m) => {
      this.answered(m.request);
      this.state = {
        ...this.state,
        done: null,
        refused: { messageKey: m.messageKey, params: params(m.params), at: Date.now() },
      };
      this.changed();
    });
  }

  private changed(): void {
    this.state = { ...this.state, busy: this.isBusy() };
    for (const fn of [...this.listeners]) fn(this.state);
  }

  private isBusy(now = Date.now()): boolean {
    return this.waiting !== null && now - this.waiting.at < ANSWER_MS;
  }

  private answered(request: string): void {
    if (this.waiting?.request === request) this.waiting = null;
  }

  get current(): Readonly<MailState> {
    return this.state;
  }

  onChange(fn: (state: MailState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Sends a request unless one is still waiting for its answer; false when held back. */
  private ask<T extends { request: string }>(
    def: MessageDef<T>,
    payload: Omit<T, 'request'>,
  ): boolean {
    if (!this.state.open || this.isBusy()) return false;
    const request = `${this.session}-${++this.requests}`;
    this.waiting = { request, at: Date.now() };
    this.net.send(def, { ...payload, request } as T);
    this.net.flush();
    this.changed();
    return true;
  }

  /** Opens the mailbox from the menu. */
  open(): void {
    this.net.send(openMessage, undefined);
    this.net.flush();
  }

  /** Writes a mail; each attachment is a bag slot and how many of it. */
  send(mail: {
    to: string;
    subject: string;
    body: string;
    gold: number;
    attachments: { tab: string; slot: number; quantity: number }[];
  }): boolean {
    return this.ask(sendMessage, mail);
  }

  claim(id: number): boolean {
    return this.ask(claimMessage, { id });
  }

  claimAll(): boolean {
    return this.ask(claimAllMessage, {});
  }

  /** Reads a mail: it is marked read and its text comes back. */
  read(id: number): void {
    if (!this.state.open) return;
    this.net.send(readMessage, { id });
    this.net.flush();
  }

  delete(id: number): void {
    if (!this.state.open) return;
    this.net.send(deleteMessage, { id });
    this.net.flush();
  }

  close(): void {
    if (!this.state.open) return;
    this.net.send(closeMessage, undefined);
    this.net.flush();
    this.state = { ...this.state, open: false, mail: [], letters: new Map() };
    this.waiting = null;
    this.changed();
  }
}

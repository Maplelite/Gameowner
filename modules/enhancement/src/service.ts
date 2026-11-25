import { randomInt } from 'node:crypto';
import {
  type ContentSnapshot,
  type MessageDef,
  type ModuleContext,
  type StatBonus,
  type Transaction,
} from '@mmorpg/sdk';
import {
  InventoryFailure,
  refusalKey,
  type InventoryApi,
  type Instance,
  type Spot,
} from '@mmorpg/module-inventory';
import { ItemFailure, type ItemDef, type ItemsApi } from '@mmorpg/module-items';
import {
  scrolls,
  slotTables,
  supports,
  type ScrollDef,
  type SlotTable,
  type SupportDef,
} from './content.js';
import { EnhancementFailure } from './errors.js';
import {
  gearMessage,
  KINDS,
  windowMessage,
  oddsMessage,
  OUTCOMES,
  ROLES,
  refusedMessage,
  resultMessage,
  WHERE,
  type Asked,
  type Outcome,
  type ResultView,
  type SpotView,
} from './messages.js';
import { oddsOf, slotsOf, type Odds } from './odds.js';
import type { EnhancementSettings } from './settings.js';

/** The most helpers one scroll takes: one of each kind (protect, luck, safeguard). */
const MAX_SUPPORTS = 3;

const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** What the content says, worked out once per content version. */
interface Book {
  version: number;
  byItem: Map<number, ScrollDef>;
  supportByItem: Map<number, SupportDef>;
  supportByKey: Map<string, SupportDef>;
  tables: SlotTable[];
}

/** An attempt worked out from what was read: nothing is changed until the plan is carried out. */
interface Plan {
  kind: (typeof KINDS)[number];
  main: Instance;
  target: Instance;
  def: ItemDef;
  /** The scroll, or the helper used alone (its key goes in the log). */
  key: string;
  scroll?: ScrollDef;
  alone?: SupportDef;
  /** Helpers used with the scroll, with the stacks they come from. */
  extras: { def: SupportDef; stack: Instance }[];
  odds?: Odds;
  level: number;
  slots: number;
  original: number;
  /** The chance of a restore working. */
  restore: number;
}

/** What a committed attempt changed, for memory and the client. */
interface Done {
  result: ResultView;
  /** The gear's bonuses after the attempt; null: the gear is gone. */
  bonuses: Map<string, number> | null;
}

/**
 * Scroll upgrading (design 2.17). An attempt is one transaction: it reads the gear and the
 * scroll with their rows locked (inventory's `inspect`), rolls on the server, spends the scroll
 * and the helpers, changes the gear (its slots, its level, its bonuses, or destroys it) and
 * writes the log row, or does nothing at all. The tables of odds never reach a client: it asks
 * for a preview and gets the numbers for that one scroll on that one piece of gear.
 */
export class EnhancementService {
  /** What scrolls added to each gear instance we know, by stat. */
  private readonly applied = new Map<number, Map<string, number>>();
  /** The instances each character holds that are in `applied`, to forget them when it leaves. */
  private readonly held = new Map<number, Set<number>>();
  private readonly loading = new Map<number, Promise<void>>();
  /** Characters whose scroll window is open (a scroll smith opened it, nobody walked away). */
  private readonly opened = new Set<number>();
  /** Bumped by every attempt on a gear instance, so an older bonus read cannot overwrite it. */
  private readonly versions = new Map<number, number>();
  private book: Book | undefined;
  private fault: ((step: string) => void) | undefined;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => EnhancementSettings,
    /** Numbers from 0 up to 1 for every roll; tests give their own (`rollWith`). */
    private random: () => number = () => randomInt(0, 1_000_000_000) / 1_000_000_000,
  ) {}

  /** Tests: the numbers every roll draws from (0 up to 1). */
  rollWith(random: () => number): void {
    this.random = random;
  }

  /**
   * Tests: a function called at the steps of an attempt (`scroll`, `item`, `log`) that may
   * throw, to prove a failure half-way leaves nothing changed.
   */
  failAt(fault: ((step: string) => void) | undefined): void {
    this.fault = fault;
  }

  private inv(): InventoryApi {
    return this.ctx.modules.api<InventoryApi>('inventory')!;
  }

  private items(): ItemsApi {
    return this.ctx.modules.api<ItemsApi>('items')!;
  }

  // ---------------------------------------------------------------- content

  private content(): Book {
    const snapshot: ContentSnapshot = this.ctx.content.snapshot();
    if (this.book?.version === snapshot.versionId) return this.book;
    const supportRows = [...snapshot.all(supports).values()];
    return (this.book = {
      version: snapshot.versionId,
      byItem: new Map([...snapshot.all(scrolls).values()].map((s) => [s.item, s])),
      supportByItem: new Map(supportRows.map((s) => [s.item, s])),
      supportByKey: new Map(supportRows.map((s) => [s.key, s])),
      tables: [...snapshot.all(slotTables).values()],
    });
  }

  /**
   * The scroll slots a piece of gear starts with, for its tooltip; null when it has none
   * (nothing to show) or is not gear.
   */
  slotsFor(def: ItemDef): number | null {
    if (def.kind !== 'equipment') return null;
    const n = slotsOf(this.content().tables, def.equip_type, def.tier);
    return n > 0 ? n : null;
  }

  /** The scroll a scroll item is, or the support item an item is. */
  scrollOf(itemId: number): ScrollDef | undefined {
    return this.content().byItem.get(itemId);
  }

  supportOf(itemId: number): SupportDef | undefined {
    return this.content().supportByItem.get(itemId);
  }

  // ---------------------------------------------------------------- bonuses as equip modifiers

  /** The equip modifier source: what scrolls added to this gear, as flat modifiers. */
  modifiers(characterId: number, instance: Instance): StatBonus[] {
    const bonuses = this.applied.get(instance.id);
    if (!bonuses) {
      // Gear this character got from somewhere else (a trade, mail): read its rows now.
      void this.load(characterId);
      return [];
    }
    return [...bonuses].map(([stat, value]) => ({ stat, stage: 'flat', value }));
  }

  /** What scrolls added to one gear instance (a copy), once it is known. */
  bonusesOf(instanceId: number): Map<string, number> | undefined {
    const b = this.applied.get(instanceId);
    return b ? new Map(b) : undefined;
  }

  /**
   * Reads the bonuses of the gear a character holds, then puts them on what is worn. Runs as
   * the character's stats load (inventory's bag is in by then) and when modifiers are asked
   * for gear not known yet.
   */
  load(characterId: number): Promise<void> {
    // One read at a time per character: a second caller waits for the first.
    const running = this.loading.get(characterId);
    if (running) return running;
    const read = this.read(characterId).finally(() => this.loading.delete(characterId));
    this.loading.set(characterId, read);
    return read;
  }

  private async read(characterId: number): Promise<void> {
    try {
      const gear = (await this.inv().contents(characterId)).filter((i) => {
        const def = this.items().item(i.itemId);
        return def?.kind === 'equipment';
      });
      const ids = gear.map((i) => i.id);
      const seen = new Map(ids.map((id) => [id, this.versions.get(id) ?? 0]));
      const rows = ids.length
        ? await this.ctx.db.query<{ instance_id: string; stat: string; bonus: number }>(
            'SELECT instance_id, stat, bonus FROM enhancement_applied WHERE instance_id = ANY($1)',
            [ids],
          )
        : [];
      const held = this.held.get(characterId) ?? new Set<number>();
      this.held.set(characterId, held);
      // An attempt that committed while the rows were read has the newer bonuses: keep those.
      const fresh = ids.filter((id) => (this.versions.get(id) ?? 0) === seen.get(id));
      for (const id of fresh) {
        this.applied.set(id, new Map());
        held.add(id);
      }
      const freshSet = new Set(fresh);
      for (const r of rows) {
        if (freshSet.has(Number(r.instance_id)))
          this.applied.get(Number(r.instance_id))!.set(r.stat, r.bonus);
      }
      this.inv().reapply(characterId);
      this.sendGear(characterId, gear);
    } catch (err) {
      this.ctx.log.error('reading scroll bonuses failed', { characterId, err: String(err) });
    }
  }

  /** A character left the world: its gear's bonuses are read again when it comes back. */
  forget(characterId: number): void {
    for (const id of this.held.get(characterId) ?? []) this.applied.delete(id);
    this.held.delete(characterId);
    this.opened.delete(characterId);
  }

  /** A new content version: the bonuses stay (they are the player's); modifiers come again. */
  contentChanged(): void {
    this.inv().reapply();
  }

  // ---------------------------------------------------------------- planning

  private spotOf(s: SpotView): Spot {
    const place = WHERE[s.where];
    if (place === undefined) throw new EnhancementFailure('empty');
    return { place, tab: s.tab, slot: s.slot };
  }

  /** The places a request names, in the order `plan` reads them: scroll, gear, helpers. */
  private spots(ask: Asked): Spot[] {
    if (ask.supports.length > MAX_SUPPORTS) throw new EnhancementFailure('duplicate_support');
    return [ask.main, ask.target, ...ask.supports].map((s) => this.spotOf(s));
  }

  /**
   * Works out what a request would do from the instances read (scroll, gear, helpers in
   * order). Throws the refusal when it cannot be done. The same code decides a preview and an
   * attempt, so a preview never promises what the attempt would refuse.
   */
  private plan(read: (Instance | undefined)[], spots: Spot[]): Plan {
    if (!this.settings().enabled) throw new EnhancementFailure('disabled');
    const [main, target, ...helpers] = read;
    if (!main || !target || helpers.some((h) => !h)) throw new EnhancementFailure('empty');
    if (spots[0]!.place !== 'bag' || spots.slice(2).some((s) => s.place !== 'bag')) {
      throw new EnhancementFailure('empty');
    }
    const book = this.content();
    const def = this.items().item(target.itemId);
    if (!def || def.kind !== 'equipment') throw new EnhancementFailure('not_gear');
    if (target.place === 'worn' && !this.settings().worn) throw new EnhancementFailure('worn_off');
    const scroll = book.byItem.get(main.itemId);
    const alone = scroll ? undefined : book.supportByItem.get(main.itemId);
    if (!scroll && (!alone || (alone.kind !== 'restore' && alone.kind !== 'reset'))) {
      throw new EnhancementFailure(alone ? 'needs_scroll' : 'not_a_scroll');
    }
    const original = slotsOf(book.tables, def.equip_type, def.tier);
    const slots = target.upgradeSlots ?? original;
    const level = target.upgrades;
    const base = {
      main,
      target,
      def,
      level,
      slots,
      original,
      restore: 0,
      extras: [] as Plan['extras'],
    };
    if (!scroll) {
      if (helpers.length > 0) throw new EnhancementFailure('support_alone');
      if (alone!.kind === 'restore') {
        if (slots >= original) throw new EnhancementFailure('nothing_to_restore');
        return {
          ...base,
          kind: 'restore',
          key: alone!.key,
          alone,
          restore: alone!.amount,
        };
      }
      if (level === 0 && slots >= original) throw new EnhancementFailure('nothing_to_reset');
      return { ...base, kind: 'reset', key: alone!.key, alone };
    }
    if (!scroll.fits.includes(def.equip_type)) throw new EnhancementFailure('wrong_gear');
    if (slots <= 0) throw new EnhancementFailure('no_slots');
    if (scroll.max_level > 0 && level >= scroll.max_level) {
      throw new EnhancementFailure('max_level', { max: scroll.max_level });
    }
    const kinds = new Set<string>();
    const extras: Plan['extras'] = [];
    for (const h of helpers as Instance[]) {
      const s = book.supportByItem.get(h.itemId);
      if (!s || s.kind === 'restore' || s.kind === 'reset') {
        throw new EnhancementFailure(s ? 'support_alone' : 'bad_support');
      }
      if (kinds.has(s.kind)) throw new EnhancementFailure('duplicate_support');
      kinds.add(s.kind);
      if (s.scrolls.length > 0 && !s.scrolls.includes(scroll.key)) {
        throw new EnhancementFailure('support_not_for_scroll');
      }
      extras.push({ def: s, stack: h });
    }
    const odds = oddsOf(
      scroll,
      def.tier,
      level,
      extras.map((e) => e.def),
    );
    return { ...base, kind: 'scroll', key: scroll.key, scroll, extras, odds };
  }

  /** The numbers for the window, from the bag in memory (nothing is locked or changed). */
  async preview(characterId: number, ask: Asked, fromClient = false): Promise<void> {
    const none = {
      ok: false,
      messageKey: '',
      params: [],
      kind: 0,
      target: 0,
      scrollItem: 0,
      stat: '',
      gain: 0,
      success: 0,
      fail: 0,
      destroy: 0,
      lose: 0,
      usesSlot: false,
      level: 0,
      slots: -1,
      original: 0,
      maxLevel: 0,
    };
    try {
      if (fromClient) this.gate(characterId);
      const spots = this.spots(ask);
      const bag = await this.inv().contents(characterId);
      const at = (s: Spot) =>
        bag.find((i) => i.place === s.place && i.tab === s.tab && i.slot === s.slot);
      const p = this.plan(spots.map(at), spots);
      this.sendTo(characterId, oddsMessage, {
        ...none,
        ok: true,
        kind: KINDS.indexOf(p.kind),
        target: p.target.id,
        scrollItem: p.main.itemId,
        stat: p.scroll?.stat ?? '',
        gain: p.odds?.gain ?? 0,
        success: p.kind === 'scroll' ? p.odds!.success : p.kind === 'restore' ? p.restore : 100,
        fail:
          p.kind === 'scroll' ? p.odds!.fail : p.kind === 'restore' ? round(100 - p.restore) : 0,
        destroy: p.odds?.destroy ?? 0,
        lose: p.odds?.lose ?? 0,
        usesSlot: p.odds?.usesSlot ?? false,
        level: p.level,
        slots: p.slots,
        original: p.original,
        maxLevel: p.scroll?.max_level ?? 0,
      });
    } catch (err) {
      if (!(err instanceof EnhancementFailure)) throw err;
      this.sendTo(characterId, oddsMessage, {
        ...none,
        messageKey: err.key ?? `enhancement.error.${err.code}`,
        params: Object.entries(err.params).map(([key, value]) => ({ key, value: String(value) })),
      });
    }
  }

  // ---------------------------------------------------------------- the attempt

  private roll(percent: number): boolean {
    return this.random() * 100 < percent;
  }

  /**
   * One attempt, one transaction (design 2.17.4). The request id makes a repeated request
   * apply once: it answers with the result the first one got. A refusal changes nothing.
   */
  async apply(
    characterId: number,
    request: string,
    ask: Asked,
    fromClient = false,
  ): Promise<ResultView> {
    if (fromClient) this.gate(characterId);
    const inv = this.inv();
    const spots = this.spots(ask);
    let done: Done | undefined;
    try {
      done = await this.ctx.db.transaction(async (tx) => {
        const op = { reason: 'enhance', request: `enhance:${request}`, tx };
        const read = await inv.inspect(characterId, spots, op);
        if (read.repeated) return undefined;
        const p = this.plan(read.value!, spots);
        return this.carryOut(characterId, request, p, tx);
      });
    } finally {
      // After a commit and after a rollback: the bag in memory reads the database again.
      await inv.changed(characterId);
    }
    if (!done) return this.earlier(characterId, request);
    this.versions.set(done.result.instance, (this.versions.get(done.result.instance) ?? 0) + 1);
    if (done.bonuses) {
      this.applied.set(done.result.instance, done.bonuses);
      let held = this.held.get(characterId);
      if (!held) this.held.set(characterId, (held = new Set()));
      held.add(done.result.instance);
    } else this.applied.delete(done.result.instance);
    inv.reapply(characterId);
    this.sendTo(characterId, resultMessage, done.result);
    void this.sendGearOf(characterId);
    return done.result;
  }

  private async carryOut(
    characterId: number,
    request: string,
    p: Plan,
    tx: Transaction,
  ): Promise<Done> {
    const inv = this.inv();
    const op = { reason: 'enhance', tx };
    // Offered in an open trade: it must reach the other side as they saw it (security audit).
    if (inv.held(characterId, p.target.id)) throw new EnhancementFailure('in_trade');
    const before = new Map(
      (
        await tx.query<{ stat: string; bonus: number }>(
          'SELECT stat, bonus FROM enhancement_applied WHERE instance_id = $1',
          [p.target.id],
        )
      ).map((r) => [r.stat, r.bonus] as const),
    );
    const after = new Map(before);
    let outcome: Outcome;
    let slotsAfter = p.slots;
    let levelAfter = p.level;
    let gain = 0;
    let success = 0;
    let destroy = 0;
    let gone = false;

    // The scroll and its helpers are spent first, in the same transaction as the rest.
    this.fault?.('start');
    await inv.removeInstance(characterId, p.main.id, 1, { ...op, other: 'gone' });
    for (const e of p.extras) {
      await inv.removeInstance(characterId, e.stack.id, 1, { ...op, other: 'gone' });
    }
    this.fault?.('scroll');

    if (p.kind === 'scroll') {
      const odds = p.odds!;
      success = odds.success;
      destroy = odds.destroy;
      gain = odds.gain;
      if (this.roll(odds.success)) {
        outcome = 'success';
        slotsAfter = p.slots - 1;
        levelAfter = p.level + 1;
        after.set(p.scroll!.stat, round((before.get(p.scroll!.stat) ?? 0) + odds.gain));
      } else if (odds.destroy > 0 && this.roll(odds.destroy)) {
        outcome = 'destroyed';
        gone = true;
      } else {
        outcome = 'fail';
        if (odds.usesSlot) slotsAfter = p.slots - 1;
      }
    } else if (p.kind === 'restore') {
      success = p.restore;
      if (this.roll(p.restore)) {
        outcome = 'restored';
        slotsAfter = p.slots + 1;
      } else outcome = 'restore-failed';
    } else {
      outcome = 'reset';
      success = 100;
      slotsAfter = p.original;
      levelAfter = 0;
      after.clear();
    }

    if (gone) {
      await inv.destroy(characterId, p.target.id, {
        ...op,
        other: 'gone',
        reason: 'enhance-destroyed',
      });
      after.clear();
    } else if (slotsAfter !== p.slots || levelAfter !== p.level) {
      await inv.setUpgrades(
        characterId,
        p.target.id,
        { slots: slotsAfter, upgrades: levelAfter },
        op,
      );
    }
    this.fault?.('item');

    if (gone || p.kind === 'reset') {
      await tx.query('DELETE FROM enhancement_applied WHERE instance_id = $1', [p.target.id]);
    } else if (outcome === 'success') {
      await tx.query(
        `INSERT INTO enhancement_applied (instance_id, stat, bonus) VALUES ($1, $2, $3)
         ON CONFLICT (instance_id, stat) DO UPDATE SET bonus = EXCLUDED.bonus`,
        [p.target.id, p.scroll!.stat, after.get(p.scroll!.stat)],
      );
    }

    const result: ResultView = {
      request,
      outcome: OUTCOMES.indexOf(outcome),
      instance: p.target.id,
      item: p.target.itemId,
      scrollItem: p.main.itemId,
      stat: p.scroll?.stat ?? '',
      gain,
      success,
      destroy,
      levelBefore: p.level,
      levelAfter,
      slotsBefore: p.slots,
      slotsAfter: gone ? p.slots : slotsAfter,
    };
    await tx.query(
      `INSERT INTO enhancement_log
         (character_id, request, instance_id, item_id, scroll_item, scroll_key, supports,
          success, destroy, gain, outcome, level_before, level_after, slots_before, slots_after,
          bonus_before, bonus_after)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17::jsonb)`,
      [
        characterId,
        request,
        p.target.id,
        p.target.itemId,
        p.main.itemId,
        p.key,
        JSON.stringify(p.extras.map((e) => ({ key: e.def.key, item: e.stack.itemId }))),
        success,
        destroy,
        gain,
        outcome,
        p.level,
        levelAfter,
        p.slots,
        result.slotsAfter,
        JSON.stringify(Object.fromEntries(before)),
        JSON.stringify(Object.fromEntries(after)),
      ],
    );
    this.fault?.('log');
    return { result, bonuses: gone ? null : after };
  }

  /** The result an earlier request with this id got, from the log. */
  private async earlier(characterId: number, request: string): Promise<ResultView> {
    const [row] = await this.ctx.db.query<{
      outcome: string;
      instance_id: string;
      item_id: number;
      scroll_item: number;
      success: number;
      destroy: number;
      gain: number;
      level_before: number;
      level_after: number;
      slots_before: number;
      slots_after: number;
    }>('SELECT * FROM enhancement_log WHERE character_id = $1 AND request = $2', [
      characterId,
      request,
    ]);
    if (!row) throw new EnhancementFailure('empty');
    const result: ResultView = {
      request,
      outcome: Math.max(0, OUTCOMES.indexOf(row.outcome as Outcome)),
      instance: Number(row.instance_id),
      item: row.item_id,
      scrollItem: row.scroll_item,
      stat: this.scrollOf(row.scroll_item)?.stat ?? '',
      gain: row.gain,
      success: row.success,
      destroy: row.destroy,
      levelBefore: row.level_before,
      levelAfter: row.level_after,
      slotsBefore: row.slots_before,
      slotsAfter: row.slots_after,
    };
    this.sendTo(characterId, resultMessage, result);
    return result;
  }

  // ---------------------------------------------------------------- the client

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId) conn.send(def, payload);
    }
  }

  /** Opens or closes the scroll window on a character's client (a scroll smith, B6.5). */
  window(characterId: number, open: boolean): void {
    if (open) this.opened.add(characterId);
    else this.opened.delete(characterId);
    this.sendTo(characterId, windowMessage, { open });
    if (open) void this.sendGearOf(characterId);
  }

  /**
   * Whether a client's scroll request is allowed now: a scroll smith's window is open for the
   * character, or the `menuButton` setting lets players scroll anywhere. Refuses otherwise.
   */
  gate(characterId: number): void {
    if (this.settings().menuButton || this.opened.has(characterId)) return;
    throw new EnhancementFailure('closed');
  }

  /** The settings changed: every player in the world learns whether the menu button is on. */
  settingsChanged(): void {
    const seen = new Set<number>();
    for (const conn of this.ctx.connections.list()) {
      const id = conn.session.characterId;
      if (id !== null && !seen.has(id)) {
        seen.add(id);
        void this.sendGearOf(id);
      }
    }
  }

  /** A refusal to the player's client. */
  refuse(characterId: number, request: string, err: unknown): boolean {
    let messageKey: string;
    let params: Record<string, string | number> = {};
    if (err instanceof EnhancementFailure) {
      messageKey = err.key ?? `enhancement.error.${err.code}`;
      params = err.params;
    } else if (err instanceof InventoryFailure || err instanceof ItemFailure) {
      messageKey = refusalKey(err);
      params = err.params;
    } else {
      // Anything unexpected: the player is told it failed (the caller logs the cause).
      messageKey = 'enhancement.error.failed';
      this.sendTo(characterId, refusedMessage, { request, messageKey, params: [] });
      return false;
    }
    this.sendTo(characterId, refusedMessage, {
      request,
      messageKey,
      params: Object.entries(params).map(([key, value]) => ({ key, value: String(value) })),
    });
    return true;
  }

  private sendGear(characterId: number, gear: Instance[]): void {
    const items = gear
      .map((i) => ({ i, b: this.applied.get(i.id) }))
      .filter(({ i, b }) => i.upgrades > 0 || (b && b.size > 0))
      .map(({ i, b }) => ({
        instance: i.id,
        level: i.upgrades,
        bonuses: [...(b ?? [])].map(([stat, value]) => ({ stat, value })),
      }));
    const book = this.content();
    const roles = [
      ...[...book.byItem.keys()].map((item) => ({ item, role: ROLES.indexOf('scroll') })),
      ...[...book.supportByItem].map(([item, s]) => ({
        item,
        role: ROLES.indexOf(s.kind === 'restore' || s.kind === 'reset' ? s.kind : 'helper'),
      })),
    ];
    this.sendTo(characterId, gearMessage, { menuButton: this.settings().menuButton, roles, items });
  }

  /** The gear's levels and bonuses to a character's client. */
  async sendGearOf(characterId: number): Promise<void> {
    try {
      this.sendGear(characterId, await this.inv().contents(characterId));
    } catch (err) {
      this.ctx.log.error('telling scroll levels failed', { characterId, err: String(err) });
    }
  }

  // ---------------------------------------------------------------- the log

  /** The attempts on one gear instance, or by one character, oldest first. */
  async log(which: { instance: number } | { character: number }, limit = 100): Promise<LogEntry[]> {
    const [column, value] =
      'instance' in which ? ['instance_id', which.instance] : ['character_id', which.character];
    const rows = await this.ctx.db.query<Record<string, unknown>>(
      `SELECT * FROM (SELECT * FROM enhancement_log WHERE ${column} = $1 ORDER BY id DESC LIMIT $2) l ORDER BY id`,
      [value, limit],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      at: r.at as Date,
      character: Number(r.character_id),
      request: String(r.request),
      instance: Number(r.instance_id),
      item: Number(r.item_id),
      scrollItem: Number(r.scroll_item),
      scroll: String(r.scroll_key),
      supports: r.supports as { key: string; item: number }[],
      success: Number(r.success),
      destroy: Number(r.destroy),
      gain: Number(r.gain),
      outcome: r.outcome as Outcome,
      levelBefore: Number(r.level_before),
      levelAfter: Number(r.level_after),
      slotsBefore: Number(r.slots_before),
      slotsAfter: Number(r.slots_after),
      bonusBefore: r.bonus_before as Record<string, number>,
      bonusAfter: r.bonus_after as Record<string, number>,
    }));
  }

  /** A character is purged: its log goes with it. */
  async purgeCharacter(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM enhancement_log WHERE character_id = $1', [characterId]);
    this.forget(characterId);
  }
}

/** One line of the attempt log. */
export interface LogEntry {
  id: number;
  at: Date;
  character: number;
  request: string;
  instance: number;
  item: number;
  scrollItem: number;
  scroll: string;
  supports: { key: string; item: number }[];
  success: number;
  destroy: number;
  gain: number;
  outcome: Outcome;
  levelBefore: number;
  levelAfter: number;
  slotsBefore: number;
  slotsAfter: number;
  bonusBefore: Record<string, number>;
  bonusAfter: Record<string, number>;
}

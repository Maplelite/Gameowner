import {
  standardEvents,
  type ConditionNode,
  type EntityId,
  type MessageDef,
  type ModuleContext,
  type Queryable,
  type Transaction,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { portals, type PortalRow, type WorldApi } from '@mmorpg/module-core-world';
import type { EventsApi } from '@mmorpg/module-events';
import { InventoryFailure, type InventoryApi, type ItemStack } from '@mmorpg/module-inventory';
import { itemDefs } from '@mmorpg/module-items';
import { mobDefs } from '@mmorpg/module-mobs';
import {
  npcDefs,
  placements,
  type EscortSpec,
  type NpcRef,
  type NpcsApi,
} from '@mmorpg/module-npcs';
import { questDefs, type ObjectiveRow, type QuestRow } from './content.js';
import { QuestFailure } from './errors.js';
import {
  KIND_NAMES,
  logMessage,
  noticeMessage,
  NOTICE_KINDS,
  offerMessage,
  pointerMessage,
  VIEW_STATES,
  type NoticeKind,
  type Pointer,
  type QuestLog,
  type QuestOffer,
  type QuestView,
  type ViewState,
} from './messages.js';
import type { QuestsSettings } from './settings.js';

/** What a character has done with one quest. */
export interface QuestState {
  status: 'active' | 'complete' | 'failed';
  /** The step being done; at `steps.length` every step is done and the quest is ready. */
  step: number;
  /** Per step and objective: what was counted (collect objectives count from the bag). */
  progress: number[][];
  tracked: boolean;
  completions: number;
  completedAt: number | null;
}

interface Loaded {
  quests: Map<number, QuestState>;
  /** Pointer last sent, to send only what changed. */
  pointer: string;
}

type Row = {
  quest_id: number;
  status: string;
  step: number;
  progress: unknown;
  tracked: boolean;
  completions: number;
  completed_at: Date | null;
};

/** Where a character stands on its map, kept from `map.changed`. */
interface Place {
  entity: EntityId;
  spaceId: string;
  mapId: number;
}

/** The states the `quests.state` condition and the log tell apart. */
export const CONDITION_STATES = [
  'locked',
  'available',
  'going',
  'active',
  'ready',
  'complete',
  'failed',
  'not_started',
] as const;
export type ConditionState = (typeof CONDITION_STATES)[number];

export interface Target {
  map: number;
  x: number;
  y: number;
  label: string;
}

const stackOf = (s: { item: number; quantity: number }): ItemStack => ({
  item: s.item,
  quantity: s.quantity,
});

/**
 * Quests (design 2.12.4): the state of each loaded character's quests, kept in memory and
 * saved through a per-character queue, so the events that advance a quest and the requests
 * that start, hand in or give one up are applied one after the other. A hand-in is one
 * transaction: a guarded UPDATE makes the quest complete once, and gold, items and the
 * taking of quest items commit with it (a full bag mails the rewards). EXP and effects
 * (a job change) follow the commit.
 */
/** The most quests the log lists as available. */
const MAX_AVAILABLE = 40;

export class QuestsService {
  private readonly loaded = new Map<number, Loaded>();
  private readonly queues = new Map<number, Promise<unknown>>();
  private readonly places = new Map<number, Place>();
  /** The NPC each character has an offer window open with. */
  private readonly offers = new Map<number, { entity: EntityId; npc: number }>();
  /** Quests by the NPCs that give and take them, per content version. */
  private index: { version: number; byNpc: Map<number, QuestRow[]> } | undefined;
  private readonly dirty = new Set<number>();
  private dirtyAll = false;
  private flushing = false;
  /** Told when markers over NPCs may have changed for a character. */
  onMarkers: (characterId: number | undefined) => void = () => {};

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => QuestsSettings,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  // ---------------------------------------------------------------- other modules

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }
  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }
  private inventory(): InventoryApi | undefined {
    return this.ctx.modules.api<InventoryApi>('inventory');
  }
  private npcs(): NpcsApi | undefined {
    return this.ctx.modules.api<NpcsApi>('npcs');
  }
  private events(): EventsApi | undefined {
    return this.ctx.modules.api<EventsApi>('events');
  }

  // ---------------------------------------------------------------- content

  quest(id: number): QuestRow | undefined {
    return this.ctx.content.snapshot().get(questDefs, id);
  }

  private questsOfNpc(npc: number): QuestRow[] {
    const snapshot = this.ctx.content.snapshot();
    if (this.index?.version !== snapshot.versionId) {
      const byNpc = new Map<number, QuestRow[]>();
      for (const q of [...snapshot.all(questDefs).values()].sort((a, b) => a.id - b.id)) {
        for (const n of new Set([q.giver, q.turn_in])) {
          if (n === null) continue;
          byNpc.set(n, [...(byNpc.get(n) ?? []), q]);
        }
      }
      this.index = { version: snapshot.versionId, byNpc };
    }
    return this.index.byNpc.get(npc) ?? [];
  }

  // ---------------------------------------------------------------- the per-character queue

  /** Runs `fn` after everything queued for the character; one at a time, in order. */
  serial<T>(characterId: number, fn: () => Promise<T>): Promise<T> {
    const before = this.queues.get(characterId) ?? Promise.resolve();
    const next = before.then(fn, fn);
    const settled = next.catch(() => undefined);
    this.queues.set(characterId, settled);
    void settled.then(() => {
      if (this.queues.get(characterId) === settled) this.queues.delete(characterId);
    });
    return next;
  }

  /** Waits for what is queued for a character (tests). */
  idle(characterId: number): Promise<unknown> {
    return this.queues.get(characterId) ?? Promise.resolve();
  }

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId) conn.send(def, payload);
    }
  }

  // ---------------------------------------------------------------- loading

  /** A character entered the world: its quests are read, and the log and the arrow sent. */
  async entered(characterId: number): Promise<void> {
    await this.serial(characterId, async () => {
      const rows = await this.ctx.db.query<Row>(
        `SELECT quest_id, status, step, progress, tracked, completions, completed_at
         FROM character_quests WHERE character_id = $1`,
        [characterId],
      );
      const quests = new Map<number, QuestState>();
      for (const r of rows) {
        const status = r.status === 'complete' || r.status === 'failed' ? r.status : 'active';
        quests.set(r.quest_id, {
          status,
          step: r.step,
          progress: Array.isArray(r.progress) ? (r.progress as number[][]) : [],
          tracked: r.tracked,
          completions: r.completions,
          completedAt: r.completed_at ? r.completed_at.getTime() : null,
        });
      }
      this.loaded.set(characterId, { quests, pointer: '' });
      // Items found while away, or content that changed, can finish a step.
      for (const [id, st] of quests) {
        if (st.status !== 'active') continue;
        const q = this.quest(id);
        if (!q) continue;
        this.shape(q, st);
        if (this.settle(characterId, q, st)) await this.save(characterId, id, st);
      }
      this.touched(characterId);
    });
  }

  left(characterId: number): void {
    this.offers.delete(characterId);
    this.places.delete(characterId);
    // Anything still queued runs first; then the memory goes.
    void this.serial(characterId, async () => {
      if (!this.places.has(characterId)) this.loaded.delete(characterId);
    });
  }

  arrived(characterId: number, place: Place): void {
    this.places.set(characterId, place);
    const l = this.loaded.get(characterId);
    if (l) {
      this.sendPointer(characterId);
      // Back in the world with an escort step going: the escort comes back beside them.
      this.syncEscorts(characterId);
    }
  }

  isLoaded(characterId: number): boolean {
    return this.loaded.has(characterId);
  }

  /** The quests board's top (C5 titles): character and quests done, most first. */
  async top(limit: number): Promise<{ id: number; score: number }[]> {
    const rows = await this.ctx.db.query<{ id: number; score: string }>(
      `SELECT character_id AS id, count(*) AS score FROM character_quests
       WHERE status = 'complete' GROUP BY character_id
       ORDER BY count(*) DESC, character_id LIMIT $1`,
      [Math.max(1, Math.min(1000, Math.floor(limit)))],
    );
    return rows.map((x) => ({ id: x.id, score: Number(x.score) }));
  }

  /** How many quests a character has done (C5 titles). */
  async doneCount(characterId: number): Promise<number> {
    const [row] = await this.ctx.db.query<{ n: string }>(
      `SELECT count(*) AS n FROM character_quests WHERE character_id = $1 AND status = 'complete'`,
      [characterId],
    );
    return Number(row?.n ?? 0);
  }

  async purge(characterId: number): Promise<void> {
    await this.serial(characterId, async () => {
      await this.ctx.db.query('DELETE FROM character_quests WHERE character_id = $1', [
        characterId,
      ]);
      this.loaded.delete(characterId);
    });
  }

  // ---------------------------------------------------------------- state helpers

  state(characterId: number, questId: number): QuestState | undefined {
    return this.loaded.get(characterId)?.quests.get(questId);
  }

  /** Makes `progress` match the quest's steps (content can change under a running quest). */
  private shape(q: QuestRow, st: QuestState): void {
    st.step = Math.min(Math.max(0, st.step), q.steps.length);
    st.progress = q.steps.map((s, i) =>
      s.objectives.map((_, j) => Math.max(0, Math.floor(st.progress[i]?.[j] ?? 0))),
    );
  }

  /** How much of an objective is done now. */
  current(characterId: number, o: ObjectiveRow, count: number | undefined): number {
    if (o.kind === 'collect') {
      const have = o.item === null ? 0 : (this.inventory()?.countLoaded(characterId, o.item) ?? 0);
      return Math.min(o.count, have);
    }
    return Math.min(o.count, count ?? 0);
  }

  private stepDone(characterId: number, q: QuestRow, st: QuestState, i: number): boolean {
    const step = q.steps[i];
    if (!step) return true;
    return step.objectives.every(
      (o, j) => this.current(characterId, o, st.progress[i]?.[j]) >= o.count,
    );
  }

  /** Moves an active quest past every step that is done. Returns whether it moved. */
  private settle(characterId: number, q: QuestRow, st: QuestState): boolean {
    let moved = false;
    while (st.step < q.steps.length && this.stepDone(characterId, q, st, st.step)) {
      st.step++;
      moved = true;
      this.ctx.events.emit(standardEvents.questAdvanced, {
        characterId,
        questId: q.id,
        step: Math.min(st.step + 1, q.steps.length),
      });
    }
    return moved;
  }

  ready(q: QuestRow, st: QuestState | undefined): boolean {
    return st?.status === 'active' && st.step >= q.steps.length;
  }

  private repeatable(q: QuestRow, st: QuestState): boolean {
    if (st.completions === 0) return true;
    const at = st.completedAt ?? 0;
    switch (q.repeat) {
      case 'repeatable':
        return true;
      case 'daily':
        return at < this.ctx.resetClock.lastDaily(new Date(this.clock())).getTime();
      case 'weekly':
        return at < this.ctx.resetClock.lastWeekly(new Date(this.clock())).getTime();
      default:
        return false;
    }
  }

  /** Whether a character meets a quest's prerequisites (not whether it can take it now). */
  meets(characterId: number, q: QuestRow): boolean {
    const p = q.prerequisites;
    const c = this.chars().stats.ifLoaded(characterId);
    if (!c) return false;
    const level = c.block.getLevel();
    if (level < p.min_level) return false;
    if (p.max_level > 0 && level > p.max_level) return false;
    for (const id of p.quests) {
      if ((this.state(characterId, id)?.completions ?? 0) === 0) return false;
    }
    const data = { characterId };
    if (p.jobs.length > 0) {
      const node: ConditionNode = { condition: 'classes.job', params: { jobs: p.jobs } };
      if (!this.ctx.conditions.has('classes.job')) return false;
      if (!this.ctx.conditions.evaluate(node, null, { data })) return false;
    }
    if (p.item) {
      const have = this.inventory()?.countLoaded(characterId, p.item.item) ?? 0;
      if (have < p.item.quantity) return false;
    }
    if (p.switch !== null) {
      const events = this.events();
      if (!events || !events.switchOn(p.switch, characterId)) return false;
    }
    if (p.when !== null) {
      try {
        if (!this.ctx.conditions.evaluate(p.when, null, { data })) return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  /** Whether the character could start the quest right now. */
  startable(characterId: number, q: QuestRow): boolean {
    const l = this.loaded.get(characterId);
    if (!l) return false;
    const st = l.quests.get(q.id);
    if (st?.status === 'active') return false;
    if (st && st.status === 'complete' && !this.repeatable(q, st)) return false;
    return this.meets(characterId, q);
  }

  /** The state of a quest for a character, as the condition and the log tell it. */
  viewState(characterId: number, q: QuestRow): ViewState | 'locked' {
    const st = this.state(characterId, q.id);
    if (st?.status === 'active') return this.ready(q, st) ? 'ready' : 'active';
    if (this.startable(characterId, q)) return 'available';
    if (st?.status === 'failed') return 'failed';
    if (st?.status === 'complete') return 'complete';
    return 'locked';
  }

  /** `quests.state`: whether a quest is in a state for a character (and at a step). */
  inState(
    characterId: number,
    questId: number,
    want: ConditionState,
    step?: { exact?: number; from?: number },
  ): boolean {
    const q = this.quest(questId);
    const st = this.state(characterId, questId);
    if (!q) return false;
    const going = st?.status === 'active';
    const stepNo = going ? Math.min(st.step + 1, Math.max(q.steps.length, 1)) : 0;
    if (step?.exact !== undefined && stepNo !== step.exact) return false;
    if (step?.from !== undefined && stepNo < step.from) return false;
    switch (want) {
      case 'going':
        return going;
      case 'active':
        return going && !this.ready(q, st);
      case 'ready':
        return going && this.ready(q, st);
      case 'complete':
        return (st?.completions ?? 0) > 0 && !going;
      case 'failed':
        return st?.status === 'failed';
      case 'available':
        return this.startable(characterId, q);
      case 'not_started':
        return !st || (st.status === 'complete' && !going && st.completions === 0);
      case 'locked':
        return !going && !this.startable(characterId, q) && st?.status !== 'failed';
    }
  }

  // ---------------------------------------------------------------- saving and telling

  private async save(
    characterId: number,
    questId: number,
    st: QuestState,
    db: Queryable = this.ctx.db,
  ): Promise<void> {
    await db.query(
      `INSERT INTO character_quests
         (character_id, quest_id, status, step, progress, tracked, completions, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (character_id, quest_id) DO UPDATE SET
         status = EXCLUDED.status, step = EXCLUDED.step, progress = EXCLUDED.progress,
         tracked = EXCLUDED.tracked, completions = EXCLUDED.completions,
         completed_at = EXCLUDED.completed_at`,
      [
        characterId,
        questId,
        st.status,
        st.step,
        JSON.stringify(st.progress),
        st.tracked,
        st.completions,
        st.completedAt === null ? null : new Date(st.completedAt),
      ],
    );
  }

  /** What a character's quests look like changed: log, markers, event pages and the arrow. */
  touched(characterId: number, notice?: { kind: NoticeKind; quest: QuestRow }): void {
    if (!this.loaded.has(characterId)) return;
    if (notice) {
      this.sendTo(characterId, noticeMessage, {
        kind: NOTICE_KINDS.indexOf(notice.kind),
        quest: notice.quest.id,
        name: notice.quest.name,
      });
    }
    this.sendLog(characterId);
    this.sendPointer(characterId);
    this.onMarkers(characterId);
    this.events()?.refresh(characterId);
    this.npcs()?.refresh(characterId);
    this.sendOffer(characterId);
    this.syncEscorts(characterId);
  }

  // ---------------------------------------------------------------- escorts (B7.1b)

  /** The escorts a character's quests ask for now: each unfinished escort objective of a current step. */
  escortSpecs(characterId: number): EscortSpec[] {
    const l = this.loaded.get(characterId);
    const out: EscortSpec[] = [];
    for (const [id, st] of l?.quests ?? []) {
      const q = this.quest(id);
      if (!q || st.status !== 'active' || st.step >= q.steps.length) continue;
      q.steps[st.step]!.objectives.forEach((o, j) => {
        if (o.kind !== 'escort' || o.npc === null || o.point === null) return;
        if (this.current(characterId, o, st.progress[st.step]?.[j]) >= o.count) return;
        out.push({
          source: 'quests',
          key: `quests:${id}:${st.step}:${j}`,
          npc: o.npc,
          goal: { map: o.point.map, x: o.point.x, y: o.point.y, radius: o.radius },
        });
      });
    }
    return out;
  }

  /**
   * Makes the escorts in the world match what the character's quests ask for: one starts beside
   * the player when its step begins (and again when they come back to the world), and one that
   * no step asks for any more goes.
   */
  syncEscorts(characterId: number): void {
    const npcs = this.npcs();
    if (!npcs || !this.loaded.has(characterId)) return;
    try {
      npcs.escorts.sync(characterId, 'quests', this.escortSpecs(characterId));
    } catch (err) {
      this.ctx.log.warn('starting an escort failed', { characterId, err: String(err) });
    }
  }

  /** `quests:<quest>:<step>:<objective>` back to its parts, or undefined for any other key. */
  private escortKey(key: string): { quest: number; step: number; objective: number } | undefined {
    const m = /^quests:(\d+):(\d+):(\d+)$/.exec(key);
    return m ? { quest: Number(m[1]), step: Number(m[2]), objective: Number(m[3]) } : undefined;
  }

  /** An escort reached its goal alive: its objective is done. */
  escorted(characterId: number, key: string): Promise<void> {
    const k = this.escortKey(key);
    if (!k || !this.loaded.has(characterId)) return Promise.resolve();
    return this.serial(characterId, async () => {
      const q = this.quest(k.quest);
      const st = this.state(characterId, k.quest);
      if (!q || st?.status !== 'active' || st.step !== k.step) return;
      this.shape(q, st);
      const o = q.steps[st.step]?.objectives[k.objective];
      if (o?.kind !== 'escort') return;
      st.progress[st.step]![k.objective] = o.count;
      const moved = this.settle(characterId, q, st);
      await this.save(characterId, k.quest, st);
      this.touched(characterId, moved ? { kind: 'advanced', quest: q } : undefined);
      if (this.ready(q, st) && q.turn_in === null) await this.finishQuietly(characterId, q);
    });
  }

  /** An escort died or was left behind: the quest fails (it can be taken again). */
  escortFailed(characterId: number, key: string): Promise<void> {
    const k = this.escortKey(key);
    if (!k || !this.loaded.has(characterId)) return Promise.resolve();
    const st = this.state(characterId, k.quest);
    if (st?.status !== 'active' || st.step !== k.step) return Promise.resolve();
    return this.fail(characterId, k.quest).catch((err) =>
      this.ctx.log.warn('failing a quest after its escort failed did not work', {
        characterId,
        quest: k.quest,
        err: String(err),
      }),
    );
  }

  // ---------------------------------------------------------------- starting

  /**
   * Starts a quest for a character. `force` skips the prerequisites and the limit (an event
   * or a GM decides). The starting items are given in the same transaction as the row.
   */
  start(characterId: number, questId: number, options: { force?: boolean } = {}): Promise<void> {
    return this.serial(characterId, async () => {
      const q = this.quest(questId);
      const l = this.loaded.get(characterId);
      if (!q || !l) throw new QuestFailure('unknown');
      const old = l.quests.get(questId);
      if (old?.status === 'active') throw new QuestFailure('already_active');
      if (old?.status === 'complete' && !this.repeatable(q, old)) {
        throw new QuestFailure('already_done');
      }
      if (!options.force && !this.meets(characterId, q)) throw new QuestFailure('locked');
      const going = [...l.quests.values()].filter((s) => s.status === 'active').length;
      if (!options.force && going >= this.settings().maxActive) {
        throw new QuestFailure('too_many', { max: this.settings().maxActive });
      }
      const tracked = [...l.quests.values()].filter((s) => s.tracked).length;
      const st: QuestState = {
        status: 'active',
        step: 0,
        progress: q.steps.map((s) => s.objectives.map(() => 0)),
        tracked: tracked < this.settings().maxTracked,
        completions: old?.completions ?? 0,
        completedAt: old?.completedAt ?? null,
      };
      this.settle(characterId, q, st);
      await this.ctx.db.transaction(async (tx) => {
        await this.save(characterId, questId, st, tx);
        await this.give(tx, characterId, q, q.start_items.map(stackOf));
      });
      l.quests.set(questId, st);
      await this.inventory()?.changed(characterId);
      this.ctx.events.emit(standardEvents.questStarted, { characterId, questId });
      this.touched(characterId, { kind: 'started', quest: q });
      if (this.ready(q, st) && q.turn_in === null) await this.finishQuietly(characterId, q);
    });
  }

  // ---------------------------------------------------------------- progress

  /** Counts what happened toward every active quest whose current step asks for it. */
  private bump(
    characterId: number,
    wants: (o: ObjectiveRow, q: QuestRow) => boolean,
    amount = 1,
    sharedOnly = false,
  ): Promise<void> {
    if (!this.loaded.has(characterId)) return Promise.resolve();
    return this.serial(characterId, async () => {
      const l = this.loaded.get(characterId);
      if (!l) return;
      for (const [id, st] of l.quests) {
        const q = this.quest(id);
        if (!q || st.status !== 'active' || st.step >= q.steps.length) continue;
        if (sharedOnly && !q.party_share) continue;
        this.shape(q, st);
        let changed = false;
        q.steps[st.step]!.objectives.forEach((o, j) => {
          if (o.kind === 'collect' || !wants(o, q)) return;
          const now = st.progress[st.step]![j]!;
          if (now >= o.count) return;
          st.progress[st.step]![j] = Math.min(o.count, now + amount);
          changed = true;
        });
        if (!changed) continue;
        const moved = this.settle(characterId, q, st);
        await this.save(characterId, id, st);
        this.touched(characterId, moved ? { kind: 'advanced', quest: q } : undefined);
        if (this.ready(q, st) && q.turn_in === null) await this.finishQuietly(characterId, q);
      }
    });
  }

  /** Items were gained: collect steps may be done, and the log shows the new counts. */
  itemsChanged(characterId: number): Promise<void> {
    if (!this.loaded.has(characterId)) return Promise.resolve();
    return this.serial(characterId, async () => {
      const l = this.loaded.get(characterId);
      if (!l) return;
      let any = false;
      for (const [id, st] of l.quests) {
        const q = this.quest(id);
        if (!q || st.status !== 'active' || st.step >= q.steps.length) continue;
        if (!q.steps[st.step]!.objectives.some((o) => o.kind === 'collect')) continue;
        any = true;
        this.shape(q, st);
        const moved = this.settle(characterId, q, st);
        if (moved) await this.save(characterId, id, st);
        if (moved && this.ready(q, st) && q.turn_in === null) {
          await this.finishQuietly(characterId, q);
        }
        if (moved) this.touched(characterId, { kind: 'advanced', quest: q });
      }
      // The log's counts follow the bag even when no step moved.
      if (any) {
        this.sendLog(characterId);
        this.onMarkers(characterId);
      }
    });
  }

  talked(characterId: number, npcId: number): Promise<void> {
    return this.bump(characterId, (o) => o.kind === 'talk' && o.npc === npcId);
  }
  used(characterId: number, itemId: number): Promise<void> {
    return this.bump(characterId, (o) => o.kind === 'use' && o.item === itemId);
  }
  /** A shop sale or purchase: counts the items toward a buy or sell objective (any item: null). */
  traded(
    characterId: number,
    kind: 'buy' | 'sell',
    itemId: number,
    quantity: number,
  ): Promise<void> {
    return this.bump(
      characterId,
      (o) => o.kind === kind && (o.item === null || o.item === itemId),
      quantity,
    );
  }
  entered_region(characterId: number, regionId: string): Promise<void> {
    const here = this.places.get(characterId)?.mapId;
    return this.bump(
      characterId,
      (o) => o.kind === 'region' && o.region === regionId && (o.map === null || o.map === here),
    );
  }

  /**
   * A monster died: every character that hurt it counts the kill (a summon's damage is not
   * counted for its owner yet), and for a party quest the party members near the killer do.
   */
  killed(kill: {
    spaceId: string;
    mobId?: number | undefined;
    contributors: readonly { entity: EntityId; damage: number }[];
  }): void {
    const mob = kill.mobId;
    if (mob === undefined) return;
    const world = this.world();
    const credited = new Map<number, EntityId>();
    for (const c of kill.contributors) {
      if (!(c.damage > 0)) continue;
      const space = world.spaceOf(c.entity);
      const who = space?.world.get(c.entity, world.characters);
      if (who === undefined || space?.id !== kill.spaceId) continue;
      credited.set(who, c.entity);
    }
    const wants = (o: ObjectiveRow) => o.kind === 'kill' && o.mob === mob;
    for (const id of credited.keys()) void this.bump(id, wants);
    const shared = new Set<number>();
    const range = this.settings().partyRange;
    for (const [id, entity] of credited) {
      const members = this.chars().groups.of(id, 'party')?.members ?? [];
      const at = world.position(entity);
      for (const m of members) {
        if (m === id || credited.has(m) || shared.has(m)) continue;
        const place = this.places.get(m);
        const there = place && place.spaceId === kill.spaceId ? world.position(place.entity) : null;
        if (!at || !there || Math.hypot(at.x - there.x, at.y - there.y) > range) continue;
        shared.add(m);
      }
    }
    for (const m of shared) void this.bump(m, wants, 1, true);
  }

  /**
   * The event command `quests.advance`: counts toward an `event` objective of the current
   * step (the one whose `key` matches, or any when no key is given).
   */
  advance(characterId: number, questId: number, key = '', amount = 1): Promise<void> {
    return this.serial(characterId, async () => {
      const q = this.quest(questId);
      const st = this.state(characterId, questId);
      if (!q) throw new QuestFailure('unknown');
      if (st?.status !== 'active') throw new QuestFailure('not_active');
      this.shape(q, st);
      let hit = false;
      q.steps[st.step]?.objectives.forEach((o, j) => {
        if (o.kind !== 'event' || (key !== '' && o.key !== key)) return;
        const now = st.progress[st.step]![j]!;
        if (now >= o.count) return;
        st.progress[st.step]![j] = Math.min(o.count, now + amount);
        hit = true;
      });
      if (!hit) throw new QuestFailure('not_event_step');
      const moved = this.settle(characterId, q, st);
      await this.save(characterId, questId, st);
      this.touched(characterId, moved ? { kind: 'advanced', quest: q } : undefined);
      if (this.ready(q, st) && q.turn_in === null) await this.finishQuietly(characterId, q);
    });
  }

  // ---------------------------------------------------------------- handing in

  /**
   * Hands a quest in (`npcDef`: the NPC the player speaks to; unset for an event or a
   * command, which decide for themselves). `force` skips the check that every step is
   * done. The rewards are granted once: the quest is complete in the database before
   * anything is given, and a second request finds it complete.
   */
  complete(
    characterId: number,
    questId: number,
    options: { choice?: number; npcDef?: number; force?: boolean } = {},
  ): Promise<void> {
    return this.serial(characterId, async () => {
      const q = this.quest(questId);
      const st = this.state(characterId, questId);
      if (!q) throw new QuestFailure('unknown');
      if (!st || st.status === 'failed') throw new QuestFailure('not_active');
      if (st.status === 'complete') throw new QuestFailure('already_done');
      if (options.npcDef !== undefined && q.turn_in !== options.npcDef) {
        throw new QuestFailure('not_here');
      }
      this.shape(q, st);
      this.settle(characterId, q, st);
      if (!options.force && !this.ready(q, st)) throw new QuestFailure('not_ready');
      await this.finish(characterId, q, options.choice ?? 0, options.force === true);
    });
  }

  private async finishQuietly(characterId: number, q: QuestRow): Promise<void> {
    try {
      await this.finish(characterId, q, 0);
    } catch (err) {
      // A quest with no NPC to hand in to completes by itself; when it cannot (a full bag
      // with no mail) it waits and is handed in with the command or the log.
      this.ctx.log.warn('a quest could not complete by itself', {
        characterId,
        quest: q.id,
        err: String(err),
      });
    }
  }

  /** The hand-in itself, inside the character's queue. */
  private async finish(
    characterId: number,
    q: QuestRow,
    choice: number,
    force = false,
  ): Promise<void> {
    const st = this.state(characterId, q.id);
    if (st?.status !== 'active') throw new QuestFailure('not_active');
    const picked = q.rewards.choices.length > 0 ? q.rewards.choices[choice - 1] : undefined;
    if (q.rewards.choices.length > 0 && !picked) throw new QuestFailure('choose');
    const inventory = this.inventory();
    // Collect objectives are checked against the bag now, not against what was counted.
    const takes: ItemStack[] = [];
    if (!force) {
      for (const s of q.steps) {
        for (const o of s.objectives) {
          if (o.kind !== 'collect' || o.item === null) continue;
          if ((inventory?.countLoaded(characterId, o.item) ?? 0) < o.count) {
            throw new QuestFailure('missing_items');
          }
          if (o.take) takes.push({ item: o.item, quantity: o.count });
        }
      }
    }
    const done: QuestState = {
      ...st,
      status: 'complete',
      step: q.steps.length,
      progress: st.progress,
      tracked: false,
      completions: st.completions + 1,
      completedAt: this.clock(),
    };
    try {
      await this.ctx.db.transaction(async (tx) => {
        // The guard: only an active row becomes complete, so a second request (here or in
        // another process) finds nothing to update and grants nothing.
        const [row] = await tx.query<{ quest_id: number }>(
          `UPDATE character_quests
           SET status = 'complete', step = $3, tracked = false,
               completions = completions + 1, completed_at = $4
           WHERE character_id = $1 AND quest_id = $2 AND status = 'active'
           RETURNING quest_id`,
          [characterId, q.id, q.steps.length, new Date(done.completedAt!)],
        );
        if (!row) throw new QuestFailure('already_done');
        if (inventory) {
          for (const t of takes) {
            await inventory.remove(characterId, t.item, t.quantity ?? 1, {
              reason: 'quest',
              other: 'gone',
              tx,
            });
          }
          await this.dropQuestItems(characterId, q, tx, takes);
        }
        if (q.rewards.gold > 0) {
          await this.chars().gold.change(characterId, q.rewards.gold, `quest:${q.id}`, tx);
        }
        await this.give(tx, characterId, q, [
          ...q.rewards.items.map(stackOf),
          ...(picked ? [stackOf(picked)] : []),
        ]);
      });
    } catch (err) {
      await inventory?.changed(characterId);
      if (err instanceof InventoryFailure && err.code === 'not_enough') {
        throw new QuestFailure('missing_items');
      }
      throw err;
    }
    this.loaded.get(characterId)!.quests.set(q.id, done);
    await inventory?.changed(characterId);
    // After the commit: what is not in the database transaction. A failure here is logged;
    // the quest stays complete and nothing is given twice.
    const given = { characterId, quest: q.id };
    if (q.rewards.exp > 0) {
      await this.chars()
        .progress.give(characterId, q.rewards.exp)
        .catch((err: unknown) =>
          this.ctx.log.error('quest EXP was not given', { ...given, err: String(err) }),
        );
    }
    if (q.rewards.effects.length > 0) {
      await this.ctx.effects
        .run(q.rewards.effects, {
          source: null,
          target: null,
          data: { characterId, source: `quest:${q.id}` },
        })
        .then((r) => {
          if (r.skipped.length > 0) {
            this.ctx.log.warn('a quest reward effect was skipped', {
              ...given,
              skipped: r.skipped,
            });
          }
        })
        .catch((err: unknown) =>
          this.ctx.log.error('a quest reward effect failed', { ...given, err: String(err) }),
        );
    }
    this.ctx.log.info('quest completed', { ...given, completions: done.completions });
    this.ctx.events.emit(standardEvents.questCompleted, { characterId, questId: q.id });
    this.touched(characterId, { kind: 'completed', quest: q });
  }

  /** Puts items in the bag, or mails them when it has no room (Review D9, inventory's overflow). */
  private async give(
    tx: Transaction,
    characterId: number,
    q: QuestRow,
    stacks: ItemStack[],
  ): Promise<void> {
    if (stacks.length === 0) return;
    const inventory = this.inventory();
    if (!inventory) throw new QuestFailure('bag_full');
    try {
      await inventory.add(characterId, stacks, {
        reason: 'quest',
        other: `quest:${q.id}`,
        tx,
      });
    } catch (err) {
      if (!(err instanceof InventoryFailure) || err.code !== 'bag_full') throw err;
      const taken = await inventory.overflow.offer({
        characterId,
        stacks,
        reason: 'quest',
        tx,
      });
      if (!taken) throw new QuestFailure('bag_full');
    }
  }

  /** Takes every quest item the character still holds (the quest ended). */
  private async dropQuestItems(
    characterId: number,
    q: QuestRow,
    tx?: Transaction,
    taken: readonly ItemStack[] = [],
  ): Promise<void> {
    const inventory = this.inventory();
    if (!inventory) return;
    for (const item of new Set(q.quest_items)) {
      // The bag in memory still counts what the hand-in took a moment ago in the same
      // transaction (a collect step's items): only the rest is removed (owner, 16 November: a
      // quest that collects its own quest item could not be handed in).
      const already = taken
        .filter((t) => t.item === item)
        .reduce((n, t) => n + (t.quantity ?? 1), 0);
      const have = inventory.countLoaded(characterId, item) - already;
      if (have > 0) {
        await inventory.remove(characterId, item, have, {
          reason: 'quest',
          other: 'gone',
          ...(tx ? { tx } : {}),
        });
      }
    }
  }

  // ---------------------------------------------------------------- ending without a hand-in

  /** The player gives a quest up (or an event does, with `force`). */
  abandon(characterId: number, questId: number, force = false): Promise<void> {
    return this.serial(characterId, async () => {
      const q = this.quest(questId);
      const l = this.loaded.get(characterId);
      const st = l?.quests.get(questId);
      if (!q || !l) throw new QuestFailure('unknown');
      if (st?.status !== 'active') throw new QuestFailure('not_active');
      if (!force && !q.abandonable) throw new QuestFailure('cannot_abandon');
      await this.ctx.db
        .transaction(async (tx) => {
          if (st.completions > 0) {
            // A repeatable quest keeps what it was: done, and due again at its reset.
            await tx.query(
              `UPDATE character_quests SET status = 'complete', step = $3, progress = '[]',
               tracked = false WHERE character_id = $1 AND quest_id = $2`,
              [characterId, questId, q.steps.length],
            );
          } else {
            await tx.query(
              'DELETE FROM character_quests WHERE character_id = $1 AND quest_id = $2',
              [characterId, questId],
            );
          }
          await this.dropQuestItems(characterId, q, tx);
        })
        .catch(async (err: unknown) => {
          await this.inventory()?.changed(characterId);
          throw err;
        });
      if (st.completions > 0) {
        l.quests.set(questId, { ...st, status: 'complete', step: q.steps.length, tracked: false });
      } else l.quests.delete(questId);
      await this.inventory()?.changed(characterId);
      this.touched(characterId, { kind: 'abandoned', quest: q });
    });
  }

  /** A quest fails (an event or a rule): it can be taken again. */
  fail(characterId: number, questId: number): Promise<void> {
    return this.serial(characterId, async () => {
      const q = this.quest(questId);
      const l = this.loaded.get(characterId);
      const st = l?.quests.get(questId);
      if (!q || !l) throw new QuestFailure('unknown');
      if (st?.status !== 'active') throw new QuestFailure('not_active');
      const failed: QuestState = { ...st, status: 'failed', step: 0, progress: [], tracked: false };
      await this.ctx.db
        .transaction(async (tx) => {
          await this.save(characterId, questId, failed, tx);
          await this.dropQuestItems(characterId, q, tx);
        })
        .catch(async (err: unknown) => {
          await this.inventory()?.changed(characterId);
          throw err;
        });
      l.quests.set(questId, failed);
      await this.inventory()?.changed(characterId);
      this.ctx.events.emit(standardEvents.questFailed, { characterId, questId });
      this.touched(characterId, { kind: 'failed', quest: q });
    });
  }

  /** GM: forgets a quest for a character, completions and all. */
  reset(characterId: number, questId: number): Promise<void> {
    return this.serial(characterId, async () => {
      await this.ctx.db.query(
        'DELETE FROM character_quests WHERE character_id = $1 AND quest_id = $2',
        [characterId, questId],
      );
      this.loaded.get(characterId)?.quests.delete(questId);
      this.touched(characterId);
    });
  }

  track(characterId: number, questId: number, on: boolean): Promise<void> {
    return this.serial(characterId, async () => {
      const l = this.loaded.get(characterId);
      const st = l?.quests.get(questId);
      if (!l || st?.status !== 'active') throw new QuestFailure('not_active');
      if (on && !st.tracked) {
        const n = [...l.quests.values()].filter((s) => s.tracked).length;
        if (n >= this.settings().maxTracked) {
          // The newest pin pushes the oldest off the tracker.
          const oldest = [...l.quests].find(([, s]) => s.tracked);
          if (oldest) {
            oldest[1].tracked = false;
            await this.save(characterId, oldest[0], oldest[1]);
          }
        }
      }
      st.tracked = on;
      await this.save(characterId, questId, st);
      this.sendLog(characterId);
      this.sendPointer(characterId);
    });
  }

  // ---------------------------------------------------------------- views

  private objectiveTarget(o: ObjectiveRow): number {
    return (
      (o.kind === 'talk' || o.kind === 'escort' ? o.npc : o.kind === 'kill' ? o.mob : o.item) ?? 0
    );
  }

  private rewardView(q: QuestRow) {
    return {
      exp: q.rewards.exp,
      gold: q.rewards.gold,
      items: q.rewards.items.map((i) => ({ item: i.item, quantity: i.quantity })),
      choices: q.rewards.choices.map((i) => ({ item: i.item, quantity: i.quantity })),
    };
  }

  /** One quest as a character sees it. `showSteps`: done quests are sent without theirs. */
  viewOf(characterId: number, q: QuestRow, state: ViewState, showSteps = true): QuestView {
    const st = this.state(characterId, q.id);
    const going = st?.status === 'active';
    const upTo = going ? Math.min(st.step, q.steps.length - 1) : 0;
    const steps = !showSteps
      ? []
      : q.steps
          .map((s, i) => ({ s, i }))
          // The steps ahead stay hidden while the quest is going; an offer shows them all.
          .filter(({ i }) => !going || i <= upTo)
          .map(({ s, i }) => ({
            text: s.text,
            done: going ? i < st.step : false,
            objectives: s.objectives.map((o, j) => ({
              kind: KIND_NAMES.indexOf(o.kind),
              text: o.text,
              target: this.objectiveTarget(o),
              current: going
                ? i < st.step
                  ? o.count
                  : this.current(characterId, o, st.progress[i]?.[j])
                : 0,
              count: o.count,
            })),
          }));
    return {
      id: q.id,
      name: q.name,
      summary: q.summary,
      level: q.level,
      heading: q.heading,
      state: VIEW_STATES.indexOf(state),
      repeats: q.repeat !== 'once',
      abandonable: q.abandonable,
      tracked: st?.tracked === true && going,
      giverNpc: q.giver ?? 0,
      turnInNpc: q.turn_in ?? 0,
      steps,
      rewards: this.rewardView(q),
    };
  }

  private names(quests: readonly QuestRow[]) {
    const snapshot = this.ctx.content.snapshot();
    const npcs = new Set<number>();
    const mobs = new Set<number>();
    const items = new Set<number>();
    for (const q of quests) {
      for (const n of [q.giver, q.turn_in]) if (n !== null) npcs.add(n);
      for (const s of q.steps) {
        for (const o of s.objectives) {
          if (o.npc !== null) npcs.add(o.npc);
          if (o.mob !== null) mobs.add(o.mob);
          if (o.item !== null) items.add(o.item);
        }
      }
      for (const i of [...q.rewards.items, ...q.rewards.choices]) items.add(i.item);
    }
    return {
      npcNames: [...npcs].map((id) => ({ id, name: snapshot.get(npcDefs, id)?.name ?? '' })),
      mobNames: [...mobs].map((id) => ({ id, name: snapshot.get(mobDefs, id)?.name ?? '' })),
      itemNames: [...items].map((id) => ({ id, name: snapshot.get(itemDefs, id)?.name ?? '' })),
    };
  }

  /** The whole log of a character. */
  logOf(characterId: number): QuestLog {
    const l = this.loaded.get(characterId);
    const views: QuestView[] = [];
    const rows: QuestRow[] = [];
    const tracked: number[] = [];
    for (const [id, st] of l?.quests ?? []) {
      const q = this.quest(id);
      if (!q) continue;
      // A repeatable quest due again is offered by its giver; here it shows as done.
      const state: ViewState =
        st.status === 'active' ? (this.ready(q, st) ? 'ready' : 'active') : st.status;
      views.push(this.viewOf(characterId, q, state, st.status === 'active'));
      rows.push(q);
      if (st.status === 'active' && st.tracked) tracked.push(id);
    }
    const order = (v: QuestView) => (v.state === VIEW_STATES.indexOf('ready') ? 0 : 1);
    views.sort((a, b) => order(a) - order(b) || a.id - b.id);
    // What the character could take now, for the log's Available tab (the client keeps the
    // ones whose giver is nearby).
    const available: QuestView[] = [];
    if (l) {
      for (const q of this.ctx.content.snapshot().all(questDefs).values()) {
        if (available.length >= MAX_AVAILABLE) break;
        if (q.giver === null || this.state(characterId, q.id)?.status === 'active') continue;
        if (this.viewState(characterId, q) !== 'available') continue;
        available.push(this.viewOf(characterId, q, 'available'));
        rows.push(q);
      }
      available.sort((a, b) => a.level - b.level || a.id - b.id);
    }
    return { quests: views, available, tracked, ...this.names(rows) };
  }

  sendLog(characterId: number): void {
    if (!this.loaded.has(characterId)) return;
    this.sendTo(characterId, logMessage, this.logOf(characterId));
  }

  // ---------------------------------------------------------------- NPC offers and markers

  /** What an NPC offers one character: new quests, quests going and quests to hand in. */
  offerFor(characterId: number, npcDef: number): QuestView[] {
    const out: QuestView[] = [];
    for (const q of this.questsOfNpc(npcDef)) {
      const state = this.viewState(characterId, q);
      const st = this.state(characterId, q.id);
      if (state === 'available' && q.giver === npcDef) {
        out.push(this.viewOf(characterId, q, 'available'));
      } else if ((state === 'active' || state === 'ready') && st) {
        out.push(this.viewOf(characterId, q, state));
      }
    }
    return out;
  }

  /** The marker over an NPC for a viewer: a quest to hand in, a new one, or one going. */
  markerFor(
    characterId: number,
    npcDef: number,
  ): 'ready' | 'available' | 'in_progress' | undefined {
    let best: 'ready' | 'available' | 'in_progress' | undefined;
    for (const q of this.questsOfNpc(npcDef)) {
      const state = this.viewState(characterId, q);
      if (state === 'ready' && q.turn_in === npcDef) return 'ready';
      if (state === 'available' && q.giver === npcDef) best = 'available';
      else if (state === 'active' && best === undefined) best = 'in_progress';
    }
    return best;
  }

  /** The `quests` role: the player chose the button on an NPC. */
  open(characterId: number, ref: NpcRef): void {
    if (!this.loaded.has(characterId)) return;
    this.offers.set(characterId, { entity: ref.entity, npc: ref.def.id });
    this.sendOffer(characterId, true);
  }

  closeOffer(characterId: number, entity?: number): void {
    const o = this.offers.get(characterId);
    if (!o || (entity !== undefined && o.entity !== entity)) return;
    this.offers.delete(characterId);
  }

  /** Characters with an offer window open (the reach check runs for them). */
  offerIds(): number[] {
    return [...this.offers.keys()];
  }

  offerOf(characterId: number) {
    return this.offers.get(characterId);
  }

  sendOffer(characterId: number, fresh = false): void {
    const o = this.offers.get(characterId);
    if (!o) return;
    const def = this.ctx.content.snapshot().get(npcDefs, o.npc);
    const quests = this.offerFor(characterId, o.npc);
    const rows = quests.flatMap((v) => this.quest(v.id) ?? []);
    const payload: QuestOffer = {
      entity: o.entity,
      npc: o.npc,
      npcName: def?.name ?? '',
      fresh,
      quests,
      ...this.names(rows),
    };
    this.sendTo(characterId, offerMessage, payload);
  }

  /** The NPC the character's offer window is open with, when the NPC is in reach. */
  openWith(characterId: number): { entity: EntityId; npc: number } | undefined {
    const o = this.offers.get(characterId);
    if (!o) return undefined;
    return this.npcs()?.inReach(characterId, o.entity) ? o : undefined;
  }

  // ---------------------------------------------------------------- the arrow (B8.19, slim)

  private placementOf(npc: number, mapId: number | undefined): Target | undefined {
    const snapshot = this.ctx.content.snapshot();
    const list = [...snapshot.all(placements).values()]
      .filter((p) => p.npc === npc)
      .sort((a, b) => Number(b.map === mapId) - Number(a.map === mapId) || a.id - b.id);
    const p = list[0];
    if (!p) return undefined;
    return { map: p.map, x: p.x, y: p.y, label: snapshot.get(npcDefs, npc)?.name ?? '' };
  }

  /** Where the next step of a going quest leads. */
  targetOf(characterId: number, q: QuestRow, st: QuestState): Target | undefined {
    const mapId = this.places.get(characterId)?.mapId;
    if (this.ready(q, st)) {
      return q.turn_in === null ? undefined : this.placementOf(q.turn_in, mapId);
    }
    for (const [j, o] of (q.steps[st.step]?.objectives ?? []).entries()) {
      if (this.current(characterId, o, st.progress[st.step]?.[j]) >= o.count) continue;
      if (o.point) {
        return { map: o.point.map, x: o.point.x, y: o.point.y, label: o.text };
      }
      if (o.kind === 'talk' && o.npc !== null) return this.placementOf(o.npc, mapId);
    }
    return undefined;
  }

  /**
   * The portal on map `from` that starts the shortest way to map `to` through the published
   * portals (fewest maps crossed; open portals before ones with a requirement, then by id).
   * Undefined when no way leads there.
   */
  portalToward(from: number, to: number): PortalRow | undefined {
    const all = [...this.ctx.content.snapshot().all(portals).values()].sort(
      (a, b) => Number(a.requirement !== null) - Number(b.requirement !== null) || a.id - b.id,
    );
    const first = new Map<number, PortalRow>();
    const seen = new Set([from]);
    let frontier = [from];
    while (frontier.length > 0) {
      const next: number[] = [];
      for (const m of frontier) {
        for (const p of all) {
          if (p.map !== m || seen.has(p.target_map)) continue;
          const start = m === from ? p : first.get(m)!;
          if (p.target_map === to) return start;
          seen.add(p.target_map);
          first.set(p.target_map, start);
          next.push(p.target_map);
        }
      }
      frontier = next;
    }
    return undefined;
  }

  /**
   * A target on another map: the portal here that leads toward it (owner, 7 November: the
   * arrow points the way rather than vanishing). The target as it is when it is on this map,
   * when the character's map is unknown, or when no portal leads there.
   */
  private towards(characterId: number, t: Target): Target {
    const here = this.places.get(characterId)?.mapId;
    if (here === undefined || t.map === here) return t;
    const p = this.portalToward(here, t.map);
    return p ? { map: here, x: p.x, y: p.y, label: t.label } : t;
  }

  /** The arrow for a character: its tracked quests first, then the others; or the next giver. */
  pointerOf(characterId: number): Pointer {
    const s = this.settings();
    const look = {
      color: s.pointerColor,
      shape: s.pointerShape,
      size: s.pointerSize,
      opacity: s.pointerOpacity,
      distance: s.pointerDistance,
      pulse: s.pointerPulse,
      outline: s.pointerOutline,
    };
    const none: Pointer = { show: false, quest: 0, map: 0, x: 0, y: 0, label: '', ...look };
    const l = this.loaded.get(characterId);
    if (!s.pointer || !l) return none;
    const going = [...l.quests]
      .filter(([, st]) => st.status === 'active')
      .sort(([ai, a], [bi, b]) => Number(b.tracked) - Number(a.tracked) || ai - bi);
    for (const [id, st] of going) {
      const q = this.quest(id);
      const t = q && this.targetOf(characterId, q, st);
      if (t) return { show: true, quest: id, ...this.towards(characterId, t), ...look };
    }
    const level = this.chars().stats.ifLoaded(characterId)?.block.getLevel() ?? 0;
    if (going.length === 0 && s.pointerBelowLevel > 0 && level < s.pointerBelowLevel) {
      const mapId = this.places.get(characterId)?.mapId;
      const next = [...this.ctx.content.snapshot().all(questDefs).values()]
        .filter((q) => q.giver !== null && this.startable(characterId, q))
        .sort((a, b) => a.level - b.level || a.id - b.id);
      for (const q of next) {
        const t = this.placementOf(q.giver!, mapId);
        if (t) return { show: true, quest: q.id, ...this.towards(characterId, t), ...look };
      }
    }
    return none;
  }

  sendPointer(characterId: number): void {
    const l = this.loaded.get(characterId);
    if (!l) return;
    const p = this.pointerOf(characterId);
    const said = JSON.stringify(p);
    if (said === l.pointer) return;
    l.pointer = said;
    this.sendTo(characterId, pointerMessage, p);
  }

  /** Everyone in the world: a switch of the whole server changed. */
  markersChangedForAll(): void {
    this.dirtyAll = true;
    this.scheduleMarkers();
  }

  /**
   * The character's level, job, bag or a switch changed: new quests may be on offer. A burst
   * (an event script writing many variables) is worked out once, in the next microtask.
   */
  markersChanged(characterId: number): void {
    if (!this.loaded.has(characterId)) return;
    this.dirty.add(characterId);
    this.scheduleMarkers();
  }

  private scheduleMarkers(): void {
    if (this.flushing) return;
    this.flushing = true;
    queueMicrotask(() => {
      this.flushing = false;
      const ids = this.dirtyAll ? [...this.loaded.keys()] : [...this.dirty];
      this.dirty.clear();
      this.dirtyAll = false;
      for (const id of ids) {
        if (!this.loaded.has(id)) continue;
        this.onMarkers(id);
        this.sendPointer(id);
        this.sendOffer(id);
      }
    });
  }

  // ---------------------------------------------------------------- hot reload

  serialize() {
    return { loaded: this.loaded, places: this.places, offers: this.offers };
  }

  takeOver(old: ReturnType<QuestsService['serialize']>): void {
    for (const [k, v] of old.loaded) this.loaded.set(k, v);
    for (const [k, v] of old.places) this.places.set(k, v);
    for (const [k, v] of old.offers) this.offers.set(k, v);
  }
}

import type {
  ConditionNode,
  ContentRow,
  EntityId,
  MessageDef,
  ModuleContext,
  Queryable,
  Transaction,
} from '@mmorpg/sdk';
import { standardEvents } from '@mmorpg/sdk';
import { CharacterFailure, type CharactersApi } from '@mmorpg/module-characters';
import type { WorldApi } from '@mmorpg/module-core-world';
import {
  InventoryFailure,
  refusalKey,
  type InventoryApi,
  type ItemStack,
} from '@mmorpg/module-inventory';
import { grades, ItemFailure, type ItemsApi } from '@mmorpg/module-items';
import type { NpcsApi } from '@mmorpg/module-npcs';
import {
  disassembly,
  nodes,
  placements,
  pointsFor,
  professions,
  recipes,
  type DisassemblyRow,
  type NodeRow,
  type PlacementRow,
  type RecipeRow,
} from './content.js';
import { CraftFailure, type CraftError } from './errors.js';
import {
  BLOCKS,
  doneMessage,
  DONE_KINDS,
  levelsMessage,
  nodesMessage,
  progressMessage,
  refusedMessage,
  windowMessage,
  type CraftGearView,
  type CraftItemView,
  type CraftProfessionView,
  type CraftRecipeView,
  type DoneKind,
} from './messages.js';
import type { CraftingSettings } from './settings.js';

type ProfessionRow = ContentRow<typeof professions>;

/** What a craft, a gather or a disassembly did, for the caller (and the player's notice). */
export interface Done {
  /** True when the request id had applied already: nothing changed this time. */
  repeated: boolean;
  kind: Exclude<DoneKind, 'repeated'>;
  /** The recipe, the node or the gear's item. */
  subject: number;
  /** What came of it: the product, the gathered items, the pieces. */
  results: { item: number; quantity: number }[];
  /** The gold spent (crafting, a disassembly fee). */
  gold: number;
  /** The profession that gained points, and its new level when it went up (else 0). */
  profession: number;
  levelUp: number;
}

/** The crafter a player has open: its NPC (undefined: opened by an event) and profession. */
interface OpenWindow {
  npc: EntityId | undefined;
  /** 0: every crafting profession. */
  profession: number;
}

/** A craft or a gather under way. A timer holds it; stopping wakes it with the reason. */
interface Work {
  kind: 'craft' | 'gather';
  subject: number;
  entity: EntityId;
  timer?: ReturnType<typeof setTimeout>;
  wake?: () => void;
  /** Why it was stopped; 'silent' (a warp, the window closed, the player gone) ends as `cancelled`. */
  stopped?: CraftError | 'silent';
  /** The node being gathered: its space, the placement and the key that holds it. */
  node?: { space: string; placement: PlacementRow; key: string };
}

/** How often open windows and gathers check that the player is still near. */
export const REACH_CHECK_MS = 500;

/** The key of a placement in a map space: a dungeon copy of a map has its own nodes. */
const keyOf = (space: string, placement: number) => `${space}:${placement}`;

/**
 * crafting (design 2.14): a player opens a crafter (an NPC with the `crafting` role, or an
 * event), sees the recipes of its profession with what is missing, and crafts, or takes gear
 * apart; or walks up to a gathering node and gathers it. A craft, a gather and a disassembly
 * are each one database transaction with a request id: the ingredients and gold go and the
 * product comes together, or nothing happens (a full bag, a player who left, ingredients
 * spent meanwhile). Work that takes time takes nothing until its end.
 */
export class CraftingService {
  private readonly sessions = new Map<number, OpenWindow>();
  private readonly work = new Map<number, Work>();
  private readonly tails = new Map<number, Promise<unknown>>();
  /** Nodes known to be empty here, by key, with when they refill (a notice for clients). */
  private readonly empty = new Map<string, { space: string; placement: number; at: number }>();
  /** Nodes a player is working now, by key: one player at a time. */
  private readonly held = new Map<string, number>();
  private random: () => number = Math.random;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => CraftingSettings,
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

  private npcs(): NpcsApi | undefined {
    return this.ctx.modules.api<NpcsApi>('npcs');
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  /** Tests make every roll with their own source (0 to below 1), as loot's `rollWith`. */
  rollWith(random: () => number): void {
    this.random = random;
  }

  // ---------------------------------------------------------------- who and where

  private who(characterId: number): { entity: EntityId; spaceId: string } | undefined {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId !== characterId || !conn.view) continue;
      const space = this.world().spaceOf(conn.view.entity);
      return space && { entity: conn.view.entity, spaceId: space.id };
    }
    return undefined;
  }

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId) conn.send(def, payload);
    }
  }

  /** The characters in a map space now. */
  private playersIn(spaceId: string): number[] {
    const out: number[] = [];
    for (const conn of this.ctx.connections.list()) {
      const id = conn.session.characterId;
      if (id === null || !conn.view) continue;
      if (this.world().spaceOf(conn.view.entity)?.id === spaceId) out.push(id);
    }
    return out;
  }

  /** Runs one player's finishes one after another. */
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

  /** The dead and the stunned do no work (loot and the NPCs refuse them the same way). */
  private checkAlive(entity: EntityId): void {
    const c = this.ctx.conditions;
    if (c.has('combat.dead') && c.evaluate({ condition: 'combat.dead', params: {} }, entity)) {
      throw new CraftFailure('dead');
    }
    const blocked = { condition: 'status-effects.blocked', params: { action: 'items' } };
    if (c.has(blocked.condition) && c.evaluate(blocked, entity)) {
      throw new CraftFailure('blocked');
    }
  }

  private meets(node: ConditionNode | null, characterId: number, entity: EntityId): boolean {
    return !node || this.ctx.conditions.evaluate(node, entity, { data: { characterId } });
  }

  // ---------------------------------------------------------------- professions

  /** A character's level in a profession (1 when it never gained a point). */
  async levelOf(characterId: number, profession: number, db: Queryable = this.ctx.db) {
    const rows = await db.query<{ level: number }>(
      'SELECT level FROM crafting_progress WHERE character_id = $1 AND profession_id = $2',
      [characterId, profession],
    );
    return rows[0]?.level ?? 1;
  }

  /** Sets a level (a GM tool): the points toward the next start again. */
  async setLevel(characterId: number, profession: number, level: number): Promise<void> {
    const row = this.ctx.content.snapshot().get(professions, profession);
    if (!row) throw new Error(`profession ${profession} does not exist`);
    const to = Math.max(1, Math.min(row.max_level, Math.floor(level)));
    await this.ctx.db.query(
      `INSERT INTO crafting_progress (character_id, profession_id, level, xp) VALUES ($1, $2, $3, 0)
       ON CONFLICT (character_id, profession_id) DO UPDATE SET level = $3, xp = 0`,
      [characterId, profession, to],
    );
    await this.send(characterId);
    await this.sendLevels(characterId);
  }

  /**
   * Adds points to a profession in the caller's transaction and returns the new level when
   * it went up, else 0. The row is locked, so two gains at once both count.
   */
  private async gain(
    tx: Queryable,
    characterId: number,
    profession: ProfessionRow,
    xp: number,
  ): Promise<number> {
    if (xp <= 0) return 0;
    await tx.query(
      `INSERT INTO crafting_progress (character_id, profession_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [characterId, profession.id],
    );
    const [row] = await tx.query<{ level: number; xp: number }>(
      `SELECT level, xp FROM crafting_progress WHERE character_id = $1 AND profession_id = $2
       FOR UPDATE`,
      [characterId, profession.id],
    );
    const from = row!.level;
    let level = from;
    let have = row!.xp + xp;
    while (level < profession.max_level && have >= pointsFor(profession, level)) {
      have -= pointsFor(profession, level);
      level++;
    }
    if (level >= profession.max_level) have = 0;
    await tx.query(
      'UPDATE crafting_progress SET level = $3, xp = $4 WHERE character_id = $1 AND profession_id = $2',
      [characterId, profession.id, level, have],
    );
    return level > from ? level : 0;
  }

  private async progressOf(
    characterId: number,
  ): Promise<Map<number, { level: number; xp: number }>> {
    const rows = await this.ctx.db.query<{ profession_id: number; level: number; xp: number }>(
      'SELECT profession_id, level, xp FROM crafting_progress WHERE character_id = $1',
      [characterId],
    );
    return new Map(rows.map((r) => [r.profession_id, r]));
  }

  // ---------------------------------------------------------------- opening and closing

  /**
   * Opens crafting for a player in the world, at the NPC `npc` (walking away closes the
   * window and stops a craft) or from an event (no NPC). `profession` 0 shows every crafting
   * profession's recipes.
   */
  /** The professions board's top (C5 titles): character and the sum of its profession levels. */
  async top(limit: number): Promise<{ id: number; score: number }[]> {
    const rows = await this.ctx.db.query<{ id: number; score: string }>(
      `SELECT character_id AS id, sum(level) AS score FROM crafting_progress
       GROUP BY character_id ORDER BY sum(level) DESC, character_id LIMIT $1`,
      [Math.max(1, Math.min(1000, Math.floor(limit)))],
    );
    return rows.map((x) => ({ id: x.id, score: Number(x.score) }));
  }

  async open(characterId: number, profession = 0, npc?: EntityId): Promise<void> {
    if (!this.who(characterId)) throw new CraftFailure('not_in_world');
    if (profession !== 0 && !this.ctx.content.snapshot().get(professions, profession)) {
      throw new CraftFailure('no_recipe');
    }
    this.sessions.set(characterId, { npc, profession });
    await this.send(characterId);
  }

  /** Whether a player is crafting or gathering now. */
  isWorking(characterId: number): boolean {
    return this.work.has(characterId);
  }

  /** Whether a player has the window open. */
  isOpen(characterId: number): boolean {
    return this.sessions.has(characterId);
  }

  /** Closes a player's window and stops a craft in progress; the client is told. */
  close(characterId: number, notify = true): void {
    this.stop(characterId, 'silent', 'craft');
    if (!this.sessions.delete(characterId) || !notify) return;
    this.sendTo(characterId, windowMessage, {
      open: false,
      profession: 0,
      gold: 0,
      disassemble: false,
      professions: [],
      recipes: [],
      defs: [],
      gear: [],
    });
  }

  /**
   * A player left the world or the map: the window goes and so does work under way. A player
   * still connected (a map change) is told both; one who left the world reaches no one.
   */
  left(characterId: number): void {
    this.close(characterId);
    this.stop(characterId, 'silent');
  }

  /**
   * Players who walked away from their crafter lose the window and the craft; gatherers who
   * drifted from their node, or left its map, stop gathering.
   */
  checkReach(): void {
    const npcs = this.npcs();
    for (const [characterId, open] of [...this.sessions]) {
      if (open.npc !== undefined && npcs && !npcs.inReach(characterId, open.npc)) {
        this.stop(characterId, 'too_far', 'craft');
        this.close(characterId);
      }
    }
    for (const [characterId, w] of [...this.work]) {
      if (w.kind !== 'gather' || !w.node) continue;
      const here = this.who(characterId);
      if (here && this.deadOrBlocked(here.entity)) {
        this.stop(characterId, 'dead');
        continue;
      }
      const at = here && this.world().position(here.entity);
      const range = w.node.placement.radius + this.settings().reachSlack;
      if (
        !here ||
        here.spaceId !== w.node.space ||
        !at ||
        Math.hypot(at.x - w.node.placement.x, at.y - w.node.placement.y) > range
      ) {
        this.stop(characterId, here ? 'too_far' : 'silent');
      }
    }
  }

  private deadOrBlocked(entity: EntityId): boolean {
    try {
      this.checkAlive(entity);
      return false;
    } catch {
      return true;
    }
  }

  /** A player took damage: a gather in progress is lost (behind the setting). */
  damaged(entity: EntityId): void {
    if (!this.settings().interruptOnDamage) return;
    for (const [characterId, w] of this.work) {
      if (w.kind === 'gather' && w.entity === entity) this.stop(characterId, 'interrupted');
    }
  }

  /** The open window, after checking everything that can have changed since. */
  private session(characterId: number): { open: OpenWindow; entity: EntityId } {
    const open = this.sessions.get(characterId);
    if (!open) throw new CraftFailure('not_open');
    const w = this.who(characterId);
    if (!w) {
      this.close(characterId, false);
      throw new CraftFailure('not_in_world');
    }
    this.checkAlive(w.entity);
    const npcs = this.npcs();
    if (open.npc !== undefined && npcs && !npcs.inReach(characterId, open.npc)) {
      this.close(characterId);
      throw new CraftFailure('too_far');
    }
    return { open, entity: w.entity };
  }

  // ---------------------------------------------------------------- work in progress

  /** Starts a piece of work at once (so a second request is refused), before any check. */
  private begin(characterId: number, work: Work): Work {
    if (this.work.has(characterId)) throw new CraftFailure('busy');
    if (work.node) {
      if (this.held.has(work.node.key)) throw new CraftFailure('node_busy');
      this.held.set(work.node.key, characterId);
    }
    this.work.set(characterId, work);
    return work;
  }

  /**
   * Ends work: the timer, the node's hold and the client's bar. The bar's end is sent however
   * the work stopped (a warp or the window's close too), or the client would keep waiting on
   * it; a player who left reaches no one.
   */
  private end(characterId: number, work: Work): void {
    clearTimeout(work.timer);
    if (this.work.get(characterId) === work) this.work.delete(characterId);
    if (work.node && this.held.get(work.node.key) === characterId) this.held.delete(work.node.key);
    this.sendTo(characterId, progressMessage, {
      active: false,
      kind: work.kind === 'gather' ? 1 : 0,
      subject: work.subject,
      durationMs: 0,
    });
  }

  /** Stops a player's work: whoever waits on it gets `why`. `only` limits it to one kind. */
  private stop(characterId: number, why: CraftError | 'silent', only?: Work['kind']): void {
    const w = this.work.get(characterId);
    if (!w || (only && w.kind !== only)) return;
    w.stopped ??= why;
    clearTimeout(w.timer);
    w.wake?.();
  }

  /** Stops what the player is doing (the client's Stop button). */
  cancel(characterId: number): void {
    this.stop(characterId, 'cancelled');
  }

  /** Waits out `ms` for work; ends early when it is stopped. */
  private async wait(characterId: number, w: Work, ms: number): Promise<void> {
    if (w.stopped) throw this.stopped(w);
    this.sendTo(characterId, progressMessage, {
      active: true,
      kind: w.kind === 'gather' ? 1 : 0,
      subject: w.subject,
      durationMs: ms,
    });
    if (ms > 0) {
      await new Promise<void>((resolve) => {
        w.wake = resolve;
        w.timer = setTimeout(resolve, ms);
      });
    }
    if (w.stopped) throw this.stopped(w);
  }

  private stopped(w: Work): CraftFailure {
    return new CraftFailure(w.stopped === 'silent' || !w.stopped ? 'cancelled' : w.stopped);
  }

  // ---------------------------------------------------------------- the window

  /** The recipes a window shows: its profession's, or every crafting profession's. */
  private recipesOf(open: OpenWindow): RecipeRow[] {
    const snapshot = this.ctx.content.snapshot();
    return [...snapshot.all(recipes).values()]
      .filter((r) => {
        const p = snapshot.get(professions, r.profession);
        if (!p || p.kind !== 'crafting') return false;
        return (
          (open.profession === 0 || open.profession === r.profession) &&
          this.items().item(r.product)
        );
      })
      .sort((a, b) => a.sort - b.sort || a.id - b.id);
  }

  /** The window to a player's client: recipes with what is held, levels and gold. */
  async send(characterId: number): Promise<void> {
    const open = this.sessions.get(characterId);
    const w = this.who(characterId);
    if (!open || !w) return;
    const snapshot = this.ctx.content.snapshot();
    if (open.profession !== 0 && !snapshot.get(professions, open.profession)) {
      this.close(characterId);
      return;
    }
    const progress = await this.progressOf(characterId);
    const gold = await this.chars().gold.balance(characterId);
    const counts = new Map<number, number>();
    const held = async (item: number) => {
      if (!counts.has(item)) counts.set(item, await this.inv().count(characterId, item));
      return counts.get(item)!;
    };
    const views: CraftRecipeView[] = [];
    for (const r of this.recipesOf(open)) {
      const level = progress.get(r.profession)?.level ?? 1;
      const ok = this.meets(r.conditions, characterId, w.entity);
      const ingredients = [];
      for (const i of r.ingredients) {
        ingredients.push({ item: i.item, need: i.quantity, have: await held(i.item) });
      }
      views.push({
        id: r.id,
        name: r.name,
        profession: r.profession,
        level: r.level,
        product: r.product,
        quantity: r.quantity,
        grade: r.grade,
        ingredients,
        gold: r.gold,
        craftMs: r.craft_ms,
        success: r.success_percent,
        block: BLOCKS.indexOf(level < r.level ? 'level' : ok ? 'none' : 'locked'),
        lockedText: ok ? '' : r.locked_text,
      });
    }
    const profs = this.professionViews(progress, open.profession);
    const ids = new Set<number>();
    for (const v of views) {
      ids.add(v.product);
      for (const i of v.ingredients) ids.add(i.item);
    }
    const gear = snapshot.all(disassembly).size > 0 ? await this.gearViews(characterId) : [];
    for (const g of gear) for (const r of g.results) ids.add(r.item);
    this.sendTo(characterId, windowMessage, {
      open: true,
      profession: open.profession,
      gold,
      disassemble: snapshot.all(disassembly).size > 0,
      professions: profs,
      recipes: views,
      defs: await this.itemViews(characterId, ids),
      gear,
    });
  }

  /** The professions with a character's level and points in each; `only` limits crafting ones. */
  private professionViews(
    progress: Map<number, { level: number; xp: number }>,
    only = 0,
  ): CraftProfessionView[] {
    const out: CraftProfessionView[] = [];
    for (const p of [...this.ctx.content.snapshot().all(professions).values()].sort(
      (a, b) => a.id - b.id,
    )) {
      if (only !== 0 && p.kind === 'crafting' && p.id !== only) continue;
      const have = progress.get(p.id) ?? { level: 1, xp: 0 };
      out.push({
        id: p.id,
        name: p.name,
        icon: p.icon,
        kind: p.kind === 'gathering' ? 1 : 0,
        level: have.level,
        maxLevel: p.max_level,
        xp: have.xp,
        next: have.level >= p.max_level ? 0 : pointsFor(p, have.level),
      });
    }
    return out;
  }

  /** Every profession's level and points to a player's HUD (not only inside a window). */
  async sendLevels(characterId: number): Promise<void> {
    if (!this.who(characterId)) return;
    const progress = await this.progressOf(characterId);
    this.sendTo(characterId, levelsMessage, { professions: this.professionViews(progress) });
  }

  /** The gear in the bag with what taking it apart would cost and give. */
  private async gearViews(characterId: number): Promise<CraftGearView[]> {
    const rank = new Map<string, number>();
    for (const g of this.ctx.content.snapshot().all(grades).values()) rank.set(g.key, g.rank);
    const out: CraftGearView[] = [];
    for (const i of await this.inv().contents(characterId)) {
      if (i.place !== 'bag' || this.items().item(i.itemId)?.kind !== 'equipment') continue;
      const table = this.tableFor(i.itemId, i.grade);
      out.push({
        tab: i.tab,
        slot: i.slot,
        item: i.itemId,
        grade: i.grade,
        upgrades: i.upgrades,
        hasTable: table !== undefined,
        gold: table?.gold ?? 0,
        risky: i.upgrades > 0 || (rank.get(i.grade) ?? 0) >= this.settings().confirmFromRank,
        results: (table?.results ?? []).map((r) => ({
          item: r.item,
          min: r.min,
          max: r.max,
          chance: r.chance,
        })),
      });
    }
    return out.sort((a, b) => a.tab.localeCompare(b.tab) || a.slot - b.slot);
  }

  private async itemViews(characterId: number, ids: Iterable<number>): Promise<CraftItemView[]> {
    const body = (await this.chars().service.appearance(characterId)).body ?? '';
    const out: CraftItemView[] = [];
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
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- requests

  /**
   * A player's request: the window follows it, and a refusal goes back with its string key.
   * Anything else is logged, not told.
   */
  async request(characterId: number, request: string, run: () => Promise<Done>): Promise<void> {
    let answer: () => void;
    try {
      const done = await run();
      answer = () =>
        this.sendTo(characterId, doneMessage, {
          request,
          kind: DONE_KINDS.indexOf(done.repeated ? 'repeated' : done.kind),
          subject: done.subject,
          results: done.results,
          gold: done.gold,
          profession: done.profession,
          levelUp: done.levelUp,
        });
    } catch (err) {
      if (err instanceof CraftFailure) {
        answer = () =>
          this.sendTo(characterId, refusedMessage, {
            request,
            messageKey: err.key ?? `crafting.error.${err.code}`,
            params: Object.entries(err.params).map(([key, value]) => ({
              key,
              value: String(value),
            })),
          });
      } else {
        this.ctx.log.error('a crafting request failed', { characterId, err: String(err) });
        answer = () => {};
      }
    }
    // The window first, so the answer finds the new counts and gold.
    await this.send(characterId).catch((err: unknown) =>
      this.ctx.log.error('the crafting window was not sent', { characterId, err: String(err) }),
    );
    answer();
  }

  /** Turns the other modules' refusals into crafting's. */
  private explain(err: unknown, gold = 0): unknown {
    if (err instanceof CraftFailure) return err;
    if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
      return new CraftFailure('not_enough_gold', { amount: gold });
    }
    if (err instanceof InventoryFailure && err.code === 'not_enough') {
      return new CraftFailure('missing');
    }
    if (err instanceof InventoryFailure || err instanceof ItemFailure) {
      return new CraftFailure('refused', err.params, refusalKey(err));
    }
    return err;
  }

  /** Records a request id; false when it applied already. */
  private async fresh(tx: Queryable, characterId: number, request: string): Promise<boolean> {
    const rows = await tx.query(
      `INSERT INTO crafting_requests (character_id, request) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING 1`,
      [characterId, request],
    );
    return rows.length > 0;
  }

  private async applied(characterId: number, request: string): Promise<boolean> {
    const rows = await this.ctx.db.query(
      'SELECT 1 FROM crafting_requests WHERE character_id = $1 AND request = $2',
      [characterId, request],
    );
    return rows.length > 0;
  }

  private repeated(kind: Done['kind'], subject: number): Done {
    return { repeated: true, kind, subject, results: [], gold: 0, profession: 0, levelUp: 0 };
  }

  // ---------------------------------------------------------------- crafting

  /**
   * Crafts a recipe of the open window. Everything is checked first (so a refusal is quick),
   * then the craft waits out its time, then one transaction takes the ingredients and gold and
   * gives the product (or, on a failed roll, takes the lost share). Refused: a window not
   * open, too far, the profession level or a condition, ingredients or gold missing, a full
   * bag, other work under way. Leaving, walking away, closing or stopping before the end
   * changes nothing. A request id that applied already changes nothing.
   */
  async craft(characterId: number, request: string, recipeId: number): Promise<Done> {
    const { open, entity } = this.session(characterId);
    const recipe = this.recipesOf(open).find((r) => r.id === recipeId);
    if (!recipe) throw new CraftFailure('no_recipe');
    const w = this.begin(characterId, { kind: 'craft', subject: recipe.id, entity });
    try {
      await this.checkCraft(characterId, entity, recipe);
      if (await this.applied(characterId, request)) return this.repeated('crafted', recipe.id);
      await this.wait(characterId, w, recipe.craft_ms);
      this.session(characterId);
      return await this.serial(characterId, () => this.finishCraft(characterId, request, recipe));
    } finally {
      this.end(characterId, w);
    }
  }

  /** The checks a player can read before and after the wait. */
  private async checkCraft(characterId: number, entity: EntityId, recipe: RecipeRow) {
    const level = await this.levelOf(characterId, recipe.profession);
    if (level < recipe.level) throw new CraftFailure('level_too_low', { level: recipe.level });
    if (!this.meets(recipe.conditions, characterId, entity)) {
      throw new CraftFailure('locked', {}, recipe.locked_text || undefined);
    }
    const gold = await this.chars().gold.balance(characterId);
    if (gold < recipe.gold) throw new CraftFailure('not_enough_gold', { amount: recipe.gold });
    for (const i of recipe.ingredients) {
      if ((await this.inv().count(characterId, i.item)) < i.quantity) {
        throw new CraftFailure('missing');
      }
    }
  }

  /**
   * Takes ingredients out of the bag. Gear goes the cheapest copy first (lowest grade, then
   * fewest upgrades, then weakest rolled stats), so an upgrade recipe never eats the good
   * sword while a plain one is held.
   */
  private async take(
    tx: Transaction,
    characterId: number,
    item: number,
    quantity: number,
    other: string,
  ): Promise<void> {
    const options = { tx, reason: 'craft', other };
    if (this.items().item(item)?.kind !== 'equipment') {
      await this.inv().remove(characterId, item, quantity, options);
      return;
    }
    const rank = new Map<string, number>();
    for (const g of this.ctx.content.snapshot().all(grades).values()) rank.set(g.key, g.rank);
    const worth = (i: Awaited<ReturnType<InventoryApi['contents']>>[number]) =>
      [
        rank.get(i.grade) ?? 0,
        i.upgrades,
        i.stats.reduce((n, st) => n + st.value, 0),
        i.slot,
      ] as const;
    const copies = (await this.inv().contents(characterId))
      .filter((i) => i.place === 'bag' && i.itemId === item)
      .sort((a, b) => {
        const x = worth(a);
        const y = worth(b);
        return (
          x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a.tab.localeCompare(b.tab) || x[3] - y[3]
        );
      });
    let left = quantity;
    for (const copy of copies) {
      if (left === 0) break;
      const n = Math.min(left, copy.quantity);
      await this.inv().removeInstance(characterId, copy.id, n, options);
      left -= n;
    }
    if (left > 0) throw new CraftFailure('missing');
  }

  /** Tells quests and hints what a craft, a gather or a disassembly gave (item.obtained). */
  private announce(
    characterId: number,
    results: { item: number; quantity: number }[],
    reason: string,
  ): void {
    for (const r of results) {
      this.ctx.events.emit(standardEvents.itemObtained, {
        characterId,
        itemId: r.item,
        quantity: r.quantity,
        reason,
      });
    }
  }

  private async finishCraft(
    characterId: number,
    request: string,
    recipe: RecipeRow,
  ): Promise<Done> {
    const entity = this.who(characterId)?.entity;
    if (entity === undefined) throw new CraftFailure('not_in_world');
    const profession = this.ctx.content.snapshot().get(professions, recipe.profession);
    if (!profession) throw new CraftFailure('no_recipe');
    await this.checkCraft(characterId, entity, recipe);
    const worked = this.random() * 100 < recipe.success_percent;
    const from = `craft:${recipe.id}`;
    const done: Done = {
      repeated: false,
      kind: worked ? 'crafted' : 'failed',
      subject: recipe.id,
      results: worked ? [{ item: recipe.product, quantity: recipe.quantity }] : [],
      gold: recipe.gold,
      profession: recipe.profession,
      levelUp: 0,
    };
    let touched = false;
    try {
      const fresh = await this.ctx.db.transaction(async (tx) => {
        if (!(await this.fresh(tx, characterId, request))) return false;
        touched = true;
        for (const i of recipe.ingredients) {
          // A failed craft costs a share of each ingredient, at least one while any share is due.
          const lost = worked ? i.quantity : Math.ceil((i.quantity * recipe.loss_percent) / 100);
          if (lost <= 0) continue;
          await this.take(tx as Transaction, characterId, i.item, lost, from);
        }
        if (worked) {
          await this.inv().add(
            characterId,
            [
              {
                item: recipe.product,
                quantity: recipe.quantity,
                ...(recipe.grade ? { grade: recipe.grade } : {}),
              },
            ],
            { tx: tx as Transaction, reason: 'craft', other: from },
          );
        }
        if (recipe.gold > 0) {
          await this.chars().gold.change(characterId, -recipe.gold, 'craft', tx);
        }
        if (worked) done.levelUp = await this.gain(tx, characterId, profession, recipe.xp);
        return true;
      });
      if (!fresh) return this.repeated('crafted', recipe.id);
    } catch (err) {
      throw this.explain(err, recipe.gold);
    } finally {
      if (touched) await this.inv().changed(characterId);
    }
    this.announce(characterId, done.results, 'craft');
    if (done.profession) void this.sendLevels(characterId).catch(() => {});
    return done;
  }

  // ---------------------------------------------------------------- gathering

  /** The node placements on a map space, with their kinds, from the space's own content. */
  nodesOf(spaceId: string): { placement: PlacementRow; node: NodeRow }[] {
    const inst = this.world().instance(spaceId);
    if (!inst) return [];
    const out: { placement: PlacementRow; node: NodeRow }[] = [];
    for (const p of inst.snapshot.all(placements).values()) {
      if (p.map !== inst.mapId) continue;
      const node = inst.snapshot.get(nodes, p.node);
      if (node) out.push({ placement: p, node });
    }
    return out.sort((a, b) => a.placement.id - b.placement.id);
  }

  /** The nodes of a player's map to its client, each with whether it can be gathered now. */
  sendNodes(characterId: number, spaceId?: string): void {
    const space = spaceId ?? this.who(characterId)?.spaceId;
    if (space === undefined) return;
    const now = Date.now();
    const list = this.nodesOf(space).map(({ placement, node }) => {
      const gone = this.empty.get(keyOf(space, placement.id));
      return {
        id: placement.id,
        node: node.id,
        name: node.name,
        x: placement.x,
        y: placement.y,
        radius: placement.radius,
        item: node.item,
        icon: this.items().item(node.item)?.icon ?? '',
        profession: node.profession,
        level: node.level,
        ready: !gone || gone.at <= now,
      };
    });
    this.sendTo(characterId, nodesMessage, { nodes: list });
  }

  /** Tells everyone on a map space where its nodes stand now. */
  private broadcastNodes(spaceId: string): void {
    for (const id of this.playersIn(spaceId)) this.sendNodes(id, spaceId);
  }

  /** Nodes that refilled: their players hear it. */
  checkRespawns(): void {
    const now = Date.now();
    const spaces = new Set<string>();
    for (const [key, e] of [...this.empty]) {
      if (e.at > now) continue;
      this.empty.delete(key);
      spaces.add(e.space);
    }
    for (const space of spaces) this.broadcastNodes(space);
  }

  /** Remembers the nodes that are empty at start (they were gathered before a restart). */
  async loadEmpty(): Promise<void> {
    const rows = await this.ctx.db.query<{ space: string; placement_id: number; respawn_at: Date }>(
      'SELECT space, placement_id, respawn_at FROM crafting_node_state WHERE respawn_at > now()',
    );
    for (const r of rows) {
      this.empty.set(keyOf(r.space, r.placement_id), {
        space: r.space,
        placement: r.placement_id,
        at: r.respawn_at.getTime(),
      });
    }
  }

  /**
   * Gathers the node placement the player stands within the radius of. The node must be
   * ready, nobody else working it, and the player's profession level and conditions enough.
   * After the gather time one transaction empties the node (for its respawn time), gives the
   * items and the profession points: a full bag refuses and the node stays full. Walking
   * away, leaving or stopping before the end changes nothing.
   */
  async gather(characterId: number, request: string, placementId: number): Promise<Done> {
    const here = this.who(characterId);
    if (!here) throw new CraftFailure('not_in_world');
    const inst = this.world().instance(here.spaceId);
    if (!inst) throw new CraftFailure('no_node');
    const placement = inst.snapshot.get(placements, placementId);
    const node = placement && inst.snapshot.get(nodes, placement.node);
    if (!placement || !node || placement.map !== inst.mapId) throw new CraftFailure('no_node');
    const w = this.begin(characterId, {
      kind: 'gather',
      subject: node.id,
      entity: here.entity,
      node: { space: here.spaceId, placement, key: keyOf(here.spaceId, placement.id) },
    });
    try {
      const profession = inst.snapshot.get(professions, node.profession);
      if (!profession || profession.kind !== 'gathering') {
        throw new CraftFailure('wrong_profession');
      }
      this.checkGather(characterId, here.entity, placement, node);
      const level = await this.levelOf(characterId, profession.id);
      if (level < node.level) throw new CraftFailure('level_too_low', { level: node.level });
      if (await this.applied(characterId, request)) return this.repeated('gathered', node.id);
      if (await this.isEmpty(here.spaceId, placement.id)) throw new CraftFailure('empty_node');
      // A full bag is refused now, not after the wait: it cannot hold the node for others.
      await this.checkRoom(characterId, [{ item: node.item, quantity: node.min_amount }]);
      await this.wait(characterId, w, node.gather_ms);
      this.checkGather(characterId, here.entity, placement, node, true);
      return await this.serial(characterId, () =>
        this.finishGather(characterId, request, here.spaceId, placement, node, profession),
      );
    } finally {
      this.end(characterId, w);
    }
  }

  /** Whether the bag has room for the stacks, tried in a transaction that is rolled back. */
  private async checkRoom(characterId: number, stacks: ItemStack[]): Promise<void> {
    const undo = new Error('room');
    try {
      await this.ctx.db.transaction(async (tx) => {
        await this.inv().add(characterId, stacks, {
          tx: tx as Transaction,
          reason: 'gather',
          other: 'room',
        });
        throw undo;
      });
    } catch (err) {
      if (err !== undo) throw this.explain(err);
    } finally {
      await this.inv().changed(characterId);
    }
  }

  /** In range of the node, and the node's own condition holds. */
  private checkGather(
    characterId: number,
    entity: EntityId,
    placement: PlacementRow,
    node: NodeRow,
    slack = false,
  ): void {
    this.checkAlive(entity);
    const at = this.world().position(entity);
    const range = placement.radius + (slack ? this.settings().reachSlack : 0);
    if (!at || Math.hypot(at.x - placement.x, at.y - placement.y) > range) {
      throw new CraftFailure('too_far');
    }
    if (!this.meets(node.conditions, characterId, entity)) {
      throw new CraftFailure('locked', {}, node.locked_text || undefined);
    }
  }

  private async isEmpty(space: string, placement: number): Promise<boolean> {
    const rows = await this.ctx.db.query(
      'SELECT 1 FROM crafting_node_state WHERE space = $1 AND placement_id = $2 AND respawn_at > now()',
      [space, placement],
    );
    return rows.length > 0;
  }

  private async finishGather(
    characterId: number,
    request: string,
    space: string,
    placement: PlacementRow,
    node: NodeRow,
    profession: ProfessionRow,
  ): Promise<Done> {
    const amount =
      node.min_amount + Math.floor(this.random() * (node.max_amount - node.min_amount + 1));
    const done: Done = {
      repeated: false,
      kind: 'gathered',
      subject: node.id,
      results: [{ item: node.item, quantity: amount }],
      gold: 0,
      profession: profession.id,
      levelUp: 0,
    };
    let touched = false;
    let respawn: Date | undefined;
    try {
      const fresh = await this.ctx.db.transaction(async (tx) => {
        if (!(await this.fresh(tx, characterId, request))) return false;
        // Claim the node: only an empty or expired one can be claimed, so two players (or
        // two servers) cannot both take it.
        const claimed = await tx.query<{ respawn_at: Date }>(
          `INSERT INTO crafting_node_state (space, placement_id, respawn_at)
           VALUES ($1, $2, now() + make_interval(secs => $3))
           ON CONFLICT (space, placement_id) DO UPDATE SET respawn_at = EXCLUDED.respawn_at
             WHERE crafting_node_state.respawn_at <= now()
           RETURNING respawn_at`,
          [space, placement.id, node.respawn_seconds],
        );
        if (claimed.length === 0) throw new CraftFailure('empty_node');
        respawn = claimed[0]!.respawn_at;
        touched = true;
        await this.inv().add(characterId, [{ item: node.item, quantity: amount }], {
          tx: tx as Transaction,
          reason: 'gather',
          other: `node:${node.id}`,
        });
        done.levelUp = await this.gain(tx, characterId, profession, node.xp);
        return true;
      });
      if (!fresh) return this.repeated('gathered', node.id);
    } catch (err) {
      throw this.explain(err);
    } finally {
      if (touched) await this.inv().changed(characterId);
    }
    this.announce(characterId, done.results, 'gather');
    void this.sendLevels(characterId).catch(() => {});
    if (respawn) {
      this.empty.set(keyOf(space, placement.id), {
        space,
        placement: placement.id,
        at: respawn.getTime(),
      });
      this.broadcastNodes(space);
    }
    return done;
  }

  // ---------------------------------------------------------------- disassembly

  /** The table for a piece of gear: one for its item, else the best for its grade and level. */
  tableFor(itemId: number, grade: string): DisassemblyRow | undefined {
    const def = this.items().item(itemId);
    if (!def) return undefined;
    const level = def.level;
    let best: DisassemblyRow | undefined;
    let bestRank = -1;
    for (const t of this.ctx.content.snapshot().all(disassembly).values()) {
      let rank: number;
      if (t.item === itemId) rank = 2;
      else if (t.item !== 0) continue;
      else if (t.grade && t.grade !== grade) continue;
      else if (level < t.min_level || level > t.max_level) continue;
      else rank = t.grade ? 1 : 0;
      if (rank > bestRank || (rank === bestRank && best && t.id < best.id)) {
        best = t;
        bestRank = rank;
      }
    }
    return best;
  }

  /**
   * Takes apart the gear at (tab, slot) of the bag, for the table's gold fee, and gives what
   * the table rolls. One transaction: the gear, the fee and the pieces go together, so a full
   * bag keeps the gear. Refused: a window not open, an empty slot, something that is not
   * gear, no table for it, too little gold.
   */
  async disassemble(
    characterId: number,
    request: string,
    tab: string,
    slot: number,
  ): Promise<Done> {
    this.session(characterId);
    if (this.work.has(characterId)) throw new CraftFailure('busy');
    return this.serial(characterId, () => this.disassembleNow(characterId, request, tab, slot));
  }

  private async disassembleNow(
    characterId: number,
    request: string,
    tab: string,
    slot: number,
  ): Promise<Done> {
    const held = (await this.inv().contents(characterId)).find(
      (i) => i.place === 'bag' && i.tab === tab && i.slot === slot,
    );
    if (!held) throw new CraftFailure('empty_slot');
    const def = this.items().item(held.itemId);
    if (!def || def.kind !== 'equipment') throw new CraftFailure('not_gear');
    const table = this.tableFor(held.itemId, held.grade);
    if (!table) throw new CraftFailure('no_table');
    if (await this.applied(characterId, request)) return this.repeated('disassembled', held.itemId);
    // Each result rolls on its own: a chance, then an amount.
    const pieces = new Map<number, number>();
    for (const r of table.results) {
      if (this.random() * 100 >= r.chance) continue;
      const n = r.min + Math.floor(this.random() * (r.max - r.min + 1));
      pieces.set(r.item, (pieces.get(r.item) ?? 0) + n);
    }
    const done: Done = {
      repeated: false,
      kind: 'disassembled',
      subject: held.itemId,
      results: [...pieces].map(([item, quantity]) => ({ item, quantity })),
      gold: table.gold,
      profession: 0,
      levelUp: 0,
    };
    let touched = false;
    try {
      const fresh = await this.ctx.db.transaction(async (tx) => {
        if (!(await this.fresh(tx, characterId, request))) return false;
        touched = true;
        const from = `disassemble:${table.id}`;
        await this.inv().removeInstance(characterId, held.id, 1, {
          tx: tx as Transaction,
          reason: 'disassemble',
          other: from,
        });
        if (table.gold > 0) {
          await this.chars().gold.change(characterId, -table.gold, 'disassemble', tx);
        }
        const stacks: ItemStack[] = done.results.map((r) => ({
          item: r.item,
          quantity: r.quantity,
        }));
        if (stacks.length > 0) {
          await this.inv().add(characterId, stacks, {
            tx: tx as Transaction,
            reason: 'disassemble',
            other: from,
          });
        }
        return true;
      });
      if (!fresh) return this.repeated('disassembled', held.itemId);
    } catch (err) {
      throw this.explain(err, table.gold);
    } finally {
      if (touched) await this.inv().changed(characterId);
    }
    this.announce(characterId, done.results, 'disassemble');
    return done;
  }

  // ---------------------------------------------------------------- upkeep and purge

  /** Request ids older than a day are forgotten; nodes long since refilled need no row. */
  async sweep(): Promise<void> {
    await this.ctx.db.query(`DELETE FROM crafting_requests WHERE at < now() - interval '1 day'`);
    await this.ctx.db.query(
      `DELETE FROM crafting_node_state WHERE respawn_at < now() - interval '1 minute'`,
    );
  }

  /** The server stops: no timer outlives it. */
  stopAll(): void {
    for (const id of [...this.work.keys()]) this.stop(id, 'silent');
  }

  async purgeCharacter(characterId: number): Promise<void> {
    this.left(characterId);
    await this.ctx.db.transaction(async (tx) => {
      await tx.query('DELETE FROM crafting_progress WHERE character_id = $1', [characterId]);
      await tx.query('DELETE FROM crafting_requests WHERE character_id = $1', [characterId]);
    });
  }
}

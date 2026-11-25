import {
  standardEvents,
  type Connection,
  type EffectTransaction,
  type EntityId,
  type ModuleContext,
  type Queryable,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ClassesApi } from '@mmorpg/module-classes';
import { ClassBars } from './bars.js';
import { Casting, type CastOptions, type CastResult } from './casting.js';
import { castValues, levelValues, skillDefs, type SkillDef } from './content.js';
import { barMessage, hotbarMessage, HOTBAR_KINDS, masterRolledMessage } from './messages.js';
import { Passives } from './passives.js';
import { settingsSchema, type SkillSettings } from './settings.js';
import { Triggers } from './triggers.js';

export type LearnError =
  | 'unknown_skill'
  | 'wrong_job'
  | 'level_too_low'
  | 'prerequisite'
  | 'max_level'
  | 'master_level'
  | 'book_only'
  | 'not_enough_points'
  | 'nothing_to_reset';

/** Why a master level raise was refused before its roll: nothing is used up. */
export type MasterError = 'master_level_reached' | 'skill_level_too_low' | 'target_too_high';

/**
 * A mastery book's rule, or a quest's (B5.4d). The caller gives it: the book item is
 * items' (B6.3), and skills touches no inventory.
 */
export interface MasteryRule {
  /** The master level it raises the skill to, for example 20 and then 30. */
  to: number;
  /** The chance it works, in percent: 0 never, 100 always. */
  successPercent: number;
  /** The level the character must already have in the skill; 0 for none. */
  requiredSkillLevel: number;
}

/** A roll to raise a master level. Raised or failed, the book is used up. */
export interface MasteryResult {
  outcome: 'raised' | 'failed';
  /** The master level before the roll, and now. */
  from: number;
  master: number;
  /** The skill's level and its maximum. */
  level: number;
  max: number;
}

/** One skill of the skill window (B6.12). Names are string keys. */
export interface SkillWindowSkill {
  skill: number;
  name: string;
  description: string;
  icon: string;
  category: SkillDef['category'];
  /** Learned (B5.4f): held, lent or learned from the start; a learned skill can be at level 0. */
  learned: boolean;
  level: number;
  master: number;
  max: number;
  spPerLevel: number;
  requiredLevel: number;
  book: boolean;
  prerequisites: { skill: number; name: string; level: number; met: boolean }[];
  /** Why a level cannot be bought now (a `skills.error.*` code); null when it can. */
  blocked: LearnError | null;
  /** The numbers of the level the character has (null when not learned) and of the maximum. */
  current: { level: number; values: Record<string, number> } | null;
  maxLevel: { level: number; values: Record<string, number> };
  /** The level the next point buys and the numbers that change, null at the maximum. */
  next: { level: number; changes: { key: string; from: number | null; to: number }[] } | null;
}

/** The skill window (B6.12): a tab for each job of the lineage with its points left. */
export interface SkillWindow {
  level: number;
  tabs: {
    job: number;
    name: string;
    tier: number;
    /** Points left in the tab's tier. */
    points: number;
    skills: SkillWindowSkill[];
  }[];
}

/** A skill in the skill window: its level, master level (the cap points stop at) and maximum. */
export interface SkillView {
  skill: number;
  level: number;
  master: number;
  max: number;
}

/** A character_skills row. `master_level` is null until a book or a quest raised it. */
type SkillRow = { level: number; master_level: number | null; book_levels: number };

/** A hotbar slot: a skill or an item (items' use is inventory's, B6.3). */
export type HotbarSlot = {
  slot: number;
  kind: 'skill' | 'item';
  ref: number;
};

export type HotbarError =
  | 'bad_slot'
  | 'bad_ref'
  | 'unknown_skill'
  | 'not_learned'
  /** The slot shows a skill a form lends: changing it would lose the stored one (B5.9). */
  | 'form_slot';

/** What the skill bar shows of a skill on the hotbar (B5.9, `skills.bar`). */
export interface BarSkill {
  skill: number;
  level: number;
  name: string;
  icon: string;
  resource: string;
  cost: number;
  costPercent: number;
  hpCost: number;
  cooldownMs: number;
  charges: number;
  /** The time one charge takes to come back (skills with more than one). */
  rechargeMs: number;
  group: string;
  /** 0 a press casts, 1 hold to charge and let go, 2 hold to channel. */
  hold: number;
  category: SkillDef['category'];
}

/** The largest skill or item id a hotbar slot holds (a database integer). */
const MAX_REF = 2_147_483_647;

export class SkillFailure extends Error {
  constructor(
    readonly code: LearnError | HotbarError | MasterError,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

/**
 * Learning skills and skill points (design 9.2, 5.2.4). Points are kept per job tier and a
 * skill is paid for from its own job's tier only. Points come with each level (the current
 * job's `sp_per_level`) and with each advancement (`sp_on_advance`); without classes there
 * is one tier, 0, and `pointsPerLevel` from the settings. Points raise a skill up to its
 * master level, which a mastery book or a quest raises (B5.4d, Review D33).
 */
export class SkillService {
  /** The cast pipeline: cooldowns, charges, casts, toggles and forms. */
  readonly casting: Casting;
  /** Passives' stat modifiers (B5.4c). */
  readonly passives: Passives;
  /** Procs, counters and low-HP saves (B5.4c). */
  readonly triggers: Triggers;
  /** Class bars: fill rules, decay and swing (B5.12). */
  readonly bars: ClassBars;
  /** Learned levels of characters in the world, for the cast path. */
  private readonly known = new Map<number, Map<number, number>>();
  private readonly loading = new Map<number, Promise<Map<number, number>>>();
  /** Skills lent to a character for a while (a trial kit), in bar order: never stored. */
  private readonly lent = new Map<number, number[]>();
  /** Reads the settings again now; they also reload every minute. */
  reloadSettings: () => Promise<void> = async () => {};

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => SkillSettings = () => settingsSchema.parse({}),
    /** The server's random source in [0, 1), for master level rolls and trigger chances. */
    private readonly random: () => number = () => Math.random(),
  ) {
    this.casting = new Casting(ctx, settings, (id) => this.skill(id));
    this.passives = new Passives(ctx);
    this.triggers = new Triggers(ctx, this.casting, (id) => this.known.get(id), random);
    this.bars = new ClassBars(
      ctx,
      () => this.inWorld(),
      () => this.casting.now(),
    );
    this.casting.afterStep = (time) => this.bars.step(time);
    // A form swaps skills on the hotbar: its owner sees the swap, and the real bar after.
    this.casting.formChanged = (entity, characterId) => {
      if (characterId !== undefined) void this.sendHotbar(characterId, entity);
    };
  }

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private classes(): ClassesApi | undefined {
    return this.ctx.modules.api<ClassesApi>('classes');
  }

  skill(id: number): SkillDef | undefined {
    return this.ctx.content.snapshot().get(skillDefs, id);
  }

  /** The tier whose points pay for a skill: its job's tier, or 0 without classes. */
  tierOf(skill: SkillDef): number {
    return this.classes()?.service.job(skill.job)?.tier ?? 0;
  }

  /** The character's job and its ancestors: the jobs whose skills it may learn. */
  private lineage(jobId: number): Set<number> {
    const classes = this.classes();
    if (!classes) return new Set([0]);
    const out = new Set<number>();
    for (let j = classes.service.job(jobId); j && !out.has(j.id);) {
      out.add(j.id);
      j = j.parent === null ? undefined : classes.service.job(j.parent);
    }
    return out;
  }

  /** Unspent points per tier. */
  async points(characterId: number, db: Queryable = this.ctx.db): Promise<Record<number, number>> {
    const rows = await db.query<{ tier: number; points: number }>(
      'SELECT tier, points FROM character_skill_points WHERE character_id = $1 ORDER BY tier',
      [characterId],
    );
    return Object.fromEntries(rows.map((r) => [r.tier, r.points]));
  }

  /** Learned skills and their levels. A skill an SP reset took to 0 is not learned. */
  async learned(characterId: number, db: Queryable = this.ctx.db): Promise<Map<number, number>> {
    const rows = await db.query<{ skill_id: number; level: number }>(
      'SELECT skill_id, level FROM character_skills WHERE character_id = $1 AND level > 0',
      [characterId],
    );
    return new Map(rows.map((r) => [r.skill_id, r.level]));
  }

  /**
   * Runs `body` in the caller's transaction when it gives one (an item use, B6.3: the book
   * and the level commit together), else in a transaction of its own.
   */
  private within<T>(
    joined: EffectTransaction | undefined,
    body: (tx: Queryable) => Promise<T>,
  ): Promise<T> {
    return joined ? body(joined.tx) : this.ctx.db.transaction(body);
  }

  /** What follows a commit: at once, or after the caller's transaction commits. */
  private async committed(
    joined: EffectTransaction | undefined,
    then: () => Promise<void>,
  ): Promise<void> {
    if (joined) joined.afterCommit(then);
    else await then();
  }

  /** One learn, raise or reset at a time per character: each reads and changes the same rows. */
  private async lock(tx: Queryable, characterId: number): Promise<void> {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`skills.points:${characterId}`]);
  }

  private async row(
    db: Queryable,
    characterId: number,
    skillId: number,
  ): Promise<SkillRow | undefined> {
    const [row] = await db.query<SkillRow>(
      `SELECT level, master_level, book_levels FROM character_skills
       WHERE character_id = $1 AND skill_id = $2`,
      [characterId, skillId],
    );
    return row;
  }

  /**
   * A skill's master level for a character (B5.4d): the content's starting cap, plus the
   * levels books gave before B5.4d (`book_levels`), so points still fill what they could
   * then; or the stored cap (a book, a quest or an SP reset set it) when that is higher.
   * Never below the level held, so a content change takes no level away.
   */
  private masterOf(skill: SkillDef, row: SkillRow | undefined): number {
    const start = (skill.master_level ?? skill.max_level) + (row?.book_levels ?? 0);
    const cap = Math.max(row?.master_level ?? 0, start);
    return Math.max(row?.level ?? 0, Math.min(skill.max_level, cap));
  }

  /** A skill's master level for a character: points raise it no higher. */
  async masterLevel(characterId: number, skillId: number): Promise<number> {
    const skill = this.skill(skillId);
    if (!skill) throw new SkillFailure('unknown_skill', { skill: skillId });
    return this.masterOf(skill, await this.row(this.ctx.db, characterId, skillId));
  }

  /**
   * The skill window (design 9.10): every skill of the character's job and the jobs it
   * advanced from, and any other it holds a row of, with its level, master level and
   * maximum. A skill not learned yet shows level 0, and a locked one master level 0.
   */
  async view(characterId: number): Promise<SkillView[]> {
    const c = await this.characters().stats.state(characterId);
    const jobs = this.lineage(c.jobId);
    const rows = await this.ctx.db.query<SkillRow & { skill_id: number }>(
      `SELECT skill_id, level, master_level, book_levels FROM character_skills
       WHERE character_id = $1`,
      [characterId],
    );
    const held = new Map(rows.map((r) => [r.skill_id, r]));
    const out: SkillView[] = [];
    for (const skill of this.ctx.content.snapshot().all(skillDefs).values()) {
      const row = held.get(skill.id);
      if (!row && !jobs.has(skill.job)) continue;
      out.push({
        skill: skill.id,
        level: row?.level ?? 0,
        master: this.masterOf(skill, row),
        max: skill.max_level,
      });
    }
    return out.sort((a, b) => a.skill - b.skill);
  }

  /**
   * The skill window (B6.12): a tab for each job of the character's lineage, oldest first,
   * with the points left in that job's tier and every skill of the job: its level, master
   * level and maximum, the cost of a level, the prerequisites with whether they are met, why
   * a level cannot be bought now (`blocked`, an error code) and what the next level changes.
   */
  async window(characterId: number): Promise<SkillWindow> {
    const c = await this.characters().stats.state(characterId);
    const level = c.block.getLevel();
    const [rows, points] = await Promise.all([
      this.ctx.db.query<SkillRow & { skill_id: number }>(
        'SELECT skill_id, level, master_level, book_levels FROM character_skills WHERE character_id = $1',
        [characterId],
      ),
      this.points(characterId),
    ]);
    const held = new Map(rows.map((r) => [r.skill_id, r]));
    const lent = new Set(this.lent.get(characterId) ?? []);
    const show = this.settings().showUnlearned;
    const lineage = this.lineage(c.jobId);
    const content = this.ctx.content.snapshot();
    const all = [...content.all(skillDefs).values()].sort((a, b) => a.id - b.id);
    const known = new Map(rows.filter((r) => r.level > 0).map((r) => [r.skill_id, r.level]));
    const tabs: SkillWindow['tabs'] = this.lineageJobs(c.jobId).map((job) => ({
      ...job,
      points: points[job.tier] ?? 0,
      skills: [],
    }));
    for (const skill of all) {
      const row = held.get(skill.id);
      const isLent = lent.has(skill.id);
      // Learned is not points (B5.4f): a skill is learned when the character holds it (a
      // point, a book, a quest), while it is lent, or when it is learned from the start for one
      // of the character's jobs; a learned skill at level 0 waits for its first point.
      const learned =
        row !== undefined ||
        isLent ||
        (skill.learned && !skill.book && !skill.lend_only && lineage.has(skill.job));
      // A skill only a trial lends shows only while it is lent; the others show when learned,
      // or by the setting when not (B5.4e).
      if (skill.lend_only && !isLent) continue;
      if (!learned && !skill.lend_only) {
        if (show === 'hide') continue;
        if (show === 'raisable' && !this.raisable(skill, row, level, known, points)) continue;
      }
      let tab = tabs.find((t) => t.job === skill.job);
      // A skill the character holds (a book, a quest, a lend) from a job outside its lineage
      // gets a tab of its own.
      if (!tab) {
        if (!row && !isLent) continue;
        const tier = this.tierOf(skill);
        const job = this.classes()?.service.job(skill.job);
        tab = {
          job: skill.job,
          name: job?.name ?? '',
          tier,
          points: points[tier] ?? 0,
          skills: [],
        };
        tabs.push(tab);
      }
      const current = row?.level ?? (isLent ? 1 : 0);
      const master = this.masterOf(skill, row);
      const left = points[tab.tier] ?? 0;
      let blocked: LearnError | null = null;
      if (skill.book || skill.lend_only) blocked = 'book_only';
      else if (level < skill.required_level) blocked = 'level_too_low';
      else if (skill.prerequisites.some((p) => (known.get(p.skill) ?? 0) < p.level)) {
        blocked = 'prerequisite';
      } else if (current >= skill.max_level) blocked = 'max_level';
      else if (current >= master) blocked = 'master_level';
      else if (left < skill.sp_per_level) blocked = 'not_enough_points';
      let next: SkillWindowSkill['next'] = null;
      if (current < skill.max_level) {
        const from = levelValues(skill, current);
        const to = levelValues(skill, current + 1);
        const changes: { key: string; from: number | null; to: number }[] = [];
        for (const key of Object.keys(to).sort()) {
          if (to[key] !== from[key]) changes.push({ key, from: from[key] ?? null, to: to[key]! });
        }
        next = { level: current + 1, changes };
      }
      tab.skills.push({
        skill: skill.id,
        name: skill.name,
        description: skill.description,
        icon: skill.icon,
        category: skill.category,
        learned,
        level: current,
        master,
        max: skill.max_level,
        spPerLevel: skill.sp_per_level,
        requiredLevel: skill.required_level,
        book: skill.book,
        prerequisites: skill.prerequisites.map((p) => ({
          skill: p.skill,
          name: content.get(skillDefs, p.skill)?.name ?? '',
          level: p.level,
          met: (known.get(p.skill) ?? 0) >= p.level,
        })),
        blocked,
        current: current > 0 ? { level: current, values: levelValues(skill, current) } : null,
        maxLevel: { level: skill.max_level, values: levelValues(skill, skill.max_level) },
        next,
      });
    }
    return { level, tabs };
  }

  /** Whether a level of a skill could be bought now (the window's "raisable" setting). */
  private raisable(
    skill: SkillDef,
    row: SkillRow | undefined,
    level: number,
    known: ReadonlyMap<number, number>,
    points: Record<number, number>,
  ): boolean {
    if (skill.book || skill.lend_only || level < skill.required_level) return false;
    if (skill.prerequisites.some((p) => (known.get(p.skill) ?? 0) < p.level)) return false;
    const current = row?.level ?? 0;
    // Points now do not decide it (owner, 9 November: "Raisable also shouldn't depend on skill
    // points"): a skill the character could raise once it has a point shows.
    void points;
    return !(current >= skill.max_level || current >= this.masterOf(skill, row));
  }

  /** The character's job and its ancestors as tabs, oldest first (one tab without classes). */
  private lineageJobs(jobId: number): { job: number; name: string; tier: number }[] {
    const classes = this.classes();
    if (!classes) return [{ job: 0, name: '', tier: 0 }];
    const out: { job: number; name: string; tier: number }[] = [];
    const seen = new Set<number>();
    for (let j = classes.service.job(jobId); j && !seen.has(j.id);) {
      seen.add(j.id);
      out.unshift({ job: j.id, name: j.name, tier: j.tier });
      j = j.parent === null ? undefined : classes.service.job(j.parent);
    }
    // A job with no content row still has its tab, so its skills are not lost from view.
    return out.length > 0 ? out : [{ job: jobId, name: '', tier: 0 }];
  }

  /** Learned levels from memory, when they are loaded (characters in the world). */
  knownLevels(characterId: number): ReadonlyMap<number, number> | undefined {
    return this.known.get(characterId);
  }

  /** Learned levels, loaded into memory for casting. */
  levels(characterId: number): Promise<ReadonlyMap<number, number>> {
    const cached = this.known.get(characterId);
    if (cached) return Promise.resolve(cached);
    let load = this.loading.get(characterId);
    if (!load) {
      const started = this.learned(characterId).then((m) => {
        // Kept only if the character did not leave (forget) while it loaded.
        if (this.loading.get(characterId) === started) this.known.set(characterId, m);
        return m;
      });
      this.loading.set(characterId, (load = started));
      void started.then(
        () => this.loading.get(characterId) === started && this.loading.delete(characterId),
        () => this.loading.get(characterId) === started && this.loading.delete(characterId),
      );
    }
    return load;
  }

  /** The character left the world: its learned levels leave memory, and a load under way is dropped. */
  forget(characterId: number): void {
    this.lent.delete(characterId);
    this.known.delete(characterId);
    this.loading.delete(characterId);
    this.passives.forget(characterId);
  }

  /**
   * Puts a character's passive modifiers back at its learned levels (B5.4c): on entering
   * the world, after a learn or an SP reset, a weapon change and a content change.
   */
  applyPassives(characterId: number): void {
    const known = this.known.get(characterId);
    if (known) this.passives.apply(characterId, known);
  }

  /**
   * A character's stats loaded (characters' `onLoad`, B5.4c): its passives go on at once,
   * at its learned levels, before anything reads its maximums. It reads only skills' own
   * rows, never the character again.
   */
  async loadPassives(characterId: number): Promise<void> {
    const levels = this.known.get(characterId) ?? (await this.learned(characterId));
    this.passives.apply(characterId, levels);
  }

  /**
   * After a learn or an SP reset: from memory in the world, else from the database when the
   * stats are loaded all the same (a learn from the skill window before entering), so the
   * stats the character enters with have them.
   */
  private async refreshPassives(characterId: number): Promise<void> {
    if (this.known.has(characterId)) this.applyPassives(characterId);
    else if (this.characters().stats.ifLoaded(characterId)) await this.loadPassives(characterId);
  }

  /** Characters in the world, whose learned levels are loaded. */
  inWorld(): number[] {
    return [...this.known.keys()];
  }

  /**
   * The hotbar as its owner sees it: in a form (B5.4c), a swapped skill shows the skill
   * that replaces it. What is stored never changes.
   */
  hotbarView(
    slots: HotbarSlot[],
    entity: EntityId | undefined,
    characterId?: number,
  ): HotbarSlot[] {
    const swaps = entity === undefined ? undefined : this.casting.swaps(entity);
    let view = swaps?.size
      ? slots.map((s) =>
          s.kind === 'skill' && swaps.has(s.ref) ? { ...s, ref: swaps.get(s.ref)! } : s,
        )
      : slots;
    // A lent kit (a trial) takes the first keys on the bar; the stored bar is not changed.
    const kit = characterId === undefined ? undefined : this.lent.get(characterId);
    if (kit?.length) {
      const keep = view.filter((s) => s.slot >= kit.length);
      view = [...kit.map((ref, slot): HotbarSlot => ({ slot, kind: 'skill', ref })), ...keep];
    }
    return view;
  }

  /**
   * Lends skills to a character in the world for a while (a trial kit, opening gap 3): they
   * count as learned at level 1, show on the first keys of the bar and are never stored, so
   * leaving the world or `unlend` takes them back. Skills the character has learned keep
   * their level. Answers the skills now lent.
   */
  async lend(characterId: number, skills: number[], entity?: EntityId): Promise<number[]> {
    const ids = [...new Set(skills)].filter((id) => this.skill(id) !== undefined);
    if (ids.length === 0) throw new SkillFailure('unknown_skill', { skill: skills[0] ?? 0 });
    const known = await this.levels(characterId);
    const have = this.lent.get(characterId) ?? [];
    for (const id of ids) if (!known.has(id)) (known as Map<number, number>).set(id, 1);
    const all = [...new Set([...have, ...ids])];
    this.lent.set(characterId, all);
    if (entity !== undefined) await this.sendHotbar(characterId, entity);
    return all;
  }

  /** Takes back what `lend` gave: a skill the character learned for real stays. */
  async unlend(characterId: number, entity?: EntityId): Promise<void> {
    const gone = this.lent.get(characterId);
    if (!gone) return;
    this.lent.delete(characterId);
    const real = await this.learned(characterId);
    const known = this.known.get(characterId);
    for (const id of gone) {
      const level = real.get(id);
      if (level) known?.set(id, level);
      else known?.delete(id);
    }
    this.casting.forgot(characterId, new Set(gone.filter((id) => !real.get(id))));
    if (entity !== undefined) await this.sendHotbar(characterId, entity);
  }

  /** The skills lent to a character now, in bar order. */
  lentTo(characterId: number): readonly number[] {
    return this.lent.get(characterId) ?? [];
  }

  /** Sends a character's hotbar, as it sees it now, to its client. */
  async sendHotbar(characterId: number, entity: EntityId): Promise<void> {
    const slots = await this.hotbar(characterId);
    const conn = this.ctx.connections.list().find((c) => c.view?.entity === entity);
    if (conn) this.sendHotbarTo(conn, characterId, slots);
  }

  /**
   * Sends a hotbar as its owner sees it (a form's swaps), and what the skill bar shows of
   * its skills (B5.9).
   */
  sendHotbarTo(conn: Connection, characterId: number, slots: HotbarSlot[]): void {
    const view = this.hotbarView(slots, conn.view?.entity, characterId);
    conn.send(hotbarMessage, {
      slots: view.map((s) => ({ slot: s.slot, kind: HOTBAR_KINDS.indexOf(s.kind), ref: s.ref })),
      size: this.settings().hotbarSlots,
    });
    conn.send(barMessage, { skills: this.barView(characterId, view) });
  }

  /**
   * The skill bar's view of each skill on a hotbar (B5.9): its numbers at the learned level
   * (level 1 for one a form lends that the character never learned).
   */
  barView(characterId: number, slots: HotbarSlot[]): BarSkill[] {
    const levels = this.known.get(characterId);
    const out: BarSkill[] = [];
    const seen = new Set<number>();
    for (const s of slots) {
      if (s.kind !== 'skill' || seen.has(s.ref)) continue;
      seen.add(s.ref);
      const skill = this.skill(s.ref);
      if (!skill) continue;
      const level = levels?.get(s.ref) ?? 0;
      const v = castValues(skill, Math.max(1, level));
      out.push({
        skill: skill.id,
        level,
        name: skill.name,
        icon: skill.icon,
        resource: skill.cost.resource,
        cost: Math.max(0, Math.round(v.mp)),
        costPercent: Math.max(0, v.mpPercent),
        hpCost: Math.max(0, Math.round(v.hp)),
        cooldownMs: Math.max(0, Math.round(v.cooldownMs)),
        charges: Math.min(255, v.charges),
        rechargeMs: v.charges > 1 ? Math.max(0, Math.round(v.rechargeMs)) : 0,
        group: skill.timing.group,
        hold: v.chargeMs > 0 ? 1 : v.pulseMs > 0 ? 2 : 0,
        category: skill.category,
      });
    }
    return out;
  }

  /**
   * A player casts a learned skill (design 9.3): checks, pays, cools down, and attacks
   * through combat at each active frame. Refusals spend nothing.
   */
  async cast(characterId: number, skillId: number, options: CastOptions = {}): Promise<CastResult> {
    const level = (await this.levels(characterId)).get(skillId) ?? 0;
    return this.casting.castFor(characterId, skillId, level, options);
  }

  /**
   * Monsters, bosses, summons and item skills cast at a given level, free: no MP, no learned
   * row and no connection (design 9.8, 2.10.3). mobs (B5.6) calls this.
   */
  castAs(entity: number, skillId: number, level: number, options: CastOptions = {}): CastResult {
    return this.casting.castAs(entity, skillId, level, options);
  }

  // ---------------------------------------------------------------- hotbar (design 9.10)

  async hotbar(characterId: number): Promise<HotbarSlot[]> {
    return this.ctx.db.query<HotbarSlot>(
      'SELECT slot, kind, ref FROM character_hotbar WHERE character_id = $1 ORDER BY slot',
      [characterId],
    );
  }

  /**
   * Puts a learned skill or an item in a slot, or empties it (null). Items are not checked
   * until inventory exists (B6.x). A slot a form swaps (B5.4c) waits for the form to end:
   * the player sees the lent skill there, and the stored one under it must not be lost.
   */
  async setHotbar(
    characterId: number,
    slot: number,
    entry: { kind: 'skill' | 'item'; ref: number } | null,
  ): Promise<HotbarSlot[]> {
    this.checkSlot(slot);
    if (entry !== null && !(Number.isInteger(entry.ref) && entry.ref > 0 && entry.ref <= MAX_REF)) {
      throw new SkillFailure('bad_ref');
    }
    const swaps = this.casting.swapsFor(characterId);
    if (swaps.size > 0) {
      const stored = (await this.hotbar(characterId)).find((s) => s.slot === slot);
      if (stored?.kind === 'skill' && swaps.has(stored.ref)) throw new SkillFailure('form_slot');
    }
    if (entry === null) {
      await this.ctx.db.query(
        'DELETE FROM character_hotbar WHERE character_id = $1 AND slot = $2',
        [characterId, slot],
      );
      return this.hotbar(characterId);
    }
    if (entry.kind === 'skill') {
      if (!this.skill(entry.ref)) throw new SkillFailure('unknown_skill', { skill: entry.ref });
      if (!(await this.learned(characterId)).get(entry.ref)) throw new SkillFailure('not_learned');
    }
    await this.ctx.db.query(
      `INSERT INTO character_hotbar (character_id, slot, kind, ref) VALUES ($1, $2, $3, $4)
       ON CONFLICT (character_id, slot) DO UPDATE SET kind = EXCLUDED.kind, ref = EXCLUDED.ref`,
      [characterId, slot, entry.kind, entry.ref],
    );
    return this.hotbar(characterId);
  }

  /**
   * Two slots change places (the skill bar's drag, B5.9): what is stored in them moves, in
   * one transaction, so nothing is lost halfway and a form's swaps never reach the stored
   * bar. Nothing is checked again: both entries were the player's already.
   */
  async swapHotbar(characterId: number, a: number, b: number): Promise<HotbarSlot[]> {
    this.checkSlot(a);
    this.checkSlot(b);
    if (a !== b) {
      await this.ctx.db.transaction(async (tx) => {
        const moved = await tx.query<HotbarSlot>(
          `DELETE FROM character_hotbar WHERE character_id = $1 AND slot IN ($2, $3)
           RETURNING slot, kind, ref`,
          [characterId, a, b],
        );
        for (const s of moved) {
          await tx.query(
            'INSERT INTO character_hotbar (character_id, slot, kind, ref) VALUES ($1, $2, $3, $4)',
            [characterId, s.slot === a ? b : a, s.kind, s.ref],
          );
        }
      });
    }
    return this.hotbar(characterId);
  }

  private checkSlot(slot: number): void {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.settings().hotbarSlots) {
      throw new SkillFailure('bad_slot', { slots: this.settings().hotbarSlots });
    }
  }

  /** Adds points to a tier (levels, advancements, a GM). */
  async grant(characterId: number, tier: number, points: number): Promise<void> {
    if (points <= 0) return;
    await this.ctx.db.query(
      `INSERT INTO character_skill_points (character_id, tier, points) VALUES ($1, $2, $3)
       ON CONFLICT (character_id, tier)
       DO UPDATE SET points = character_skill_points.points + EXCLUDED.points`,
      [characterId, tier, points],
    );
  }

  /**
   * Raises a skill one level, up to its master level (B5.4d). A skill from the skill window
   * costs its `sp_per_level` from its own tier's points; a book skill is learned only from
   * its book (`fromBook`), free. At the master level it is refused as `master_level`, and
   * at the maximum as `max_level`; nothing is spent.
   */
  async learn(
    characterId: number,
    skillId: number,
    options: { fromBook?: boolean; transaction?: EffectTransaction } = {},
  ): Promise<{ level: number; points: Record<number, number> }> {
    const joined = options.transaction;
    const skill = this.skill(skillId);
    if (!skill) throw new SkillFailure('unknown_skill', { skill: skillId });
    if (skill.book && !options.fromBook) throw new SkillFailure('book_only');
    const c = await this.characters().stats.state(characterId);
    if (!this.lineage(c.jobId).has(skill.job)) throw new SkillFailure('wrong_job');
    if (c.block.getLevel() < skill.required_level) {
      throw new SkillFailure('level_too_low', { level: skill.required_level });
    }
    const known = await this.learned(characterId, joined?.tx);
    for (const p of skill.prerequisites) {
      if ((known.get(p.skill) ?? 0) < p.level) {
        throw new SkillFailure('prerequisite', { skill: p.skill, level: p.level });
      }
    }
    const tier = this.tierOf(skill);
    const cost = options.fromBook ? 0 : skill.sp_per_level;
    const level = await this.within(joined, async (tx) => {
      // The level, the master level and the points are read and changed under one lock, as
      // a raise and an SP reset take it: none of them interleave.
      await this.lock(tx, characterId);
      const row = await this.row(tx, characterId, skillId);
      const current = row?.level ?? 0;
      if (current >= skill.max_level) throw new SkillFailure('max_level', { max: skill.max_level });
      // Points, and a book's free level, stop at the master level: a mastery book raises it.
      const master = this.masterOf(skill, row);
      if (current >= master) {
        throw new SkillFailure('master_level', { master, max: skill.max_level });
      }
      if (cost > 0) {
        const [paid] = await tx.query(
          `UPDATE character_skill_points SET points = points - $3
           WHERE character_id = $1 AND tier = $2 AND points >= $3 RETURNING points`,
          [characterId, tier, cost],
        );
        if (!paid) throw new SkillFailure('not_enough_points', { tier, cost });
      }
      const [up] = await tx.query<{ level: number }>(
        `INSERT INTO character_skills (character_id, skill_id, level) VALUES ($1, $2, 1)
         ON CONFLICT (character_id, skill_id)
         DO UPDATE SET level = character_skills.level + 1
         WHERE character_skills.level = $3 RETURNING level`,
        [characterId, skillId, current],
      );
      // Changed meanwhile by something that does not take the lock: this changes nothing.
      if (!up) throw new SkillFailure('master_level', { master, max: skill.max_level });
      // What the level cost and which tier paid, for an exact SP reset (B3.3b).
      if (cost > 0) {
        await tx.query(
          `INSERT INTO character_skill_spent (character_id, skill_id, tier, levels, points)
           VALUES ($1, $2, $3, 1, $4)
           ON CONFLICT (character_id, skill_id, tier) DO UPDATE
           SET levels = character_skill_spent.levels + 1,
               points = character_skill_spent.points + EXCLUDED.points`,
          [characterId, skillId, tier, cost],
        );
      }
      return up.level;
    });
    await this.committed(joined, async () => {
      // A load that started before this learn may have read the old level: set it after.
      await this.loading.get(characterId)?.catch(() => undefined);
      this.known.get(characterId)?.set(skillId, level);
      await this.refreshPassives(characterId);
      this.ctx.events.emit(standardEvents.skillLearned, { characterId, skillId, level });
    });
    return { level, points: await this.points(characterId, joined?.tx) };
  }

  /**
   * The SP reset scroll (B3.3b, owner skill-stat-resets: another scroll resets all skill
   * points): every skill level bought with points goes, and the points come back to the
   * tier that paid them, as many as were paid then. Levels from a skill book stay, and so
   * does each skill's row: a reset never lowers the master level a mastery book raised
   * (books are not refunded), so the points can fill it again. A master level that only the
   * level held kept up (a content edit lowered the starting cap below it) is stored first,
   * so the reset takes away nothing points could buy back. A cast or toggle of a skill no
   * longer learned ends. Refused with nothing_to_reset when no points were spent.
   */
  async resetSp(
    characterId: number,
    options: { transaction?: EffectTransaction } = {},
  ): Promise<{ points: Record<number, number>; refunded: number }> {
    const joined = options.transaction;
    const changed = await this.within(joined, async (tx) => {
      // One reset, learn or raise at a time per character: they take the same rows.
      await this.lock(tx, characterId);
      const spent = await tx.query<{
        skill_id: number;
        tier: number;
        levels: number;
        points: number;
      }>(
        'DELETE FROM character_skill_spent WHERE character_id = $1 RETURNING skill_id, tier, levels, points',
        [characterId],
      );
      const refunded = spent.reduce((n, r) => n + r.points, 0);
      if (spent.every((r) => r.levels === 0)) throw new SkillFailure('nothing_to_reset');
      const levels = new Map<number, number>();
      for (const r of spent) {
        // The level held is the master level's floor, and it is about to go: it is kept as
        // the stored cap when it is above what the cap would be without it.
        const skill = this.skill(r.skill_id);
        const before = skill ? await this.row(tx, characterId, r.skill_id) : undefined;
        let keep: number | null = null;
        if (skill && before) {
          const held = Math.min(skill.max_level, before.level);
          if (held > this.masterOf(skill, { ...before, level: 0 })) keep = held;
        }
        const [row] = await tx.query<{ level: number }>(
          `UPDATE character_skills SET level = greatest(level - $3, 0),
             master_level = coalesce($4, master_level)
           WHERE character_id = $1 AND skill_id = $2 RETURNING level`,
          [characterId, r.skill_id, r.levels, keep],
        );
        levels.set(r.skill_id, row?.level ?? 0);
        if (r.points > 0) {
          await tx.query(
            `INSERT INTO character_skill_points (character_id, tier, points) VALUES ($1, $2, $3)
             ON CONFLICT (character_id, tier)
             DO UPDATE SET points = character_skill_points.points + EXCLUDED.points`,
            [characterId, r.tier, r.points],
          );
        }
      }
      return { levels, refunded };
    });
    await this.committed(joined, async () => {
      // As after a learn: a load that started before the reset may have read the old levels.
      await this.loading.get(characterId)?.catch(() => undefined);
      const known = this.known.get(characterId);
      const gone: number[] = [];
      for (const [skillId, level] of changed.levels) {
        if (level > 0) known?.set(skillId, level);
        else {
          known?.delete(skillId);
          gone.push(skillId);
        }
      }
      this.casting.forgot(characterId, new Set(gone));
      // Passives of skills no longer learned end, and lowered ones apply at their new level.
      await this.refreshPassives(characterId);
      this.ctx.events.emit(standardEvents.skillPointsReset, {
        characterId,
        points: changed.refunded,
        skills: [...changed.levels.keys()].sort((a, b) => a - b),
      });
    });
    return { points: await this.points(characterId, joined?.tx), refunded: changed.refunded };
  }

  /**
   * Raises a skill's master level to `rule.to` with the rule's chance (B5.4d, Review D33): a
   * mastery book, or a quest with a chance of 100 and no required level, which can open a
   * skill whose master level is 0. Refused before any roll, using nothing, when the skill
   * does not exist, the job cannot learn it, `to` is above the skill's maximum
   * (`target_too_high`), the master level is already `to` or more (`master_level_reached`)
   * or the skill's level is below `requiredSkillLevel` (`skill_level_too_low`). Otherwise
   * the server rolls: raised, or failed and the master level stays. Either way the roll is
   * logged and the book is used up; the caller consumes it. The skill's level never
   * changes, and the order 10, 20, 30 comes from each book's required level.
   */
  async raiseMasterLevel(
    characterId: number,
    skillId: number,
    rule: MasteryRule,
    options: {
      /** Where it came from, for the log: for example `item:<id>` or `quest:<id>`. */
      source?: string;
      /** Instead of the server's random source (tests). */
      random?: () => number;
      /** The caller's transaction (an item use): the roll commits with the book used up. */
      transaction?: EffectTransaction;
    } = {},
  ): Promise<MasteryResult> {
    const joined = options.transaction;
    const { to, successPercent, requiredSkillLevel } = rule;
    if (!Number.isInteger(to) || to < 1) throw new RangeError('to must be a whole number from 1');
    if (!(successPercent >= 0 && successPercent <= 100)) {
      throw new RangeError('successPercent must be from 0 to 100');
    }
    if (!Number.isInteger(requiredSkillLevel) || requiredSkillLevel < 0) {
      throw new RangeError('requiredSkillLevel must be a whole number from 0');
    }
    const skill = this.skill(skillId);
    if (!skill) throw new SkillFailure('unknown_skill', { skill: skillId });
    const c = await this.characters().stats.state(characterId);
    if (!this.lineage(c.jobId).has(skill.job)) throw new SkillFailure('wrong_job');
    if (to > skill.max_level) throw new SkillFailure('target_too_high', { max: skill.max_level });
    const random = options.random ?? this.random;
    const result = await this.within(joined, async (tx) => {
      // Under the learn lock: two books used at once roll one after the other, so the
      // second sees the first one's master level.
      await this.lock(tx, characterId);
      const row = await this.row(tx, characterId, skillId);
      const level = row?.level ?? 0;
      const from = this.masterOf(skill, row);
      if (from >= to) throw new SkillFailure('master_level_reached', { master: from });
      if (level < requiredSkillLevel) {
        throw new SkillFailure('skill_level_too_low', { level: requiredSkillLevel });
      }
      // The server's roll, kept in the log: it is never rolled again for the same book.
      const roll = random() * 100;
      const raised = roll < successPercent;
      if (raised) {
        // A skill not learned yet gets a row at level 0: it is not learned until points buy level 1.
        await tx.query(
          `INSERT INTO character_skills (character_id, skill_id, level, master_level)
           VALUES ($1, $2, 0, $3)
           ON CONFLICT (character_id, skill_id) DO UPDATE SET master_level = EXCLUDED.master_level`,
          [characterId, skillId, to],
        );
      }
      await tx.query(
        `INSERT INTO character_skill_master_log (character_id, skill_id, level, from_master,
           to_master, success_percent, required_level, roll, raised, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          characterId,
          skillId,
          level,
          from,
          to,
          successPercent,
          requiredSkillLevel,
          roll,
          raised,
          options.source ?? 'server',
        ],
      );
      return { raised, from, level };
    });
    await this.committed(joined, async () => {
      this.ctx.events.emit(standardEvents.skillMasterRolled, {
        characterId,
        skillId,
        from: result.from,
        to,
        raised: result.raised,
      });
      // The reader sees how the roll went (a failed book is used up all the same).
      for (const conn of this.ctx.connections.list()) {
        if (conn.session.characterId !== characterId) continue;
        conn.send(masterRolledMessage, {
          skill: skillId,
          name: skill.name,
          raised: result.raised,
          master: result.raised ? to : result.from,
        });
      }
    });
    return {
      outcome: result.raised ? 'raised' : 'failed',
      from: result.from,
      master: result.raised ? to : result.from,
      level: result.level,
      max: skill.max_level,
    };
  }

  /** Points for a level gained, into the tier of the job the character has now. */
  async onLeveled(characterId: number): Promise<void> {
    const c = await this.characters().stats.state(characterId);
    const classes = this.classes();
    if (!classes) {
      const { pointsPerLevel } = await this.ctx.settings.get(settingsSchema);
      await this.grant(characterId, 0, pointsPerLevel);
      return;
    }
    const job = classes.service.job(c.jobId);
    if (job) await this.grant(characterId, job.tier, job.sp_per_level);
  }

  /** Points for an advancement, into the new job's tier. */
  async onAdvanced(characterId: number, jobId: number): Promise<void> {
    const job = this.classes()?.service.job(jobId);
    if (job) await this.grant(characterId, job.tier, job.sp_on_advance);
  }

  /** The character is gone for good: its rows go too. */
  async purge(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM character_skill_points WHERE character_id = $1', [
      characterId,
    ]);
    await this.ctx.db.query('DELETE FROM character_skills WHERE character_id = $1', [characterId]);
    await this.ctx.db.query('DELETE FROM character_hotbar WHERE character_id = $1', [characterId]);
    await this.ctx.db.query('DELETE FROM character_skill_spent WHERE character_id = $1', [
      characterId,
    ]);
    await this.ctx.db.query('DELETE FROM character_skill_master_log WHERE character_id = $1', [
      characterId,
    ]);
    this.forget(characterId);
  }
}

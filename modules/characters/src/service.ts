import {
  standardEvents,
  type EffectTransaction,
  type ModuleContext,
  type Queryable,
} from '@mmorpg/sdk';
import {
  creationOptions,
  nameRules,
  startingKits,
  type CreationOption,
  type StartingKit,
} from './content.js';
import {
  checkName,
  compileNameRules,
  normalizeName,
  type NameProblem,
  type NameRules,
} from './names.js';
import { settingsSchema, type CharacterSettings } from './settings.js';
import { statDefs, type StatDefRow } from './stat-content.js';
import { CharacterGold } from './gold.js';

export type CharacterError =
  | 'name_invalid'
  | 'name_taken'
  | 'slot_invalid'
  | 'slot_taken'
  | 'no_free_slot'
  | 'appearance_invalid'
  | 'not_found'
  | 'wrong_name'
  | 'online'
  | 'not_restorable'
  | 'not_allocatable'
  | 'not_enough_ap'
  | 'stat_capped'
  | 'level_invalid'
  | 'not_enough_gold'
  | 'fame_self'
  | 'fame_used'
  | 'nothing_to_reset'
  | 'reset_off'
  | 'auto_assign_invalid'
  | 'name_held'
  | 'name_same'
  | 'appearance_unchanged'
  | 'slots_maxed';

export class CharacterFailure extends Error {
  constructor(
    readonly code: CharacterError,
    /** For name_invalid: which rule. */
    readonly problem?: NameProblem,
    readonly params: Record<string, string | number> = {},
  ) {
    super(problem ? `${code}: ${problem}` : code);
  }
}

/** One row of the character select screen. */
export interface CharacterSummary {
  id: number;
  slot: number;
  name: string;
  level: number;
  jobId: number;
  mapId: number;
  lastLogin: string | null;
  /** The option key per category it was created with, for the select screen's picture. */
  appearance?: Record<string, string>;
}

export interface DeletedCharacter {
  id: number;
  accountId: number;
  slot: number;
  name: string;
  level: number;
  deletedAt: Date;
  restorableUntil: Date;
}

/** The account's character slots: the free ones and those bought or earned (B3.3b). */
export interface SlotCount {
  slots: number;
  free: number;
  extra: number;
  /** How many more can be bought or earned. */
  more: number;
}

/** One stat the dice rolled for the next character. */
export interface RolledStat {
  key: string;
  label: string;
  abbreviation: string;
  value: number;
}

export interface CreateInput {
  name: string;
  /** A free slot; the lowest free slot when left out. */
  slot?: number;
  /** One option key per category, for example { body: 'male', hair: 'bangs' }. */
  appearance?: Record<string, string>;
}

type Row = {
  id: number;
  account_id: number;
  slot: number;
  name: string;
  level: number;
  job_id: number;
  map_id: number;
  last_login: Date | null;
  deleted_at: Date | null;
};

const summary = (r: Row): CharacterSummary => ({
  id: r.id,
  slot: r.slot,
  name: r.name,
  level: r.level,
  jobId: r.job_id,
  mapId: r.map_id,
  lastLogin: r.last_login?.toISOString() ?? null,
});

/** Who did something, for the audit log: a GM's id, `account:<id>`, or `item:<id>`. */
export interface ServiceActor {
  actor: string;
  /** Why, for the log: `item:name-coupon`, `gm`, `quest:12`. */
  reason?: string;
}

/** Postgres reports a unique violation with the index name. */
function uniqueViolation(err: unknown): string | null {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' ? (e.constraint ?? '') : null;
}

/**
 * Character slots, creation, soft delete and restore (design 5.2.5). Only this module
 * writes the characters table.
 */
export class CharacterService {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly random: () => number = Math.random,
  ) {}

  settings(): Promise<CharacterSettings> {
    return this.ctx.settings.get(settingsSchema);
  }

  /** Name rules from the active content version. */
  nameRules(): NameRules {
    return compileNameRules(this.ctx.content.snapshot().all(nameRules).values());
  }

  /** Whether a look suits the rest of a character's looks (its `needs`). */
  suits(option: Pick<CreationOption, 'needs'>, choices: Record<string, string>): boolean {
    if (option.needs.length === 0) return true;
    const chosen = new Set(Object.values(choices));
    return option.needs.some((k) => chosen.has(k));
  }

  /** Creation options from the active content version, sorted for display. */
  creationOptions(): CreationOption[] {
    return [...this.ctx.content.snapshot().all(creationOptions).values()].sort(
      (a, b) =>
        a.category.localeCompare(b.category) ||
        a.sort_order - b.sort_order ||
        a.key.localeCompare(b.key),
    );
  }

  /** Throws name_invalid when the name breaks a rule. Returns the normalized name. */
  checkName(name: string): string {
    const rules = this.nameRules();
    const problem = checkName(rules, name);
    if (problem) {
      throw new CharacterFailure('name_invalid', problem, { min: rules.min, max: rules.max });
    }
    return normalizeName(name);
  }

  /** The account's characters, slot by slot, each with its look for the select screen. */
  async list(accountId: number): Promise<CharacterSummary[]> {
    const rows = await this.ctx.db.query<Row & { choices: Record<string, string> | null }>(
      `SELECT c.*, a.choices FROM characters c
       LEFT JOIN character_appearance a ON a.character_id = c.id
       WHERE c.game_id = $1 AND c.account_id = $2 AND c.deleted_at IS NULL AND NOT c.test_play
       ORDER BY c.slot`,
      [this.ctx.gameId, accountId],
    );
    return rows.map((r) => ({ ...summary(r), appearance: r.choices ?? {} }));
  }

  async get(characterId: number): Promise<CharacterSummary | undefined> {
    const rows = await this.ctx.db.query<Row>(
      'SELECT * FROM characters WHERE id = $1 AND game_id = $2 AND deleted_at IS NULL',
      [characterId, this.ctx.gameId],
    );
    return rows[0] && summary(rows[0]);
  }

  /**
   * A player's live character by its name, in any case (names are unique without case;
   * test play characters hold no name), with its account: chat's GM mutes name players
   * this way (B7.3).
   */
  async findByName(name: string): Promise<(CharacterSummary & { accountId: number }) | undefined> {
    const rows = await this.ctx.db.query<Row>(
      `SELECT * FROM characters
       WHERE game_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL AND NOT test_play`,
      [this.ctx.gameId, normalizeName(name)],
    );
    const r = rows[0];
    return r && { ...summary(r), accountId: Number(r.account_id) };
  }

  /** Where the character is: its map and position in pixels (design 5.2.1). */
  async location(
    characterId: number,
  ): Promise<{ mapId: number; x: number; y: number } | undefined> {
    const rows = await this.ctx.db.query<{ map_id: number; x: number; y: number }>(
      'SELECT map_id, x, y FROM characters WHERE id = $1 AND game_id = $2 AND deleted_at IS NULL',
      [characterId, this.ctx.gameId],
    );
    const r = rows[0];
    return r && { mapId: r.map_id, x: r.x, y: r.y };
  }

  /** Saves where the character is (logout, map change). Only characters writes the row. */
  async saveLocation(
    characterId: number,
    at: { mapId: number; x: number; y: number },
  ): Promise<void> {
    await this.ctx.db.query(
      'UPDATE characters SET map_id = $2, x = $3, y = $4, last_login = now() WHERE id = $1',
      [characterId, at.mapId, Math.round(at.x), Math.round(at.y)],
    );
  }

  /** The option key per category the character was created with. */
  async appearance(characterId: number): Promise<Record<string, string>> {
    const rows = await this.ctx.db.query<{ choices: Record<string, string> }>(
      'SELECT choices FROM character_appearance WHERE character_id = $1',
      [characterId],
    );
    return rows[0]?.choices ?? {};
  }

  /** Checks one choice per category that has options, each offered for the chosen body. */
  private checkAppearance(
    choices: Record<string, string>,
    atCreation = false,
  ): Record<string, string> {
    const byCategory = new Map<string, Map<string, CreationOption>>();
    for (const o of this.creationOptions()) {
      if (atCreation && !o.at_creation) continue;
      if (!byCategory.has(o.category)) byCategory.set(o.category, new Map());
      byCategory.get(o.category)!.set(o.key, o);
    }
    const fail = (category: string) =>
      new CharacterFailure('appearance_invalid', undefined, { category });
    for (const category of Object.keys(choices)) {
      if (!byCategory.has(category)) throw fail(category);
    }
    const body = choices.body;
    if (byCategory.has('body') && !byCategory.get('body')!.has(body ?? '')) throw fail('body');
    const result: Record<string, string> = {};
    for (const [category, options] of byCategory) {
      // A category left out takes its first offer for the body (the screen always sends one).
      const option =
        options.get(choices[category] ?? '') ??
        (category !== 'body' && !(category in choices)
          ? [...options.values()].find(
              (o) =>
                o.body_types.length === 0 || (body !== undefined && o.body_types.includes(body)),
            )
          : undefined);
      if (!option) throw fail(category);
      if (body !== undefined && option.body_types.length > 0 && !option.body_types.includes(body)) {
        throw fail(category);
      }
      result[category] = option.key;
    }
    for (const [category, key] of Object.entries(result)) {
      const option = byCategory.get(category)!.get(key)!;
      if (this.suits(option, result)) continue;
      // A look left out takes the first that suits; one chosen that does not is refused.
      if (category in choices) throw fail(category);
      const other = [...byCategory.get(category)!.values()].find((o) => this.suits(o, result));
      if (!other) throw fail(category);
      result[category] = other.key;
    }
    return result;
  }

  /** The account's slots: the free ones plus those it bought or earned, up to the cap. */
  async slotsOf(accountId: number, db: Queryable = this.ctx.db): Promise<SlotCount> {
    const s = await this.settings();
    const [row] = await db.query<{ extra: number }>(
      `SELECT coalesce(sum(slots), 0)::int AS extra FROM characters_slot_grants
       WHERE game_id = $1 AND account_id = $2`,
      [this.ctx.gameId, accountId],
    );
    const extra = Math.max(0, Math.min(s.maxExtraSlots, row?.extra ?? 0));
    return { slots: s.slots + extra, free: s.slots, extra, more: s.maxExtraSlots - extra };
  }

  /**
   * Adds bought or earned slots to an account (B3.3b): the cash shop (B7.11) and quests call
   * this, and GMs with `characters.add-slot`. At most `maxExtraSlots` in all, else
   * slots_maxed. A grant with a `key` (a payment id) acts once, however often it comes.
   */
  async addSlots(
    accountId: number,
    count: number,
    by: ServiceActor & { key?: string; transaction?: EffectTransaction },
  ): Promise<SlotCount> {
    if (!Number.isInteger(count) || count < 1) throw new Error(`bad slot count ${count}`);
    const s = await this.settings();
    const joined = by.transaction;
    // In the caller's transaction (an item use, B6.3: the coupon and the slot commit
    // together), else in one of its own.
    const run = async (tx: Queryable) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `characters.slots:${this.ctx.gameId}:${accountId}`,
      ]);
      if (by.key) {
        const done = await tx.query(
          'SELECT 1 FROM characters_slot_grants WHERE game_id = $1 AND key = $2',
          [this.ctx.gameId, by.key],
        );
        if (done.length > 0) return false;
      }
      const { extra } = await this.slotsOf(accountId, tx);
      if (extra + count > s.maxExtraSlots) {
        throw new CharacterFailure('slots_maxed', undefined, { max: s.slots + s.maxExtraSlots });
      }
      await tx.query(
        `INSERT INTO characters_slot_grants (game_id, account_id, slots, reason, key)
         VALUES ($1, $2, $3, $4, $5)`,
        [this.ctx.gameId, accountId, count, by.reason ?? by.actor, by.key ?? null],
      );
      return true;
    };
    const added = joined ? await run(joined.tx) : await this.ctx.db.transaction(run);
    const audit = async () => {
      if (!added) return;
      await this.ctx.audit.write({
        actor: by.actor,
        action: 'add-slot',
        target: `account:${accountId}`,
        data: { slots: count, reason: by.reason ?? null, key: by.key ?? null },
      });
    };
    if (joined) joined.afterCommit(audit);
    else await audit();
    return this.slotsOf(accountId, joined?.tx);
  }

  private async freeSlot(db: Queryable, accountId: number, slots: number): Promise<number> {
    const rows = await db.query<{ slot: number }>(
      'SELECT slot FROM characters WHERE account_id = $1 AND deleted_at IS NULL AND NOT test_play',
      [accountId],
    );
    const taken = new Set(rows.map((r) => r.slot));
    for (let s = 0; s < slots; s++) if (!taken.has(s)) return s;
    throw new CharacterFailure('no_free_slot', undefined, { slots });
  }

  /**
   * Name changes wait on each other per name, so a rename and a creation cannot both win.
   * Several names lock in one order, so two renames that swap names do not deadlock.
   */
  private async lockName(tx: Queryable, ...names: string[]): Promise<void> {
    const keys = [...new Set(names.map((n) => n.toLowerCase()))].sort();
    for (const key of keys) {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `characters.name:${this.ctx.gameId}:${key}`,
      ]);
    }
  }

  /** Whether a live character other than `except` holds `name` from a rename (owner: 30 days). */
  private async held(tx: Queryable, name: string, except = -1): Promise<boolean> {
    const rows = await tx.query(
      `SELECT 1 FROM character_old_names h JOIN characters c ON c.id = h.character_id
       WHERE c.game_id = $1 AND c.deleted_at IS NULL AND NOT c.test_play
         AND lower(h.name) = lower($2)
         AND h.held_until > now() AND h.character_id <> $3
       LIMIT 1`,
      [this.ctx.gameId, name, except],
    );
    return rows.length > 0;
  }

  // ---------------------------------------------------------------- rolled stats (B3.3b)

  /** Base stats with a dice range, in display order. */
  private rolledDefs(): StatDefRow[] {
    return [...this.ctx.content.snapshot().all(statDefs).values()]
      .filter((d) => d.kind === 'base' && d.roll_min !== null && d.roll_max !== null)
      .sort((a, b) => a.tooltip_order - b.tooltip_order || a.key.localeCompare(b.key));
  }

  /**
   * One roll of the dice (owner, class-pick-timing: "Original MapleStory: rolled stats"):
   * each rolled stat within its range and its own min and max. With `rollTotal`, integer
   * stats share out that total, one point at a time to a stat that is not full yet.
   */
  private rollStats(total: number): Record<string, number> {
    const defs = this.rolledDefs();
    const ranges = defs.map((d) => {
      let lo = d.roll_min!;
      let hi = d.roll_max!;
      if (d.min !== null) lo = Math.max(lo, d.min);
      if (d.max !== null) hi = Math.min(hi, d.max);
      const integer = d.value_type === 'integer';
      if (integer) [lo, hi] = [Math.ceil(lo), Math.floor(hi)];
      return { key: d.key, lo, hi: Math.max(lo, hi), integer };
    });
    const out: Record<string, number> = {};
    const low = ranges.reduce((n, r) => n + r.lo, 0);
    const high = ranges.reduce((n, r) => n + r.hi, 0);
    if (total > 0 && ranges.every((r) => r.integer) && total >= low && total <= high) {
      for (const r of ranges) out[r.key] = r.lo;
      for (let left = total - low; left > 0; left--) {
        const open = ranges.filter((r) => out[r.key]! < r.hi);
        const pick = open[Math.floor(this.random() * open.length)]!;
        out[pick.key]!++;
      }
      return out;
    }
    if (total > 0 && ranges.length > 0) {
      this.ctx.log.warn('rollTotal cannot be met by the dice ranges; each stat rolls alone', {
        total,
        low,
        high,
      });
    }
    for (const r of ranges) {
      out[r.key] = r.integer
        ? r.lo + Math.floor(this.random() * (r.hi - r.lo + 1))
        : r.lo + this.random() * (r.hi - r.lo);
    }
    return out;
  }

  private rolledView(values: Record<string, number>): RolledStat[] {
    return this.rolledDefs()
      .filter((d) => values[d.key] !== undefined)
      .map((d) => ({
        key: d.key,
        label: d.label,
        abbreviation: d.abbreviation,
        value: values[d.key]!,
      }));
  }

  /** Whether a stored roll still fits the stats that roll now (content can change). */
  private fits(values: Record<string, number> | undefined): values is Record<string, number> {
    if (!values) return false;
    const keys = this.rolledDefs().map((d) => d.key);
    return keys.length === Object.keys(values).length && keys.every((k) => k in values);
  }

  /**
   * Rolls the dice again for the account's next character (re-roll as often as you like),
   * on the server: creation uses the last roll, so a client cannot choose its stats.
   */
  async roll(accountId: number): Promise<RolledStat[]> {
    const values = this.rollStats((await this.settings()).rollTotal);
    await this.ctx.db.query(
      `INSERT INTO characters_rolls (game_id, account_id, stats) VALUES ($1, $2, $3)
       ON CONFLICT (game_id, account_id) DO UPDATE SET stats = EXCLUDED.stats, rolled_at = now()`,
      [this.ctx.gameId, accountId, JSON.stringify(values)],
    );
    return this.rolledView(values);
  }

  /** The roll the next character will get, or null when there is none yet. */
  async currentRoll(accountId: number): Promise<RolledStat[] | null> {
    const [row] = await this.ctx.db.query<{ stats: Record<string, number> }>(
      'SELECT stats FROM characters_rolls WHERE game_id = $1 AND account_id = $2',
      [this.ctx.gameId, accountId],
    );
    return this.fits(row?.stats) ? this.rolledView(row.stats) : null;
  }

  /**
   * Creates a character (design 5.2.5) in a free slot, classless (job 0; the class is picked
   * at level 10, B3.3b), with the stats the dice last rolled for the account, or a fresh
   * roll when it has none.
   */
  async create(accountId: number, input: CreateInput): Promise<CharacterSummary> {
    const s = await this.settings();
    const name = this.checkName(input.name);
    const choices = this.checkAppearance(input.appearance ?? {}, true);
    const { slots } = await this.slotsOf(accountId);
    if (input.slot !== undefined && (input.slot < 0 || input.slot >= slots)) {
      throw new CharacterFailure('slot_invalid', undefined, { slots });
    }
    const kit = this.ctx.content.snapshot().get(startingKits, s.startingKit);
    let row: Row;
    try {
      row = await this.ctx.db.transaction(async (tx) => {
        await this.lockName(tx, name);
        if (await this.held(tx, name)) throw new CharacterFailure('name_held', undefined, { name });
        const slot = input.slot ?? (await this.freeSlot(tx, accountId, slots));
        const [created] = await tx.query<Row>(
          `INSERT INTO characters (game_id, account_id, slot, name, map_id, x, y, return_map_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $5) RETURNING *`,
          [this.ctx.gameId, accountId, slot, name, kit?.map_id ?? 0, kit?.x ?? 0, kit?.y ?? 0],
        );
        // Every base stat starts at its default (design 5.2.2), or at what the dice rolled.
        const [stored] = await tx.query<{ stats: Record<string, number> }>(
          'DELETE FROM characters_rolls WHERE game_id = $1 AND account_id = $2 RETURNING stats',
          [this.ctx.gameId, accountId],
        );
        const rolled = this.fits(stored?.stats) ? stored.stats : this.rollStats(s.rollTotal);
        await this.fill(tx, created!.id, kit?.gold ?? 0, choices, rolled);
        return created!;
      });
    } catch (err) {
      const index = uniqueViolation(err);
      if (index === 'characters_name_idx')
        throw new CharacterFailure('name_taken', undefined, { name });
      if (index === 'characters_slot_idx') throw new CharacterFailure('slot_taken');
      throw err;
    }
    this.ctx.log.info('character created', { characterId: row.id, accountId });
    this.ctx.events.emit(standardEvents.characterCreated, {
      characterId: row.id,
      accountId,
      startingItems: this.startingItems(kit, choices),
    });
    return summary(row);
  }

  /** The kit's items, with each worn as the kit says or as the creation choices pick. */
  private startingItems(kit: StartingKit | undefined, choices: Record<string, string>) {
    const picked = new Set(Object.values(choices));
    return (kit?.items ?? [])
      .filter((i) => i.only_with === undefined || picked.has(i.only_with))
      .map(({ when, only_with: _only, ...item }) =>
        when === undefined ? item : { ...item, equip: picked.has(when) },
      );
  }

  /** A new character's starting gold, look and base stats, inside its creation. */
  private async fill(
    tx: Queryable,
    characterId: number,
    gold: number,
    choices: Record<string, string>,
    rolled: Record<string, number>,
  ): Promise<void> {
    // Starting gold goes through the gold helper like every other change.
    if (gold) await new CharacterGold(this.ctx).change(characterId, gold, 'starting-kit', tx);
    await tx.query('INSERT INTO character_appearance (character_id, choices) VALUES ($1, $2)', [
      characterId,
      JSON.stringify(choices),
    ]);
    const base = [...this.ctx.content.snapshot().all(statDefs).values()].filter(
      (d) => d.kind === 'base',
    );
    if (base.length > 0) {
      await tx.query(
        `INSERT INTO character_stats (character_id, stat_key, base_value)
         SELECT $1, unnest($2::text[]), unnest($3::float8[])`,
        [characterId, base.map((d) => d.key), base.map((d) => rolled[d.key] ?? d.default_value)],
      );
    }
  }

  // ---------------------------------------------------------------- test plays (B4.8b)

  /** The first look of each appearance category, fitting the first body. */
  private firstLook(): Record<string, string> {
    const options = this.creationOptions();
    const body = options.find((o) => o.category === 'body');
    const out: Record<string, string> = body ? { body: body.key } : {};
    for (const o of options) {
      if (o.category in out || !o.at_creation) continue;
      if (body && o.body_types.length > 0 && !o.body_types.includes(body.key)) continue;
      out[o.category] = o.key;
    }
    return out;
  }

  /**
   * A test play's character (B4.8b): a new character as `create` makes one (the starting
   * kit, rolled stats, the first look of each appearance category), standing at `at` (a map
   * that may exist only in the drafts), for one test play of unpublished changes. It is
   * never listed and holds no slot or name, so the player's own characters stay as they
   * are whatever the test does. `removeTest` takes it away when the test play ends.
   */
  async createTest(
    accountId: number,
    name: string,
    at?: { mapId: number; x: number; y: number },
  ): Promise<CharacterSummary> {
    const s = await this.settings();
    const kit = this.ctx.content.snapshot().get(startingKits, s.startingKit);
    const start = at ?? { mapId: kit?.map_id ?? 0, x: kit?.x ?? 0, y: kit?.y ?? 0 };
    const row = await this.ctx.db.transaction(async (tx) => {
      const [created] = await tx.query<Row>(
        `INSERT INTO characters
           (game_id, account_id, slot, name, map_id, x, y, return_map_id, test_play, test_seen_at)
         VALUES ($1, $2, 0, $3, $4, $5, $6, $4, true, now()) RETURNING *`,
        [this.ctx.gameId, accountId, name, start.mapId, Math.round(start.x), Math.round(start.y)],
      );
      await this.fill(
        tx,
        created!.id,
        kit?.gold ?? 0,
        this.firstLook(),
        this.rollStats(s.rollTotal),
      );
      return created!;
    });
    this.ctx.log.info('test play character created', { characterId: row.id, accountId });
    this.ctx.events.emit(standardEvents.characterCreated, {
      characterId: row.id,
      accountId,
      startingItems: this.startingItems(kit, this.firstLook()),
    });
    return summary(row);
  }

  /** Whether a character is a test play's. */
  async isTest(characterId: number): Promise<boolean> {
    const rows = await this.ctx.db.query(
      'SELECT 1 FROM characters WHERE id = $1 AND game_id = $2 AND test_play',
      [characterId, this.ctx.gameId],
    );
    return rows.length > 0;
  }

  /**
   * A test play's character goes for good, with what every module kept for it
   * (`character.purged`). A player's own character is never removed this way.
   */
  async removeTest(characterId: number): Promise<boolean> {
    const [row] = await this.ctx.db.query<{ account_id: number }>(
      'SELECT account_id FROM characters WHERE id = $1 AND game_id = $2 AND test_play',
      [characterId, this.ctx.gameId],
    );
    if (!row) return false;
    await this.purgeOne(characterId, Number(row.account_id));
    return true;
  }

  /**
   * The test plays of this process are still open: their characters stay (`purgeTests`
   * removes those nobody has kept for a while, so another process's open test play keeps its
   * own too). Sessions calls it for every member, in the world or not, every half minute.
   */
  async keepTests(characterIds: number[]): Promise<void> {
    if (characterIds.length === 0) return;
    await this.ctx.db.query(
      `UPDATE characters SET test_seen_at = now()
       WHERE game_id = $1 AND test_play AND id = ANY($2::bigint[])`,
      [this.ctx.gameId, characterIds],
    );
  }

  /**
   * Test play characters a stopped server left behind: those no process has kept
   * (`keepTests`) for `minutes`, that no process plays now and that `keep` does not name
   * (the test plays of this process).
   */
  async purgeTests(
    options: { keep?: (characterId: number) => boolean; minutes?: number } = {},
  ): Promise<number> {
    const { keep = () => false, minutes = 10 } = options;
    const rows = await this.ctx.db.query<{ id: number }>(
      `SELECT id FROM characters WHERE game_id = $1 AND test_play
         AND coalesce(test_seen_at, created_at) <= now() - make_interval(secs => $2)
       ORDER BY id`,
      [this.ctx.gameId, minutes * 60],
    );
    let purged = 0;
    for (const r of rows) {
      const id = Number(r.id);
      if (keep(id) || (await this.ctx.sessions.isLive(id))) continue;
      if (await this.removeTest(id)) purged++;
    }
    if (purged > 0) this.ctx.log.info('test play characters left behind removed', { purged });
    return purged;
  }

  /**
   * Soft delete (design 5.2.5). The player types the name to confirm. The slot and the
   * name are free at once; a GM can restore the character within the recovery window.
   */
  async remove(accountId: number, characterId: number, confirmName: string): Promise<Date> {
    const s = await this.settings();
    const rows = await this.ctx.db.query<Row>(
      `SELECT * FROM characters
       WHERE id = $1 AND account_id = $2 AND game_id = $3 AND deleted_at IS NULL AND NOT test_play`,
      [characterId, accountId, this.ctx.gameId],
    );
    const row = rows[0];
    if (!row) throw new CharacterFailure('not_found');
    if (normalizeName(confirmName).toLowerCase() !== row.name.toLowerCase()) {
      throw new CharacterFailure('wrong_name');
    }
    if (await this.ctx.sessions.isLive(characterId)) throw new CharacterFailure('online');
    const [deleted] = await this.ctx.db.query<{ deleted_at: Date }>(
      'UPDATE characters SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING deleted_at',
      [characterId],
    );
    if (!deleted) throw new CharacterFailure('not_found');
    this.ctx.log.info('character deleted', { characterId, accountId });
    this.ctx.events.emit(standardEvents.characterDeleted, { characterId, accountId });
    return new Date(deleted.deleted_at.getTime() + s.recoveryDays * 86_400_000);
  }

  /** Deleted characters still inside the recovery window, by account or by name. */
  async deleted(filter: { accountId?: number; name?: string }): Promise<DeletedCharacter[]> {
    const s = await this.settings();
    const rows = await this.ctx.db.query<Row & { deleted_at: Date }>(
      `SELECT * FROM characters
       WHERE game_id = $1 AND deleted_at > now() - make_interval(secs => $2) AND NOT test_play
         AND ($3::bigint IS NULL OR account_id = $3) AND ($4::text IS NULL OR lower(name) = lower($4))
       ORDER BY deleted_at DESC`,
      [this.ctx.gameId, s.recoveryDays * 86_400, filter.accountId ?? null, filter.name ?? null],
    );
    return rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      slot: r.slot,
      name: r.name,
      level: r.level,
      deletedAt: r.deleted_at,
      restorableUntil: new Date(r.deleted_at.getTime() + s.recoveryDays * 86_400_000),
    }));
  }

  /**
   * Restore inside the recovery window (design 5.2.5): by a GM, or by the player, whose own
   * character it must be (`owner`, B3.3b). The character gets its old slot, or the lowest
   * free one. Fails with name_taken (or name_held) if another character took or holds the
   * name, and with no_free_slot when every slot is in use.
   */
  async restore(characterId: number, actor: string, owner?: number): Promise<CharacterSummary> {
    const s = await this.settings();
    try {
      const row = await this.ctx.db.transaction(async (tx) => {
        const [found] = await tx.query<Row>(
          `SELECT * FROM characters
           WHERE id = $1 AND game_id = $2 AND deleted_at > now() - make_interval(secs => $3)
             AND ($4::bigint IS NULL OR account_id = $4) AND NOT test_play
           FOR UPDATE`,
          [characterId, this.ctx.gameId, s.recoveryDays * 86_400, owner ?? null],
        );
        if (!found) throw new CharacterFailure('not_restorable');
        await this.lockName(tx, found.name);
        if (await this.held(tx, found.name, characterId)) {
          throw new CharacterFailure('name_held', undefined, { name: found.name });
        }
        const taken = await tx.query<{ id: number }>(
          `SELECT id FROM characters
           WHERE game_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL AND NOT test_play`,
          [this.ctx.gameId, found.name],
        );
        if (taken.length > 0)
          throw new CharacterFailure('name_taken', undefined, { name: found.name });
        const busy = await tx.query(
          `SELECT 1 FROM characters
           WHERE account_id = $1 AND slot = $2 AND deleted_at IS NULL AND NOT test_play`,
          [found.account_id, found.slot],
        );
        const { slots } = await this.slotsOf(found.account_id, tx);
        const slot =
          busy.length === 0 && found.slot < slots
            ? found.slot
            : await this.freeSlot(tx, found.account_id, slots);
        const [restored] = await tx.query<Row>(
          'UPDATE characters SET deleted_at = NULL, slot = $2 WHERE id = $1 RETURNING *',
          [characterId, slot],
        );
        return restored!;
      });
      await this.ctx.audit.write({
        actor,
        action: 'restore',
        target: `character:${characterId}`,
        data: { name: row.name, accountId: row.account_id, slot: row.slot, byPlayer: !!owner },
      });
      this.ctx.events.emit(standardEvents.characterRestored, {
        characterId,
        accountId: row.account_id,
      });
      return summary(row);
    } catch (err) {
      // Another restore or creation won the name or slot between the check and the update.
      const index = uniqueViolation(err);
      if (index === 'characters_name_idx') throw new CharacterFailure('name_taken');
      if (index === 'characters_slot_idx') throw new CharacterFailure('no_free_slot');
      throw err;
    }
  }

  // ---------------------------------------------------------------- services (B3.3b)

  /**
   * Renames a character (owner, character-names: with an item such as a name change
   * coupon, B6.3 and B7.11; or a GM). The name rules apply as at creation, and the old name
   * is held for `nameHoldDays`: nobody else can take it, and this character can take it
   * back. Changing only the case holds nothing. Works while the character plays; modules
   * that show names hear `character.renamed`.
   */
  async rename(
    characterId: number,
    newName: string,
    by: ServiceActor,
  ): Promise<{ name: string; previousName: string }> {
    const s = await this.settings();
    const name = this.checkName(newName);
    let done: { name: string; previousName: string; accountId: number };
    try {
      done = await this.ctx.db.transaction(async (tx) => {
        const [row] = await tx.query<Row>(
          'SELECT * FROM characters WHERE id = $1 AND game_id = $2 AND deleted_at IS NULL FOR UPDATE',
          [characterId, this.ctx.gameId],
        );
        if (!row) throw new CharacterFailure('not_found');
        if (row.name === name) throw new CharacterFailure('name_same', undefined, { name });
        // The old name too: a creation of it waits, then finds it held.
        await this.lockName(tx, name, row.name);
        const caseOnly = row.name.toLowerCase() === name.toLowerCase();
        if (!caseOnly) {
          const taken = await tx.query(
            `SELECT 1 FROM characters
             WHERE game_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL
               AND NOT test_play AND id <> $3`,
            [this.ctx.gameId, name, characterId],
          );
          if (taken.length > 0) throw new CharacterFailure('name_taken', undefined, { name });
          if (await this.held(tx, name, characterId)) {
            throw new CharacterFailure('name_held', undefined, { name });
          }
        }
        await tx.query('UPDATE characters SET name = $2 WHERE id = $1', [characterId, name]);
        // Taking one's own old name back ends its hold.
        await tx.query(
          'DELETE FROM character_old_names WHERE character_id = $1 AND lower(name) = lower($2)',
          [characterId, name],
        );
        if (!caseOnly) {
          await tx.query(
            `INSERT INTO character_old_names (character_id, name, held_until)
             VALUES ($1, $2, now() + make_interval(secs => $3))`,
            [characterId, row.name, s.nameHoldDays * 86_400],
          );
        }
        return { name, previousName: row.name, accountId: Number(row.account_id) };
      });
    } catch (err) {
      if (uniqueViolation(err) === 'characters_name_idx') {
        throw new CharacterFailure('name_taken', undefined, { name });
      }
      throw err;
    }
    await this.ctx.audit.write({
      actor: by.actor,
      action: 'rename',
      target: `character:${characterId}`,
      data: { from: done.previousName, to: done.name, reason: by.reason ?? null },
    });
    this.ctx.events.emit(standardEvents.characterRenamed, { characterId, ...done });
    this.ctx.log.info('character renamed', { characterId });
    return { name: done.name, previousName: done.previousName };
  }

  /**
   * The hair and face salon (B3.3b): changes some creation choices, each an option of its
   * category offered for the character's body, in the categories the salon may change
   * (`categories`, else the `salonCategories` setting). paperdoll hears
   * `character.appearance-changed` and every player nearby sees the new look within a tick.
   * Returns the choices now.
   */
  async changeAppearance(
    characterId: number,
    changes: Record<string, string>,
    by: ServiceActor & { categories?: string[] },
  ): Promise<Record<string, string>> {
    const s = await this.settings();
    const allowed = new Set(by.categories?.length ? by.categories : s.salonCategories);
    const [row] = await this.ctx.db.query<{ account_id: number }>(
      'SELECT account_id FROM characters WHERE id = $1 AND game_id = $2 AND deleted_at IS NULL',
      [characterId, this.ctx.gameId],
    );
    if (!row) throw new CharacterFailure('not_found');
    const options = this.creationOptions();
    const find = (category: string, key: string | undefined) =>
      options.find((o) => o.category === category && o.key === key);
    const fail = (category: string) =>
      new CharacterFailure('appearance_invalid', undefined, { category });
    const current = await this.appearance(characterId);
    const next = { ...current };
    for (const [category, key] of Object.entries(changes)) {
      if (!allowed.has(category) || !find(category, key)) throw fail(category);
      next[category] = key;
    }
    // A look that no longer suits the rest (a skin colour after a Race Change) becomes the
    // first of its category that does (owner, 20 November: the colours follow the race).
    for (const [category, key] of Object.entries(next)) {
      if (category in changes) continue;
      const option = find(category, key);
      if (!option || this.suits(option, next)) continue;
      const other = options.find(
        (o) =>
          o.category === category &&
          this.suits(o, next) &&
          (o.body_types.length === 0 || o.body_types.includes(next.body ?? '')),
      );
      if (other) next[category] = other.key;
    }
    for (const category of Object.keys(changes)) {
      if (!this.suits(find(category, next[category])!, next)) throw fail(category);
    }
    // Every choice, changed or not, must suit the body it ends with (a coupon may change it).
    const body = next.body;
    for (const [category, key] of Object.entries(next)) {
      const option = find(category, key);
      if (body !== undefined && option && option.body_types.length > 0) {
        if (!option.body_types.includes(body)) throw fail(category);
      }
    }
    if (Object.keys(next).every((k) => next[k] === current[k])) {
      throw new CharacterFailure('appearance_unchanged');
    }
    await this.ctx.db.query(
      `INSERT INTO character_appearance (character_id, choices) VALUES ($1, $2)
       ON CONFLICT (character_id) DO UPDATE SET choices = EXCLUDED.choices`,
      [characterId, JSON.stringify(next)],
    );
    await this.ctx.audit.write({
      actor: by.actor,
      action: 'change-look',
      target: `character:${characterId}`,
      data: { changes, reason: by.reason ?? null },
    });
    this.ctx.events.emit(standardEvents.characterAppearanceChanged, {
      characterId,
      accountId: Number(row.account_id),
    });
    return next;
  }

  /** The account a live character belongs to. */
  async accountOf(characterId: number): Promise<number> {
    const [row] = await this.ctx.db.query<{ account_id: number }>(
      'SELECT account_id FROM characters WHERE id = $1 AND game_id = $2 AND deleted_at IS NULL',
      [characterId, this.ctx.gameId],
    );
    if (!row) throw new CharacterFailure('not_found');
    return Number(row.account_id);
  }

  /**
   * The account is gone (account.purged, B3.2b): every character on it goes too, live or
   * deleted (see `purgeOne`); so do its slot grants and its unused roll. `unload` saves and
   * forgets a character still in memory first. Safe to run again: a purge that failed part
   * way finishes on the next try.
   */
  async purgeAccount(accountId: number, unload: (id: number) => Promise<void>): Promise<number> {
    const rows = await this.ctx.db.query<{ id: number }>(
      'SELECT id FROM characters WHERE game_id = $1 AND account_id = $2 ORDER BY id',
      [this.ctx.gameId, accountId],
    );
    const ids = rows.map((r) => Number(r.id));
    for (const id of ids) await unload(id);
    // Entries about the account itself (slots, restores) may name its characters too.
    for (const id of ids) await this.purgeOne(id, accountId, [`account:${accountId}`]);
    await this.ctx.db.query(
      'DELETE FROM characters_slot_grants WHERE game_id = $1 AND account_id = $2',
      [this.ctx.gameId, accountId],
    );
    await this.ctx.db.query('DELETE FROM characters_rolls WHERE game_id = $1 AND account_id = $2', [
      this.ctx.gameId,
      accountId,
    ]);
    if (ids.length > 0) this.ctx.log.info('characters of a purged account purged', { accountId });
    return ids.length;
  }

  /**
   * Removes characters past the recovery window. Each goes on its own; one that fails stays
   * and goes on the next run.
   */
  async purgeExpired(): Promise<number> {
    const s = await this.settings();
    const rows = await this.ctx.db.query<{ id: number; account_id: number }>(
      `SELECT id, account_id FROM characters
       WHERE game_id = $1 AND deleted_at <= now() - make_interval(secs => $2)
       ORDER BY id`,
      [this.ctx.gameId, s.recoveryDays * 86_400],
    );
    let purged = 0;
    for (const r of rows) {
      try {
        await this.purgeOne(Number(r.id), Number(r.account_id));
        purged++;
      } catch (err) {
        this.ctx.log.error('purging a character failed; the next run tries again', {
          characterId: r.id,
          err: String(err),
        });
      }
    }
    if (purged > 0) this.ctx.log.info('characters purged', { count: purged });
    return purged;
  }

  /**
   * One character goes for good. Its names, old ones included, leave the audit entries
   * about it (`about`: also the account's, when the account goes); `character.purged` runs
   * every module's purge and waits for it; the row goes last, so a failure leaves it to be
   * tried again.
   */
  private async purgeOne(
    characterId: number,
    accountId: number,
    about: string[] = [],
  ): Promise<void> {
    const names = await this.ctx.db.query<{ name: string }>(
      `SELECT name FROM characters WHERE id = $1
       UNION SELECT name FROM character_old_names WHERE character_id = $1`,
      [characterId],
    );
    await this.ctx.audit.anonymize(
      names.map((n) => n.name),
      [`character:${characterId}`, ...about],
    );
    await this.ctx.events.emitAndWait(standardEvents.characterPurged, { characterId, accountId });
    await this.forgetActors([characterId]);
    await this.ctx.db.query('DELETE FROM characters WHERE id = $1', [characterId]);
  }

  /**
   * Fame changes a purged character made to others stay in their logs, without who made
   * them (their own rows go with the character).
   */
  private async forgetActors(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await this.ctx.db.query(
      'UPDATE character_fame_log SET actor_id = NULL WHERE actor_id = ANY($1)',
      [ids],
    );
  }
}

import { defineModule, standardEvents, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { LootApi } from '@mmorpg/module-loot';
import type { MobsApi } from '@mmorpg/module-mobs';
import { maps, regions, type WorldApi } from '@mmorpg/module-core-world';
import { factionDefs, type FactionsApi } from '@mmorpg/module-factions';
import { honorRanks, pvpZones, ZONE_RULES, type ZoneRule } from './content.js';
import { honorOfKill, rankOf } from './honor.js';
import { PVP_STRINGS } from './strings.js';
import { pvpNoticeMessage, pvpStateMessage } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { settingsSchema, type PvpSettings } from './settings.js';
import { coloursApply, regionZone, relationIn, SAFE, strictest, type Zone } from './zones.js';
import {
  afterAttack,
  afterKill,
  afterOnline,
  colourOf,
  NONE,
  type Colour,
  type Marks,
} from './colours.js';

export {
  honorRanks,
  pvpZones,
  ZONE_RULES,
  type HonorRankRow,
  type ZoneRow,
  type ZoneRule,
} from './content.js';
export { honorOfKill, honorShare, rankOf, type Rank } from './honor.js';
export { PVP_STRINGS } from './strings.js';
export { settingsSchema as pvpSettingsSchema, type PvpSettings } from './settings.js';
export { coloursApply, regionZone, relationIn, SAFE, strictest, type Zone } from './zones.js';
export {
  afterAttack,
  afterKill,
  afterOnline,
  colourOf,
  PINK_MS,
  RED_MS,
  type Colour,
  type Marks,
} from './colours.js';

/** What other modules read: a character's name colour, and word when colours change. */
export interface PvpApi {
  colourOf(characterId: number): Colour;
  /** Called when any name changes colour; gives the undo. */
  onChange(fn: () => void): () => void;
  /** The PvP rule where a character in the world stands: its region's, else its map's. */
  zoneOf(characterId: number): Zone | undefined;
  /** The side that controls a contested map, or null. */
  controllerOf(mapId: number): number | null;
  /**
   * Decides the contested maps from the EXP earned before a time (default: now, so the current
   * window too). The 4-hour job calls it as each window ends; staff tools and tests may too.
   */
  decideContests(before?: number): Promise<void>;
  /** The EXP multiplier a character earns now from its side controlling its contested map. */
  expBonus(characterId: number): number;
  /** A boss or mini-boss killed: honor for everyone with a share (mobs calls it; tests may). */
  bossKilled(kill: BossKill): Promise<void>;
  /** A character's honor (B8.1b). */
  honorOf(characterId: number): Promise<number>;
  /** The badge id of a character's honor rank (`honor.<rank id>`), for one in the world. */
  badgeOf(characterId: number): string | undefined;
  /**
   * Word for one player (a kill, honor, the warning on entering PvP land): a string key and its
   * parameters. Chat shows them as system lines (pvp names no social module). Gives the undo.
   */
  onNotice(fn: Notice): () => void;
  /** The kill log: a character's PvP kills and deaths, newest first. */
  killLog(characterId: number, limit?: number): Promise<KillEntry[]>;
  /**
   * The last players who killed a character, newest first, each once (the wanted board); with
   * `withinHours`, only kills that recent.
   */
  recentKillers(victimId: number, limit?: number, withinHours?: number): Promise<number[]>;
  /**
   * The top of the honor or the kills board (C5 titles): character and score, best first. A
   * character's kills count each victim once a day at most, as honor does.
   */
  top(board: 'honor' | 'pk', limit: number): Promise<{ id: number; score: number }[]>;
  /** Called after each PvP kill is logged (the wanted board pays bounties). Gives the undo. */
  onKill(fn: (killerId: number, victimId: number) => void): () => void;
}

/** A monster kill as boss honor reads it. */
export interface BossKill {
  boss: boolean;
  miniBoss: boolean;
  honor: number | null;
  characters: number[];
}

export type Notice = (
  characterId: number,
  key: string,
  params: Record<string, string | number>,
) => void;

/** One line of the kill log: who defeated whom, where, and the honor it moved. */
export interface KillEntry {
  killerId: number;
  victimId: number;
  mapId: number;
  rule: string;
  killerColour: string;
  victimColour: string;
  honorGained: number;
  honorLost: number;
  at: Date;
}

/** What a hot reload hands over: which space each character in the world stands in. */
export interface PvpState {
  where: [number, string][];
}

interface Runtime {
  settings: PvpSettings;
  /** The space each character in the world stands in. */
  where: Map<number, string>;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
  /** The name colours of the characters in the world (the owner's rules of 16 November). */
  marks: Map<number, Marks>;
  listeners: Set<() => void>;
  /** Told of each logged PvP kill. */
  killFns: Set<(killerId: number, victimId: number) => void>;
  /** The last moment online time was counted, for the red names' hour. */
  countedAt: number;
  /** The region each character in the world stands in (its id on the map), when in one. */
  regionOf: Map<number, number>;
  /** The honor of the characters in the world, for their rank badge. */
  honor: Map<number, number>;
  notices: Set<Notice>;
  /** Gives a boss kill's honor (set at start). */
  bossKilled: (kill: BossKill) => Promise<void>;
  /** The contested-map EXP multiplier of a character (set at start; 1 before). */
  expBonus: (characterId: number) => number;
  /** Who controls each contested map (its id: the side). */
  control: Map<number, number | null>;
  /** Decides the contested maps for every window before a time (set at start). */
  decide: (before: number) => Promise<void>;
  /** Ask the world for a character's PvP rule (set at start). */
  zoneOf: (id: number) => Zone | undefined;
}

async function readHonor(ctx: ModuleContext, id: number): Promise<number> {
  const [row] = await ctx.db.query<{ honor: number }>(
    'SELECT honor FROM pvp_honor WHERE character_id = $1',
    [id],
  );
  return row?.honor ?? 0;
}

async function readKillLog(ctx: ModuleContext, id: number, limit: number): Promise<KillEntry[]> {
  const rows = await ctx.db.query<{
    killer_id: number;
    victim_id: number;
    map_id: number;
    rule: string;
    killer_colour: string;
    victim_colour: string;
    honor_gained: number;
    honor_lost: number;
    at: Date;
  }>(
    `SELECT killer_id, victim_id, map_id, rule, killer_colour, victim_colour, honor_gained,
            honor_lost, at
     FROM pvp_kills WHERE killer_id = $1 OR victim_id = $1 ORDER BY id DESC LIMIT $2`,
    [id, limit],
  );
  return rows.map((k) => ({
    killerId: k.killer_id,
    victimId: k.victim_id,
    mapId: k.map_id,
    rule: k.rule,
    killerColour: k.killer_colour,
    victimColour: k.victim_colour,
    honorGained: k.honor_gained,
    honorLost: k.honor_lost,
    at: new Date(k.at),
  }));
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    r = {
      settings: settingsSchema.parse({}),
      where: new Map(),
      undo: [],
      marks: new Map(),
      listeners: new Set(),
      killFns: new Set(),
      countedAt: Date.now(),
      regionOf: new Map(),
      honor: new Map(),
      zoneOf: () => undefined,
      notices: new Set(),
      control: new Map(),
      expBonus: () => 1,
      bossKilled: async () => {},
      decide: async () => undefined,
    };
    runtimes.set(ctx, r);
  }
  return r;
};

/**
 * pvp (B8.2): each map's PvP rule (`pvp.zone`: safe, open, guarded, home, free for all) and
 * who may attack whom there, answered into characters' relations registry, which every attack
 * and every target choice asks. Off, or anywhere it has no answer, the Characters relations
 * setting decides as before.
 */
export default defineModule<PvpApi, PvpState>({
  manifest: {
    id: 'pvp',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0' },
    // loot: the controlling side's EXP bonus on a contested map (a rate source).
    optional: { factions: '^0.1.0', loot: '^0.1.0', mobs: '^0.1.0' },
    tables: TABLES,
    stateVersion: 1,
  },

  register(ctx) {
    const runtime = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(pvpZones);
    ctx.content.register(honorRanks);
    ctx.strings.register(PVP_STRINGS);
    ctx.protocol.register(pvpStateMessage);
    ctx.protocol.register(pvpNoticeMessage);
    // Where each character stands (a portal, a refresh, entering the world).
    ctx.events.on(standardEvents.mapChanged, ({ characterId, toSpaceId }) => {
      runtime.where.set(characterId, toSpaceId);
      runtime.regionOf.delete(characterId);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) => {
      runtime.where.delete(characterId);
      runtime.regionOf.delete(characterId);
    });
    ctx.events.on(standardEvents.regionEntered, ({ characterId, spaceId, regionId }) => {
      if (runtime.where.get(characterId) === spaceId) {
        runtime.regionOf.set(characterId, Number(regionId));
      }
    });
    ctx.events.on(standardEvents.regionExited, ({ characterId, regionId }) => {
      if (runtime.regionOf.get(characterId) === Number(regionId)) {
        runtime.regionOf.delete(characterId);
      }
    });
    // Returned, not quiet: characters' purge waits for it, and retries a purge that failed.
    ctx.events.on(standardEvents.characterPurged, async ({ characterId }) => {
      runtime.marks.delete(characterId);
      runtime.honor.delete(characterId);
      await ctx.db.query('DELETE FROM pvp_marks WHERE character_id = $1', [characterId]);
      await ctx.db.query('DELETE FROM pvp_honor WHERE character_id = $1', [characterId]);
      await ctx.db.query('DELETE FROM pvp_kills WHERE killer_id = $1 OR victim_id = $1', [
        characterId,
      ]);
    });
    ctx.content.addValidator('pvp.checks', (v) => {
      const mapIds = new Set(v.rows(maps).map((m) => m.id));
      const withSides = ctx.modules.has('factions');
      const sides = withSides ? new Set(v.rows(factionDefs).map((d) => d.id)) : new Set<number>();
      for (const rank of v.rows(honorRanks)) {
        if (withSides && rank.faction !== null && !sides.has(rank.faction)) {
          v.error(
            `Honor rank ${rank.id}: there is no side ${rank.faction}`,
            String(rank.id),
            honorRanks.id,
          );
        }
      }
      // A region of kind pvp carries its own rule (b82f), in its data: rule and side.
      for (const reg of v.rows(regions)) {
        if (reg.kind !== 'pvp') continue;
        const say = (text: string) => `PvP region ${reg.id} of map ${reg.map}: ${text}`;
        const rule = reg.data.rule;
        if (typeof rule !== 'string' || !(ZONE_RULES as readonly string[]).includes(rule)) {
          v.error(
            say(`its data needs a rule: one of ${ZONE_RULES.join(', ')}`),
            String(reg.id),
            regions.id,
          );
          continue;
        }
        const side = reg.data.side;
        if (rule === 'home' && typeof side !== 'number') {
          v.error(
            say('a home needs the side whose home it is (data side)'),
            String(reg.id),
            regions.id,
          );
        }
        if (withSides && typeof side === 'number' && !sides.has(side)) {
          v.error(say(`there is no side ${side}`), String(reg.id), regions.id);
        }
      }
      for (const z of v.rows(pvpZones)) {
        const key = String(z.map);
        const say = (text: string) => `PvP rule for map ${z.map}: ${text}`;
        if (!mapIds.has(z.map)) v.error(say('there is no such map'), key, pvpZones.id);
        if (z.rule === 'home' && z.side === null) {
          v.error(say('a home needs the side whose home it is'), key, pvpZones.id);
        }
        if (withSides && z.side !== null && !sides.has(z.side)) {
          v.error(say(`there is no side ${z.side}`), key, pvpZones.id);
        }
        if (!withSides && z.rule !== 'safe') {
          v.warning(
            say('without the factions module no player has a side, so nobody fights here'),
            key,
            pvpZones.id,
          );
        }
      }
    });
  },

  api: (ctx) => {
    const r = runtimeOf(ctx);
    return {
      colourOf: (id) => colourOf(r.marks.get(id) ?? NONE, Date.now()),
      zoneOf: (id) => r.zoneOf(id),
      controllerOf: (mapId) => r.control.get(mapId) ?? null,
      decideContests: (before = Date.now() + 1) => r.decide(before),
      expBonus: (id) => r.expBonus(id),
      bossKilled: (k) => r.bossKilled(k),
      onNotice: (fn) => {
        r.notices.add(fn);
        return () => void r.notices.delete(fn);
      },
      honorOf: (id) => readHonor(ctx, id),
      badgeOf: (id) => {
        const honor = r.honor.get(id);
        if (honor === undefined) return undefined;
        const side = ctx.modules.api<FactionsApi>('factions')?.sideOf(id) ?? null;
        const ranks = [...ctx.content.snapshot().all(honorRanks).values()];
        const rank = rankOf(ranks, side, honor);
        return rank ? `honor.${rank.id}` : undefined;
      },
      killLog: (id, limit = 50) => readKillLog(ctx, id, limit),
      recentKillers: async (victimId, limit = 5, withinHours) => {
        const rows = await ctx.db.query<{ killer_id: number }>(
          `SELECT killer_id FROM pvp_kills WHERE victim_id = $1
             AND ($3::int IS NULL OR at > now() - make_interval(hours => $3::int))
           GROUP BY killer_id ORDER BY max(id) DESC LIMIT $2`,
          [victimId, limit, withinHours ?? null],
        );
        return rows.map((k) => k.killer_id);
      },
      top: async (board, limit) => {
        const n = Math.max(1, Math.min(1000, Math.floor(limit)));
        const rows = await ctx.db.query<{ id: number; score: string }>(
          board === 'honor'
            ? `SELECT character_id AS id, honor AS score FROM pvp_honor
               WHERE honor > 0 ORDER BY honor DESC, character_id LIMIT $1`
            : `SELECT killer_id AS id, count(*) AS score FROM pvp_kills
               GROUP BY killer_id ORDER BY count(*) DESC, killer_id LIMIT $1`,
          [n],
        );
        return rows.map((x) => ({ id: x.id, score: Number(x.score) }));
      },
      onKill: (fn) => {
        r.killFns.add(fn);
        return () => void r.killFns.delete(fn);
      },
      onChange: (fn) => {
        r.listeners.add(fn);
        return () => void r.listeners.delete(fn);
      },
    };
  },

  serialize: (ctx) => ({ where: [...runtimeOf(ctx).where] }),
  restore: (ctx, state) => {
    const { where } = runtimeOf(ctx);
    where.clear();
    for (const [id, space] of state.where) where.set(id, space);
  },

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    const chars = ctx.modules.api<CharactersApi>('characters')!;
    const world = ctx.modules.api<WorldApi>('core-world')!;
    // Resolved once: the api survives a reload of factions.
    const factions = ctx.modules.api<FactionsApi>('factions');
    const { where } = runtime;
    // The world is the truth: a player who changed map while this module reloaded is where the
    // world has them, not where the old module last heard.
    where.clear();
    runtime.regionOf.clear();
    for (const inst of world.list()) {
      for (const e of inst.space.world.query(world.characters)) {
        const id = inst.space.world.get(e, world.characters)!;
        where.set(id, inst.space.id);
        const p = inst.space.world.get(e, world.positions);
        const region = p ? world.regionAt(inst.space.id, p.x, p.y) : undefined;
        if (region) runtime.regionOf.set(id, region.id);
      }
    }
    /** The rule where a character stands: its PvP region's (b82f), else its map's. */
    const zoneOf = (id: number): Zone | undefined => {
      const space = where.get(id);
      const inst = space === undefined ? undefined : world.instance(space);
      if (!inst) return undefined;
      const regionId = runtime.regionOf.get(id);
      const region = regionId === undefined ? undefined : inst.snapshot.get(regions, regionId);
      return regionZone(region, ZONE_RULES) ?? inst.snapshot.get(pvpZones, inst.mapId) ?? SAFE;
    };
    runtime.zoneOf = zoneOf;
    const connectionOf = (id: number) =>
      ctx.connections.list().find((c) => c.session.characterId === id && c.view !== null);
    const tell = (id: number, key: string, params: Record<string, string | number> = {}) => {
      for (const fn of runtime.notices) fn(id, key, params);
      // The warning and control news show on screen too, not only in chat.
      if (key.startsWith('pvp.warning.') || key.startsWith('pvp.contest.')) {
        connectionOf(id)?.send(pvpNoticeMessage, {
          messageKey: key,
          params: Object.entries(params).map(([k, v]) => ({ key: k, value: String(v) })),
        });
      }
    };
    /** The player's PvP window: honor, rank and the last 20 kills and deaths. */
    const sendState = async (id: number) => {
      const conn = connectionOf(id);
      if (!conn) return;
      const [honor, log] = await Promise.all([readHonor(ctx, id), readKillLog(ctx, id, 20)]);
      const names = new Map<number, string>();
      for (const k of log) {
        for (const who of [k.killerId, k.victimId]) {
          if (!names.has(who)) names.set(who, (await chars.service.get(who))?.name ?? '?');
        }
      }
      const ranks = [...ctx.content.snapshot().all(honorRanks).values()];
      const rank = rankOf(ranks, factions?.sideOf(id) ?? null, honor);
      conn.send(pvpStateMessage, {
        honor,
        rank: rank?.name ?? '',
        kills: log.map((k) => ({
          killer: names.get(k.killerId) ?? '?',
          victim: names.get(k.victimId) ?? '?',
          mine: k.killerId === id,
          mapName: ctx.content.snapshot().get(maps, k.mapId)?.name ?? '',
          at: k.at.getTime(),
          honor: k.killerId === id ? k.honorGained : k.honorLost,
        })),
      });
    };
    const sendSoon = (id: number) =>
      void sendState(id).catch((err: unknown) =>
        ctx.log.warn('the PvP window was not sent', { err: String(err) }),
      );
    // --- name colours (the owner's rules of 16 November)
    const { marks } = runtime;
    const changed = () => {
      for (const fn of runtime.listeners) fn();
    };
    const save = async (id: number) => {
      const m = marks.get(id) ?? NONE;
      await ctx.db.query(
        `INSERT INTO pvp_marks (character_id, pink_until, red_left_ms, updated_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (character_id) DO UPDATE
         SET pink_until = EXCLUDED.pink_until, red_left_ms = EXCLUDED.red_left_ms, updated_at = now()`,
        [id, m.pinkUntil > 0 ? new Date(m.pinkUntil) : null, Math.round(m.redLeft)],
      );
    };
    const loadMarks = async (id: number) => {
      const [row] = await ctx.db.query<{ pink_until: Date | null; red_left_ms: number }>(
        'SELECT pink_until, red_left_ms FROM pvp_marks WHERE character_id = $1',
        [id],
      );
      marks.set(id, {
        pinkUntil: row?.pink_until ? new Date(row.pink_until).getTime() : 0,
        redLeft: row?.red_left_ms ?? 0,
      });
      const [h] = await ctx.db.query<{ honor: number }>(
        'SELECT honor FROM pvp_honor WHERE character_id = $1',
        [id],
      );
      runtime.honor.set(id, h?.honor ?? 0);
      changed();
    };
    const set = (id: number, next: Marks) => {
      const before = marks.get(id) ?? NONE;
      if (before.pinkUntil === next.pinkUntil && before.redLeft === next.redLeft) return;
      const now = Date.now();
      const colourBefore = colourOf(before, now);
      marks.set(id, next);
      void save(id).catch((err: unknown) =>
        ctx.log.error('a name colour was not saved', { characterId: id, err: String(err) }),
      );
      if (colourOf(next, now) !== colourBefore) changed();
    };
    for (const id of where.keys()) await loadMarks(id);
    runtime.undo.push(
      ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) => {
        void loadMarks(characterId)
          .catch(() => undefined)
          .finally(() => sendSoon(characterId));
      }),
      ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) => {
        if (!marks.has(characterId)) return;
        void save(characterId)
          .catch(() => undefined)
          .finally(() => marks.delete(characterId));
        runtime.honor.delete(characterId);
        lastZone.delete(characterId);
        sent.delete(characterId);
      }),
    );
    // --- the warning on entering PvP land (B8.2b): said when the rule where a player stands
    // turns from one where nobody attacks them to one where the other side can, and back.
    const lastZone = new Map<number, ZoneRule>();
    /** Characters whose PvP window was sent since they entered. */
    const sent = new Set<number>();
    const open = (z: ZoneRule | undefined) => z !== undefined && z !== 'safe' && z !== 'home';
    const warn = (id: number) => {
      const zone = zoneOf(id);
      const before = lastZone.get(id);
      if (zone) lastZone.set(id, zone.rule);
      if (!runtime.settings.enabled || !runtime.settings.warnOnEnter || !zone) return;
      if (open(zone.rule) && !open(before)) {
        tell(id, zone.rule === 'lawless' ? 'pvp.warning.lawless' : 'pvp.warning.enter');
      } else if (!open(zone.rule) && open(before)) {
        tell(id, 'pvp.warning.leave');
      }
    };
    for (const id of where.keys()) lastZone.set(id, zoneOf(id)?.rule ?? 'safe');
    runtime.undo.push(
      ctx.events.on(standardEvents.mapChanged, ({ characterId }) => {
        warn(characterId);
        // The first arrival is when the connection has its view: the window comes then.
        if (!sent.has(characterId)) {
          sent.add(characterId);
          sendSoon(characterId);
        }
      }),
      ctx.events.on(standardEvents.regionEntered, ({ characterId }) => warn(characterId)),
      ctx.events.on(standardEvents.regionExited, ({ characterId }) => warn(characterId)),
    );
    /** The character an entity is, and the zone and side that decide whether colours change. */
    const who = (spaceId: string, entity: unknown) => {
      const inst = world.instance(spaceId);
      if (!inst || typeof entity !== 'number') return undefined;
      const id = inst.space.world.get(entity as never, world.characters) as number | undefined;
      if (id === undefined) return undefined;
      return { id, zone: zoneOf(id) ?? SAFE };
    };
    const counts = (spaceId: string, attacker: number, zone: Parameters<typeof coloursApply>[0]) =>
      runtime.settings.enabled &&
      coloursApply(
        zone,
        factions?.sideOf(attacker) ?? null,
        runtime.control.get(world.instance(spaceId)?.mapId ?? 0) ?? null,
      ) &&
      where.get(attacker) === spaceId;
    // --- contested maps (the owner's rules of 16 November): every 4 hours the side whose
    // players earned the most EXP on the map in those hours takes control; a tie or no EXP keeps
    // the controller. EXP is counted in memory and written each minute.
    const pending = new Map<string, number>();
    runtime.undo.push(
      chars.progress.onExp((id, amount) => {
        if (amount <= 0 || !runtime.settings.enabled) return;
        const side = factions?.sideOf(id) ?? null;
        const space = where.get(id);
        const inst = space === undefined ? undefined : world.instance(space);
        if (side === null || !inst || zoneOf(id)?.rule !== 'contested') return;
        const key = `${inst.mapId}:${side}`;
        pending.set(key, (pending.get(key) ?? 0) + amount);
      }),
    );
    // The side that controls a contested map earns more monster EXP on it (owner, 18 November).
    runtime.expBonus = (id) => {
      const bonus = runtime.settings.contestBonusPercent;
      if (bonus <= 0 || !runtime.settings.enabled) return 1;
      const side = factions?.sideOf(id) ?? null;
      const space = where.get(id);
      const inst = space === undefined ? undefined : world.instance(space);
      if (side === null || !inst || zoneOf(id)?.rule !== 'contested') return 1;
      return runtime.control.get(inst.mapId) === side ? 1 + bonus / 100 : 1;
    };
    const loot = ctx.modules.api<LootApi>('loot');
    if (loot) {
      runtime.undo.push(
        loot.rates.sources.register('pvp.contested', (id, kind) =>
          kind === 'exp' && runtime.expBonus(id) !== 1 ? runtime.expBonus(id) : undefined,
        ),
      );
    }
    // Honor from bosses (owner, 18 November): everyone with a share of the kill, the boss's own
    // amount or the setting's for its kind.
    const mobs = ctx.modules.api<MobsApi>('mobs');
    const onBoss = async (k: BossKill) => {
      const s = runtime.settings;
      const honor = k.honor ?? (k.boss ? s.bossHonor : k.miniBoss ? s.miniBossHonor : 0);
      if (!s.enabled || honor <= 0) return;
      for (const id of k.characters) {
        const [row] = await ctx.db.query<{ honor: number }>(
          `INSERT INTO pvp_honor (character_id, honor) VALUES ($1, $2)
             ON CONFLICT (character_id) DO UPDATE SET honor = pvp_honor.honor + $2, updated_at = now()
             RETURNING honor`,
          [id, honor],
        );
        if (where.has(id)) runtime.honor.set(id, row!.honor);
        tell(id, 'pvp.honor.gained', { honor });
        sendSoon(id);
      }
    };
    if (mobs) {
      mobs.onKilled.add(onBoss);
      runtime.undo.push(() => void mobs.onKilled.delete(onBoss));
    }
    runtime.bossKilled = onBoss;
    const windowOf = (t: number) => {
      const ms = runtime.settings.contestHours * 3_600_000;
      return Math.floor(t / ms) * ms;
    };
    const flush = async () => {
      const window = new Date(windowOf(Date.now()));
      const rows = [...pending];
      pending.clear();
      for (const [key, exp] of rows) {
        const [map, side] = key.split(':').map(Number);
        await ctx.db.query(
          `INSERT INTO pvp_contest_exp (map_id, side, window_start, exp) VALUES ($1, $2, $3, $4)
           ON CONFLICT (map_id, side, window_start) DO UPDATE
           SET exp = pvp_contest_exp.exp + EXCLUDED.exp`,
          [map, side, window, exp],
        );
      }
    };
    const decide = async (before: number) => {
      await flush();
      const rows = await ctx.db.query<{ map_id: number; side: number; exp: string }>(
        `SELECT map_id, side, sum(exp)::text AS exp FROM pvp_contest_exp
         WHERE window_start < $1 GROUP BY map_id, side`,
        [new Date(before)],
      );
      const best = new Map<number, { side: number | null; exp: number }>();
      for (const r of rows) {
        const exp = Number(r.exp);
        const b = best.get(r.map_id);
        if (!b || exp > b.exp) best.set(r.map_id, { side: r.side, exp });
        else if (exp === b.exp) best.set(r.map_id, { side: null, exp });
      }
      await ctx.db.query('DELETE FROM pvp_contest_exp WHERE window_start < $1', [new Date(before)]);
      for (const [mapId, b] of best) {
        const kept = b.side === null || b.exp <= 0 || b.side === runtime.control.get(mapId);
        if (!kept) {
          runtime.control.set(mapId, b.side);
          await ctx.db.query(
            `INSERT INTO pvp_control (map_id, side) VALUES ($1, $2)
             ON CONFLICT (map_id) DO UPDATE SET side = EXCLUDED.side, since = now()`,
            [mapId, b.side],
          );
        }
        const side = runtime.control.get(mapId) ?? null;
        const name = side === null ? '' : (factions?.def(side)?.name ?? String(side));
        for (const [id, space] of where) {
          if (world.instance(space)?.mapId !== mapId) continue;
          if (side !== null) {
            tell(id, kept ? 'pvp.contest.kept' : 'pvp.contest.taken', { side: name });
          }
        }
      }
      changed();
    };
    runtime.decide = decide;
    for (const row of await ctx.db.query<{ map_id: number; side: number | null }>(
      'SELECT map_id, side FROM pvp_control',
    )) {
      runtime.control.set(row.map_id, row.side);
    }
    // Windows that ended while the server was down are decided now.
    await decide(windowOf(Date.now()));
    let window = windowOf(Date.now());
    runtime.undo.push(
      ctx.jobs.every('pvp.contested', 60_000, async () => {
        const now = windowOf(Date.now());
        if (now !== window) {
          window = now;
          await decide(now);
        } else await flush();
      }),
    );
    runtime.undo.push(
      ctx.events.on(standardEvents.entityDamaged, ({ spaceId, source, target, amount }) => {
        if (!source || amount <= 0) return;
        const a = who(spaceId, source);
        const b = who(spaceId, target);
        if (!a || !b || a.id === b.id || !counts(spaceId, a.id, a.zone)) return;
        set(a.id, afterAttack(marks.get(a.id) ?? NONE, marks.get(b.id) ?? NONE, Date.now()));
      }),
      ctx.events.on(standardEvents.entityKilled, ({ spaceId, killer, target }) => {
        if (!killer) return;
        const a = who(spaceId, killer);
        const b = who(spaceId, target);
        if (!a || !b || a.id === b.id || !counts(spaceId, a.id, a.zone)) return;
        set(a.id, afterKill(marks.get(a.id) ?? NONE, marks.get(b.id) ?? NONE, Date.now()));
      }),
      // The kill log and honor (b82d, b82e, B8.1b): every kill of a player by another player
      // in PvP land, whatever the colours.
      ctx.events.on(standardEvents.entityKilled, ({ spaceId, killer, target }) => {
        if (!killer || !runtime.settings.enabled) return;
        const a = who(spaceId, killer);
        const b = who(spaceId, target);
        if (!a || !b || a.id === b.id || b.zone.rule === 'safe') return;
        const now = Date.now();
        // Read before the kill's own colour change (registered above, so already applied to
        // the killer): the victim's colour at death decides the honor it loses.
        const victimColour = colourOf(marks.get(b.id) ?? NONE, now);
        const inst = world.instance(spaceId);
        void logKill(a.id, b.id, inst?.mapId ?? 0, b.zone.rule, victimColour).catch(
          (err: unknown) => ctx.log.error('a PvP kill was not logged', { err: String(err) }),
        );
      }),
    );
    const nameOf = async (id: number) => (await chars.service.get(id))?.name ?? '?';
    const logKill = async (
      killerId: number,
      victimId: number,
      mapId: number,
      rule: ZoneRule,
      victimColour: Colour,
    ) => {
      const s = runtime.settings;
      const [killerLevel, victimLevel] = await Promise.all([
        chars.progress.progress(killerId).then((p) => p.level),
        chars.progress.progress(victimId).then((p) => p.level),
      ]);
      const { gain, loss } = honorOfKill(
        s.honorPerKill,
        killerLevel,
        victimLevel,
        victimColour === 'red' ? s.redHonorLossPercent : s.honorLossPercent,
      );
      const [up] = await ctx.db.query<{ honor: number }>(
        `INSERT INTO pvp_honor (character_id, honor) VALUES ($1, $2)
         ON CONFLICT (character_id) DO UPDATE SET honor = pvp_honor.honor + $2, updated_at = now()
         RETURNING honor`,
        [killerId, gain],
      );
      const [before] = await ctx.db.query<{ honor: number }>(
        'SELECT honor FROM pvp_honor WHERE character_id = $1',
        [victimId],
      );
      const lost = Math.min(before?.honor ?? 0, loss);
      const [down] = await ctx.db.query<{ honor: number }>(
        `INSERT INTO pvp_honor (character_id, honor) VALUES ($1, 0)
         ON CONFLICT (character_id) DO UPDATE
         SET honor = GREATEST(0, pvp_honor.honor - $2), updated_at = now()
         RETURNING honor`,
        [victimId, lost],
      );
      await ctx.db.query(
        `INSERT INTO pvp_kills (killer_id, victim_id, map_id, rule, killer_colour, victim_colour,
                                honor_gained, honor_lost)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          killerId,
          victimId,
          mapId,
          rule,
          colourOf(marks.get(killerId) ?? NONE, Date.now()),
          victimColour,
          gain,
          lost,
        ],
      );
      if (where.has(killerId)) runtime.honor.set(killerId, up!.honor);
      if (where.has(victimId)) runtime.honor.set(victimId, down!.honor);
      const [killerName, victimName] = await Promise.all([nameOf(killerId), nameOf(victimId)]);
      tell(killerId, 'pvp.kill.defeated', { name: victimName });
      tell(victimId, 'pvp.kill.defeated_by', { name: killerName });
      if (gain > 0) tell(killerId, 'pvp.honor.gained', { honor: gain });
      if (lost > 0) tell(victimId, 'pvp.honor.lost', { honor: lost });
      sendSoon(killerId);
      sendSoon(victimId);
      for (const fn of runtime.killFns) {
        try {
          fn(killerId, victimId);
        } catch (err) {
          ctx.log.error('a pvp kill listener failed', { err: String(err) });
        }
      }
      changed();
    };
    // PvP death rules (b82c): a death to another player in PvP land costs a share of the usual
    // EXP loss (none by default); a red name pays more (an outlaw penalty). Nothing drops.
    runtime.undo.push(
      chars.progress.deathPenalties.register('pvp.death', (death) => {
        if (!runtime.settings.enabled || !death.killer) return undefined;
        const a = who(death.spaceId, death.killer);
        const b = who(death.spaceId, death.target);
        if (!a || !b || a.id === b.id || b.zone.rule === 'safe') return undefined;
        const red = colourOf(marks.get(b.id) ?? NONE, Date.now()) === 'red';
        const s = runtime.settings;
        return (red ? s.redDeathExpPercent : s.pvpDeathExpPercent) / 100;
      }),
    );
    // A red name's hour runs down while its player is in the world; pink ends by the clock, so
    // the names are read again when a pink one runs out.
    runtime.countedAt = Date.now();
    runtime.undo.push(
      ctx.jobs.every('pvp.colours', 10_000, () => {
        const now = Date.now();
        const passed = now - runtime.countedAt;
        runtime.countedAt = now;
        let any = false;
        for (const [id, m] of marks) {
          const before = colourOf(m, now - passed);
          const next = afterOnline(m, passed);
          if (next !== m) marks.set(id, next);
          if (next.redLeft !== m.redLeft && next.redLeft === 0)
            void save(id).catch(() => undefined);
          if (colourOf(next, now) !== before) any = true;
        }
        if (any) changed();
      }),
    );

    // Asked for every candidate target of every hit: map lookups only, nothing else made.
    runtime.undo.push(
      chars.relations.register('pvp.zones', (a, b) => {
        if (!runtime.settings.enabled || a.kind !== 'player' || b.kind !== 'player') {
          return undefined;
        }
        const space = where.get(a.id);
        if (space === undefined || where.get(b.id) !== space) return undefined;
        const za = zoneOf(a.id);
        const zb = zoneOf(b.id);
        if (!za || !zb) return undefined;
        if (za.rule === 'safe' || zb.rule === 'safe') return 'friendly';
        const sa = factions?.sideOf(a.id) ?? null;
        const sb = factions?.sideOf(b.id) ?? null;
        const ra = relationIn(za, sa, sb);
        return za === zb ? ra : strictest(ra, relationIn(zb, sa, sb));
      }),
    );
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});

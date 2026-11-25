import {
  coreEvents,
  defineModule,
  formula,
  standardEvents,
  z,
  type ModuleContext,
} from '@mmorpg/sdk';
import { statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs, type Job as ClassJob } from '@mmorpg/module-classes';
import { MAP_SPACE, type WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import { CombatService, knockbackParams } from './combat.js';
import {
  ATTACK_TIME_CONTEXT,
  DAMAGE_CONTEXT,
  elements,
  HIT_CONTEXT,
  MITIGATION_CONTEXT,
  POWER_CONTEXT,
  weaponTypes,
} from './content.js';
import {
  basicAttack,
  diedMessage,
  healedMessage,
  healthMessage,
  hitMessage,
  NUMBER_STRINGS,
  attackRefusedMessage,
  outOfAmmoMessage,
  projectileEndMessage,
  projectileMessage,
  reactionMessage,
  revivedMessage,
  swingMessage,
  telegraphMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { DeathSight } from './sight.js';
import { settingsSchema, type CombatSettings } from './settings.js';
import { angleFrom, facingAngle } from './shapes.js';

export {
  Aims,
  type Absent,
  type Aim,
  type Aimer,
  type Missing,
  type AimRequest,
  type TargetFilter,
} from './aims.js';
export { CombatService } from './combat.js';
export type {
  AttackRefusal,
  AttackResult,
  AttackSpec,
  CombatantOptions,
  DamageOptions,
  Found,
  Hit,
  Knocked,
  Moved,
  ProjectileSpec,
  Strike,
  StrikeOptions,
  Volley,
  ZoneSpec,
} from './combat.js';
export {
  ATTACK_TIME_CONTEXT,
  BARE_HANDS,
  DAMAGE_CONTEXT,
  elements,
  HIT_CONTEXT,
  MITIGATION_CONTEXT,
  POWER_CONTEXT,
  weaponTypes,
  type ElementDef,
  type WeaponType,
} from './content.js';
export {
  basicAttack,
  diedMessage,
  healedMessage,
  healthMessage,
  hitMessage,
  NUMBER_STRINGS,
  attackRefusedMessage,
  outOfAmmoMessage,
  projectileEndMessage,
  projectileMessage,
  reactionMessage,
  revivedMessage,
  swingMessage,
  telegraphMessage,
} from './messages.js';
export { Missiles } from './missiles.js';
export { angleFrom, facingAngle, overlaps, reach, type HitShape, type Point } from './shapes.js';
export { settingsSchema as combatSettingsSchema } from './settings.js';

export type CombatApi = CombatService;

interface Runtime {
  service: CombatService;
  settings: CombatSettings;
  /** Takes combat's life provider out of characters again (stop). */
  dropLife?: () => void;
  /** Takes the base crit chance back out of the stats window (stop). */
  dropShown?: () => void;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new CombatService(ctx, () => created.settings),
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

const STRINGS: Record<string, string> = {
  'combat.weapon.bare_hands': 'Bare hands',
  'combat.stat.base': 'Game base',
};

export default defineModule<CombatApi>({
  manifest: {
    id: 'combat',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0', movement: '^0.1.0' },
    optional: { classes: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    // The formulas are checked before a save; the regeneration job's interval at start.
    ctx.settings.register(settingsSchema, { restart: ['regenIntervalMs'] });
    ctx.content.register(weaponTypes);
    ctx.content.register(elements);
    ctx.strings.register(STRINGS);
    ctx.strings.register(NUMBER_STRINGS);

    // Weapon types' damage formulas (Appendix A.3): `primary` and `secondary` name the
    // attacker's class stats (Review D16).
    ctx.expressions.defineContext({
      name: DAMAGE_CONTEXT,
      returns: 'number',
      variables: { level: 'number', target_level: 'number' },
      functions: [
        // Stat keys, or `primary` and `secondary` for the attacker's class stats.
        { name: 'a.stat', params: ['key'], returns: 'number', keyType: 'characters.stat-def' },
        { name: 'd.stat', params: ['key'], returns: 'number', keyType: 'characters.stat-def' },
      ],
    });
    ctx.expressions.defineContext({
      name: HIT_CONTEXT,
      returns: 'number',
      variables: { accuracy: 'number', avoid: 'number', level_gap: 'number' },
    });
    ctx.expressions.defineContext({
      name: MITIGATION_CONTEXT,
      returns: 'number',
      variables: { damage: 'number', defense: 'number', level_gap: 'number' },
    });
    // Time between basic attacks over the weapon type's speed and attack speed (B5.1b).
    ctx.expressions.defineContext({
      name: ATTACK_TIME_CONTEXT,
      returns: 'number',
      variables: { attack_ms: 'number', attack_speed: 'number' },
    });
    // Heals and shields (B5.13): `heal_power` and `tick_power` are the caster's stats that
    // settings.stats.healPower and tickPower name (Spirit, say); `skill_level` is the level
    // of the skill that cast it.
    ctx.expressions.defineContext({
      name: POWER_CONTEXT,
      returns: 'number',
      variables: {
        heal_power: 'number',
        tick_power: 'number',
        skill_level: 'number',
        level: 'number',
        target_level: 'number',
        target_max_hp: 'number',
      },
      functions: [
        { name: 'c.stat', params: ['key'], returns: 'number', keyType: 'characters.stat-def' },
        { name: 't.stat', params: ['key'], returns: 'number', keyType: 'characters.stat-def' },
      ],
    });
    ctx.content.addValidator('combat.weapon-types', (v) => {
      for (const r of v.rows(weaponTypes)) {
        for (const field of ['damage_max', 'damage_min'] as const) {
          if (!r[field].trim()) continue;
          for (const e of ctx.expressions.check(r[field], DAMAGE_CONTEXT)) {
            v.error(`${field}: ${e.message} at ${e.position}`, r.key);
          }
        }
      }
    });
    // A job's hits with a weapon type whose formula reads `primary` or `secondary`, when
    // neither names that stat, read 0 and show 1 damage (B5.1e).
    ctx.content.addValidator('combat.weapon-stats', (v) => {
      if (!ctx.modules.has('classes')) return;
      const jobRows = new Map(v.rows(jobs).map((j) => [j.id, j]));
      const types = v.rows(weaponTypes);
      const lineage = (id: number) => {
        const out: ClassJob[] = [];
        for (
          let j = jobRows.get(id);
          j && out.length < 64;
          j = j.parent === null ? undefined : jobRows.get(j.parent)
        ) {
          out.push(j);
        }
        return out;
      };
      // A name as the owner sees it: its text when the game has one, else the key.
      const named = (textKey: string, fallback: string) => {
        const text = textKey ? ctx.strings.t(textKey) : '';
        return text && text !== textKey ? text : fallback;
      };
      // One warning per weapon type and missing word, naming every job that would read it.
      const found = new Map<string, { word: string; weapon: string; jobs: string[] }>();
      for (const job of jobRows.values()) {
        const line = lineage(job.id);
        // The nearest job up the tree that lists weapon types decides; none: any weapon.
        const listed = line.find((j) => j.weapons.length > 0)?.weapons;
        const missing = (word: 'primary' | 'secondary') =>
          !line.some((j) => (word === 'primary' ? j.primary_stat : j.secondary_stat));
        for (const w of types) {
          if (listed && !listed.includes(w.key)) continue;
          const reads = (word: string) =>
            [w.damage_max, w.damage_min].some((f) =>
              new RegExp(`\\ba\\.stat\\(\\s*['"]?${word}['"]?\\s*\\)`).test(f),
            );
          const lacks: Array<['primary' | 'secondary', string]> = [];
          if (reads('primary') && !w.primary_stat && missing('primary')) {
            lacks.push(['primary', 'Main stat']);
          }
          if (reads('secondary') && !w.secondary_stat && missing('secondary')) {
            lacks.push(['secondary', 'Second stat']);
          }
          for (const [word, label] of lacks) {
            const id = `${w.key}/${word}`;
            const entry = found.get(id) ?? {
              word: label,
              weapon: named(w.name, w.key),
              jobs: [],
            };
            entry.jobs.push(named(job.name, `job ${job.id}`));
            found.set(id, entry);
          }
        }
      }
      for (const [id, { word, weapon, jobs: names }] of found) {
        v.warning(
          `${names.join(', ')}: hits with the ${weapon} will do 1 damage, because no ${word} is set on the weapon type or on the job. Set a ${word} on the ${weapon} (Weapon types), or on the job (Classes).`,
          id.split('/')[0],
          weaponTypes.id,
        );
      }
    });
    // A weapon type's Main or Second stat that is not a stat reads 0 for everyone.
    ctx.content.addValidator('combat.weapon-type-stats', (v) => {
      const stats = new Set(v.rows(statDefs).map((r) => r.key));
      for (const r of v.rows(weaponTypes)) {
        for (const [field, label] of [
          ['primary_stat', 'Main stat'],
          ['secondary_stat', 'Second stat'],
        ] as const) {
          if (r[field] && !stats.has(r[field])) {
            v.error(`${label} ${r[field]} is not a stat`, r.key, weaponTypes.id);
          }
        }
      }
    });
    // A resist stat that is not a stat would read 0 for everyone.
    ctx.content.addValidator('combat.elements', (v) => {
      const stats = new Set(v.rows(statDefs).map((r) => r.key));
      for (const r of v.rows(elements)) {
        if (r.resist_stat && !stats.has(r.resist_stat)) {
          v.error(`resist_stat ${r.resist_stat} is not a stat`, r.key, elements.id);
        }
      }
    });

    // Without combat, nobody is in combat (Review D11): the condition is simply absent.
    ctx.conditions.register({
      name: 'combat.in-combat',
      description: 'The entity hit something or was hit within the last few seconds',
      params: z.object({}),
      check: (entity, _p, context) => {
        const id = context.data?.characterId;
        const e = entity ?? (typeof id === 'number' ? service.entityOf(id) : undefined);
        return e !== undefined && e !== null && service.inCombat(e);
      },
    });
    // Hit reactions (B5.1c): movement holds a flinching player's input; mobs' AI (B5.6) waits.
    ctx.conditions.register({
      name: 'combat.flinching',
      description: 'The entity is flinching from a hit or a push',
      params: z.object({}),
      check: (entity) => entity !== null && service.flinching(entity),
    });
    // The dead (B5.9) until they wake up or are revived: movement holds their input and
    // core-world refuses them portals; skills refuses their casts.
    ctx.conditions.register({
      name: 'combat.dead',
      description: 'The entity is dead and has not woken up or been revived yet',
      params: z.object({}),
      check: (entity) => entity !== null && service.isDead(entity),
    });
    ctx.conditions.register({
      name: 'combat.blinking',
      description: 'The entity cannot be hit for a moment, after a hit or a revive',
      params: z.object({}),
      check: (entity) => entity !== null && service.blinking(entity),
    });

    // HP effects other modules put in attack and item effect lists (design 2.10.2 point 4).
    // Physical and magic damage meets the target's resistance to its kind and element.
    ctx.effects.registerEffect({
      type: 'combat.damage',
      description: 'Deals a fixed amount of damage',
      params: z.object({
        amount: z.number().positive(),
        kind: z.enum(['physical', 'magic', 'true']).default('true'),
        /** A `combat.element` key, or empty for none. */
        element: z.string().default(''),
      }),
      apply: (e, p) => {
        if (e.target === null) return;
        service.damage(e.target, p.amount, {
          source: e.source,
          kind: p.kind ?? 'true',
          ...(p.element ? { element: p.element } : {}),
        });
      },
    });
    // Potions (B6.3, design 5.1): a fixed amount, a percent of maximum HP, or both; with
    // `over_ms`, spread over that time one part a second (food).
    ctx.effects.registerEffect({
      type: 'combat.heal',
      description: 'Heals a fixed amount, or a percent of maximum HP, at once or over time',
      params: z.object({
        amount: z.number().nonnegative().default(0),
        percent: z.number().min(0).default(0),
        /**
         * Heal power (B5.13): a formula of the `combat.power` context added to the rest, for
         * example `20 + heal_power * 1.5 + skill_level * 5`. Read when the heal is cast.
         */
        formula: formula(POWER_CONTEXT).default(''),
        /** 0: at once; else spread over this many milliseconds, one part a second. */
        over_ms: z.number().int().nonnegative().max(600_000).default(0),
      }),
      apply: (e, p) => {
        if (e.target === null) return;
        const max = service.health(e.target)?.max ?? 0;
        const amount =
          (p.amount ?? 0) +
          (max * (p.percent ?? 0)) / 100 +
          service.power(p.formula ?? '', e.source, e.target, e.data);
        if ((p.over_ms ?? 0) > 0) service.healOver(e.target, amount, p.over_ms ?? 0, e.source);
        else service.heal(e.target, amount, e.source);
      },
    });
    ctx.effects.registerEffect({
      type: 'combat.shield',
      description: 'Adds a shield that absorbs damage',
      params: z
        .object({
          amount: z.number().nonnegative().default(0),
          /** Heal power (B5.13): a `combat.power` formula added to `amount`. */
          formula: formula(POWER_CONTEXT).default(''),
        })
        .refine((p) => (p.amount ?? 0) > 0 || (p.formula ?? '').trim() !== '', {
          message: 'a shield needs an amount or a formula',
        }),
      apply: (e, p) => {
        if (e.target === null) return;
        service.shield(
          e.target,
          (p.amount ?? 0) + service.power(p.formula ?? '', e.source, e.target, e.data),
        );
      },
    });
    // A push through combat's knockback (B5.1c): resistance, walls and cliffs, a flinch. A
    // hit that does damage pushes this far in its reaction and leaves the effect out; run by
    // a hit that does none, it goes the way the hit came (`knockbackAngle`); else away from
    // the source.
    ctx.effects.registerEffect({
      type: 'combat.knockback',
      description: 'Pushes the target away from the source, stopping at walls',
      params: knockbackParams,
      apply: (e, p) => {
        if (e.target === null) return;
        const given = e.data?.knockbackAngle;
        let angle = typeof given === 'number' ? given : undefined;
        if (angle === undefined) {
          if (e.source === null) return;
          const world = ctx.modules.api<WorldApi>('core-world')!;
          const from = world.position(e.source);
          const to = world.position(e.target);
          if (!from || !to || world.spaceOf(e.source)?.id !== world.spaceOf(e.target)?.id) return;
          const facing = ctx.modules.api<MovementApi>('movement')!.mover(e.source)?.facing ?? 2;
          angle = angleFrom(from, to, facingAngle(facing));
        }
        service.knockback(e.target, angle, p.distance);
      },
    });
    // Movement and aggro effects of skill kinds (B5.4c, design 9.4). A pull goes towards the
    // source with the push rules; on a hit that does damage it is the hit's reaction.
    ctx.effects.registerEffect({
      type: 'combat.pull',
      description: 'Pulls the target towards the source, stopping at walls',
      params: knockbackParams,
      apply: (e, p) => {
        if (e.target !== null && e.source !== null) service.pull(e.target, e.source, p.distance);
      },
    });
    ctx.effects.registerEffect({
      type: 'combat.taunt',
      description: "Puts the source first on the target's threat table",
      params: z.object({
        /** Threat it holds above whoever was first. */
        extra: z.number().min(0).default(1),
      }),
      apply: (e, p) => {
        if (e.target !== null && e.source !== null) service.taunt(e.target, e.source, p.extra ?? 1);
      },
    });
    // A moment no hit lands (a dodge roll), as the blink after a hit (B5.1c).
    ctx.effects.registerEffect({
      type: 'combat.blink',
      description: 'The target cannot be hit for a moment, as after a hit',
      params: z.object({ duration_ms: z.number().int().positive().max(30_000) }),
      apply: (e, p) => {
        if (e.target !== null) service.blink(e.target, p.duration_ms);
      },
    });

    ctx.protocol.register(basicAttack);
    ctx.protocol.register(hitMessage);
    ctx.protocol.register(diedMessage);
    ctx.protocol.register(healthMessage);
    ctx.protocol.register(healedMessage);
    ctx.protocol.register(projectileMessage);
    ctx.protocol.register(projectileEndMessage);
    ctx.protocol.register(telegraphMessage);
    ctx.protocol.register(reactionMessage);
    ctx.protocol.register(swingMessage);
    ctx.protocol.register(outOfAmmoMessage);
    ctx.protocol.register(attackRefusedMessage);
    ctx.protocol.register(revivedMessage);
    ctx.protocol.on(basicAttack, (conn, m) => {
      const entity = ctx.modules.api<MovementApi>('movement')!.controlledBy(conn.id);
      if (entity === undefined) return;
      const result = service.basicAttack(entity, {
        facing: facingAngle(m.facing),
        rewindMs: service.rewindFor(m.tick),
      });
      // No ammo for the weapon: the attack is refused (there is no melee fallback with a bow),
      // and the player is told, not more than about once a second (owner, 8 November).
      if (!result.ok && result.reason === 'cost' && result.detail === 'inventory.error.no_ammo') {
        const last = Number(conn.data.get('combat.no-ammo-told') ?? 0);
        if (Date.now() - last >= 1000) {
          conn.data.set('combat.no-ammo-told', Date.now());
          conn.send(outOfAmmoMessage, { ammo: service.weaponOf(entity).ammo });
        }
      }
      // No enemy to swing at (targeting's requireTarget, B5.5b): told why, at most about
      // once a second, whatever the key held.
      if (!result.ok && (result.reason === 'no_target' || result.reason === 'too_far')) {
        const last = Number(conn.data.get('combat.no-target-told') ?? 0);
        if (Date.now() - last >= 1000) {
          conn.data.set('combat.no-target-told', Date.now());
          conn.send(attackRefusedMessage, { reason: result.reason === 'too_far' ? 1 : 0 });
        }
      }
      // Attacks sent faster than the weapon allows only miss their turn; a long streak of
      // them is flagged for staff (B3.1b). Only a turn with no early attack before it ends
      // the streak, so a script sending at the rate limit, where one swing still lands per
      // cooldown, is flagged too. A lag blip ends on the next clean turn.
      if (result.ok || result.reason !== 'cooldown') {
        if (!conn.data.get('combat.early-turn')) conn.data.delete('combat.early');
        conn.data.delete('combat.early-turn');
        return;
      }
      // The server's own swing at a chosen target took the turn (targeting, B5.5): the
      // client's attack was not early. A wait after the client's own swing still counts.
      if (service.waitsForServerSwing(entity)) return;
      const early = Number(conn.data.get('combat.early') ?? 0) + 1;
      conn.data.set('combat.early', early);
      conn.data.set('combat.early-turn', true);
      if (early % runtimeOf(ctx).settings.earlyAttackFlag === 0) {
        conn.flag('combat.early-attacks', { count: early, characterId: conn.session.characterId });
      }
    });

    // Players are combatants while they are on a map.
    ctx.events.on(standardEvents.mapChanged, ({ entity, characterId, fromSpaceId }) => {
      if (entity !== undefined && fromSpaceId === null) service.addPlayer(entity, characterId);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) => {
      service.removePlayer(characterId);
    });
    // The HUD's HP bar (B5.9): on entering (or a takeover), and when a stat moves the maximum.
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) =>
      service.sendHealth(characterId),
    );
    ctx.events.on(standardEvents.characterStatsChanged, ({ characterId }) =>
      service.sendHealth(characterId),
    );

    // Who lies dead, to clients that see the body only later (B5.9b), after movement's
    // snapshot (order 0) and mobs' monsters (11).
    const deaths = new DeathSight(ctx, (entity) => service.health(entity)?.dead === true);
    ctx.events.on(standardEvents.entityKilled, ({ target, spaceId }) =>
      deaths.died(target, spaceId),
    );
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) => deaths.forget(connectionId));
    ctx.scheduler.addSystem({
      name: 'combat.deaths',
      phase: 'replicate',
      order: 13,
      run: () => deaths.replicate(),
    });

    // Heals spread over time give their parts as they come due (B6.3).
    ctx.scheduler.addSystem({
      name: 'combat.healing',
      phase: 'simulate',
      run: () => service.stepHealing(),
    });
    ctx.scheduler.addSystem({
      name: 'combat.clock',
      phase: 'input',
      spaceKinds: [MAP_SPACE],
      run: (tick) => service.setTick(tick.tick, tick.dt),
    });
    // Projectiles fly and ground zones tick with the map (B5.2).
    ctx.scheduler.addSystem({
      name: 'combat.missiles',
      phase: 'simulate',
      spaceKinds: [MAP_SPACE],
      run: (tick, space) => {
        if (space) service.missiles.step(space.id, tick.dt);
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      const s = await ctx.settings.get(settingsSchema);
      // A formula that does not compile keeps its previous value; the rest still applies.
      // (The settings screen refuses such a formula; a hand-made row could hold one.)
      for (const [key, context] of [
        ['hitChance', HIT_CONTEXT],
        ['mitigation', MITIGATION_CONTEXT],
        ['attackTime', ATTACK_TIME_CONTEXT],
      ] as const) {
        const errors = ctx.expressions.check(s[key], context);
        if (errors.length > 0) {
          ctx.log.error('combat setting formula is invalid', {
            source: s[key],
            error: errors[0]!.message,
          });
          s[key] = runtime.settings[key];
        }
      }
      runtime.settings = s;
    };
    runtime.service.reloadSettings = load;
    await load();
    ctx.settings.watch(load);
    ctx.jobs.every('hp-regen', runtime.settings.regenIntervalMs, () => {
      runtime.service.regenerate();
    });
    // characters owns respawn and revive; combat brings the dead back (Review D40).
    const chars = ctx.modules.api<CharactersApi>('characters')!;
    runtime.dropLife = chars.deaths.life.register('combat', runtime.service.life);
    // A hit adds the game's base values (settings critRate, critDamage, blockRate) to the
    // stats when it is rolled: the stats window shows the same sums (B5.1f).
    runtime.dropShown = chars.stats.addShownBonuses(() => {
      const s = runtime.settings;
      return [
        { stat: s.stats.critRate, source: 'combat.stat.base', value: s.critRate },
        { stat: s.stats.critDamage, source: 'combat.stat.base', value: s.critDamage },
        { stat: s.stats.blockRate, source: 'combat.stat.base', value: s.blockRate },
      ];
    });
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    runtime.dropLife?.();
    delete runtime.dropLife;
    runtime.dropShown?.();
    delete runtime.dropShown;
  },
});

import { JOBS } from './ids.js';

/**
 * The monster skill kit (opening.md A2): shared `skills` rows that every monster of the
 * game picks from. The names are m.lunge, m.charge and the rest (a skill's `tags` carry
 * them); the numbers come from three choices:
 *
 * - **The band** sets how long a warned skill shows its shape before it lands: 1.4 s on
 *   levels 1 to 10, 1.2 s on 10 to 20, 1.0 s on 20 to 30, 0.8 s on 30 to 40.
 * - **The damage tier** sets the hit as a share of the monster's basic hit: light 0.6,
 *   normal 1, heavy 1.8, boss heavy 2.5.
 * - **The kind** is the skill's own shape, range and effect.
 *
 * A row exists for every kind, band and tier, so a monster of any band names the skill it
 * wants with `monsterSkillId(kind, band, tier)`. Slows come after the test (owner,
 * C5): webs and frost use roots and short stuns.
 */

export const BANDS = [1, 2, 3, 4] as const;
export type Band = (typeof BANDS)[number];

/** Warning time in milliseconds for each band. */
export const WARNING_MS: Record<Band, number> = { 1: 1400, 2: 1200, 3: 1000, 4: 800 };

export const TIERS = ['light', 'normal', 'heavy', 'boss'] as const;
export type Tier = (typeof TIERS)[number];

/** The share of the basic hit, in percent. */
export const TIER_PERCENT: Record<Tier, number> = {
  light: 60,
  normal: 100,
  heavy: 180,
  boss: 250,
};

export interface KindSpec {
  /** The kit name without `m.`; also the id order. */
  key: string;
  /** Warned skills show their shape for the band's warning time before they hit. */
  warned: boolean;
  /** What the skill does; see `kindRow`. */
  what: string;
}

export const KINDS: readonly KindSpec[] = [
  { key: 'lunge', warned: false, what: 'a step and a hit' },
  { key: 'charge', warned: true, what: 'a 240 px dash line' },
  { key: 'slam', warned: true, what: 'a circle round the monster, r 96' },
  { key: 'cleave', warned: true, what: 'a front cone of 120 degrees, r 128' },
  { key: 'throw', warned: false, what: 'a stone, coconut, javelin, dagger, arrow or ember' },
  { key: 'spit', warned: false, what: 'a poison spit (3 s)' },
  { key: 'bolt', warned: false, what: 'a magic bolt' },
  { key: 'beam', warned: true, what: 'a 400 px line' },
  { key: 'ring', warned: true, what: 'r 64 on the ground: root 1.5 s' },
  { key: 'boulder', warned: true, what: 'r 96 where a rock lands' },
  { key: 'call', warned: false, what: 'a shout that brings more monsters' },
  { key: 'ring_sleep', warned: true, what: 'r 64 on the ground: sleep 2 s' },
  { key: 'ring_burn', warned: true, what: 'r 64 on the ground: burn' },
];

const BASE_ID = 9000;

/** The skill id of a kind in a band at a damage tier (9000 on; the id says which). */
export function monsterSkillId(kind: string, band: Band, tier: Tier = 'normal'): number {
  const k = KINDS.findIndex((s) => s.key === kind);
  if (k < 0) throw new Error(`unknown monster skill kind ${kind}`);
  return BASE_ID + (k + 1) * 100 + band * 10 + TIERS.indexOf(tier);
}

/** Poison ticks by band: a fifth of a monster's hit in the middle of the band. */
const POISON_TICK: Record<Band, number> = { 1: 2, 2: 6, 3: 10, 4: 14 };

/** The kit's statuses: roots, sleeps, burns and poison, with the band's numbers. */
export function kitStatuses(): Record<string, unknown>[] {
  const list: Record<string, unknown>[] = [
    {
      key: 'm_root',
      name: 'opening.status.m_root',
      category: 'crowd_control',
      duration_ms: 1500,
      blocks: ['move'],
      dispel: 'cc',
      look: { tint: '#7a5a2a' },
    },
    {
      key: 'm_sleep',
      name: 'opening.status.m_sleep',
      category: 'crowd_control',
      duration_ms: 2000,
      blocks: ['move', 'cast', 'attack', 'items'],
      ends_on: ['hit'],
      dispel: 'cc',
      look: { tint: '#7f8cff' },
    },
  ];
  for (const band of BANDS) {
    list.push(
      {
        key: `m_poison_${band}`,
        name: 'opening.status.m_poison',
        category: 'damage_over_time',
        duration_ms: 3000,
        tick_ms: 1000,
        tick_damage: POISON_TICK[band],
        dispel: 'poison',
        look: { tint: '#6fcf3a' },
      },
      {
        key: `m_burn_${band}`,
        name: 'opening.status.m_burn',
        category: 'damage_over_time',
        duration_ms: 3000,
        tick_ms: 1000,
        tick_damage: POISON_TICK[band],
        dispel: 'burn',
        look: { tint: '#ff7a2a' },
      },
    );
  }
  return list;
}

/** One kit row: the kind in a band at a tier. */
export function kindRow(spec: KindSpec, band: Band, tier: Tier): Record<string, unknown> {
  const id = monsterSkillId(spec.key, band, tier);
  const warn = WARNING_MS[band];
  const percent = TIER_PERCENT[tier];
  const row: Record<string, unknown> = {
    id,
    name: `opening.skill.m_${spec.key}`,
    description: `opening.skill.m_${spec.key}.about`,
    job: JOBS.monsters,
    sp_per_level: 0,
    tags: [`m.${spec.key}`, `band.${band}`, `tier.${tier}`, spec.warned ? 'warned' : 'unwarned'],
    damage: { percent },
  };
  // A warned skill has no wind-up: its shape sits on the ground for the band's warning time
  // (a zone's delay), then it hits.
  const zone = (extra: Record<string, unknown> = {}) => ({
    kind: 'zone',
    delay_ms: warn,
    duration_ms: 0,
    ...extra,
  });
  const sprite = (name: string, anchor: string, at_ms = 0) => ({
    sprites: [{ sprite: name, anchor, at_ms }],
  });
  switch (spec.key) {
    case 'lunge':
      row.casting = { windup_ms: 250, active_ms: [0], recovery_ms: 450, animation: 'slash' };
      row.targeting = { shape: 'rectangle', range: 44, width: 44, max_targets: 1 };
      row.movement = { kind: 'dash', distance: 32 };
      row.presentation = sprite('hit', 'hit');
      break;
    case 'charge':
      row.casting = { active_ms: [0], recovery_ms: 700, animation: 'thrust' };
      row.targeting = { shape: 'line', range: 240, width: 40, max_targets: 3 };
      row.spawn = zone();
      row.presentation = sprite('hit', 'hit', warn);
      break;
    case 'slam':
      row.casting = { active_ms: [0], recovery_ms: 800, animation: 'slash' };
      row.targeting = { shape: 'circle', range: 96, max_targets: 5 };
      row.spawn = zone();
      row.presentation = sprite('explosion', 'ground', warn);
      break;
    case 'cleave':
      row.casting = { active_ms: [0], recovery_ms: 700, animation: 'slash' };
      row.targeting = { shape: 'arc', range: 128, width: 120, max_targets: 5 };
      row.spawn = zone();
      row.presentation = sprite('hit', 'hit', warn);
      break;
    case 'throw':
      row.casting = { windup_ms: 300, active_ms: [0], recovery_ms: 600, animation: 'shoot' };
      row.targeting = { shape: 'line', range: 260, width: 16, max_targets: 1 };
      row.spawn = { kind: 'projectile', speed: 300, radius: 8 };
      row.presentation = sprite('bolt', 'projectile');
      break;
    case 'spit':
      row.casting = { windup_ms: 300, active_ms: [0], recovery_ms: 600, animation: 'shoot' };
      row.targeting = { shape: 'line', range: 220, width: 16, max_targets: 1 };
      row.spawn = { kind: 'projectile', speed: 260, radius: 8 };
      row.effects = [{ type: 'status-effects.apply', params: { status: `m_poison_${band}` } }];
      row.presentation = sprite('bolt', 'projectile');
      break;
    case 'bolt':
      row.casting = { windup_ms: 350, active_ms: [0], recovery_ms: 600, animation: 'spellcast' };
      row.targeting = { shape: 'line', range: 280, width: 16, max_targets: 1 };
      row.damage = { percent, kind: 'magic' };
      row.spawn = { kind: 'projectile', speed: 320, radius: 8 };
      row.presentation = sprite('bolt', 'projectile');
      break;
    case 'beam':
      row.casting = { active_ms: [0], recovery_ms: 900, animation: 'spellcast' };
      row.targeting = { shape: 'line', range: 400, width: 24, max_targets: 5 };
      row.damage = { percent, kind: 'magic' };
      row.spawn = zone();
      row.presentation = sprite('bolt', 'ground', warn);
      break;
    case 'ring':
    case 'ring_sleep':
    case 'ring_burn': {
      const status =
        spec.key === 'ring' ? 'm_root' : spec.key === 'ring_sleep' ? 'm_sleep' : `m_burn_${band}`;
      row.casting = { active_ms: [0], recovery_ms: 700, animation: 'spellcast' };
      row.targeting = { shape: 'circle', range: 64, max_targets: 3 };
      row.damage = { percent: Math.round(percent / 2), kind: 'magic' };
      row.spawn = zone();
      row.effects = [{ type: 'status-effects.apply', params: { status } }];
      row.presentation = sprite('explosion', 'ground', warn);
      break;
    }
    case 'boulder':
      row.casting = { active_ms: [0], recovery_ms: 800, animation: 'thrust' };
      row.targeting = { shape: 'circle', range: 96, max_targets: 5 };
      row.spawn = zone({ offset: 160 });
      row.presentation = sprite('explosion', 'ground', warn);
      break;
    case 'call':
      // The shout: monsters answer it when the boss block (B8.4) gives them an add effect.
      row.casting = { windup_ms: 800, active_ms: [0], recovery_ms: 600, animation: 'spellcast' };
      row.targeting = { filter: 'self' };
      row.damage = { percent: 0 };
      row.presentation = sprite('heal', 'cast');
      break;
  }
  return row;
}

/** Every row of the kit: 13 kinds, 4 bands, 4 tiers. */
export function kitSkills(): Record<string, unknown>[] {
  const list: Record<string, unknown>[] = [];
  for (const spec of KINDS)
    for (const band of BANDS) for (const tier of TIERS) list.push(kindRow(spec, band, tier));
  return list;
}

/** Strings for the kit's rows. */
export const KIT_STRINGS: Record<string, string> = {
  'opening.status.m_root': 'Rooted',
  'opening.status.m_sleep': 'Asleep',
  'opening.status.m_poison': 'Poisoned',
  'opening.status.m_burn': 'Burning',
  'opening.skill.m_lunge': 'Lunge',
  'opening.skill.m_charge': 'Charge',
  'opening.skill.m_slam': 'Slam',
  'opening.skill.m_cleave': 'Cleave',
  'opening.skill.m_throw': 'Throw',
  'opening.skill.m_spit': 'Spit',
  'opening.skill.m_bolt': 'Bolt',
  'opening.skill.m_beam': 'Beam',
  'opening.skill.m_ring': 'Root ring',
  'opening.skill.m_ring_sleep': 'Sleep ring',
  'opening.skill.m_ring_burn': 'Burn ring',
  'opening.skill.m_boulder': 'Boulder',
  'opening.skill.m_call': 'Call',
  ...Object.fromEntries(
    KINDS.map((k) => [`opening.skill.m_${k.key}.about`, `Monster skill: ${k.what}.`]),
  ),
};

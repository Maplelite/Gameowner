import { MapGrid } from '@mmorpg/sdk';
import { T } from '../tidewick/build.js';
import { dress } from '../tidewick/people.js';
import { MAPS } from '../ids.js';
import {
  CATALYSTS,
  catalystId,
  partId,
  rawId,
  type KindId,
  type PartKey,
} from '../parts/materials.js';
import { FAMILIES, KINDS, RECOLOURS } from './kinds.js';
import { WORLD } from './lines.js';

/**
 * The world's lines (lines.ts) read into towns, maps, links, monsters and people with ids, the
 * plain data the world part writes as rows. Ids: towns 1000 on, maps 1100 on, portals 50000
 * on (two per link), monsters 10000 on, their spawners 30000 on, NPCs 2000 on.
 */

export type Biome = 'grass' | 'dark' | 'sand' | 'snow' | 'stone' | 'ash' | 'coast';

/** A field map's marker region id (50000 on: a region id fits 16 bits), a place in its middle quests send players to. */
export const markerOf = (map: number) => 50000 + map - 1000;

export interface Town {
  id: number;
  code: string;
  name: string;
  kind: string;
  biome: Biome;
  services: string[];
  people: string[];
}

export interface Monster {
  id: number;
  map: number;
  code: string;
  name: string;
  sheet: string;
  family: keyof typeof FAMILIES;
  level: number;
  /** A field mini-boss, or a dungeon or raid boss. */
  rank?: 'mini' | 'boss';
  /** A raid's boss drops the most. */
  raid?: boolean;
}

export interface WorldMap {
  id: number;
  name: string;
  level: number;
  flag: '' | 'C' | 'H' | 'D' | 'R';
  biome: Biome;
  monsters: Monster[];
}

export interface Link {
  a: number;
  b: number;
}

export interface Person {
  id: number;
  town: number;
  name: string;
  /** The service they stand for (St, Gs…), or none for a named resident. */
  service: string;
  greeting: string;
}

/** The services' names, and the person who offers each (settlement-npcs.md, the service key). */
export const SERVICES: Record<string, [string, string]> = {
  St: ['storage', 'Storekeeper'],
  Gs: ['the general store', 'Grocer'],
  Wp: ['weapons', 'Smith'],
  Ar: ['armour', 'Outfitter'],
  Jb: ['job advancement', 'Job Instructor'],
  Ah: ['the auction house', 'Auctioneer'],
  Cr: ['crafting', 'Crafter'],
  En: ['enhancement', 'Enchanter'],
  Bf: ['the battlefield', 'Herald'],
  Gw: ['the guild hall', 'Guild Master'],
  Sa: ['the salon', 'Stylist'],
  Pt: ['the pet keeper', 'Pet Keeper'],
  Mt: ['the stables', 'Stablemaster'],
  Tr: ['travel', 'Dockmaster'],
  In: ['the inn', 'Innkeeper'],
  Qb: ['the quest board', 'Notice Keeper'],
  Ms: ['the story journal', 'Storyteller'],
};

/** Towns joined to maps of other runs (the roads between towns; travel-network.md). */
const ROADS = `
pinefall | Candlemere: Road to Pinefall
ochrewell | Port Saffron: Road to Ochre Well
greywatch | Pinefall: Greyfen Moors
sunpost | Ochre Well: Broken Aqueduct
coldwell | Frostgate: West Ledges
coldwell | Icewharf: East Ledges
coldwell | Frostreach: Glacier Steps (East)
bazaar | Sandhaven: Canyon Road
bazaar | Duneharbor: Canyon Road
driftport | Stormlanding: North Strand
driftport | Tidefort: South Strand
gingerspire | Westshard: Coastal Road to Toyhold II
sugarport | Westshard: Coastal Road to Toyhold II
clocksquare | Gingerspire: North Avenue II
clocksquare | Sugarport: South Avenue II
marblecross | Silverhelm: Highland Road II
marblecross | Goldcolumn: Highland Road II
lanternhook | Heartshard: Old Imperial Road II
mirewatch | Heartshard: Old Imperial Road II
ferrymansrest | Lanternhook: Gloamfen Path III
ferrymansrest | Mirewatch: Gloamfen Path III
exchange | Brass Ward: Foundry Street III
exchange | Copper Ward: Foundry Street III
emberhall | Ashpost: Slag Fields II
emberhall | Slagwall: Slag Fields II
dragonsleep | Wingrest: Dragonbone Slopes III
dragonsleep | Talonhold: Dragonbone Slopes III
`;

const CAPITALS: Record<string, { id: number; biome: Biome }> = {
  candlemere: { id: MAPS.candlemere, biome: 'grass' },
  saffron: { id: MAPS.portSaffron, biome: 'sand' },
};

export interface World {
  towns: Town[];
  maps: WorldMap[];
  links: Link[];
  people: Person[];
}

const titleCase = (w: string) => w[0]!.toUpperCase() + w.slice(1);

function monsterOf(token: string, map: number, id: number): Monster {
  let rank: Monster['rank'];
  let name: string | undefined;
  let t = token;
  if (t[0] === '*' || t[0] === '!') {
    rank = t[0] === '*' ? 'mini' : 'boss';
    const eq = t.indexOf('=');
    name = t.slice(1, eq);
    t = t.slice(eq + 1);
  }
  const [body, lv] = t.split('@') as [string, string];
  const [recolour, code] = body.includes(':') ? body.split(':') : [undefined, body];
  const kind = KINDS[code!];
  if (!kind) throw new Error(`world: unknown monster kind ${code} in ${token}`);
  if (recolour && !(RECOLOURS as readonly string[]).includes(recolour))
    throw new Error(`world: unknown recolour ${recolour} in ${token}`);
  const [kindName, sheet, family] = kind;
  return {
    id,
    map,
    code: code!,
    name: name ?? (recolour ? `${titleCase(recolour)} ${kindName}` : kindName),
    sheet,
    family,
    level: Number(lv),
    ...(rank ? { rank } : {}),
  };
}

/** The world, read once. */
export function readWorld(): World {
  const towns: Town[] = [];
  const maps: WorldMap[] = [];
  const links: Link[] = [];
  const byName = new Map<string, number>();
  const townIds = new Map<string, { id: number; biome: Biome }>(Object.entries(CAPITALS));
  let mobId = 10000;
  let run: { from: number; biome: Biome; last: number } | null = null;
  for (const raw of WORLD.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('T ')) {
      const [code, name, kind, biome, services, people] = line
        .slice(2)
        .split('|')
        .map((s) => s.trim()) as [string, string, string, Biome, string, string];
      const town: Town = {
        id: 1000 + towns.length,
        code,
        name,
        kind,
        biome,
        services: services.split(/\s+/),
        people: people
          .split(';')
          .map((p) => p.trim())
          .filter(Boolean),
      };
      towns.push(town);
      townIds.set(code, { id: town.id, biome });
      byName.set(name, town.id);
      continue;
    }
    if (line.startsWith('@ ')) {
      const t = townIds.get(line.slice(2).trim());
      if (!t) throw new Error(`world: unknown town ${line}`);
      run = { from: t.id, biome: t.biome, last: t.id };
      continue;
    }
    if (!run) throw new Error(`world: a map before any @ town: ${line}`);
    const parts = line.split('|').map((s) => s.trim());
    const [rawName, level, monsters, parent] = parts as [
      string,
      string,
      string,
      string | undefined,
    ];
    let name = rawName;
    let flag: WorldMap['flag'] = '';
    // A flag letter sits right before the name's capital ("CAshfen…"); names never start so.
    if (/^[CHDR][A-Z]/.test(name)) {
      flag = name[0] as WorldMap['flag'];
      name = name.slice(1);
    }
    const id = 1100 + maps.length;
    if (byName.has(name)) throw new Error(`world: the map ${name} twice`);
    const map: WorldMap = {
      id,
      name,
      level: Number(level),
      flag,
      biome: run.biome,
      // A boss's name has spaces: it runs from its * or ! to its =.
      monsters: (monsters.match(/[*!][^=]+=[a-z0-9:]+@\d+|[a-z0-9:]+@\d+/g) ?? []).map((tok) =>
        monsterOf(tok, id, mobId++),
      ),
    };
    if (flag === 'R') for (const m of map.monsters) if (m.rank === 'boss') m.raid = true;
    maps.push(map);
    byName.set(name, id);
    const join = parent ? byName.get(parent.replace(/^>\s*/, '')) : run.last;
    if (join === undefined) throw new Error(`world: ${name} joins an unknown map ${parent}`);
    links.push({ a: join, b: id });
    if (!parent) run.last = id;
  }
  for (const raw of ROADS.split('\n')) {
    if (!raw.trim()) continue;
    const [code, name] = raw.split('|').map((s) => s.trim()) as [string, string];
    const a = townIds.get(code)?.id;
    const b = byName.get(name);
    if (a === undefined || b === undefined) throw new Error(`world: road ${raw}`);
    links.push({ a, b });
  }
  return { towns, maps, links, people: peopleOf(towns) };
}

function peopleOf(towns: Town[]): Person[] {
  const out: Person[] = [];
  for (const t of towns) {
    for (const s of t.services) {
      const [what, role] = SERVICES[s] ?? [s, s];
      out.push({
        id: 2000 + out.length,
        town: t.id,
        name: `${t.name} ${role}`,
        service: s,
        greeting: `Welcome to ${t.name}. I look after ${what} here, but it isn't open yet. Come back after a later update.`,
      });
    }
    for (const p of t.people)
      out.push({
        id: 2000 + out.length,
        town: t.id,
        name: p,
        service: '',
        greeting: `Welcome to ${t.name}, traveller. There is more to see here soon.`,
      });
  }
  return out;
}

/** The outfits town people wear, by turn (the capitals' parts and colours). */
const OUTFITS = [
  {
    body: 'male',
    hair: 'hair_plain',
    hairColour: 'dark_brown',
    torso: 'torso_clothes_longsleeve',
    torsoColour: 'brown',
  },
  {
    body: 'female',
    hair: 'hair_bob',
    hairColour: 'chestnut',
    torso: 'torso_clothes_longsleeve',
    torsoColour: 'teal',
  },
  {
    body: 'male',
    hair: 'hair_spiked',
    hairColour: 'black',
    torso: 'torso_armour_leather',
    torsoColour: 'navy',
  },
  {
    body: 'female',
    hair: 'hair_long',
    hairColour: 'blonde',
    torso: 'torso_clothes_longsleeve',
    torsoColour: 'white',
  },
  {
    body: 'male',
    hair: 'hair_curly_short',
    hairColour: 'ginger',
    torso: 'torso_clothes_longsleeve',
    torsoColour: 'orange',
  },
  {
    body: 'female',
    hair: 'hair_pigtails',
    hairColour: 'redhead',
    torso: 'torso_clothes_longsleeve',
    torsoColour: 'forest',
  },
] as const;

export const lookOf = (n: number) => dress(OUTFITS[n % OUTFITS.length]!);

// ------------------------------------------------------------------ drops

/** A material's tier from a monster's level (level 30 drops tier 3; 100 drops tier 10). */
export const tierOf = (level: number) => Math.max(1, Math.min(10, Math.floor(level / 10)));
/** The rough gem of a band is the gem kind's raw item of that tier. */
const gemOf = (level: number) => rawId('gem', tierOf(level));
/** The catalyst tier of a band: the crafted tier at or above it. */
const catalystTier = (level: number) => Math.min(10, Math.ceil(tierOf(level) / 2) * 2);

/**
 * Materials no family gives in their band, given to the monsters of a map that fits them at
 * 15 percent (owner, 19 November: "Add to fitting monsters").
 */
export const EXTRA_DROPS: Record<string, KindId> = {
  'Pinefall: Mine Approach': 'ore',
  'Candlemere: Bellheather Barrows': 'essence',
  'Port Saffron: Dune Cemetery': 'essence',
  'Pinefall: The Frozen Shrine': 'bone',
  'Ochre Well: The Sun Shrine': 'bone',
  'Frostgate: West Pinewood': 'log',
  'Icewharf: East Pinewood': 'log',
  'Grand Bazaar: Palm Oasis': 'log',
  'Cinderdeep: Lava Falls': 'log',
};

export interface Drop {
  item: number;
  chance: number;
  min?: number;
  max?: number;
}

/** A monster's crafting drops (monster-drops.md section 1). */
export function dropsOf(m: Monster, mapName = ''): Drop[] {
  const [rawKind, part] = FAMILIES[m.family] as readonly [KindId | null, PartKey];
  const t = tierOf(m.level);
  const out: Drop[] = [];
  const catalysts = (chance: number) =>
    CATALYSTS.map((_, g) => ({ item: catalystId(g, catalystTier(m.level)), chance }));
  if (m.rank) {
    const raid = m.raid === true;
    if (rawKind)
      out.push({
        item: rawId(rawKind, t),
        chance: 100,
        min: raid ? 15 : 5,
        max: raid ? 25 : 10,
      });
    out.push({ item: partId(part), chance: 100, min: 2, max: 4 });
    out.push({ item: gemOf(m.level), chance: 50, min: 1, max: 2 });
    out.push(...catalysts((raid ? 25 : 10) / CATALYSTS.length));
    // The level-100 bosses also leave 2 to 4 of every tier-10 material (section 11).
    if (m.level >= 100)
      for (const k of ['ore', 'hide', 'scales', 'fibre', 'log', 'essence', 'bone'] as const)
        if (k !== rawKind) out.push({ item: rawId(k, 10), chance: 100, min: 2, max: 4 });
    return out;
  }
  if (rawKind) {
    if (m.level >= 95 && m.level < 100) {
      // One time in three the tier-10 material instead (section 1).
      out.push({ item: rawId(rawKind, 9), chance: 20, min: 1, max: 2 });
      out.push({ item: rawId(rawKind, 10), chance: 10, min: 1, max: 2 });
    } else out.push({ item: rawId(rawKind, t), chance: 30, min: 1, max: 2 });
    out.push({ item: partId(part), chance: 8 });
  } else out.push({ item: partId(part), chance: 40, min: 1, max: 3 });
  const extra = EXTRA_DROPS[mapName];
  if (extra && extra !== rawKind) out.push({ item: rawId(extra, t), chance: 15, min: 1, max: 2 });
  out.push({ item: gemOf(m.level), chance: 0.5 });
  out.push(...catalysts(0.3 / CATALYSTS.length));
  return out;
}

// ------------------------------------------------------------------ the ground

/** The ground tile and the objects scattered on each biome. */
export const BIOMES: Record<Biome, { ground: number; objects: string[] }> = {
  grass: { ground: T.grass, objects: ['oak', 'leafy-tree', 'bush-round', 'boulder'] },
  dark: { ground: T.grassDark, objects: ['fir', 'spruce', 'bare-tree', 'rock-pile'] },
  sand: { ground: T.sand, objects: ['bush-small', 'rock-flat', 'boulder'] },
  snow: { ground: T.stone, objects: ['fir-small', 'spruce', 'boulder'] },
  stone: { ground: T.stone, objects: ['boulder', 'rock-pile', 'standing-stone'] },
  ash: { ground: T.stone, objects: ['bare-tree', 'rock-pile', 'headstone-dark'] },
  coast: { ground: T.sand, objects: ['bush-small', 'rock-flat', 'boulder'] },
};

/** Where a map's portals stand, in tiles, in the order links take them. */
export const SLOTS: readonly [number, number][] = [
  [2, 0.5],
  [-3, 0.5],
  [0.5, 2],
  [0.5, -3],
  [0.25, 2],
  [0.75, 2],
  [0.25, -3],
  [0.75, -3],
  [2, 0.25],
  [-3, 0.25],
  [2, 0.75],
  [-3, 0.75],
];

/** A slot as a tile on a map `w` by `h` tiles (fractions are a share of the side). */
export function slotTile(slot: number, w: number, h: number): [number, number] {
  const [sx, sy] = SLOTS[slot % SLOTS.length]!;
  const at = (v: number, n: number) => (v > 0 && v < 1 ? Math.round(v * n) : v < 0 ? n + v : v);
  return [at(sx, w), at(sy, h)];
}

/** First drafts are small (fewer rows to seed); the owner sizes each map in the editor. */
export const FIELD_SIZE = { width: 48, height: 32 };
export const TOWN_SIZE = { width: 32, height: 32 };
export { MapGrid };

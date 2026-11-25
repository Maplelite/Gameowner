import { readFile } from 'node:fs/promises';
import type { ContentTypeDef, ModuleContext } from '@mmorpg/sdk';
import { chunkRows, mapChunks, mapObjects, maps, objectSets } from '@mmorpg/module-core-world';
import {
  CLASSES,
  EXP,
  HINTS,
  ITEM_ROWS,
  KIT,
  LOOT,
  MONSTER_SKILLS,
  MONSTERS,
  PLAYER_SKILLS,
  PORTALS,
  RESOURCES,
  SPAWNERS,
  STATS,
  STATUSES,
  TIPS,
  WEAPON_TYPES,
  type Row,
} from './content.js';
import { MAPS, OBJECT_SET } from './ids.js';
import {
  DEMO_MAPS,
  MEADOW_FROM_TOWN,
  RUINS_ARRIVAL,
  standObjects,
  TOWN_SPAWN,
  type AtlasObject,
} from './maps.js';

/**
 * The LPC object atlas the game client draws the town square demo with (`pnpm lpc:objects`
 * builds it, credits beside it). The seed puts the same image in the asset store, so the
 * demo's maps place their trees, lamps and stones from it: no art of the demo's own.
 */
const ATLAS = new URL(
  '../../../packages/client-web/public/assets/lpc-objects/demo-objects',
  import.meta.url,
);
const atlasFile = (ext: string) => new URL(`${ATLAS.pathname}.${ext}`, ATLAS);

interface Atlas {
  width: number;
  height: number;
  objects: Record<string, AtlasObject & Record<string, unknown>>;
}

/** Every row of the demo besides the maps, in an order publish reads well. */
export const DEMO_ROWS: readonly Row[] = [
  ...STATS,
  ...RESOURCES,
  ...CLASSES,
  ...EXP,
  ...WEAPON_TYPES,
  ...STATUSES,
  ...PLAYER_SKILLS,
  ...MONSTER_SKILLS,
  ...ITEM_ROWS,
  ...LOOT,
  ...MONSTERS,
  ...SPAWNERS,
  ...PORTALS,
  ...KIT,
  ...TIPS,
  ...HINTS,
];

/** How each map looks (B2.17): a sunny town with lit lamps, a breezy meadow, dim ruins. */
const ATMOSPHERE: Record<number, Record<string, unknown>> = {
  [MAPS.town]: {
    sun: { azimuth: 245, elevation: 42, shadows: 0.5, softness: 0.45, shading: 1 },
    glow: { bloom: 0.4, lights: 0.4 },
    particles: [{ kind: 'petals', count: 16 }],
  },
  [MAPS.meadow]: {
    sun: { azimuth: 215, elevation: 50, shadows: 0.45, softness: 0.5, shading: 0.8 },
    particles: [{ kind: 'leaves', count: 24 }],
  },
  [MAPS.ruins]: {
    sun: { azimuth: 200, elevation: 65, shadows: 0.35, shading: 0.6 },
    fog: { color: '#20242e', density: 0.1, start: 3, ground: 0.3, max: 0.6 },
    glow: { bloom: 0.6, lights: 0.9 },
    particles: [{ kind: 'motes', count: 40, color: '#a8b8ff', speed: 0.5 }],
  },
};

const NAMES: Record<number, string> = {
  [MAPS.town]: 'demo-world.map.town',
  [MAPS.meadow]: 'demo-world.map.meadow',
  [MAPS.ruins]: 'demo-world.map.ruins',
};

const SPAWNS: Record<number, { x: number; y: number }> = {
  [MAPS.town]: TOWN_SPAWN,
  [MAPS.meadow]: MEADOW_FROM_TOWN,
  [MAPS.ruins]: RUINS_ARRIVAL,
};

/**
 * Writes the demo world as drafts (B9.0): the object set, the three maps with their
 * objects, and every other row (stats, the Warrior and its skills, monsters and their
 * spawners, items, drops, portals, the starting kit, tips and hints). The starting kit
 * `default` is replaced, so new characters start in the town. Answers false, writing
 * nothing, when the demo's town is there already (the seed is safe to run twice).
 */
export async function seedDemo(ctx: ModuleContext): Promise<boolean> {
  if ((await ctx.content.drafts(maps)).some((d) => d.row.id === MAPS.town)) return false;
  const author = { author: 'seed' };
  const save = (def: ContentTypeDef, row: Record<string, unknown>) =>
    ctx.content.saveDraft(def, def.schema.parse(row) as never, author);

  // The object set, from the client's LPC atlas.
  const atlas = JSON.parse(await readFile(atlasFile('json'), 'utf8')) as Atlas;
  const image = await ctx.assets.put(new Uint8Array(await readFile(atlasFile('png'))), 'image/png');
  const credits = await readFile(new URL('CREDITS.md', ATLAS), 'utf8').catch(() => '');
  await save(objectSets, {
    key: OBJECT_SET,
    name: OBJECT_SET,
    image: image.hash,
    image_mime: 'image/png',
    width: atlas.width,
    height: atlas.height,
    credits,
    objects: Object.entries(atlas.objects).map(([id, o]) => ({
      id,
      label: typeof o.label === 'string' ? o.label : id,
      kind: o.kind ?? 'prop',
      sprite: o.sprite,
      foot: o.foot,
      shadow: o.shadow ?? null,
      flat: o.flat === true,
      solid: o.kind === 'tree' || o.kind === 'rock',
      glow: o.glow ?? null,
      light: o.light ?? null,
      shaft: o.shaft ?? null,
    })),
  });

  // The maps, each object standing on ground made solid around its foot.
  for (const m of DEMO_MAPS) {
    const grid = m.grid();
    const placed = standObjects(grid, m.objects, atlas.objects);
    const spawn = SPAWNS[m.id]!;
    await save(maps, {
      id: m.id,
      name: NAMES[m.id],
      width: grid.size.width,
      height: grid.size.height,
      spawn_x: spawn.x,
      spawn_y: spawn.y,
      return_map: MAPS.town,
      atmosphere: ATMOSPHERE[m.id],
    });
    for (const row of chunkRows(m.id, grid)) await save(mapChunks, row);
    for (const [i, [object, tx, ty]] of placed.entries()) {
      await save(mapObjects, {
        id: m.id * 1000 + i + 1,
        map: m.id,
        set: OBJECT_SET,
        object,
        x: Math.round(tx * 32),
        y: Math.round(ty * 32),
      });
    }
  }

  for (const [def, row] of DEMO_ROWS) await save(def, row);
  return true;
}

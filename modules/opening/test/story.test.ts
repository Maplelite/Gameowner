import { beforeAll, describe, expect, it } from 'vitest';
import { COLLISION_CELL_PX, type MapGrid } from '@mmorpg/sdk';
import { ITEMS, MAPS, MOBS, NPCS } from '../src/index.js';
import { MS, OLD_SIDE, STORY } from '../src/story/ids.js';
import { PEOPLE, KICHI } from '../src/tidewick/people.js';
import { MOB_SPECS } from '../src/fields/monsters.js';
import { readIsleObjects, readIsleTiles } from '../src/isle/art.js';
import { caveMap } from '../src/isle/maps/cave.js';
import {
  commonEventRows,
  kichiPlacements,
  mapEventRows,
  postcardTemplate,
  SWITCH_ROWS,
  VARIABLE_ROWS,
} from '../src/story/events.js';
import { B0_ID, questRows } from '../src/story/quests.js';
import { TEACHER_EVENTS } from '../src/story/npcs.js';
import { OPENING_STRINGS } from '../src/strings.js';
import {
  readAtlas,
  readTownArt,
  tidewickMaps,
  type Atlas,
  type TownMap,
} from '../src/tidewick/world.js';
import { TIDEWICK_SPAWN } from '../src/tidewick/town.js';

/**
 * The island story's content (G5) checked without a server: the quests chain and point at real
 * people, monsters and items; every text key exists; the scripts branch and start what they say;
 * Kichi's steps are in order; and her spots and the touch steps stand on ground a player reaches
 * from the spawn.
 */

type Cmd = { command: string; params: Record<string, unknown>; indent?: number };

const CELL = COLLISION_CELL_PX;
const PEOPLE_IDS = new Set<number>([...PEOPLE.map((p) => p.id), KICHI.id]);
const quests = questRows() as {
  id: number;
  heading: string;
  giver: number | null;
  turn_in: number | null;
  prerequisites: { min_level: number; quests: number[]; jobs: number[] };
  steps: { text: string; objectives: Record<string, unknown>[] }[];
  rewards: { items: { item: number; quantity: number }[]; exp: number; gold: number };
  level: number;
}[];
const common = commonEventRows() as { id: number; name: string; commands: Cmd[] }[];
const events = mapEventRows();
const pages = events.pages as {
  id: number;
  event: number;
  conditions: Record<string, unknown>;
  commands: Cmd[];
  trigger: string;
}[];
const kichi = kichiPlacements() as {
  id: number;
  map: number;
  x: number;
  y: number;
  show_if: Record<string, unknown>;
  common_event?: number;
}[];

let atlas: Atlas;
let town: TownMap[];

beforeAll(async () => {
  atlas = (await readAtlas()).atlas;
  town = tidewickMaps(await readTownArt());
});

/** The string keys a list of commands shows (pages, choices and speaker names). */
function keysOf(commands: Cmd[]): string[] {
  const out: string[] = [];
  for (const c of commands) {
    for (const f of ['pages', 'choices'] as const) {
      const v = c.params[f];
      if (Array.isArray(v)) out.push(...(v as string[]));
    }
    if (typeof c.params.text === 'string' && c.params.text) out.push(c.params.text);
    if (typeof c.params.name === 'string' && c.params.name.includes('.')) out.push(c.params.name);
  }
  return out;
}

/** Every cell a body can stand on and walk to from a start, four ways. */
function reach(grid: MapGrid, from: { x: number; y: number }): Set<number> {
  const w = grid.cellWidth;
  const seen = new Set<number>();
  const start = Math.floor(from.y / CELL) * w + Math.floor(from.x / CELL);
  const queue = [start];
  seen.add(start);
  while (queue.length) {
    const at = queue.pop()!;
    const cx = at % w;
    const cy = Math.floor(at / w);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= grid.cellHeight) continue;
      const next = ny * w + nx;
      if (seen.has(next) || grid.solidCell(nx, ny)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

const cellOf = (grid: MapGrid, x: number, y: number) =>
  Math.floor(y / CELL) * grid.cellWidth + Math.floor(x / CELL);

describe('the island quests', () => {
  const main = () => quests.filter((q) => q.heading === 'main');
  const people = new Set([...PEOPLE_IDS, NPCS.elsabet, NPCS.idris]);

  it("are Block 0's fifteen quests, Kichi's Bell, and the earlier ones as side quests", () => {
    expect(main().map((q) => q.id)).toEqual([
      ...Array.from({ length: 15 }, (_, i) => B0_ID(i + 1)),
      MS(14),
    ]);
    expect(quests.filter((q) => q.heading === 'side').map((q) => q.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => OLD_SIDE(i + 2)),
    );
    for (const q of quests) {
      for (const who of [q.giver, q.turn_in]) if (who !== null) expect(people.has(who)).toBe(true);
      expect(q.steps.length).toBeGreaterThan(0);
    }
    const byId = new Map(quests.map((q) => [q.id, q]));
    // Washed Ashore starts when the player wakes, and Teague takes it.
    expect(byId.get(B0_ID(1))!.giver).toBeNull();
    expect(byId.get(B0_ID(1))!.turn_in).toBe(NPCS.teague);
    expect(byId.get(B0_ID(13))!.giver).toBe(NPCS.elsabet);
    expect(byId.get(B0_ID(14))!.giver).toBe(NPCS.idris);
  });

  it('open by level, each after the one before, and end at level 7 with the choice', () => {
    for (const q of quests) {
      for (const before of q.prerequisites.quests) expect(before).not.toBe(q.id);
    }
    for (let d = 2; d <= 15; d++) {
      const q = quests.find((x) => x.id === B0_ID(d))!;
      expect(q.prerequisites.quests).toEqual([B0_ID(d - 1)]);
    }
    expect(quests.find((q) => q.id === B0_ID(15))!.prerequisites.min_level).toBe(7);
    const ms14 = quests.find((q) => q.id === MS(14))!;
    expect(ms14.prerequisites.jobs).toEqual([1, 2, 3, 4, 5]);
  });

  it('name real monsters, items and people, with the design rewards', () => {
    const mobs = new Set([...MOB_SPECS.map((m) => m.id), MOBS.hollowbough]);
    for (const q of quests) {
      for (const step of q.steps) {
        for (const o of step.objectives) {
          if (o.kind === 'kill') expect(mobs.has(o.mob as number)).toBe(true);
          if (o.kind === 'talk') expect(people.has(o.npc as number)).toBe(true);
        }
      }
      for (const r of q.rewards.items) expect(r.quantity).toBeGreaterThan(0);
    }
    const first = quests.find((q) => q.id === B0_ID(1))!;
    expect(first.rewards.items).toEqual([{ item: ITEMS.petalTonic, quantity: 3 }]);
    const ms14 = quests.find((q) => q.id === MS(14))!;
    expect(ms14.rewards.items).toEqual([{ item: ITEMS.kichiBell, quantity: 1 }]);
  });

  it('point the arrow at the hunting spot of a monster that has none of its own', () => {
    const sea = quests.find((q) => q.id === B0_ID(3))!;
    const kill = sea.steps[0]!.objectives[0] as { point: { map: number } | null };
    expect(kill.point!.map).toBe(MOB_SPECS.find((m) => m.id === MOBS.snail)!.map);
  });
});

describe('the island scripts', () => {
  it('E1 starts MS-01 once, from a player who has not started the story', () => {
    const wake = pages.find((p) => p.event === STORY.events.wake)!;
    expect(wake.trigger).toBe('autorun');
    expect(wake.conditions).toEqual({
      when: { condition: 'quests.state', params: { quest: MS(1), state: 'not_started' } },
    });
    const names = wake.commands.map((c) => c.command);
    expect(names).toContain('quests.start');
    expect(wake.commands.find((c) => c.command === 'quests.start')!.params.quest).toBe(MS(1));
    const step = wake.commands.find((c) => c.command === 'events.control-variable')!;
    expect(step.params).toMatchObject({ id: STORY.variables.kichiStep, value: 1 });
  });

  it('E2 gives each teacher a tip and a choice that is always closed', () => {
    const teachers = common.filter((c) => Object.values(TEACHER_EVENTS).includes(c.id));
    expect(teachers.map((c) => c.id).sort()).toEqual(Object.values(TEACHER_EVENTS).sort());
    for (const t of teachers) {
      // The tip's own choice is the last at the top level (a side quest offer comes before it).
      const at = t.commands.findLastIndex((c) => c.command === 'events.choices' && !c.indent);
      const choices = t.commands[at]!;
      expect((choices.params.choices as string[]).length).toBe(2);
      const indent = choices.indent ?? 0;
      const whens = t.commands.slice(at).filter((c) => c.command === 'events.when');
      expect(whens.map((c) => c.params.index)).toEqual([0, 1]);
      for (const w of whens) expect(w.indent ?? 0).toBe(indent);
      const last = t.commands[t.commands.length - 1]!;
      expect(last.command).toBe('events.end');
      expect(last.indent ?? 0).toBe(indent);
    }
  });

  it('E2 hands each teacher their own tip', () => {
    const corwin = common.find((c) => c.id === STORY.common.corwin)!;
    expect(keysOf(corwin.commands)).toContain('opening.event.teacher.corwin');
    const aldo = common.find((c) => c.id === STORY.common.aldo)!;
    expect(keysOf(aldo.commands)).toContain('opening.event.teacher.aldo');
  });

  it('E5 starts MS-14 and advances its event step before Kichi says goodbye', () => {
    const e5 = common.find((c) => c.id === STORY.common.kichiSpeaks)!;
    const at = (name: string, pick: (c: Cmd) => boolean = () => true) =>
      e5.commands.findIndex((c) => c.command === name && pick(c));
    const start = at('quests.start');
    const advance = at('quests.advance');
    const bye = e5.commands.findIndex(
      (c) =>
        c.command === 'events.show-text' &&
        (c.params.pages as string[]).includes('opening.event.e5.3'),
    );
    expect(start).toBeGreaterThanOrEqual(0);
    expect(advance).toBeGreaterThan(start);
    expect(bye).toBeGreaterThan(-1);
    expect(e5.commands[advance]!.params).toMatchObject({ quest: MS(14), key: 'kichi-speaks' });
    expect(at('events.control-switch')).toBeGreaterThanOrEqual(0);
    expect(e5.commands[at('events.control-switch')]!.params).toMatchObject({
      id: STORY.switches.kichiSpoke,
      state: 'on',
    });
    expect(at('events.wait', (c) => c.params.ms === 1000)).toBeGreaterThan(-1);
  });

  it('Kichi K9 runs E5 and shows only for a family and before she has spoken', () => {
    const k9 = kichi.find((k) => k.id === 1179)!;
    expect(k9.common_event).toBe(STORY.common.kichiSpeaks);
    expect(JSON.stringify(k9.show_if)).toContain('classes.job');
    expect(JSON.stringify(k9.show_if)).toContain('"on":false');
  });

  it('Kichi walks one step at a time, each touch moving her from one step to the next', () => {
    const touches = [
      [STORY.events.touch1, 1, 2],
      [STORY.events.touch2, 2, 3],
      [STORY.events.touch3, 3, 4],
    ] as const;
    for (const [event, from, to] of touches) {
      const page = pages.find((p) => p.event === event)!;
      expect(page.trigger).toBe('touch');
      const branch = page.commands.find((c) => c.command === 'events.if')!;
      // The first spot also takes step 0 (the waking scene closed before Kichi set off).
      expect(branch.params.condition).toMatchObject({
        kind: 'variable',
        id: 1,
        op: from === 1 ? '<=' : '=',
        value: from,
      });
      const set = page.commands.find((c) => c.command === 'events.control-variable')!;
      expect(set.params).toMatchObject({ id: STORY.variables.kichiStep, value: to });
    }
    // Her placements show for exactly one step each, K1 at 0 up to K4 at 3 and K5 at 4.
    const steps = new Map(kichi.map((k) => [k.id, k.show_if]));
    expect(JSON.stringify(steps.get(1171))).toContain('"min":0,"max":0');
    expect(JSON.stringify(steps.get(1174))).toContain('"min":3,"max":3');
    expect(JSON.stringify(steps.get(1175))).toContain('"min":4,"max":4');
  });

  it('the postcard is mailed once, after MS-08, and the page then waits on its self switch', () => {
    const first = pages.find((p) => p.event === STORY.events.postcard && p.trigger === 'autorun')!;
    expect(first.conditions).toEqual({
      when: { condition: 'quests.state', params: { quest: MS(8), state: 'complete' } },
    });
    expect(first.commands[0]).toMatchObject({
      command: 'mail.send',
      params: { template: STORY.postcard },
    });
    const waiting = pages.find((p) => p.event === STORY.events.postcard && p.trigger === 'none')!;
    expect(waiting.conditions).toEqual({ self_switch: 'A' });
    expect(waiting.commands).toEqual([]);
    const post = postcardTemplate();
    expect(post.key).toBe(STORY.postcard);
    expect(post.items).toEqual([{ item: ITEMS.paperPostcard, quantity: 1 }]);
  });

  it('the switches and variables it uses are defined', () => {
    expect(SWITCH_ROWS.map((r) => r.id)).toContain(STORY.switches.kichiSpoke);
    expect(VARIABLE_ROWS.map((r) => r.id)).toContain(STORY.variables.kichiStep);
  });
});

describe('the island text', () => {
  it('has every string key the quests, scripts, mail and items use', () => {
    const keys = new Set<string>();
    for (const q of quests) {
      keys.add((q as unknown as { name: string }).name);
      keys.add((q as unknown as { summary: string }).summary);
      for (const s of q.steps) keys.add(s.text);
    }
    for (const c of common) for (const k of keysOf(c.commands)) keys.add(k);
    for (const p of pages) for (const k of keysOf(p.commands)) keys.add(k);
    keys.add('opening.mail.postcard.sender');
    keys.add('opening.mail.postcard.subject');
    keys.add('opening.mail.postcard.body');
    keys.add('opening.item.paper_postcard');
    keys.add('opening.item.kichi_bell');
    const missing = [...keys].filter((k) => k.includes('.') && !(k in OPENING_STRINGS));
    expect(missing).toEqual([]);
  });
});

describe('Kichi and the touch steps on the map', () => {
  it('stand on ground a player reaches from the spawn', () => {
    const grid = town.find((m) => m.id === MAPS.tidewick)!.grid;
    const reached = reach(grid, TIDEWICK_SPAWN);
    const spots = [
      ...kichi.filter((k) => k.map === MAPS.tidewick),
      ...events.events
        .filter((e) => (e as { map: number }).map === MAPS.tidewick)
        .map((e) => e as { x: number; y: number }),
    ];
    for (const s of spots) {
      expect(reached.has(cellOf(grid, s.x, s.y))).toBe(true);
    }
  });

  it('K7 stands on reachable ground in the cave', async () => {
    const cave = caveMap((await readIsleTiles()).terrains, {
      'isle-objects': (await readIsleObjects()).atlas.objects,
      'opening-objects': atlas.objects,
    });
    const k7 = kichi.find((k) => k.id === 1177)!;
    expect(reach(cave.grid, { x: k7.x, y: k7.y }).has(cellOf(cave.grid, k7.x, k7.y))).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { MAPS } from '../src/ids.js';
import { materialItems } from '../src/parts/materials.js';
import { dropsOf, readWorld, tierOf } from '../src/world/build.js';
import { worldStrings } from '../src/parts/world.js';

/** The world imported from the Project's plans (owner, 19 November). */
describe('the world, levels 10 to 100', () => {
  const w = readWorld();

  it('has the 32 towns and the 274 maps of the design', () => {
    expect(w.towns).toHaveLength(32);
    expect(w.maps).toHaveLength(274);
    expect(w.maps.filter((m) => m.flag === '' || m.flag === 'C')).toHaveLength(250);
    expect(new Set(w.maps.map((m) => m.name)).size).toBe(274);
  });

  it('reaches every map from the capitals or a town, walking', () => {
    const next = new Map<number, number[]>();
    for (const l of w.links) {
      next.set(l.a, [...(next.get(l.a) ?? []), l.b]);
      next.set(l.b, [...(next.get(l.b) ?? []), l.a]);
    }
    const seen = new Set<number>([MAPS.candlemere, MAPS.portSaffron, ...w.towns.map((t) => t.id)]);
    const todo = [...seen];
    while (todo.length)
      for (const n of next.get(todo.pop()!) ?? [])
        if (!seen.has(n)) {
          seen.add(n);
          todo.push(n);
        }
    for (const m of w.maps) expect(seen.has(m.id), m.name).toBe(true);
  });

  it('drops each monster its family material of its tier, all real items', () => {
    const items = new Set(materialItems().map((i) => i.id));
    for (const m of w.maps.flatMap((x) => x.monsters))
      for (const d of dropsOf(m)) expect(items.has(d.item), `${m.name} ${d.item}`).toBe(true);
    expect(tierOf(30)).toBe(3);
    expect(tierOf(100)).toBe(10);
    const wolf = w.maps.find((m) => m.name === 'Frostgate: Snowy Foothills')!.monsters[0]!;
    expect(dropsOf(wolf)[0]).toMatchObject({ item: 20104, chance: 30 }); // Frost Hide
  });

  it('gives every town its service people, each saying it is not open yet', () => {
    const pinefall = w.towns.find((t) => t.code === 'pinefall')!;
    const people = w.people.filter((p) => p.town === pinefall.id);
    expect(people.map((p) => p.name)).toContain('Pinefall Storekeeper');
    expect(people.find((p) => p.service === 'Cr')!.greeting).toMatch(/isn't open yet/);
    const text = worldStrings();
    for (const p of w.people) expect(text[`opening.world.npc.${p.id}.hi`]).toBeTruthy();
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LOOK_ITEMS, SKINS } from '../src/parts/looks.js';
import { PET_IDS } from '../src/parts/pets.js';
import { apis, boot, join, stopAll } from './bot.js';
import { cashBoxes, cashEntries } from '@mmorpg/module-cash-shop';
import { itemDefs } from '@mmorpg/module-items';
import { rewards } from '@mmorpg/module-season-pass';
import { SEASON_ROWS } from '../src/parts/season-pass.js';
import {
  BASE_COSTUMES,
  BETA_BOX,
  BETA_BOX_ID,
  CASH_ROWS,
  COLOURS,
  GOODS,
  RINGS,
  cashStrings,
} from '../src/parts/cash-shop.js';

/**
 * The beta cash shop (owner, 20 November): base costumes in a random colour and a themed box of
 * ten pieces in every colour, each colour its own item and its own art for every body the game
 * offers; costumes give no stats; buying waits for payments.
 */

const ROOT = resolve(import.meta.dirname, '../../..');
const BODIES = ['male', 'female'];
const partsOf = (body: string, file: string): Record<string, unknown> =>
  (
    JSON.parse(
      readFileSync(
        resolve(ROOT, `packages/client-web/public/assets/lpc/parts/${body}/${file}.json`),
        'utf8',
      ),
    ) as { parts: Record<string, unknown> }
  ).parts;

const of = <T>(def: { id: string }) =>
  CASH_ROWS.filter(([d]) => d.id === def.id).map(([, r]) => r as T);

describe('the beta cash shop', () => {
  const items = of<{
    id: number;
    kind: string;
    stats?: unknown[];
    bind_to?: string;
    bound_on_equip?: boolean;
    look?: { layer: string; part: string }[];
    name: string;
  }>(itemDefs);

  it('has every colour of every costume as its own item, drawn for every body', () => {
    const costumes = items.filter((i) => i.kind === 'costume' && i.look?.length);
    expect(costumes).toHaveLength((BASE_COSTUMES.length + BETA_BOX.length) * COLOURS.length);
    const sheets = Object.fromEntries(
      BODIES.map((b) => [b, { ...partsOf(b, 'hat'), ...partsOf(b, 'torso') }]),
    );
    for (const c of costumes) {
      expect(c.stats ?? [], `${c.id} gives no stats`).toEqual([]);
      expect(c.bound_on_equip && c.bind_to === 'account', `${c.id} binds when worn`).toBe(true);
      for (const body of BODIES) {
        const part = c.look![0]!.part.replace('{body}', body);
        expect(sheets[body]![part], `${part}`).toBeDefined();
      }
      expect(cashStrings()[c.name], c.name).toBeTruthy();
    }
  });

  it('sells each base costume in a random colour and the Beta Box with every colour, three rare', () => {
    const picks = of<{ item: number; open_on_buy: boolean; prizes: { rare: boolean }[] }>(
      cashBoxes,
    );
    for (const p of picks.filter((x) => x.item !== BETA_BOX_ID)) {
      expect(p.open_on_buy).toBe(true);
      expect(p.prizes).toHaveLength(COLOURS.length);
      expect(p.prizes.filter((x) => x.rare)).toHaveLength(3);
    }
    const box = picks.find((p) => p.item === BETA_BOX_ID)!;
    expect(box.open_on_buy).toBe(false);
    expect(box.prizes).toHaveLength(BETA_BOX.length * COLOURS.length);
    const shelf = of<{ item: number; tab: string }>(cashEntries);
    // Base costumes, the Beta Box, the goods, the rings, the Safety Charm, three packages and
    // nine look tickets.
    expect(shelf).toHaveLength(BASE_COSTUMES.length + 1 + GOODS.length + RINGS.length + 1 + 3 + 9);
    for (const e of shelf.filter((x) => x.item))
      expect(items.some((i) => i.id === e.item)).toBe(true);
  });

  it('gives cash items in the Beta Test Season, bound to the character', () => {
    const cash = new Set(items.map((i) => i.id));
    const list = SEASON_ROWS.filter(([d]) => d.id === rewards.id).map(
      ([, r]) => r as { item: number; bound?: boolean },
    );
    expect(list.filter((r) => cash.has(r.item)).length).toBeGreaterThanOrEqual(5);
    for (const r of list) expect(r.bound ?? true).toBe(true);
  });
});

describe('looks from the cash shop, in play', () => {
  afterEach(stopAll);

  it(
    'changes race, moves the skin to a colour the race suits, and offers only those colours',
    { timeout: 240_000 },
    async () => {
      const t = await boot();
      const bot = await join(t);
      const id = bot.id;
      const chars = apis.chars.service;
      const inv = apis.inventory;
      expect((await chars.appearance(id)).head ?? 'human').toBe('human');
      // Races are not offered at creation.
      const res = await fetch(t.server.url('/api/characters/creation'));
      const offered = ((await res.json()) as { options: { key: string }[] }).options.map(
        (o) => o.key,
      );
      expect(offered).toContain('skin-light');
      expect(offered).not.toContain('race-orc');
      expect(offered).not.toContain('skin-green');
      // A Race Change to Orc: the human skin no longer suits, so it turns green.
      await inv.add(id, [{ item: LOOK_ITEMS.raceChange }, { item: LOOK_ITEMS.skinRandom }], {
        reason: 'test',
        request: 'looks-1',
      });
      await inv.use(
        id,
        { item: LOOK_ITEMS.raceChange },
        {
          request: 'race',
          input: { choice: 'race-orc' },
        },
      );
      let look = await chars.appearance(id);
      expect(look.head).toBe('race-orc');
      const green = SKINS.filter((s) => s.needs.includes('race-orc')).map((s) => s.key);
      expect(green).toContain(look.skin);
      // A random Skin Color: another of the orc's colours.
      const before = look.skin;
      await inv.use(id, { item: LOOK_ITEMS.skinRandom }, { request: 'skin' });
      look = await chars.appearance(id);
      expect(green).toContain(look.skin);
      expect(look.skin).not.toBe(before);
    },
  );

  it(
    'sells a Pet Egg in the Pet tab that hatches a pet which follows and can be upgraded',
    { timeout: 240_000 },
    async () => {
      const t = await boot();
      const bot = await join(t);
      const id = bot.id;
      const inv = apis.inventory;
      await inv.add(
        id,
        [{ item: PET_IDS.egg }, { item: PET_IDS.stone, quantity: 6 }, { item: PET_IDS.nameTag }],
        { reason: 'test', request: 'pets-1' },
      );
      await inv.use(id, { item: PET_IDS.egg }, { request: 'hatch' });
      expect(await inv.count(id, PET_IDS.egg)).toBe(0);
      const [pet] = await apis.pets.list(id);
      expect(pet).toBeDefined();
      expect(['common', 'rare', 'legendary']).toContain(pet!.rarity);
      expect(pet!.skills.length).toBe(['common', 'rare', 'legendary'].indexOf(pet!.rarity) + 1);
      await apis.pets.summon(id, pet!.id);
      expect(apis.pets.out(id)?.id).toBe(pet!.id);
      await apis.pets.rename(id, pet!.id, 'Mochi');
      expect((await apis.pets.get(id, pet!.id)).name).toBe('Mochi');
      expect(await inv.count(id, PET_IDS.nameTag)).toBe(0);
      await apis.pets.upgrade(id, pet!.id, 3);
      expect(await inv.count(id, PET_IDS.stone)).toBe(0);
      expect((await apis.pets.get(id, pet!.id)).slotsUsed).toBe(1);
    },
  );
});

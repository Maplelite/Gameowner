import { afterEach, describe, expect, it } from 'vitest';
import { statDefs } from '@mmorpg/module-characters';
import { itemDefs } from '@mmorpg/module-items';
import type { TestServer } from '../../../tests/support/server.js';
import { oddsOf, scrolls, slotTables, slotsOf, supports } from '../src/index.js';
import * as editor from '../../../packages/editor/src/enhancement/odds.js';
import { content, PROTECT, RISK, S100, S60, start, SWORD } from './support.js';

let ts: TestServer | undefined;
afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

const scroll = (key: string) =>
  scrolls.schema.parse(content().find(([d, r]) => d === scrolls && r.key === key)![1]);
const support = (key: string) =>
  supports.schema.parse(content().find(([d, r]) => d === supports && r.key === key)![1]);
const table = slotTables.schema.parse(content().find(([d]) => d === slotTables)![1]);

describe('the odds', () => {
  it('lose a step per level, and never leave 0 to 100', () => {
    const s60 = scroll('s60');
    expect([0, 1, 2, 3, 6, 9].map((l) => oddsOf(s60, 1, l).success)).toEqual([
      60, 50, 40, 30, 0, 0,
    ]);
    expect(oddsOf(s60, 1, 0).fail).toBe(40);
    expect(oddsOf(s60, 1, 0).gain).toBe(5);
  });

  it('count a failure’s cost: the slot, and the chance of ending with no gear', () => {
    const risk = oddsOf(scroll('risk'), 1, 0);
    expect(risk).toMatchObject({ success: 10, fail: 90, destroy: 50, lose: 45, usesSlot: true });
    expect(oddsOf(scroll('risk'), 1, 0, [support('safeguard')])).toMatchObject({
      destroy: 0,
      lose: 0,
    });
    expect(oddsOf(scroll('risk'), 1, 0, [support('protect')]).usesSlot).toBe(false);
    expect(oddsOf(scroll('keep'), 1, 0).usesSlot).toBe(false);
  });

  it('add luck up to 100 and take the gain of the highest tier at or below the gear’s', () => {
    expect(oddsOf(scroll('s60'), 1, 0, [support('luck')]).success).toBe(70);
    expect(oddsOf(scroll('s100'), 1, 0, [support('luck')]).success).toBe(100);
    const tiered = scrolls.schema.parse({
      ...scroll('s100'),
      gains: [
        { tier: 1, gain: 3 },
        { tier: 3, gain: 7 },
      ],
    });
    expect([0, 1, 2, 3, 9].map((t) => oddsOf(tiered, t, 0).gain)).toEqual([0, 3, 3, 7, 7]);
  });

  it('give slots by gear kind and tier, none below the first tier or for an unknown kind', () => {
    expect([0, 1, 5].map((t) => slotsOf([table], 'weapon', t))).toEqual([0, 3, 3]);
    expect(slotsOf([table], 'ring', 1)).toBe(0);
  });

  it('are the same numbers in the editor’s preview as the server rolls', () => {
    for (const key of ['s100', 's60', 'risk', 'keep']) {
      for (const tier of [0, 1, 2]) {
        for (const level of [0, 1, 2, 5]) {
          for (const helpers of [[], ['luck'], ['safeguard', 'protect'], ['luck', 'safeguard']]) {
            const list = helpers.map(support);
            expect(editor.oddsOf(scroll(key), tier, level, list)).toEqual(
              oddsOf(scroll(key), tier, level, list),
            );
          }
        }
      }
    }
    expect(editor.slotsOf([table], 'weapon', 1)).toBe(slotsOf([table], 'weapon', 1));
  });
});

describe('publish checks', () => {
  it('publishes the test game with only the warnings it should have', async () => {
    ts = await start();
    const result = await ts.server.content.publish({ author: 'test' });
    const text = result.issues.map((i) => `${i.severity}: ${i.message}`);
    // The ring has no slots; the hat has some, and no scroll fits a hat.
    expect(text.filter((t) => t.startsWith('error'))).toEqual([]);
    expect(text).toContain(`warning: no scroll fits hat, so its scroll slots cannot be used`);
  });

  it('refuses a stat that is not scrollable, a worn scroll and a missing item', async () => {
    const rows = content();
    const at = rows.findIndex(([d, r]) => d === statDefs && r.key === 'attack');
    rows[at] = [statDefs, { key: 'attack', kind: 'base', scrollable: false }];
    rows.push([
      scrolls,
      { key: 'worn', item: SWORD, stat: 'attack', fits: ['weapon'], gains: [{ tier: 1, gain: 1 }] },
    ]);
    rows.push([
      scrolls,
      { key: 'ghost', item: 999, stat: 'attack', fits: ['weapon'], gains: [{ tier: 1, gain: 1 }] },
    ]);
    await boot(rows);
    const result = await ts!.server.content.publish({ author: 'test' });
    const errors = result.issues.filter((i) => i.severity === 'error').map((i) => i.message);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('stat attack is not scrollable'),
        expect.stringContaining('a scroll is not wearable'),
        'item 999 does not exist',
      ]),
    );
  });

  it('refuses two scrolls on one item, a gear kind in two slot tables and a support on a scroll item', async () => {
    const rows = content();
    rows.push([
      scrolls,
      { key: 'twin', item: S100, stat: 'attack', fits: ['weapon'], gains: [{ tier: 1, gain: 1 }] },
    ]);
    rows.push([
      slotTables,
      { key: 'more', equip_types: ['weapon'], by_tier: [{ tier: 0, slots: 1 }] },
    ]);
    rows.push([supports, { key: 'dup', item: S60, kind: 'protect' }]);
    rows.push([supports, { key: 'luckless', item: PROTECT + 40, kind: 'luck' }]);
    await boot(rows);
    const result = await ts!.server.content.publish({ author: 'test' });
    const errors = result.issues.filter((i) => i.severity === 'error').map((i) => i.message);
    expect(errors).toEqual(
      expect.arrayContaining([
        `item ${S100} is also scroll s100`,
        'gear kind weapon is also in slot table gear',
        `item ${S60} is also a scroll`,
        'a luck item needs an amount above 0',
      ]),
    );
  });

  it('warns about a scroll that fits no gear with slots and about a risk scroll that never fails', async () => {
    const rows = content();
    rows.push([
      scrolls,
      {
        key: 'rings',
        item: RISK + 100,
        stat: 'attack',
        fits: ['ring'],
        success: 100,
        destroy: 20,
        gains: [{ tier: 1, gain: 1 }],
      },
    ]);
    rows.push([itemDefs, { id: RISK + 100, kind: 'consumable', max_stack: 10 }]);
    await boot(rows);
    const result = await ts!.server.content.publish({ author: 'test' });
    const warnings = result.issues.filter((i) => i.severity === 'warning').map((i) => i.message);
    expect(warnings).toEqual(
      expect.arrayContaining([
        'no gear with scroll slots is a kind this scroll fits',
        'this scroll never fails, so destroy and on_fail do nothing',
      ]),
    );
  });
});

/** Saves rows as drafts (the server is started with no content published). */
async function boot(rows: ReturnType<typeof content>) {
  const { resetDatabase } = await import('../../../tests/support/db.js');
  const { testServer } = await import('../../../tests/support/server.js');
  const { MODULES } = await import('./support.js');
  await resetDatabase();
  ts = testServer(MODULES);
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, def.schema.parse(row), { author: 'test' });
  }
}

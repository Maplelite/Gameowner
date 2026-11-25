import { describe, expect, it } from 'vitest';
import { z } from '@mmorpg/sdk';
import { CoreLogger } from '../src/logger.js';
import { Ownership } from '../src/owner.js';
import { CorePermissions } from '../src/platform/permissions.js';
import { CoreCommands } from '../src/registries/commands.js';
import { CoreConditions } from '../src/registries/conditions.js';
import { CoreEffects } from '../src/registries/effects.js';
import { CoreTriggers } from '../src/registries/triggers.js';

const silent = new CoreLogger('test', 'silent');

describe('condition registry', () => {
  const ownership = new Ownership();
  const conditions = new CoreConditions(ownership);
  const levels = new Map([
    [1, 30],
    [2, 5],
  ]);
  conditions.register('characters', {
    name: 'level',
    params: z.object({ min: z.number().int() }),
    check: (e, p) => (levels.get(e ?? 0) ?? 0) >= p.min,
  });
  conditions.register('calendar', {
    name: 'season',
    params: z.object({ is: z.string() }),
    check: (_e, p) => p.is === 'winter',
  });

  it('evaluates all, any and not trees', () => {
    const tree = {
      all: [
        { condition: 'level', params: { min: 10 } },
        { not: { condition: 'season', params: { is: 'summer' } } },
      ],
    };
    expect(conditions.evaluate(tree, 1, {})).toBe(true);
    expect(conditions.evaluate(tree, 2, {})).toBe(false);
    expect(
      conditions.evaluate(
        {
          any: [
            { condition: 'level', params: { min: 10 } },
            { condition: 'season', params: { is: 'winter' } },
          ],
        },
        2,
        {},
      ),
    ).toBe(true);
  });

  it('reports unknown conditions and bad parameters; unknown evaluates to false', () => {
    expect(conditions.validate({ condition: 'quest.done' })[0]?.message).toMatch(
      /unknown condition 'quest.done'/,
    );
    expect(conditions.validate({ condition: 'level', params: { min: 'x' } })[0]?.message).toMatch(
      /invalid parameters/,
    );
    expect(conditions.evaluate({ condition: 'quest.done' }, 1, {})).toBe(false);
  });

  it('removes conditions of a module that stops', () => {
    ownership.release('calendar');
    expect(conditions.list().map((c) => c.name)).toEqual(['level']);
  });
});

describe('effect registry', () => {
  it('runs effects in order and skips missing handlers', async () => {
    const effects = new CoreEffects(new Ownership(), silent);
    const log: string[] = [];
    effects.registerEffect('combat', {
      type: 'damage',
      params: z.object({ amount: z.number() }),
      apply: (ctx, p) => void log.push(`damage ${p.amount} to ${ctx.target}`),
    });
    const entries = [
      { type: 'damage', params: { amount: 5 } },
      { type: 'apply-status', params: { id: 'stun' } },
    ];
    expect(effects.validate(entries, 'effect')).toHaveLength(1);
    const result = await effects.run(entries, { source: 1, target: 2 });
    expect(result).toEqual({ applied: ['damage'], skipped: ['apply-status'] });
    expect(log).toEqual(['damage 5 to 2']);
  });

  it('checks, commits and refunds costs, returning bonuses', () => {
    const effects = new CoreEffects(new Ownership(), silent);
    let arrows = 2;
    effects.registerCost('inventory', {
      type: 'ammo',
      params: z.object({ count: z.number().int() }),
      check: (_c, p) => (arrows >= p.count ? { ok: true } : { ok: false, reason: 'out of ammo' }),
      commit: (_c, p) => {
        arrows -= p.count;
        return [{ stat: 'weapon_attack', stage: 'flat', value: 4 }];
      },
      refund: (_c, p) => void (arrows += p.count),
    });
    const ctx = { source: 1, target: null };
    expect(effects.checkCosts([{ type: 'ammo', params: { count: 3 } }], ctx)).toEqual({
      ok: false,
      type: 'ammo',
      reason: 'out of ammo',
    });
    expect(effects.commitCosts([{ type: 'ammo', params: { count: 2 } }], ctx)).toEqual([
      { stat: 'weapon_attack', stage: 'flat', value: 4 },
    ]);
    expect(arrows).toBe(0);
    effects.refundCosts([{ type: 'ammo', params: { count: 2 } }], ctx);
    expect(arrows).toBe(2);
  });
});

describe('command registry', () => {
  const audited: string[] = [];
  const commands = new CoreCommands(
    new Ownership(),
    new CorePermissions({ gm: ['gm.*'], helper: ['gm.kick'] }),
    async (_c, name) => {
      audited.push(name);
    },
  );
  commands.register('admin', {
    name: 'warp',
    description: 'Warp a player',
    permission: 'gm.warp',
    params: z.object({ x: z.number() }),
    run: (p) => `warped to ${p.x}`,
  });

  it('checks permissions, validates parameters and audits GM use', async () => {
    expect(
      await commands.execute('warp', { x: 1 }, { kind: 'gm', id: 'gm1', roles: ['helper'] }),
    ).toEqual({
      ok: false,
      error: "permission 'gm.warp' required",
    });
    expect(await commands.execute('warp', { x: 'a' }, { kind: 'gm', roles: ['gm'] })).toMatchObject(
      { ok: false },
    );
    expect(
      await commands.execute('warp', { x: 3 }, { kind: 'gm', id: 'gm1', roles: ['gm'] }),
    ).toEqual({ ok: true, output: 'warped to 3' });
    expect(await commands.execute('warp', { x: 3 }, { kind: 'console', roles: [] })).toMatchObject({
      ok: true,
    });
    expect(audited).toEqual(['warp']);
    expect(await commands.execute('nope', {}, { kind: 'console', roles: [] })).toEqual({
      ok: false,
      error: "unknown command 'nope'",
    });
  });
});

describe('scripted commands (D10)', () => {
  const commands = new CoreCommands(new Ownership(), new CorePermissions({}), async () => {});
  const seen: unknown[] = [];
  commands.register('shops', {
    name: 'shops.open',
    description: 'Open a shop for the player running the event',
    contexts: ['script', 'gm'],
    permission: 'gm.shops',
    params: z.object({ shopId: z.number().int() }),
    run: (p, caller) => {
      seen.push({ shop: p.shopId, character: caller.script?.characterId ?? null });
      return 'opened';
    },
  });
  commands.register('admin', {
    name: 'ban',
    description: 'Ban an account',
    params: z.object({ account: z.number() }),
    run: () => 'banned',
  });
  const script = {
    kind: 'script' as const,
    roles: [],
    script: { runId: 'r1', source: 'map 3 event 7', characterId: 42, entity: 9, spaceId: 's1' },
  };

  it('runs script commands with the player from the script context, skipping GM permissions', async () => {
    expect(await commands.execute('shops.open', { shopId: 12 }, script)).toEqual({
      ok: true,
      output: 'opened',
    });
    expect(seen).toEqual([{ shop: 12, character: 42 }]);
  });

  it('refuses commands not marked for scripts, and scripts without a context', async () => {
    expect(await commands.execute('ban', { account: 1 }, script)).toEqual({
      ok: false,
      error: "command 'ban' cannot be run from script",
    });
    expect(
      await commands.execute('shops.open', { shopId: 1 }, { kind: 'script', roles: [] }),
    ).toMatchObject({
      ok: false,
      error: 'script callers need a script context',
    });
  });

  it('keeps console out of script-only commands unless listed, and lets the system run anything', async () => {
    expect(
      await commands.execute('shops.open', { shopId: 1 }, { kind: 'console', roles: [] }),
    ).toMatchObject({
      ok: false,
    });
    expect(
      await commands.execute('shops.open', { shopId: 1 }, { kind: 'system', roles: [] }),
    ).toMatchObject({
      ok: true,
    });
    expect(await commands.execute('shops.open', { shopId: 1 }, { kind: 'gm', roles: [] })).toEqual({
      ok: false,
      error: "permission 'gm.shops' required",
    });
  });

  it('lists the event command picker and exposes parameter schemas for forms', () => {
    expect(commands.list('script').map((c) => c.name)).toEqual(['shops.open']);
    expect(commands.list().map((c) => [c.name, c.contexts])).toEqual([
      ['ban', ['console', 'gm']],
      ['shops.open', ['script', 'gm']],
    ]);
    expect(
      commands.forOwner('editor').params('shops.open')?.safeParse({ shopId: 'x' }).success,
    ).toBe(false);
  });
});

describe('schedule triggers', () => {
  it('fires registered handlers by name and isolates failures', async () => {
    const triggers = new CoreTriggers(new Ownership(), silent);
    const seen: unknown[] = [];
    triggers.on('pvp', 'battlefield.start', (p) => void seen.push(p));
    triggers.on('sieges', 'battlefield.start', () => {
      throw new Error('boom');
    });
    expect(await triggers.fire('battlefield.start', { map: 1 })).toBe(2);
    expect(seen).toEqual([{ map: 1 }]);
    expect(await triggers.fire('field-boss.window')).toBe(0);
  });
});

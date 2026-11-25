import { afterEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import { InventoryClient } from '@mmorpg/module-inventory/client';
import { EnhancementClient, OUTCOMES } from '../src/client.js';
import type { TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';
import {
  FAIL,
  give,
  held,
  newCharacter,
  PROTECT,
  RESET,
  RESTORE,
  RISK,
  reach,
  rolls,
  S100,
  start,
  STARTER,
  SWORD,
  WIN,
} from './support.js';

let ts: TestServer;
const clients: GameClient[] = [];
afterEach(async () => {
  reach.enh.rollWith(Math.random);
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

/** A player in the world through a real client, with the bag and the scroll window's clients. */
async function join(email: string, name: string) {
  const made = await newCharacter(ts, email, name, undefined, { body: 'male' });
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: made.cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  let entered = false;
  client.on(enteredWorld, () => (entered = true));
  client.register(enterWorld);
  const bag = new InventoryClient(client);
  const scrolls = new EnhancementClient(client);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: made.id });
  client.flush();
  await ticksUntil(() => entered, 'entered');
  return { client, bag, scrolls, id: made.id };
}

const ticksUntil = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    5000,
    what,
  );

describe('the scroll window talks to the server (B6.5)', () => {
  it('opens when a scroll smith says so and closes when the player walks away', async () => {
    ts = await start();
    const p = await join('ana@example.com', 'Ana');
    expect(p.scrolls.current.open).toBe(false);
    await ts.server.executeCommand('enhancement.open', { character: p.id });
    await ticksUntil(() => p.scrolls.current.open, 'open');
    reach.enh.window(p.id, false);
    await ticksUntil(() => !p.scrolls.current.open, 'closed');
  });

  it('shows the slots of gear never scrolled, previews the odds, and tells the result', async () => {
    ts = await start();
    const p = await joinWithGear();
    // The bag says the sword has 3 slots before any scroll touched it (its tooltip).
    await ticksUntil(() => p.bag.current.items.length >= 3, 'the bag');
    const sword = p.bag.current.items.find((i) => i.item === SWORD)!;
    expect(sword.upgradeSlots).toBe(3);
    // Starter gear has none.
    expect(p.bag.current.items.find((i) => i.item === STARTER)!.upgradeSlots).toBe(-1);

    // The window learns which items are scrolls and helpers, and nothing about their odds.
    await ticksUntil(() => p.scrolls.current.roles.size > 0, 'the roles');
    expect(p.scrolls.current.roles.get(S100)).toBe('scroll');
    expect(p.scrolls.current.roles.get(PROTECT)).toBe('helper');
    expect(p.scrolls.current.roles.get(RESTORE)).toBe('restore');
    expect(p.scrolls.current.roles.get(RESET)).toBe('reset');
    expect(p.scrolls.current.roles.has(SWORD)).toBe(false);

    const main = p.bag.current.items.find((i) => i.item === S100)!;
    const ask = {
      main: { where: 0, tab: main.tab, slot: main.slot },
      target: { where: 0, tab: sword.tab, slot: sword.slot },
      supports: [],
    };
    p.scrolls.preview(ask);
    await ticksUntil(() => p.scrolls.current.odds !== null, 'the odds');
    expect(p.scrolls.current.odds).toMatchObject({
      ok: true,
      stat: 'attack',
      gain: 3,
      success: 100,
      fail: 0,
      destroy: 0,
      level: 0,
      slots: 3,
      original: 3,
    });

    reach.enh.rollWith(rolls(WIN));
    expect(p.scrolls.apply(ask)).toBe(true);
    // A second press before the answer is held back.
    expect(p.scrolls.apply(ask)).toBe(false);
    await ticksUntil(() => p.scrolls.current.result !== null, 'the result');
    expect(p.scrolls.current.result).toMatchObject({
      kind: 'success',
      stat: 'attack',
      gain: 3,
      levelAfter: 1,
      slotsAfter: 2,
    });
    // The tooltip data follows: level and bonus, and the slots in the bag.
    await ticksUntil(() => p.scrolls.current.gear.get(sword.id)?.level === 1, 'the gear');
    expect(p.scrolls.current.gear.get(sword.id)!.bonuses).toEqual([{ stat: 'attack', value: 3 }]);
    await ticksUntil(
      () => p.bag.current.items.find((i) => i.item === SWORD)?.upgradeSlots === 2,
      'the slots',
    );
    expect(await held(p.id, S100)).toBe(0);
  });

  it('answers a preview that cannot be done with the reason, and an attempt with a refusal', async () => {
    ts = await start();
    const p = await joinWithGear();
    await ticksUntil(() => p.bag.current.items.length >= 3, 'the bag');
    const starter = p.bag.current.items.find((i) => i.item === STARTER)!;
    const main = p.bag.current.items.find((i) => i.item === S100)!;
    const ask = {
      main: { where: 0, tab: main.tab, slot: main.slot },
      target: { where: 0, tab: starter.tab, slot: starter.slot },
      supports: [],
    };
    p.scrolls.preview(ask);
    await ticksUntil(() => p.scrolls.current.odds !== null, 'the odds');
    expect(p.scrolls.current.odds).toMatchObject({
      ok: false,
      messageKey: 'enhancement.error.no_slots',
      success: 0,
    });
    expect(p.scrolls.apply(ask)).toBe(true);
    await ticksUntil(() => p.scrolls.current.refused !== null, 'the refusal');
    expect(p.scrolls.current.refused!.messageKey).toBe('enhancement.error.no_slots');
    expect(await held(p.id, S100)).toBe(1);
    expect(await ts.server.db.query('SELECT 1 FROM enhancement_log')).toHaveLength(0);
    // The window may try again once the refusal is in.
    await ticksUntil(() => !p.scrolls.current.busy, 'free again');
  });

  it('tells a risk scroll’s odds and what failing costs, and a destroyed item', async () => {
    ts = await start();
    const p = await joinWithGear();
    await give(p.id, RISK);
    await ticksUntil(() => p.bag.current.items.some((i) => i.item === RISK), 'the risk scroll');
    const sword = p.bag.current.items.find((i) => i.item === SWORD)!;
    const risk = p.bag.current.items.find((i) => i.item === RISK)!;
    const ask = {
      main: { where: 0, tab: risk.tab, slot: risk.slot },
      target: { where: 0, tab: sword.tab, slot: sword.slot },
      supports: [],
    };
    p.scrolls.preview(ask);
    await ticksUntil(() => p.scrolls.current.odds !== null, 'the odds');
    expect(p.scrolls.current.odds).toMatchObject({
      ok: true,
      success: 10,
      fail: 90,
      destroy: 50,
      lose: 45,
      usesSlot: true,
    });
    reach.enh.rollWith(rolls(FAIL, WIN));
    p.scrolls.apply(ask);
    await ticksUntil(() => p.scrolls.current.result !== null, 'the result');
    expect(OUTCOMES[p.scrolls.current.result!.outcome]).toBe('destroyed');
    await ticksUntil(() => !p.bag.current.items.some((i) => i.item === SWORD), 'the sword gone');
  });
});

describe('the server takes scroll requests only from an open window', () => {
  /** A player with a sword and a scroll whose window has not been opened. */
  async function closedWithGear() {
    const p = await join('ana@example.com', 'Ana');
    await give(p.id, SWORD);
    await give(p.id, S100);
    await ticksUntil(() => p.bag.current.items.length >= 2, 'the bag');
    const sword = p.bag.current.items.find((i) => i.item === SWORD)!;
    const main = p.bag.current.items.find((i) => i.item === S100)!;
    const ask = {
      main: { where: 0, tab: main.tab, slot: main.slot },
      target: { where: 0, tab: sword.tab, slot: sword.slot },
      supports: [],
    };
    return { p, ask };
  }

  it('refuses a preview and an attempt with no window open, and spends nothing', async () => {
    ts = await start();
    const { p, ask } = await closedWithGear();
    p.scrolls.preview(ask);
    await ticksUntil(() => p.scrolls.current.odds !== null, 'the odds');
    expect(p.scrolls.current.odds).toMatchObject({
      ok: false,
      messageKey: 'enhancement.error.closed',
    });
    reach.enh.rollWith(rolls(WIN));
    expect(p.scrolls.apply(ask)).toBe(true);
    await ticksUntil(() => p.scrolls.current.refused !== null, 'the refusal');
    expect(p.scrolls.current.refused!.messageKey).toBe('enhancement.error.closed');
    expect(await held(p.id, S100)).toBe(1);
    expect(await ts.server.db.query('SELECT 1 FROM enhancement_log')).toHaveLength(0);
  });

  it('works while the smith’s window is open and not after the player walks away', async () => {
    ts = await start();
    const { p, ask } = await closedWithGear();
    await ts.server.executeCommand('enhancement.open', { character: p.id });
    await ticksUntil(() => p.scrolls.current.open, 'open');
    reach.enh.rollWith(rolls(WIN));
    p.scrolls.apply(ask);
    await ticksUntil(() => p.scrolls.current.result !== null, 'the result');
    expect(await held(p.id, S100)).toBe(0);
    // Walking away (npcs calls the role’s `closed`) shuts the window on the server too.
    reach.enh.window(p.id, false);
    await ticksUntil(() => !p.scrolls.current.open, 'closed');
    await give(p.id, S100);
    await ticksUntil(() => p.bag.current.items.some((i) => i.item === S100), 'a new scroll');
    const again = p.bag.current.items.find((i) => i.item === S100)!;
    p.scrolls.apply({ ...ask, main: { where: 0, tab: again.tab, slot: again.slot } });
    await ticksUntil(
      () => p.scrolls.current.refused?.messageKey === 'enhancement.error.closed',
      'refused once away',
    );
    expect(await held(p.id, S100)).toBe(1);
  });

  it('lets players scroll anywhere when the menuButton setting is on, and tells the client', async () => {
    ts = await start();
    const { p, ask } = await closedWithGear();
    await ticksUntil(() => p.scrolls.current.roles.size > 0, 'the roles');
    // Off by default: the client is told, and nothing opens by itself.
    expect(p.scrolls.current.menuButton).toBe(false);
    await ts.server.settings.set('enhancement', { menuButton: true });
    await ticksUntil(() => p.scrolls.current.menuButton, 'the setting reaches the client');
    reach.enh.rollWith(rolls(WIN));
    p.scrolls.apply(ask);
    await ticksUntil(() => p.scrolls.current.result !== null, 'the result');
    expect(p.scrolls.current.result!.kind).toBe('success');
    await ts.server.settings.set('enhancement', { menuButton: false });
    await ticksUntil(() => !p.scrolls.current.menuButton, 'the setting goes off');
  });

  it('clears the old odds when an answer comes, so the window asks again', async () => {
    ts = await start();
    const p = await joinWithGear();
    // A second scroll in the same stack, so the same pick can be used twice.
    await give(p.id, S100);
    await ticksUntil(
      () => (p.bag.current.items.find((i) => i.item === S100)?.quantity ?? 0) === 2,
      'the bag',
    );
    const sword = p.bag.current.items.find((i) => i.item === SWORD)!;
    const main = p.bag.current.items.find((i) => i.item === S100)!;
    const ask = {
      main: { where: 0, tab: main.tab, slot: main.slot },
      target: { where: 0, tab: sword.tab, slot: sword.slot },
      supports: [],
    };
    p.scrolls.preview(ask);
    await ticksUntil(() => p.scrolls.current.odds?.ok === true, 'the odds');
    reach.enh.rollWith(rolls(WIN));
    p.scrolls.apply(ask);
    await ticksUntil(() => p.scrolls.current.result !== null, 'the result');
    // The level and slots in those odds are out of date now.
    expect(p.scrolls.current.odds).toBeNull();
    p.scrolls.preview(ask);
    await ticksUntil(() => p.scrolls.current.odds?.ok === true, 'fresh odds');
    expect(p.scrolls.current.odds).toMatchObject({ level: 1, slots: 2 });
  });

  it('answers an unexpected error with a refusal, so Use is not left off', async () => {
    ts = await start();
    const p = await joinWithGear();
    await ticksUntil(() => p.bag.current.items.length >= 3, 'the bag');
    const sword = p.bag.current.items.find((i) => i.item === SWORD)!;
    const main = p.bag.current.items.find((i) => i.item === S100)!;
    reach.enh.failAt(() => {
      throw new Error('the database went away');
    });
    try {
      p.scrolls.apply({
        main: { where: 0, tab: main.tab, slot: main.slot },
        target: { where: 0, tab: sword.tab, slot: sword.slot },
        supports: [],
      });
      await ticksUntil(() => p.scrolls.current.refused !== null, 'the refusal');
    } finally {
      reach.enh.failAt(undefined);
    }
    expect(p.scrolls.current.refused!.messageKey).toBe('enhancement.error.failed');
    expect(p.scrolls.current.busy).toBe(false);
    expect(await held(p.id, S100)).toBe(1);
  });
});

async function joinWithGear() {
  const p = await join('ana@example.com', 'Ana');
  await give(p.id, SWORD);
  await give(p.id, STARTER);
  await give(p.id, S100);
  await reach.chars.stats.load(p.id);
  // A scroll smith's window is open: the server takes attempts only then.
  await ts.server.executeCommand('enhancement.open', { character: p.id });
  await ticksUntil(() => p.scrolls.current.open, 'the window');
  return p;
}

import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import {
  bagMessage,
  refusedMessage,
  usedMessage,
  useSlot,
  type InventoryApi,
  type StackView,
} from '@mmorpg/module-inventory';
import { enteredWorld, enterWorld } from '../../modules/sessions/src/index.js';
import { masterRolledMessage, type SkillsApi } from '@mmorpg/module-skills';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp } from '../support/accounts.js';
import { until } from '../support/wait.js';

/**
 * B6.3's done-when: a percent potion, a buff scroll, a skill book and a mastery book (B5.4d:
 * the master level it raises to, its chance and the skill level it needs) are made with the
 * editor's own routes, as the generated forms save them, published, and used from the bag
 * by a player in the world. No code makes the content.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let combat: CombatApi;
let chars: CharactersApi;
let skills: SkillsApi;
let inv: InventoryApi;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      characters: '^0.1.0',
      skills: '^0.1.0',
      inventory: '^0.1.0',
    },
  },
  start(c) {
    combat = c.modules.api<CombatApi>('combat')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    skills = c.modules.api<SkillsApi>('skills')!;
    inv = c.modules.api<InventoryApi>('inventory')!;
  },
});

const POTION = 501;
const MIGHT = 502;
const TOME = 503;
const MASTERY = 504;
const SKILL = 77;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe]);
  await ts.server.start();
  await ts.server.seed();
}, 60_000);

afterAll(async () => {
  await ts?.server.stop();
});

/** A designer and publisher calling the editor's routes, as the editor's forms do. */
async function editor() {
  const cookie = await signUp(ts, 'dee@example.com');
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role });
  }
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBe(200);
    return JSON.parse(text) as Record<string, unknown>;
  };
}

/** The first of each creation choice the seeded game offers (paperdoll's sample). */
async function firstChoices(): Promise<Record<string, string>> {
  const res = await fetch(ts.server.url('/api/characters/creation'));
  const { options } = (await res.json()) as { options: { category: string; key: string }[] };
  const out: Record<string, string> = {};
  for (const o of options) out[o.category] ??= o.key;
  return out;
}

describe('items made in the editor and used from the bag (B6.3)', () => {
  it('a percent potion, a buff scroll, a skill book and a mastery book', async () => {
    const call = await editor();
    const save = (type: string, key: string | number, row: Record<string, unknown>) =>
      call('PUT', `/content/${type}/${encodeURIComponent(String(key))}`, { row, revision: 0 });
    // What a game has before items: stats, HP and MP, a job.
    await save('characters.stat-def', 'max_hp', {
      key: 'max_hp',
      kind: 'base',
      default_value: 200,
    });
    await save('characters.stat-def', 'max_mp', { key: 'max_mp', kind: 'base', default_value: 50 });
    await save('characters.stat-def', 'attack', { key: 'attack', kind: 'base' });
    await save('characters.resource-def', 'hp', { key: 'hp', max_stat: 'max_hp' });
    await save('characters.resource-def', 'mp', { key: 'mp', max_stat: 'max_mp', hud_slot: 1 });
    await save('classes.job', 0, { id: 0, tier: 0 });
    await save('status-effects.status', 'might', {
      key: 'might',
      category: 'buff',
      duration_ms: 60_000,
      modifiers: [{ stat: 'attack', stage: 'flat', value: 12 }],
    });
    // A skill learned from its book, up to master level 1 until a mastery book raises it.
    await save('skills.skill', SKILL, {
      id: SKILL,
      job: 0,
      book: true,
      max_level: 5,
      master_level: 1,
    });
    // The uses: a percent potion, a buff, a skill book and a mastery book.
    await save('items.use', 'red_potion', {
      key: 'red_potion',
      cooldown_group: 'hp',
      effects: [{ type: 'combat.heal', params: { percent: 40 } }],
    });
    await save('items.use', 'might_scroll', {
      key: 'might_scroll',
      effects: [{ type: 'status-effects.apply', params: { status: 'might' } }],
    });
    await save('items.use', 'skill_book', {
      key: 'skill_book',
      effects: [{ type: 'skills.teach', params: { skill: SKILL } }],
    });
    await save('items.use', 'mastery_book', {
      key: 'mastery_book',
      effects: [
        {
          type: 'skills.raise-master-level',
          params: { skill: SKILL, to: 5, success_percent: 100, required_level: 1 },
        },
      ],
    });
    const item = (id: number, use: string, extra: Record<string, unknown> = {}) =>
      save('items.item', id, { id, kind: 'consumable', max_stack: 100, use, ...extra });
    await item(POTION, 'red_potion');
    await item(MIGHT, 'might_scroll');
    await item(TOME, 'skill_book', { max_stack: 1 });
    // Level 5 to read the mastery book.
    await item(MASTERY, 'mastery_book', { max_stack: 1, level: 5 });
    const published = await call('POST', '/publish', { note: 'items' });
    expect(published).toMatchObject({ ok: true });

    // A player in the world with one of each.
    const cookie = await signUp(ts, 'ana@example.com');
    const made = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Ana', appearance: await firstChoices() }),
    });
    const answer = (await made.json()) as { character: { id: number } };
    expect(made.status, JSON.stringify(answer)).toBe(201);
    const id = answer.character.id;
    const { ticket } = (await (
      await fetch(ts.server.url('/api/accounts/ticket'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: '{}',
      })
    ).json()) as { ticket: string };
    const client = new GameClient();
    let entered = false;
    let bag: StackView[] = [];
    const used: number[] = [];
    const refused: string[] = [];
    const rolls: boolean[] = [];
    client.on(enteredWorld, () => (entered = true));
    client.on(bagMessage, (m) => (bag = m.items));
    client.on(usedMessage, (m) => void used.push(m.item));
    client.on(refusedMessage, (m) => void refused.push(m.messageKey));
    client.on(masterRolledMessage, (m) => void rolls.push(m.raised));
    client.register(enterWorld, useSlot);
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    client.send(enterWorld, { characterId: id });
    client.flush();
    const tick = (cond: () => boolean, what: string) =>
      until(
        () => {
          ts.server.runTick();
          return cond();
        },
        5000,
        what,
      );
    await tick(() => entered, 'in the world');
    for (const i of [POTION, MIGHT, TOME, MASTERY]) {
      await ts.server.executeCommand('inventory.give', { character: id, item: i });
    }
    await tick(() => bag.length === 4, 'the items in the bag');
    let n = 0;
    const use = async (itemId: number) => {
      const at = bag.find((i) => i.item === itemId)!;
      const before = used.length + refused.length;
      client.send(useSlot, { request: `r${++n}`, tab: at.tab, slot: at.slot, input: [] });
      client.flush();
      await tick(() => used.length + refused.length > before, `item ${itemId} used`);
    };
    const entity = combat.entityOf(id)! as EntityId;

    // The percent potion: 40% of 200 HP, and it is gone from the bag.
    combat.damage(entity, 150);
    await use(POTION);
    expect(combat.health(entity)!.hp).toBe(130);
    await tick(() => !bag.some((i) => i.item === POTION), 'the potion used up');

    // The buff scroll: its status's attack.
    const attack = chars.stats.value(id, 'attack');
    await use(MIGHT);
    expect(chars.stats.value(id, 'attack')).toBe(attack + 12);

    // The mastery book needs level 5: kept, with the reason.
    await use(MASTERY);
    expect(refused).toEqual(['inventory.error.requirements']);
    // The skill book teaches level 1.
    await use(TOME);
    expect((await skills.learned(id)).get(SKILL)).toBe(1);
    // At level 5 the mastery book raises the skill's cap to 5, sure as its row says.
    await chars.progress.setLevel(id, 5);
    await use(MASTERY);
    await tick(() => rolls.length === 1, 'the roll');
    expect(rolls).toEqual([true]);
    expect(await skills.masterLevel(id, SKILL)).toBe(5);
    expect(used).toEqual([POTION, MIGHT, TOME, MASTERY]);
    expect(await inv.contents(id)).toEqual([]);
    client.close();
  });
});

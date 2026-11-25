import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents } from '@mmorpg/sdk';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import { storageMessage } from '@mmorpg/module-inventory';
import {
  dialogueMessage,
  npcInfo,
  roleMessage,
  talkMessage,
  type DialogueView,
} from '@mmorpg/module-npcs/client';
import type { NpcsApi } from '@mmorpg/module-npcs';
import { enteredWorld, enterWorld } from '../../modules/sessions/src/index.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp } from '../support/accounts.js';
import { until } from '../support/wait.js';

/**
 * B6.6's done-when on the server, with the game's own modules: a storage keeper made with
 * the editor's routes (an `npcs.npc` with the `storage` role and an `npcs.placement`, as
 * the generated forms save them), published, stands on the start map; a player speaks to
 * it, gets its greeting with a Storage button, chooses it, and inventory opens storage.
 * No event and no code makes it: inventory registers the role and listens to
 * `npc.interacted` (Review D7).
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let npcs: NpcsApi;
let world: WorldApi;
let movement: MovementApi;
const interacted: { role?: string; npcId: number }[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { npcs: '^0.1.0', 'core-world': '^0.1.0', movement: '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.npcInteracted, (e) => void interacted.push(e));
  },
  start(c) {
    npcs = c.modules.api<NpcsApi>('npcs')!;
    world = c.modules.api<WorldApi>('core-world')!;
    movement = c.modules.api<MovementApi>('movement')!;
  },
});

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

describe('a storage keeper made in the editor (B6.6)', () => {
  it('stands by the start, greets the player with a Storage button, and opens storage, used by the keeper only', async () => {
    const call = await editor();
    const save = (type: string, key: string | number, row: Record<string, unknown>) =>
      call('PUT', `/content/${type}/${encodeURIComponent(String(key))}`, { row, revision: 0 });
    // Where new characters start (the seeded kit).
    const kit = (await call('GET', '/content/characters.starting-kit/default')) as {
      row: { map_id: number; x: number; y: number };
    };
    const { map_id: map, x, y } = kit.row;
    await save('npcs.npc', 1, {
      id: 1,
      name: 'npc.keeper.name',
      sprite: 'sheet:slime',
      greeting: 'npc.keeper.greeting',
      roles: [{ role: 'storage', params: {} }],
      marker: 'talk',
    });
    // A placement is part of its map: the form takes the map's lock first, as for spawners.
    await call('POST', '/leases', { resource: `map:${map}` });
    await save('npcs.placement', 1, { id: 1, npc: 1, map, x: x + 40, y, facing: 'left' });
    const published = await call('POST', '/publish', { note: 'a storage keeper' });
    expect(published).toMatchObject({ ok: true });

    // A player in the world beside it.
    const cookie = await signUp(ts, 'ana@example.com');
    const made = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Ana', appearance: await firstChoices() }),
    });
    const answer = (await made.json()) as { character: { id: number } };
    expect(made.status, JSON.stringify(answer)).toBe(201);
    const { ticket } = (await (
      await fetch(ts.server.url('/api/accounts/ticket'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: '{}',
      })
    ).json()) as { ticket: string };
    const client = new GameClient();
    let entered = false;
    let me = 0;
    const seen: number[] = [];
    const dialogues: DialogueView[] = [];
    const storage: boolean[] = [];
    client.on(enteredWorld, (m) => {
      entered = true;
      me = m.entity;
    });
    client.on(npcInfo, (m) => void seen.push(m.entity));
    client.on(dialogueMessage, (m) => void dialogues.push(m));
    client.on(storageMessage, (m) => void storage.push(m.open));
    client.register(enterWorld, talkMessage, roleMessage);
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    client.send(enterWorld, { characterId: answer.character.id });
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
    await tick(() => entered && seen.length > 0, 'the keeper seen');
    const keeper = seen[0]!;
    expect(npcs.npcOf(keeper)?.def.id).toBe(1);
    expect(world.position(keeper)).toMatchObject({ x: x + 40, y });

    // Speak: the greeting and one button, Storage (inventory's label).
    client.send(talkMessage, { entity: keeper });
    client.flush();
    await tick(() => dialogues.length === 1, 'the greeting');
    expect(dialogues[0]).toMatchObject({
      text: 'npc.keeper.greeting',
      buttons: [{ role: 'storage', label: 'inventory.role.storage' }],
    });
    expect(storage).toEqual([]);
    // Choose it: storage opens.
    client.send(roleMessage, { entity: keeper, role: 'storage' });
    client.flush();
    await tick(() => storage.includes(true), 'storage open');
    // The talk, then the role choice.
    expect(interacted.map((e) => [e.npcId, e.role ?? null])).toEqual([
      [1, null],
      [1, 'storage'],
    ]);
    // Storage is used at the keeper: walking off across the map closes it.
    movement.teleport(me, x - 300, y);
    await tick(() => storage.at(-1) === false, 'storage closed');
    client.close();
  });
});

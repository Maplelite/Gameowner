import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid, type ContentRow, type ModuleContext } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { creationOptions, startingKits } from '@mmorpg/module-characters';
import world, { chunkRows, mapChunks, maps } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import paperdoll, {
  creationLook,
  encodeLook,
  type LookData,
  type PaperdollApi,
} from '../src/index.js';
import { LookClient } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

type Option = ContentRow<typeof creationOptions>;
const option = (o: Partial<Option> & { key: string; category: string }): Option =>
  creationOptions.schema.parse(o);

/** LPC body types, a skin tone that recolours body and head, hair (or none) and a shirt. */
const OPTIONS: Option[] = [
  option({
    key: 'male',
    category: 'body',
    part: 'lpc.{body}.body',
    layers: ['body'],
    sort_order: 0,
  }),
  option({
    key: 'female',
    category: 'body',
    part: 'lpc.{body}.body',
    layers: ['body'],
    sort_order: 1,
  }),
  option({ key: 'head', category: 'head', part: 'lpc.{body}.heads_human_{body}' }),
  option({ key: 'tan', category: 'skin', palette: 'body.amber', layers: ['body', 'head'] }),
  option({ key: 'dark', category: 'skin', palette: 'body.brown', layers: ['body', 'head'] }),
  option({ key: 'bangs', category: 'hair', part: 'lpc.{body}.hair_bob', layers: ['hair_front'] }),
  option({ key: 'bald', category: 'hair' }),
  option({
    key: 'shirt-red',
    category: 'torso',
    part: 'lpc.{body}.torso_clothes_longsleeve',
    palette: 'cloth.red',
  }),
  option({
    key: 'shirt-blue',
    category: 'torso',
    part: 'lpc.{body}.torso_clothes_longsleeve',
    palette: 'cloth.blue',
  }),
];

describe('the creation look', () => {
  it('puts parts on their layers, then recolours with palette-only options', () => {
    expect(
      creationLook(OPTIONS, {
        body: 'female',
        head: 'head',
        skin: 'dark',
        hair: 'bangs',
        torso: 'shirt-blue',
      }),
    ).toEqual({
      body: { part: 'lpc.female.body', palette: 'body.brown' },
      head: { part: 'lpc.female.heads_human_female', palette: 'body.brown' },
      hair_front: { part: 'lpc.female.hair_bob' },
      torso: { part: 'lpc.female.torso_clothes_longsleeve', palette: 'cloth.blue' },
    });
    // {body} in a part id is the chosen body type.
    const hair = option({
      key: 'long',
      category: 'hair',
      part: 'lpc.{body}.hair_long',
      layers: ['hair_front'],
    });
    expect(creationLook([...OPTIONS, hair], { body: 'female', hair: 'long' })).toEqual({
      body: { part: 'lpc.female.body' },
      hair_front: { part: 'lpc.female.hair_long' },
    });
    // A category naming no layer, and choices the options do not have, add nothing.
    const odd = [...OPTIONS, option({ key: 'tall', category: 'height', part: 'stilts' })];
    expect(creationLook(odd, { height: 'tall', torso: 'gone' })).toEqual({});
  });
});

let ts: TestServer;
let looks: PaperdollApi;
let effects: ModuleContext['effects'];
const helmeted = new Set<number>();

/** Stands in for inventory: a helmet over the hair while the character wears it. */
const helmets = defineModule({
  manifest: {
    id: 'helmet-stand-in',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { paperdoll: '^0.1.0' },
  },
  start(ctx) {
    looks = ctx.modules.api<PaperdollApi>('paperdoll')!;
    effects = ctx.effects;
    looks.sources.register('helmet-stand-in', {
      priority: 100,
      look: (id) =>
        helmeted.has(id)
          ? {
              hat: { part: 'lpc.female.hat_helmet_nasal', palette: 'metal.steel' },
              hair_front: null,
            }
          : undefined,
    });
  },
});

beforeEach(async () => {
  await resetDatabase();
  helmeted.clear();
  ts = testServer([accounts, characters, world, movement, sessions, paperdoll, helmets]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(
    maps,
    maps.schema.parse({ id: 1, width: 20, height: 20, spawn_x: 64, spawn_y: 64 }),
    a,
  );
  for (const row of chunkRows(1, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const o of OPTIONS) await c.saveDraft(creationOptions, o, a);
  expect((await c.publish(a)).issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
});

/** Signs up, creates a character with these choices and enters the world with it. */
async function enter(email: string, name: string, appearance: Record<string, string>) {
  const cookie = await signUp(ts, email);
  const post = (path: string, body: unknown) =>
    fetch(ts.server.url(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    }).then((r) => r.json() as Promise<unknown>);
  const made = await post('/api/characters', { name, appearance });
  if (!(made as { character?: unknown }).character) throw new Error(JSON.stringify(made));
  const { character } = made as {
    character: { id: number };
  };
  const { ticket } = (await post('/api/accounts/ticket', {})) as { ticket: string };
  const client = new GameClient();
  const seen = new LookClient(client);
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await settle(() => entity !== undefined, `${name} entered`);
  return { id: character.id, entity: entity!, client, seen };
}

/** Runs ticks until the condition holds, so queued messages reach their handlers. */
const settle = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );

/** Looks compare in layer order, as the wire sends them. */
const same = (a: LookData | undefined, b: LookData) =>
  a !== undefined && JSON.stringify(encodeLook(a)) === JSON.stringify(encodeLook(b));

const sees = (p: { seen: LookClient }, entity: number, look: LookData) =>
  settle(() => same(p.seen.look(entity), look), `a look for ${entity}`);

describe('look sync (B3.13)', () => {
  it('two players see each other as they were created, and changes reach both', async () => {
    const ana = await enter('ana@example.com', 'Ana', {
      body: 'female',
      head: 'head',
      skin: 'tan',
      hair: 'bangs',
      torso: 'shirt-red',
    });
    const bob = await enter('bob@example.com', 'Bob', {
      body: 'male',
      head: 'head',
      skin: 'dark',
      hair: 'bald',
      torso: 'shirt-blue',
    });
    const anaLook: LookData = {
      body: { part: 'lpc.female.body', palette: 'body.amber' },
      head: { part: 'lpc.female.heads_human_female', palette: 'body.amber' },
      torso: { part: 'lpc.female.torso_clothes_longsleeve', palette: 'cloth.red' },
      hair_front: { part: 'lpc.female.hair_bob' },
    };
    const bobLook: LookData = {
      body: { part: 'lpc.male.body', palette: 'body.brown' },
      head: { part: 'lpc.male.heads_human_male', palette: 'body.brown' },
      torso: { part: 'lpc.male.torso_clothes_longsleeve', palette: 'cloth.blue' },
    };
    // Each sees itself and the other.
    for (const p of [ana, bob]) {
      await sees(p, ana.entity, anaLook);
      await sees(p, bob.entity, bobLook);
    }
    expect(looks.look(ana.id)).toEqual(anaLook);

    // A look source changes what Ana wears: the helmet covers her hair, for both screens.
    helmeted.add(ana.id);
    await looks.refresh(ana.id);
    const { hair_front: _, ...bare } = anaLook;
    const helmet: LookData = {
      ...bare,
      hat: { part: 'lpc.female.hat_helmet_nasal', palette: 'metal.steel' },
    };
    await sees(ana, ana.entity, helmet);
    await sees(bob, ana.entity, helmet);

    // A GM dresses Bob in a cape, over every source; undoing it takes it off again.
    expect(
      await ts.server.executeCommand('paperdoll.dress', {
        id: bob.id,
        layer: 'cape_back',
        part: 'lpc.male.cape_solid',
        palette: 'cloth.forest',
      }),
    ).toMatchObject({
      ok: true,
      output: expect.stringContaining('cape_back=lpc.male.cape_solid:cloth.forest'),
    });
    const caped = {
      ...bobLook,
      cape_back: { part: 'lpc.male.cape_solid', palette: 'cloth.forest' },
    };
    await sees(ana, bob.entity, caped);
    await sees(bob, bob.entity, caped);
    await ts.server.executeCommand('paperdoll.dress', { id: bob.id, layer: 'cape_back' });
    await sees(ana, bob.entity, bobLook);
    expect(await ts.server.executeCommand('paperdoll.look', { id: bob.id })).toEqual({
      ok: true,
      output:
        'body=lpc.male.body:body.brown head=lpc.male.heads_human_male:body.brown torso=lpc.male.torso_clothes_longsleeve:cloth.blue',
    });
    expect(await ts.server.executeCommand('paperdoll.look', { id: 999 })).toEqual({
      ok: false,
      error: 'character 999 is not in the world',
    });

    // An unchanged refresh sends nothing new.
    let sent = 0;
    ana.seen.onChange(() => sent++);
    await looks.refresh(bob.id);
    for (let i = 0; i < 3; i++) ts.server.runTick();
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toBe(0);

    ana.client.close();
    bob.client.close();
  });

  it('a new hairstyle from the salon shows for everyone nearby without a reload (B3.3b)', async () => {
    const ana = await enter('ana@example.com', 'Ana', {
      body: 'female',
      head: 'head',
      skin: 'tan',
      hair: 'bangs',
      torso: 'shirt-red',
    });
    const bob = await enter('bob@example.com', 'Bob', {
      body: 'male',
      head: 'head',
      skin: 'dark',
      hair: 'bald',
      torso: 'shirt-blue',
    });
    const bobLook: LookData = {
      body: { part: 'lpc.male.body', palette: 'body.brown' },
      head: { part: 'lpc.male.heads_human_male', palette: 'body.brown' },
      torso: { part: 'lpc.male.torso_clothes_longsleeve', palette: 'cloth.blue' },
    };
    await sees(ana, bob.entity, bobLook);
    // A salon coupon (items, B6.3) runs the effect with the player's pick: Bob grows bangs.
    await effects.run([{ type: 'characters.change-look', params: { categories: ['hair'] } }], {
      source: null,
      target: null,
      data: { characterId: bob.id, appearance: { hair: 'bangs' } },
    });
    const styled = { ...bobLook, hair_front: { part: 'lpc.male.hair_bob' } };
    // Both connections, still open, get the new look.
    await sees(ana, bob.entity, styled);
    await sees(bob, bob.entity, styled);
    expect(looks.look(bob.id)).toEqual(styled);
    // A GM's salon command reaches them the same way.
    await ts.server.executeCommand('characters.look', { id: bob.id, appearance: { hair: 'bald' } });
    await sees(ana, bob.entity, bobLook);
    ana.client.close();
    bob.client.close();
  });
});

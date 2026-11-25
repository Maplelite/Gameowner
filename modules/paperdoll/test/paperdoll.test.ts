import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SPRITE_DEF } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters from '@mmorpg/module-characters';
import { creationOptions, type CreationOption } from '@mmorpg/module-characters';
import paperdoll, { creationLook, SAMPLE_OPTIONS, spriteDefs } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, paperdoll]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

describe('sprite definitions (B4.6)', () => {
  it('seeds the default definition, which publishes and is served to clients', async () => {
    await ts.server.seed();
    expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
    const res = await fetch(ts.server.url('/api/paperdoll/sprites/default'));
    const body = (await res.json()) as typeof DEFAULT_SPRITE_DEF;
    expect(body).toEqual(DEFAULT_SPRITE_DEF);
    // Seeding again keeps what is there.
    await ts.server.seed();
    expect(await ts.server.content.drafts(spriteDefs)).toHaveLength(1);
    expect((await fetch(ts.server.url('/api/paperdoll/sprites/nope'))).status).toBe(404);
  });

  it('seeds the sample creation choices, which dress a character in Pixel Heroes parts', async () => {
    await ts.server.seed();
    expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
    expect(await ts.server.content.drafts(creationOptions)).toHaveLength(SAMPLE_OPTIONS.length);
    const res = await fetch(ts.server.url('/api/characters/creation'));
    const { options } = (await res.json()) as { options: CreationOption[] };
    const look = creationLook(options, {
      body: 'Elf',
      head: 'natural',
      hair: 'hair-Hair7',
      shirt: 'shirt-NinjaTunic',
    });
    // The rig draws its parts in their own colours, so nothing is recoloured.
    expect(look).toEqual({
      body: { part: 'heroes.body.Elf' },
      head: { part: 'heroes.head.Elf' },
      hair_front: { part: 'heroes.hair_front.Hair7' },
      torso: { part: 'heroes.torso.NinjaTunic' },
    });
    // The labels are strings the creation screen shows.
    const strings = await fetch(ts.server.url('/api/strings/en')).then(
      (r) => r.json() as Promise<{ strings: Record<string, string> }>,
    );
    expect(strings.strings['paperdoll.creation.hair-Hair7']).toBe('Hair 7');
    expect(strings.strings['paperdoll.creation.shirt-NinjaTunic']).toBe('Ninja Tunic');
  });

  it('refuses animations and draw orders that do not fit', async () => {
    const broken = spriteDefs.schema.parse({
      ...DEFAULT_SPRITE_DEF,
      key: 'broken',
      animations: [
        ...DEFAULT_SPRITE_DEF.animations,
        { name: 'walk', row: 0, frames: 1, frame_ms: 100 },
        { name: 'dance', row: 45, frames: 20, frame_ms: 100, fallback: 'sway' },
      ],
      layer_order: [{ animation: 'jump', direction: 'up', layers: ['body', 'antlers', 'body'] }],
    });
    await ts.server.content.saveDraft(spriteDefs, broken, { author: 'test' });
    const issues = (await ts.server.content.validate()).map((i) => `${i.severity}: ${i.message}`);
    expect(issues.sort()).toEqual([
      'error: a draw order lists body twice',
      'error: a draw order names unknown animation jump',
      'error: a draw order names unknown layer antlers',
      'error: animation dance falls back to unknown animation sway',
      'error: animation dance runs past the last column',
      'error: animation dance runs past the last row',
      'error: animation walk is listed twice',
      'warning: no draw order for every animation and direction (* and *): the layer list is used',
    ]);
  });

  it('publishes monster parts at creation only once the default definition allows them (B2.20)', async () => {
    await ts.server.seed();
    const orc = creationOptions.schema.parse({
      key: 'head-orc',
      category: 'head',
      part: 'lpc.{body}.heads_orc_male',
      label: 'paperdoll.creation.human',
    });
    await ts.server.content.saveDraft(creationOptions, orc, { author: 'test' });
    const refused = await ts.server.content.publish({ author: 'test' });
    expect(refused.ok).toBe(false);
    expect(refused.issues.map((i) => `${i.severity} ${i.key}: ${i.message}`)).toEqual([
      'error head-orc: creation option head-orc offers a monster part (lpc.{body}.heads_orc_male): turn on creation_monster_parts in the default sprite definition to allow it',
    ]);

    const [def] = await ts.server.content.drafts(spriteDefs);
    await ts.server.content.saveDraft(
      spriteDefs,
      { ...def!.row, creation_monster_parts: true },
      { author: 'test', expectedRevision: def!.revision },
    );
    expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
    const res = await fetch(ts.server.url('/api/characters/creation'));
    const { options } = (await res.json()) as { options: CreationOption[] };
    expect(options.find((o) => o.key === 'head-orc')?.part).toBe('lpc.{body}.heads_orc_male');
    const served = (await fetch(ts.server.url('/api/paperdoll/sprites/default')).then((r) =>
      r.json(),
    )) as typeof DEFAULT_SPRITE_DEF;
    expect(served.creation_monster_parts).toBe(true);
  });
});

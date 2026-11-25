import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseMobLook, type ContentTypeDef, type ValidationContext } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters from '@mmorpg/module-characters';
import paperdoll, { codeOfLook, looks, type LookRow } from '../src/index.js';
import { checkLookReferences } from '../src/references.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, paperdoll]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

const guard = (over: Partial<LookRow> = {}): LookRow =>
  looks.schema.parse({
    key: 'guard',
    body_type: 'muscular',
    layers: [
      // Out of the paper doll's order on purpose: the code puts them in its order.
      { layer: 'hair_front', part: 'lpc.{body}.hair_plain', palette: 'hair.black' },
      { layer: 'body', part: 'lpc.{body}.body', palette: 'body.bronze' },
      { layer: 'head', part: 'lpc.{body}.heads_human_male', palette: 'body.bronze' },
      { layer: 'torso', part: 'lpc.{body}.torso_armour_plate', palette: 'metal.iron' },
      { layer: 'weapon_main', part: 'lpc.male.weapon_polearm_spear.medium' },
    ],
    ...over,
  });

const served = async () =>
  (
    (await (await fetch(ts.server.url('/api/paperdoll/looks'))).json()) as {
      looks: Record<string, string>;
    }
  ).looks;

describe('saved looks (B4.6b)', () => {
  it('serves the published looks as the typed code they stand for, and a client draws the same', async () => {
    const row = guard();
    await ts.server.content.saveDraft(looks, row, { author: 'test' });
    // A draft is not served until it is published.
    expect(await served()).toEqual({});
    expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
    const code =
      'body=lpc.muscular.body@body.bronze head=lpc.muscular.heads_human_male@body.bronze ' +
      'torso=lpc.muscular.torso_armour_plate@metal.iron hair_front=lpc.muscular.hair_plain@hair.black ' +
      'weapon_main=lpc.male.weapon_polearm_spear.medium';
    expect(codeOfLook(row)).toBe(code);
    expect(await served()).toEqual({ guard: code });
    // An NPC or monster naming `look:guard` is drawn as one with the code typed in.
    const lookups = await served();
    expect(parseMobLook('look:guard', (k) => lookups[k])).toEqual(parseMobLook(code));
  });

  it('refuses a look with no body, or a layer twice', async () => {
    await ts.server.content.saveDraft(looks, guard({ layers: [] }), { author: 'test' });
    let result = await ts.server.content.publish({ author: 'test' });
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.message)).toContain('a look needs a body layer to be drawn');

    const twice = guard();
    twice.layers.push({ ...twice.layers[0]!, palette: 'hair.red' });
    await ts.server.content.saveDraft(looks, twice, { author: 'test' });
    result = await ts.server.content.publish({ author: 'test' });
    expect(result.issues.map((i) => i.message)).toContain('layer hair_front is listed twice');
  });

  it('refuses a layer or part the paper doll cannot hold', () => {
    expect(() =>
      looks.schema.parse({
        key: 'x',
        body_type: 'male',
        layers: [{ layer: 'snout', part: 'lpc.male.body' }],
      }),
    ).toThrow();
    expect(() =>
      looks.schema.parse({
        key: 'x',
        body_type: 'male',
        layers: [{ layer: 'body', part: 'lpc male body' }],
      }),
    ).toThrow();
    expect(() => looks.schema.parse({ key: 'Bad Key', body_type: 'male' })).toThrow();
  });

  it('serves the drafts too, to staff who may test play, and the published looks to everyone else', async () => {
    await ts.server.content.saveDraft(looks, guard(), { author: 'test' });
    await ts.server.content.publish({ author: 'test' });
    // A look saved after the publish is a draft: a test play runs on it.
    await ts.server.content.saveDraft(
      looks,
      guard({
        key: 'captain',
        body_type: 'male',
        layers: [{ layer: 'body', part: 'lpc.{body}.body', palette: '' }],
      }),
      { author: 'test' },
    );
    const ask = async (cookie: string | undefined) =>
      (await (
        await fetch(ts.server.url('/api/paperdoll/looks?drafts=1'), {
          headers: cookie ? { cookie } : {},
        })
      ).json()) as { version: number; looks: Record<string, string> };

    // Anyone: the published looks, and the content version they are of.
    const anyone = await ask(undefined);
    expect(Object.keys(anyone.looks)).toEqual(['guard']);
    expect(anyone.version).toBe(ts.server.content.activeVersion);
    // A player is not staff: asking for the drafts does not give them.
    const player = await signUp(ts, 'player@example.com');
    expect(Object.keys((await ask(player)).looks)).toEqual(['guard']);
    // Staff with the test play permission get the drafts.
    const staff = await signUp(ts, 'staff@example.com');
    await ts.server.executeCommand('accounts.role', {
      email: 'staff@example.com',
      role: 'designer',
    });
    const drafts = await ask(staff);
    expect(Object.keys(drafts.looks).sort()).toEqual(['captain', 'guard']);
    expect(drafts.version).toBeLessThan(0);
  });
});

describe('an NPC or monster naming a saved look (B4.6b)', () => {
  /** What publish hands a check: the rows of each content type by id. */
  const check = (rows: Record<string, unknown[]>) => {
    const issues: { message: string; key?: string; type?: string }[] = [];
    const v = {
      rows: (def: ContentTypeDef) => rows[def.id] ?? [],
      error: (message: string, key?: string, type?: string) => issues.push({ message, key, type }),
      warning: () => {},
    } as unknown as ValidationContext;
    checkLookReferences(v);
    return issues;
  };

  it('accepts a look that exists, and typed code and sheets', () => {
    expect(
      check({
        'paperdoll.look': [guard()],
        'npcs.npc': [
          { id: 1, sprite: 'look:guard' },
          { id: 2, sprite: 'sheet:orc' },
        ],
        'mobs.mob': [{ id: 3, sprite: 'body=lpc.male.body' }],
      }),
    ).toEqual([]);
  });

  it('refuses a look nobody saved (a typo, or a look deleted while in use), naming the row', () => {
    const issues = check({
      'paperdoll.look': [guard()],
      'npcs.npc': [{ id: 1, sprite: 'look:gaurd' }],
      'mobs.mob': [{ id: 3, sprite: 'look:guard' }],
      'summons.summon': [{ id: 4, sprite: 'look:gone' }],
      'events.page': [
        { id: 5, look: 'look:guard' },
        { id: 6, look: 'look:nope' },
      ],
    });
    expect(issues.map((i) => [i.type, i.key])).toEqual([
      ['npcs.npc', '1'],
      ['summons.summon', '4'],
      ['events.page', '6'],
    ]);
    expect(issues[0]!.message).toContain('look gaurd');
    // With no looks at all, any name is missing.
    expect(check({ 'npcs.npc': [{ id: 1, sprite: 'look:guard' }] })).toHaveLength(1);
  });
});

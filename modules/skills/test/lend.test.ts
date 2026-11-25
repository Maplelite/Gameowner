import { afterEach, describe, expect, it } from 'vitest';
import { defineModule } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters from '@mmorpg/module-characters';
import combat from '@mmorpg/module-combat';
import world from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import skills, { skillDefs, type SkillsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/**
 * Lent skills (a trial kit, opening gap 3): learned in memory only, on the first keys of the
 * bar for their owner, taken back by unlend or on leaving the world, and a skill the character
 * really learned keeps its level.
 */

let ts: TestServer;
let api: SkillsApi;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { skills: '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<SkillsApi>('skills')!;
  },
});

const skill = (id: number, over: Record<string, unknown> = {}) =>
  skillDefs.schema.parse({ id, name: `skill.${id}`, job: 0, max_level: 3, ...over });

async function start() {
  await resetDatabase();
  ts = testServer([accounts, characters, world, movement, combat, skills, probe]);
  await ts.server.start();
  const a = { author: 'test' };
  for (const s of [skill(1), skill(2), skill(3, { sp_per_level: 0, book: true })]) {
    await ts.server.content.saveDraft(skillDefs, s, a);
  }
  expect((await ts.server.content.publish(a)).issues).toEqual([]);
  const cookie = await signUp(ts, 'lend@example.com');
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Lena' }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  return character.id;
}

afterEach(async () => {
  await ts.server.stop();
});

describe('lent skills', () => {
  it('count as learned at level 1, sit on the first keys, and go with unlend', async () => {
    const id = await start();
    expect((await api.learned(id)).get(1)).toBeUndefined();
    expect(await api.lend(id, [1, 2])).toEqual([1, 2]);
    expect(api.knownLevels(id)?.get(1)).toBe(1);
    expect(api.lentTo(id)).toEqual([1, 2]);
    // Nothing is stored.
    expect((await api.learned(id)).size).toBe(0);
    // The bar the owner sees has them on keys 1 and 2, over what is stored there.
    const stored = [
      { slot: 0, kind: 'skill' as const, ref: 3 },
      { slot: 5, kind: 'skill' as const, ref: 3 },
    ];
    expect(api.hotbarView(stored, undefined, id)).toEqual([
      { slot: 0, kind: 'skill', ref: 1 },
      { slot: 1, kind: 'skill', ref: 2 },
      { slot: 5, kind: 'skill', ref: 3 },
    ]);
    expect(api.hotbarView(stored, undefined)).toEqual(stored);
    await api.unlend(id);
    expect(api.knownLevels(id)?.get(1)).toBeUndefined();
    expect(api.lentTo(id)).toEqual([]);
    expect(api.hotbarView(stored, undefined, id)).toEqual(stored);
  });

  it('leave a skill the character really learned at its level, and refuse an unknown one', async () => {
    const id = await start();
    await api.grant(id, 0, 3);
    await api.learn(id, 1);
    await api.learn(id, 1);
    await api.lend(id, [1, 2]);
    expect(api.knownLevels(id)?.get(1)).toBe(2);
    await api.unlend(id);
    expect(api.knownLevels(id)?.get(1)).toBe(2);
    expect(api.knownLevels(id)?.get(2)).toBeUndefined();
    await expect(api.lend(id, [99])).rejects.toMatchObject({ code: 'unknown_skill' });
    // Unlending with nothing lent changes nothing.
    await api.unlend(id);
  });

  it('are forgotten when the character leaves the world, and the commands lend for a character', async () => {
    const id = await start();
    const caller = { kind: 'system' as const, roles: [] };
    const out = await ts.server.commands.execute(
      'skills.lend',
      { skills: [2], character: id },
      caller,
    );
    expect(out).toEqual({ ok: true, output: `lent 2 to ${id}` });
    expect(api.lentTo(id)).toEqual([2]);
    api.forget(id);
    expect(api.lentTo(id)).toEqual([]);
    const none = await ts.server.commands.execute('skills.lend', { skills: [2] }, caller);
    expect(none.ok).toBe(false);
    const back = await ts.server.commands.execute('skills.unlend', { character: id }, caller);
    expect(back.ok).toBe(true);
  });
});

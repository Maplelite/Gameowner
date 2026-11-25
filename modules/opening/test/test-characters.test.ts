import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { SkillsApi } from '@mmorpg/module-skills';
import {
  BASE_JOB_SPECS,
  BASE_JOBS,
  ITEMS,
  TEST_LEVELS,
  type OpeningApi,
  type TestJob,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { signUp } from '../../../tests/support/accounts.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

// Each test builds the whole game's content: slow on a shared CI machine (release check, 19 November).
vi.setConfig({ testTimeout: 60_000 });

/**
 * The test characters for the show (G20): all five bases at levels 10, 20 and 30, each with
 * its skills learned and the island gear worn, made from new characters by the console command
 * and the module's own call.
 */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;
let apis: {
  chars: CharactersApi;
  skills: SkillsApi;
  inventory: InventoryApi;
  opening: OpeningApi;
};

const probe = defineModule({
  manifest: {
    id: 'test-chars-probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      characters: '^0.1.0',
      skills: '^0.1.0',
      inventory: '^0.1.0',
      opening: '^0.1.0',
    },
  },
  start(c) {
    apis = {
      chars: c.modules.api<CharactersApi>('characters')!,
      skills: c.modules.api<SkillsApi>('skills')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      opening: c.modules.api<OpeningApi>('opening')!,
    };
  },
});

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

const LOOK = {
  body: 'male',
  head: 'human',
  skin: 'skin-light',
  hair: 'hair-plain',
  hair_colour: 'hair-chestnut',
  shirt: 'shirt-blue',
  legs: 'pants',
  feet: 'shoes',
};

let names = 0;
/** A new character on an account (three fit on one). */
async function newCharacter(t: TestServer, cookie: string): Promise<number> {
  const res = await fetch(t.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: `Show${++names}`, appearance: LOOK }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await apis.opening.starting(character.id);
  return character.id;
}

const KEYS = Object.keys(BASE_JOBS) as TestJob[];

describe('test characters', () => {
  it(
    'make every base at 10, 20 and 30 with skills learned and gear worn',
    { timeout: 600_000 },
    async () => {
      await resetDatabase();
      const sources = await discoverModules([resolve(root, 'modules')]);
      const enabled = await readModulesFile(resolve(root, 'modules.json'));
      ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], {
        autoTick: false,
      });
      await ts.server.start();
      await ts.server.settings.set('opening', { seed: true });
      await ts.server.seedIfEmpty();

      for (const job of KEYS) {
        const cookie = await signUp(ts, `tc-${job}@example.com`);
        const spec = BASE_JOB_SPECS.find((j) => j.key === job)!;
        for (const level of TEST_LEVELS) {
          const id = await newCharacter(ts, cookie);
          const made = await apis.opening.testCharacter(id, job, level);
          const where = `${job} ${level}`;
          expect(made.level, where).toBe(level);
          expect((await apis.chars.progress.progress(id)).level, where).toBe(level);
          expect((await apis.chars.stats.state(id)).jobId, where).toBe(BASE_JOBS[job]);
          // The job's own skills, several of them, and every point is spent or has no use.
          const learned = await apis.skills.learned(id);
          const own = spec.skills.filter((s) => !s.helper).map((s) => s.row.id as number);
          const known = own.filter((s) => (learned.get(s) ?? 0) > 0);
          expect(known.length, where).toBeGreaterThanOrEqual(level === 10 ? 3 : 8);
          const points = (await apis.skills.points(id))[1] ?? 0;
          expect(points, where).toBeLessThan(level === 10 ? 1 : 3);
          // Gear: a weapon, a cap, gloves, a vest and trousers.
          const worn = Object.values(await apis.inventory.worn(id)).map((i) => i.itemId);
          for (const item of [ITEMS.fishersCap, ITEMS.oilskinGloves, ITEMS.netmendersVest]) {
            expect(worn, where).toContain(item);
          }
          const weapon = {
            whetborn: ITEMS.practiceSword,
            tollbearer: ITEMS.orchardCudgel,
            longhand: ITEMS.practiceSpear,
            tracer: ITEMS.practiceBow,
            sparkbound: ITEMS.practiceWand,
          }[job];
          expect(worn, where).toContain(weapon);
          if (job === 'tollbearer') expect(worn, where).toContain(ITEMS.driftwoodBuckler);
          if (job === 'tracer') {
            expect(await apis.inventory.count(id, ITEMS.woodenArrow), where).toBe(1000);
          }
        }
      }
    },
  );

  it('refuse a character that has been played, a bad level and a second go', async () => {
    await resetDatabase();
    const sources = await discoverModules([resolve(root, 'modules')]);
    const enabled = await readModulesFile(resolve(root, 'modules.json'));
    ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: false });
    await ts.server.start();
    await ts.server.settings.set('opening', { seed: true });
    await ts.server.seedIfEmpty();

    const id = await newCharacter(ts, await signUp(ts, 'tc-refuse@example.com'));
    await expect(apis.opening.testCharacter(id, 'tracer', 15 as 10)).rejects.toThrow(
      /10, 20 or 30/,
    );
    // The console command does the same as the call.
    await ts.server.executeCommand('opening.test-character', {
      character: id,
      job: 'sparkbound',
      level: 20,
    });
    expect((await apis.chars.progress.progress(id)).level).toBe(20);
    // By name: the console takes the name the player sees.
    const other = await newCharacter(ts, await signUp(ts, 'tc-name@example.com'));
    const name = `Show${names}`;
    await ts.server.executeCommand('opening.test-character', {
      character: name,
      job: 'tracer',
      level: 10,
    });
    expect((await apis.chars.stats.state(other)).jobId).toBe(BASE_JOBS.tracer);
    const nobody = await ts.server.executeCommand('opening.test-character', {
      character: 'Nobody',
      job: 'tracer',
      level: 10,
    });
    expect(nobody).toMatchObject({ ok: false });
    // `none` is a level-10 Beginner with the AP free, ready for a trial.
    const beginner = await newCharacter(ts, await signUp(ts, 'tc-none@example.com'));
    await apis.opening.testCharacter(beginner, 'none', 10);
    expect((await apis.chars.progress.progress(beginner)).level).toBe(10);
    expect((await apis.chars.stats.state(beginner)).jobId).toBe(0);
    await expect(
      apis.opening.testCharacter(
        await newCharacter(ts, await signUp(ts, 'tc-n2@example.com')),
        'none',
        20,
      ),
    ).rejects.toThrow(/level 10/);
    // A second go on the same character changes nothing.
    await expect(apis.opening.testCharacter(id, 'tracer', 30)).rejects.toThrow(/new character/);
    expect((await apis.chars.stats.state(id)).jobId).toBe(BASE_JOBS.sparkbound);
    expect((await apis.chars.progress.progress(id)).level).toBe(20);
    // A command with a job that is not a base is refused before anything runs.
    const refused = await ts.server.executeCommand('opening.test-character', {
      character: id,
      job: 'wizard',
      level: 10,
    });
    expect(refused).toMatchObject({ ok: false });
  });
});

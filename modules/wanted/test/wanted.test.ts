import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineModule, type ContentRow } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import pvp from '@mmorpg/module-pvp';
import trade from '../../trade/src/index.js';
import wanted, { type WantedApi } from '../src/index.js';
import { character, content, MODULES } from '../../mail/test/support.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * The wanted board (B8.2c; owner, 18 November): a bounty only on someone who killed you in the
 * last day, at least the minimum, the gold taken at once; the next player to defeat the target
 * collects it by mail less the gold tax (never the poster); unclaimed, it goes back less the tax.
 */

let ts: TestServer;
let api: WantedApi;
let chars: CharactersApi;

const probe = defineModule({
  manifest: {
    id: 'wanted-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { wanted: '^0.1.0', characters: '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<WantedApi>('wanted')!;
    chars = c.modules.api<CharactersApi>('characters')!;
  },
});

let victim: number;
let killer: number;
let hunter: number;

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([...MODULES, pvp, trade, wanted, probe]);
  await ts.server.start();
  for (const [def, row] of content()) {
    await ts.server.content.saveDraft(def, def.schema.parse(row) as ContentRow<typeof def>, {
      author: 'test',
    });
  }
  await ts.server.content.publish({ author: 'test' });
  await ts.server.settings.set('trade', { goldTax: 2.5 });
  victim = (await character(ts, 'wvictim@example.com')).id;
  killer = (await character(ts, 'wkiller@example.com')).id;
  hunter = (await character(ts, 'whunter@example.com')).id;
}, 120_000);

afterAll(async () => {
  await ts?.server.stop();
});

const kill = (k: number, v: number, hoursAgo = 0) =>
  ts.server.db.query(
    `INSERT INTO pvp_kills (killer_id, victim_id, map_id, rule, killer_colour, victim_colour, at)
     VALUES ($1, $2, 1, 'normal', 'white', 'white', now() - make_interval(hours => $3))`,
    [k, v, hoursAgo],
  );
const mailGold = (id: number) =>
  ts.server.db.query<{ subject: string; gold: number }>(
    "SELECT subject, gold FROM mail_messages WHERE character_id = $1 AND subject LIKE 'wanted.%' ORDER BY id",
    [id],
  );
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return 'ok';
};

describe('the wanted board (B8.2c)', () => {
  it('posts only on a recent killer, pays the next one to defeat them less the tax', async () => {
    await chars.gold.change(victim, 50_000, 'test');
    await api.opened(victim);
    expect(await code(api.post(victim, 'wkiller', 10_000))).toBe('not_killer');
    await kill(killer, victim, 30); // too long ago
    expect(await code(api.post(victim, 'wkiller', 10_000))).toBe('not_killer');
    await kill(killer, victim);
    expect(await code(api.post(victim, 'wkiller', 9_999))).toBe('gold');
    await api.post(victim, 'wkiller', 20_000);
    expect(await chars.gold.balance(victim)).toBe(30_000);
    // The poster never collects its own.
    await api.killed(victim, killer);
    expect(await mailGold(victim)).toEqual([]);
    await api.killed(hunter, killer);
    // 2.5% of 20,000 is 500.
    expect(await mailGold(hunter)).toEqual([
      { subject: 'wanted.mail.collected.subject', gold: 19500 },
    ]);
    // Collected once.
    await api.killed(hunter, killer);
    expect((await mailGold(hunter)).length).toBe(1);
  });

  it('sends an unclaimed bounty back after its time, less the tax', async () => {
    await kill(killer, victim);
    const id = await api.post(victim, 'wkiller', 10_000);
    await ts.server.db.query(
      "UPDATE wanted_bounties SET ends_at = now() - interval '1 second' WHERE id = $1",
      [id],
    );
    await api.sweep();
    expect(await mailGold(victim)).toEqual([
      { subject: 'wanted.mail.returned.subject', gold: 9750 },
    ]);
  });
});

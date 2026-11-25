import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { coreEvents } from '@mmorpg/sdk';
import { resetDatabase, TEST_DATABASE_URL } from '../../../tests/support/db.js';
import { CorePersistence } from '../src/db/persistence.js';
import { coreMigrations } from '../src/db/core-migrations.js';
import { CoreEventBus } from '../src/events.js';
import { CoreLogger } from '../src/logger.js';
import { Ownership } from '../src/owner.js';
import { CoreResetClock } from '../src/platform/reset-clock.js';
import { CoreSessionRegistry } from '../src/platform/sessions.js';

const silent = new CoreLogger('test', 'silent');
let db: CorePersistence;

beforeAll(async () => {
  await resetDatabase();
  db = new CorePersistence(TEST_DATABASE_URL, silent, 30_000);
  db.setMigrations('core', coreMigrations);
});

afterAll(async () => {
  await db.close();
});

describe('migrations', () => {
  it('run from an empty database, once', async () => {
    db.setMigrations('things', [
      { id: '0001', sql: 'CREATE TABLE things_items (id int PRIMARY KEY, n int NOT NULL)' },
    ]);
    expect(await db.migrate(['core', 'things'])).toEqual([
      'core/0001_core',
      'core/0002_assets',
      'core/0003_settings_screen',
      'core/0004_deploy',
      'core/0005_asset_labels',
      'core/0006_hub_admin',
      'core/0007_hub_licences',
      'core/0008_hub_slug_free_on_end',
      'core/0009_hub_claim',
      'core/0010_hub_stopped_by_creator',
      'core/0011_hub_our_game',
      'core/0012_drop_hub',
      'core/0013_site_creator_applications',
      'things/0001',
    ]);
    expect(await db.migrate(['core', 'things'])).toEqual([]);
    const tables = await db.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1",
    );
    expect(tables.map((t) => t.table_name)).toEqual(
      expect.arrayContaining([
        'core_content_versions',
        'character_sessions',
        'i18n_strings',
        'core_assets',
        'things_items',
      ]),
    );
  });

  it('refuse a committed migration that was edited', async () => {
    db.setMigrations('things', [
      { id: '0001', sql: 'CREATE TABLE things_items (id bigint PRIMARY KEY)' },
    ]);
    await expect(db.migrate(['things'])).rejects.toThrow(/changed after it was applied/);
    db.setMigrations('things', [
      { id: '0001', sql: 'CREATE TABLE things_items (id int PRIMARY KEY, n int NOT NULL)' },
    ]);
  });

  it('roll back a failed migration completely', async () => {
    db.setMigrations('broken', [
      { id: '0001', sql: 'CREATE TABLE broken_a (id int); SELECT * FROM missing_table;' },
    ]);
    await expect(db.migrate(['broken'])).rejects.toThrow();
    expect(
      await db.query("SELECT 1 FROM information_schema.tables WHERE table_name = 'broken_a'"),
    ).toEqual([]);
  });
});

describe('transactions', () => {
  it('commit together or not at all', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.query('INSERT INTO things_items (id, n) VALUES (1, 10)');
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    expect(await db.query('SELECT * FROM things_items')).toEqual([]);
  });

  it('serialize two writers on the same rows through lockRows', async () => {
    await db.query('INSERT INTO things_items (id, n) VALUES (1, 0), (2, 0)');
    const bump = () =>
      db.transaction(async (tx) => {
        const rows = await tx.lockRows<{ id: number; n: number }>('things_items', 'id', [2, 1]);
        await new Promise((r) => setTimeout(r, 20));
        for (const r of rows)
          await tx.query('UPDATE things_items SET n = $1 WHERE id = $2', [r.n + 1, r.id]);
      });
    await Promise.all([bump(), bump(), bump()]);
    expect(await db.query('SELECT id, n FROM things_items ORDER BY id')).toEqual([
      { id: 1, n: 3 },
      { id: 2, n: 3 },
    ]);
  });
});

describe('write-behind', () => {
  it('collapses repeated marks and flushes on demand', async () => {
    let saves = 0;
    db.writeBehind.markDirty('char:1', async () => void saves++);
    db.writeBehind.markDirty('char:1', async () => void (saves += 10));
    db.writeBehind.markDirty('char:2', async () => void (saves += 100));
    await db.writeBehind.flushNow('char:1');
    expect(saves).toBe(10);
    await db.writeBehind.flushNow();
    expect(saves).toBe(110);
    expect(db.writeBehind.pending).toBe(0);
  });

  it('keeps a failed flush queued for the next attempt', async () => {
    let fail = true;
    db.writeBehind.markDirty('char:3', async () => {
      if (fail) throw new Error('db down');
    });
    await db.writeBehind.flushNow();
    expect(db.writeBehind.pending).toBe(1);
    fail = false;
    await db.writeBehind.flushNow();
    expect(db.writeBehind.pending).toBe(0);
  });
});

describe('reset clock', () => {
  const config = { timezone: 'America/New_York', dailyTime: '05:00', weeklyDay: 1 };

  it('computes boundaries in the configured time zone across DST', () => {
    const clock = new CoreResetClock(
      config,
      db.drizzle,
      1,
      new CoreEventBus(silent, new Ownership()),
      silent,
    );
    const iso = (d: Date) => d.toISOString();
    expect(iso(clock.lastDaily(new Date('2026-03-07T12:00:00Z')))).toBe('2026-03-07T10:00:00.000Z');
    expect(iso(clock.nextDaily(new Date('2026-03-07T12:00:00Z')))).toBe('2026-03-08T09:00:00.000Z');
    expect(iso(clock.lastDaily(new Date('2026-03-08T08:59:00Z')))).toBe('2026-03-07T10:00:00.000Z');
    expect(iso(clock.lastWeekly(new Date('2026-03-08T12:00:00Z')))).toBe(
      '2026-03-02T10:00:00.000Z',
    );
    expect(iso(clock.nextWeekly(new Date('2026-03-08T12:00:00Z')))).toBe(
      '2026-03-09T09:00:00.000Z',
    );
    expect(iso(clock.lastWeekly(new Date('2026-03-09T09:00:00Z')))).toBe(
      '2026-03-09T09:00:00.000Z',
    );
  });

  it('fires each boundary once, across restarts and processes', async () => {
    let now = new Date('2026-03-07T12:00:00Z');
    const fired: string[] = [];
    const makeClock = () => {
      const bus = new CoreEventBus(silent, new Ownership());
      bus.on(
        'test',
        coreEvents.resetDaily.name,
        (p) => void fired.push(`daily ${(p as { boundary: Date }).boundary.toISOString()}`),
      );
      bus.on('test', coreEvents.resetWeekly.name, () => void fired.push('weekly'));
      return new CoreResetClock(config, db.drizzle, 1, bus, silent, () => now);
    };
    const a = makeClock();
    const b = makeClock();
    expect(await a.check()).toEqual([]); // first boot records, never fires
    now = new Date('2026-03-08T09:30:00Z');
    const results = await Promise.all([a.check(), b.check()]);
    expect(results.flat()).toEqual(['daily']);
    expect(await makeClock().check()).toEqual([]); // a restart does not fire again
    now = new Date('2026-03-09T10:00:00Z');
    expect(await a.check()).toEqual(['daily', 'weekly']);
    expect(fired).toEqual([
      'daily 2026-03-08T09:00:00.000Z',
      'daily 2026-03-09T09:00:00.000Z',
      'weekly',
    ]);
  });

  it('rejects invalid configuration', () => {
    const bus = new CoreEventBus(silent, new Ownership());
    expect(
      () => new CoreResetClock({ ...config, timezone: 'Mars/Olympus' }, db.drizzle, 1, bus, silent),
    ).toThrow();
    expect(
      () => new CoreResetClock({ ...config, dailyTime: '25:00' }, db.drizzle, 1, bus, silent),
    ).toThrow();
  });
});

describe('session registry', () => {
  it('allows one live session per character across processes', async () => {
    const p1 = new CoreSessionRegistry(db, 1, 1, silent, 50, 500);
    const p2 = new CoreSessionRegistry(db, 1, 2, silent, 50, 500);
    await p1.start();
    await p2.start();
    expect(await p1.claim(42)).toEqual({ ok: true });
    expect(await p2.claim(42)).toEqual({
      ok: false,
      reason: 'already_online',
      processId: p1.processId,
    });
    expect(await p1.isLive(42)).toBe(true);
    await p1.release(42);
    expect(await p2.claim(42)).toEqual({ ok: true });
    await p1.stop();
    await p2.stop();
    expect(await p1.isLive(42)).toBe(false);
  });

  it('lets a new process take over a session whose heartbeat went stale', async () => {
    const crashed = new CoreSessionRegistry(db, 1, 1, silent, 60_000, 200);
    expect(await crashed.claim(7)).toEqual({ ok: true });
    const next = new CoreSessionRegistry(db, 1, 1, silent, 60_000, 200);
    expect((await next.claim(7)).ok).toBe(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(await next.claim(7)).toEqual({ ok: true });
    await next.stop();
  });
});

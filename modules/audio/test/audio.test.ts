import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  coreEvents,
  defineModule,
  MapGrid,
  standardEvents,
  z,
  type ContentRow,
  type EntityId,
} from '@mmorpg/sdk';
import world, {
  chunkRows,
  mapChunks,
  maps,
  regions,
  type WorldApi,
} from '@mmorpg/module-core-world';
import audio, {
  AudioClient,
  audioDefs,
  playlists,
  type AudioApi,
  type AudioOut,
  type ClientAudioDef,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let api: AudioApi;
let worldApi: WorldApi;
/** What the calendar will say; the stand-in conditions read it. */
const clock = { period: 'day', season: 'summer' };
const players: { characterId: number; entity: EntityId }[] = [];

/**
 * Stands in for sessions and calendar: each connection becomes a character on map 1, and
 * the time-of-day and season conditions read `clock`.
 */
const standIn = defineModule({
  manifest: {
    id: 'stand-in',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0', audio: '^0.1.0' },
  },
  register(ctx) {
    ctx.conditions.register({
      name: 'calendar.time-of-day',
      params: z.object({ period: z.string() }),
      check: (_e, p) => clock.period === p.period,
    });
    ctx.conditions.register({
      name: 'calendar.season',
      params: z.object({ season: z.string() }),
      check: (_e, p) => clock.season === p.season,
    });
    ctx.events.on(coreEvents.connectionOpened, ({ connectionId }) => {
      const conn = ctx.connections.get(connectionId)!;
      const characterId = 100 + players.length;
      conn.session.characterId = characterId;
      const entity = worldApi.spawn(worldApi.field(1).id, { x: 400, y: 200 }, characterId);
      players.push({ characterId, entity });
      ctx.events.emit(standardEvents.characterEnteredWorld, { characterId, connectionId });
    });
  },
  start(ctx) {
    api = ctx.modules.api<AudioApi>('audio')!;
    worldApi = ctx.modules.api<WorldApi>('core-world')!;
  },
});

const def = (row: Partial<ContentRow<typeof audioDefs>> & { id: string }) =>
  audioDefs.schema.parse({
    asset: `audio/${row.id}.ogg`,
    kind: 'bgm',
    memory: 'stream',
    ...row,
  });
const list = (row: Partial<ContentRow<typeof playlists>> & { key: string }) =>
  playlists.schema.parse(row);

/** A town (map 1) with a market region (7) in its top-left corner, and a field (map 2). */
async function publishWorld() {
  const c = ts.server.content;
  const a = { author: 'test' };
  const town = new MapGrid({ width: 20, height: 10, tileSize: 32 });
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) town.setRegion(x, y, 7);
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 20, height: 10 }), a);
  await c.saveDraft(maps, maps.schema.parse({ id: 2, width: 20, height: 10 }), a);
  for (const row of chunkRows(1, town)) await c.saveDraft(mapChunks, row, a);
  for (const row of chunkRows(2, new MapGrid({ width: 20, height: 10, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(regions, regions.schema.parse({ id: 7, map: 1, name: 'market' }), a);
  for (const id of ['bgm.town-day', 'bgm.town-night', 'bgm.winter', 'bgm.market', 'bgm.field']) {
    await c.saveDraft(audioDefs, def({ id }), a);
  }
  await c.saveDraft(audioDefs, def({ id: 'bgm.boss', volume: 0.8 }), a);
  await c.saveDraft(
    audioDefs,
    def({ id: 'sfx.bell', kind: 'sfx', memory: 'preload', pitch_min: 0.9, pitch_max: 1.1 }),
    a,
  );
  const timeOfDay = (period: string) => ({ condition: 'calendar.time-of-day', params: { period } });
  for (const p of [
    list({ key: 'town-day', map: 1, condition: timeOfDay('day'), tracks: ['bgm.town-day'] }),
    list({
      key: 'town-night',
      map: 1,
      condition: timeOfDay('night'),
      tracks: ['bgm.town-night'],
      crossfade_ms: 4000,
    }),
    list({
      key: 'town-winter',
      map: 1,
      priority: 1,
      condition: { condition: 'calendar.season', params: { season: 'winter' } },
      tracks: ['bgm.winter'],
    }),
    list({ key: 'market', map: 1, region: 7, tracks: ['bgm.market'] }),
    list({ key: 'everywhere', tracks: ['bgm.field'], shuffle: true }),
    list({ key: 'boss', priority: -100, tracks: ['bgm.boss'], crossfade_ms: 0 }),
  ]) {
    await c.saveDraft(playlists, p, a);
  }
  return c.publish(a);
}

beforeEach(async () => {
  await resetDatabase();
  players.length = 0;
  clock.period = 'day';
  clock.season = 'summer';
  ts = testServer([world, audio, standIn]);
  await ts.server.start();
  expect((await publishWorld()).issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
});

/** Records what the client asks the platform to play. */
class FakeOut implements AudioOut {
  songs: { tracks: { src: string; volume?: number }[]; crossfadeMs: number; shuffle: boolean }[] =
    [];
  sounds: { src: string; volume?: number; category?: string; rate?: number }[] = [];
  play(src: string, o: { volume?: number; category?: string; rate?: number } = {}): void {
    this.sounds.push({ src, ...o });
  }
  music(
    tracks: readonly { src: string; volume?: number }[],
    o: { crossfadeMs: number; shuffle: boolean },
  ): void {
    this.songs.push({ tracks: [...tracks], ...o });
  }
  get song(): string[] | undefined {
    return this.songs.at(-1)?.tracks.map((t) => t.src);
  }
}

/** A connected player with the audio client the browser would run. */
async function player() {
  const client = new GameClient();
  const out = new FakeOut();
  const audioClient = new AudioClient(client, out, { baseUrl: '/content/', random: () => 0.5 });
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1 });
  const res = await fetch(ts.server.url('/api/audio/defs'));
  audioClient.setDefs(((await res.json()) as { defs: ClientAudioDef[] }).defs);
  await settle(() => audioClient.playlist !== undefined, 'first music');
  const me = players.at(-1)!;
  return { client, out, audio: audioClient, ...me };
}

/** Runs ticks so the server sends what is queued. */
async function settle(cond: () => boolean, what: string) {
  await until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );
}

describe('music (B3.11)', () => {
  it('changes a map’s music by the time of day and season without a reload', async () => {
    const p = await player();
    expect(p.audio.playlist).toBe('town-day');
    expect(p.out.song).toEqual(['/content/audio/bgm.town-day.ogg']);

    clock.period = 'night';
    api.refresh();
    await settle(() => p.audio.playlist === 'town-night', 'night music');
    expect(p.out.songs.at(-1)).toEqual({
      tracks: [{ src: '/content/audio/bgm.town-night.ogg', volume: 1 }],
      crossfadeMs: 4000,
      shuffle: false,
    });

    // Winter outranks the time of day.
    clock.season = 'winter';
    api.refresh();
    await settle(() => p.audio.playlist === 'town-winter', 'winter music');
    // Nothing changed: nothing is sent again.
    const sent = p.out.songs.length;
    api.refresh();
    ts.server.runTick();
    await new Promise((r) => setTimeout(r, 50));
    expect(p.out.songs).toHaveLength(sent);
    p.client.close();
  });

  it('plays a region’s music inside it and the map’s outside, and follows map changes', async () => {
    const p = await player();
    const town = worldApi.field(1).id;
    worldApi.moveTo(p.entity, town, { x: 40, y: 40 });
    await settle(() => p.audio.playlist === 'market', 'market music');
    worldApi.moveTo(p.entity, town, { x: 400, y: 200 });
    await settle(() => p.audio.playlist === 'town-day', 'town music again');
    worldApi.moveTo(p.entity, worldApi.field(2).id, { x: 100, y: 100 });
    await settle(() => p.audio.playlist === 'everywhere', 'global music');
    expect(p.out.songs.at(-1)).toMatchObject({ shuffle: true });
    p.client.close();
  });

  it('switches music for everyone on a map space, and back', async () => {
    const a = await player();
    const b = await player();
    const field = worldApi.field(2).id;
    worldApi.moveTo(a.entity, field, { x: 100, y: 100 });
    await settle(() => a.audio.playlist === 'everywhere', 'a on the field');
    expect(b.audio.playlist).toBe('town-day');

    // A boss intro: everyone in the instance hears it, nobody elsewhere does.
    const done = await ts.server.commands.execute(
      'audio.music',
      { playlist: 'boss', spaceId: field },
      { kind: 'console', roles: [] },
    );
    expect(done).toEqual({ ok: true, output: 'playing boss' });
    await settle(() => a.audio.playlist === 'boss', 'boss music');
    expect(a.out.songs.at(-1)).toEqual({
      tracks: [{ src: '/content/audio/bgm.boss.ogg', volume: 0.8 }],
      crossfadeMs: 0,
      shuffle: false,
    });
    // Someone arriving during the fight hears it too.
    worldApi.moveTo(b.entity, field, { x: 120, y: 100 });
    await settle(() => b.audio.playlist === 'boss', 'b hears the boss');

    api.setMusic({ spaceId: field }, null);
    await settle(
      () => a.audio.playlist === 'everywhere' && b.audio.playlist === 'everywhere',
      'music restored',
    );
    expect(() => api.setMusic({ spaceId: field }, 'nope')).toThrow('unknown playlist nope');
    a.client.close();
    b.client.close();
  });

  it('chooses again after a publish', async () => {
    const p = await player();
    const a = { author: 'test' };
    await ts.server.content.saveDraft(
      playlists,
      list({ key: 'town-day', map: 1, tracks: ['bgm.winter'], priority: 5 }),
      a,
    );
    expect((await ts.server.content.publish(a)).issues).toEqual([]);
    await settle(() => p.out.song?.[0] === '/content/audio/bgm.winter.ogg', 'new tracks');
    expect(p.audio.playlist).toBe('town-day');
    p.client.close();
  });
});

describe('sounds', () => {
  it('plays a sound for a player, a region, a map or everyone', async () => {
    const a = await player();
    const b = await player();
    const town = worldApi.field(1).id;
    worldApi.moveTo(a.entity, town, { x: 40, y: 40 });
    await settle(() => a.audio.playlist === 'market', 'a in the market');
    const run = (params: Record<string, unknown>) =>
      ts.server.commands.execute(
        'audio.play',
        { id: 'sfx.bell', ...params },
        {
          kind: 'console',
          roles: [],
        },
      );
    expect(await run({ characterId: b.characterId })).toEqual({
      ok: true,
      output: '1 heard sfx.bell',
    });
    expect(await run({ to: 'region', spaceId: town, regionId: 7 })).toMatchObject({
      output: '1 heard sfx.bell',
    });
    expect(await run({ to: 'map', spaceId: town })).toMatchObject({ output: '2 heard sfx.bell' });
    expect(await run({ to: 'everyone' })).toMatchObject({ output: '2 heard sfx.bell' });
    expect(await run({ id: 'sfx.nope', to: 'everyone' })).toEqual({
      ok: false,
      error: 'unknown audio id sfx.nope',
    });
    await settle(() => a.out.sounds.length === 3 && b.out.sounds.length === 3, 'sounds');
    expect(b.out.sounds[0]).toEqual({
      src: '/content/audio/sfx.bell.ogg',
      volume: 1,
      loop: false,
      category: 'effects',
      rate: 1, // halfway between 0.9 and 1.1
    });
    a.client.close();
    b.client.close();
  });

  it('a script plays for its own player; positional sounds fade with distance', async () => {
    const p = await player();
    const caller = {
      kind: 'script' as const,
      roles: [],
      script: {
        runId: 'r1',
        source: 'test',
        characterId: p.characterId,
        entity: p.entity,
        spaceId: worldApi.field(1).id,
      },
    };
    p.audio.setListener(400, 200);
    for (const x of [400, 720, 1100]) {
      const r = await ts.server.commands.execute(
        'audio.play',
        { id: 'sfx.bell', x, y: 200 },
        caller,
      );
      expect(r).toEqual({ ok: true, output: '1 heard sfx.bell' });
    }
    await settle(() => p.out.sounds.length === 2, 'positional sounds');
    // Full volume at the listener, half at half the hearing radius, nothing beyond it.
    expect(p.out.sounds.map((s) => s.volume)).toEqual([1, 0.5]);
    p.client.close();
  });
});

describe('content', () => {
  it('rejects playlists naming missing or non-music audio and unknown conditions', async () => {
    const a = { author: 'test' };
    await ts.server.content.saveDraft(
      playlists,
      list({
        key: 'broken',
        tracks: ['bgm.gone', 'sfx.bell'],
        condition: { condition: 'calendar.moon' },
      }),
      a,
    );
    await ts.server.content.saveDraft(
      audioDefs,
      def({ id: 'bgm.odd', pitch_min: 2, pitch_max: 1 }),
      a,
    );
    const result = await ts.server.content.publish(a);
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => `${i.key}: ${i.message}`).sort()).toEqual([
      'bgm.odd: pitch_min is greater than pitch_max',
      "broken: condition: unknown condition 'calendar.moon' (is its module enabled?)",
      'broken: sfx.bell is sfx, not music (bgm)',
      'broken: unknown audio id bgm.gone',
    ]);
  });

  it('serves the definitions the client maps ids with', async () => {
    const res = await fetch(ts.server.url('/api/audio/defs'));
    const body = (await res.json()) as { defs: ClientAudioDef[] };
    expect(body.defs.find((d) => d.id === 'sfx.bell')).toEqual({
      id: 'sfx.bell',
      asset: 'audio/sfx.bell.ogg',
      kind: 'sfx',
      category: null,
      loop: false,
      volume: 1,
      pitch_min: 0.9,
      pitch_max: 1.1,
      memory: 'preload',
    });
    expect(body.defs).toHaveLength(7);
  });
});

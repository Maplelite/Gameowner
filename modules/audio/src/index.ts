import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type Caller,
  type ModuleContext,
} from '@mmorpg/sdk';
import { audioDefs, playlists } from './content.js';
import { musicChanged, soundPlayed } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { AudioService, type MusicTarget, type SoundTarget } from './service.js';
import { settingsSchema } from './settings.js';

export { audioDefs, CATEGORIES, categoryOf, playlists } from './content.js';
export type { AudioDef, Category, Playlist } from './content.js';
export { musicChanged, soundPlayed } from './messages.js';
export { AudioService, type MusicTarget, type SoundTarget } from './service.js';
export { AudioClient } from './client.js';
export type { AudioClientOptions, AudioNet, AudioOut, ClientAudioDef } from './client.js';
export { settingsSchema as audioSettingsSchema } from './settings.js';

export type AudioApi = AudioService;

const services = new WeakMap<ModuleContext, AudioService>();
const serviceOf = (ctx: ModuleContext): AudioService => {
  let s = services.get(ctx);
  if (!s) services.set(ctx, (s = new AudioService(ctx)));
  return s;
};

/** Targets for the play commands; a script caller's player and map fill in what is left out. */
const targetParams = {
  to: z.enum(['player', 'map', 'region', 'everyone']).default('player'),
  characterId: z.number().int().positive().optional(),
  spaceId: z.string().optional(),
  regionId: z.number().int().positive().optional(),
};

function characterOf(p: { characterId?: number }, caller: Caller): number {
  const id = p.characterId ?? caller.script?.characterId ?? undefined;
  if (id === undefined || id === null) throw new Error('characterId is required');
  return id;
}

function spaceOf(p: { spaceId?: string }, caller: Caller): string {
  const id = p.spaceId ?? caller.script?.spaceId ?? undefined;
  if (!id) throw new Error('spaceId is required');
  return id;
}

export default defineModule<AudioApi>({
  manifest: {
    id: 'audio',
    version: '0.1.0',
    layer: 'foundation',
    tables: TABLES,
  },

  register(ctx) {
    const service = serviceOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema, { restart: ['refreshSeconds'] });
    ctx.content.register(audioDefs);
    ctx.content.register(playlists);
    ctx.protocol.register(musicChanged);
    ctx.protocol.register(soundPlayed);

    // Playlists name music that exists and conditions that exist.
    ctx.content.addValidator('audio.playlists', (v) => {
      const defs = new Map(v.rows(audioDefs).map((d) => [d.id, d]));
      for (const p of v.rows(playlists)) {
        for (const track of p.tracks) {
          const def = defs.get(track);
          if (!def) v.error(`unknown audio id ${track}`, p.key);
          else if (def.kind !== 'bgm') v.error(`${track} is ${def.kind}, not music (bgm)`, p.key);
        }
        if (p.condition) {
          for (const issue of ctx.conditions.validate(p.condition)) {
            v.error(`condition: ${issue.message}`, p.key);
          }
        }
      }
    });

    ctx.events.on(standardEvents.mapChanged, (p) => service.mapChanged(p));
    ctx.events.on(standardEvents.regionEntered, (p) => service.regionChanged(p, true));
    ctx.events.on(standardEvents.regionExited, (p) => service.regionChanged(p, false));
    ctx.events.on(standardEvents.characterEnteredWorld, (p) =>
      service.enteredWorld(p.characterId, p.connectionId),
    );
    ctx.events.on(standardEvents.characterLeftWorld, (p) => service.leftWorld(p.characterId));
    ctx.events.on(coreEvents.connectionClosed, (p) => service.connectionClosed(p.connectionId));
    ctx.events.on(coreEvents.spaceDestroyed, (p) => service.spaceDestroyed(p.spaceId));
    ctx.events.on(coreEvents.contentActivated, () => service.refresh());

    ctx.commands.register({
      name: 'audio.play',
      description: 'Play a sound for a player, a map, a region of a map, or everyone',
      contexts: ['console', 'gm', 'script'],
      permission: 'audio.play',
      params: z.object({
        id: z.string().min(1),
        ...targetParams,
        x: z.number().optional(),
        y: z.number().optional(),
      }),
      run: (p, caller) => {
        let target: SoundTarget;
        if (p.to === 'player') target = { characterId: characterOf(p, caller) };
        else if (p.to === 'everyone') target = { everyone: true };
        else if (p.to === 'map') target = { spaceId: spaceOf(p, caller) };
        else {
          if (p.regionId === undefined) throw new Error('regionId is required');
          target = { spaceId: spaceOf(p, caller), regionId: p.regionId };
        }
        const at = p.x !== undefined && p.y !== undefined ? { x: p.x, y: p.y } : undefined;
        return `${service.play(target, p.id, at)} heard ${p.id}`;
      },
    });
    ctx.commands.register({
      name: 'audio.music',
      description:
        'Play a playlist for a player or everyone on a map instead of its own music; no playlist goes back',
      contexts: ['console', 'gm', 'script'],
      permission: 'audio.play',
      params: z.object({
        playlist: z.string().min(1).nullable().default(null),
        to: z.enum(['player', 'map']).default('map'),
        characterId: z.number().int().positive().optional(),
        spaceId: z.string().optional(),
      }),
      run: (p, caller) => {
        const target: MusicTarget =
          p.to === 'player'
            ? { characterId: characterOf(p, caller) }
            : { spaceId: spaceOf(p, caller) };
        service.setMusic(target, p.playlist ?? null);
        return !p.playlist ? 'music restored' : `playing ${p.playlist}`;
      },
    });

    // The client maps the ids the server sends to assets with these.
    ctx.http.route({
      method: 'GET',
      path: '/defs',
      handler: () => ({
        status: 200,
        body: {
          version: ctx.content.activeVersion,
          defs: [...ctx.content.snapshot().all(audioDefs).values()].map((d) => ({
            id: d.id,
            asset: d.asset,
            kind: d.kind,
            category: d.category,
            loop: d.loop,
            volume: d.volume,
            pitch_min: d.pitch_min,
            pitch_max: d.pitch_max,
            memory: d.memory,
          })),
        },
      }),
    });
  },

  api: (ctx) => serviceOf(ctx),

  async start(ctx) {
    const service = serviceOf(ctx);
    const settings = await service.loadSettings();
    ctx.settings.watch(async () => {
      await service.loadSettings();
    });
    ctx.jobs.every('refresh', settings.refreshSeconds * 1000, async () => {
      service.refresh();
    });
  },
});

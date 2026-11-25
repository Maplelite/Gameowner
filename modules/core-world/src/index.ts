import {
  checkRoofs,
  circleBlocked,
  coreEvents,
  decodeChunks,
  defineModule,
  MapFormatError,
  STARTER_MAP,
  STARTER_TILE_COUNT,
  TILE_LAYERS,
  tileCellOf,
  tileSetOf,
  z,
  type MapGrid,
  type ModuleContext,
} from '@mmorpg/sdk';
import {
  loadingTips,
  mapChunks,
  mapObjects,
  maps,
  objectSets,
  portals,
  regions,
  tilesets,
} from './content.js';
import { migrations, TABLES } from './migrations.js';
import { settingsSchema, type WorldSettings } from './settings.js';
import { MAP_SPACE, WorldService } from './world.js';

import { portalRefused, PORTAL_STRINGS, SCREEN_STRINGS, usePortal } from './messages.js';
export {
  atmosphereSchema,
  chunkRows,
  loadingTips,
  mapChunks,
  mapObjects,
  maps,
  objectSets,
  portals,
  regions,
  tilesets,
} from './content.js';
export type {
  Atmosphere,
  LoadingTipRow,
  MapChunkRow,
  MapObjectRow,
  MapRow,
  ObjectSetRow,
  PortalRow,
  RegionRow,
  TilesetRow,
} from './content.js';
export { MAP_SPACE, WorldService } from './world.js';
export { MapPayloads, type MapPayload } from './payload.js';
export { settingsSchema as worldSettingsSchema } from './settings.js';
export { portalRefused, PORTAL_STRINGS, SCREEN_STRINGS, usePortal } from './messages.js';
export type {
  EntryRule,
  GroundFn,
  MapInstance,
  MapPoint,
  EntryRoute,
  Position,
  PortalResult,
  PortalRoute,
  RouteResult,
  ReturnRule,
  WorldCopy,
} from './world.js';

export type WorldApi = WorldService;

/** What core-world uses from p2d when it is enabled (an optional dependency). */
interface P2dLike {
  surfaceZ(grid: MapGrid, x: number, y: number): number;
  checkHeights(grid: MapGrid): { tx: number; ty: number; message: string }[];
}

/**
 * The body a portal's user must fit: movement's default radius (8 pixels). A player uses a
 * portal with its centre within the portal's radius, and its body never overlaps a solid
 * cell, so that is where the body must fit.
 */
const PORTAL_BODY = 8;

/** Whether no body fits anywhere within a portal's radius, so no one can use it. */
function walledIn(grid: MapGrid | undefined, p: { x: number; y: number; radius: number }): boolean {
  if (!grid) return false;
  // Centres within the radius, 2 pixels apart (coarser for a wide portal).
  const step = Math.max(2, p.radius / 24);
  for (let dy = -p.radius; dy <= p.radius; dy += step) {
    for (let dx = -p.radius; dx <= p.radius; dx += step) {
      if (dx * dx + dy * dy > p.radius * p.radius) continue;
      if (!circleBlocked(grid, p.x + dx, p.y + dy, PORTAL_BODY)) return false;
    }
  }
  return true;
}

const services = new WeakMap<ModuleContext, WorldService>();
/** The tips a new game starts with (seeded as content, so the editor can change them). */
const SEEDED_TIPS: Record<string, string> = {
  'core-world.tip.walk': 'Walk with WASD or the arrow keys.',
  'core-world.tip.portal': 'Stand by a portal and press E to go through it.',
  'core-world.tip.signal':
    'Lost your signal? Come back within 30 seconds and you are right where you left off.',
};

const settingsOf = new WeakMap<ModuleContext, WorldSettings>();

const worldOf = (ctx: ModuleContext): WorldService => {
  let s = services.get(ctx);
  if (!s) services.set(ctx, (s = new WorldService(ctx)));
  return s;
};

export default defineModule<WorldApi>({
  manifest: {
    id: 'core-world',
    version: '0.1.0',
    layer: 'foundation',
    optional: { p2d: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const world = worldOf(ctx);
    ctx.db.registerMigrations(migrations);
    // The seeded map's name; a game's own maps get their text in the editor's Text panel.
    ctx.strings.register({
      'core-world.map.starter': 'Starter field',
      ...PORTAL_STRINGS,
      ...SCREEN_STRINGS,
      ...SEEDED_TIPS,
    });
    ctx.settings.register(settingsSchema);
    // A player uses the portal it stands by; the server checks range and requirement again.
    ctx.protocol.register(usePortal);
    ctx.protocol.register(portalRefused);
    ctx.protocol.on(usePortal, (conn, { portal }) => {
      const entity = conn.view?.entity;
      if (entity === undefined) return;
      // Routes (dungeons) may take their time; the result is told when it comes.
      void world
        .usePortalRouted(entity, portal)
        .then((result) => {
          if (result.ok) return;
          conn.send(portalRefused, {
            reason: result.reason,
            // A route names its own string; so does an entry rule (`factions.side_barred`).
            messageKey:
              'messageKey' in result
                ? result.messageKey
                : result.reason.includes('.')
                  ? result.reason
                  : `core-world.portal.${result.reason}`,
          });
        })
        .catch((err: unknown) => ctx.log.error('a portal route failed', { err: String(err) }));
    });
    ctx.content.register(maps);
    ctx.content.register(mapChunks);
    ctx.content.register(regions);
    ctx.content.register(portals);
    ctx.content.register(tilesets);
    ctx.content.register(objectSets);
    ctx.content.register(mapObjects);
    ctx.content.register(loadingTips);

    // Every map decodes; regions, portals and chunks point at real maps and places.
    ctx.content.addValidator('core-world.maps', (v) => {
      const mapRows = new Map(v.rows(maps).map((m) => [m.id, m]));
      const regionRows = v.rows(regions);
      const tilesetRows = new Map(v.rows(tilesets).map((t) => [t.key, t]));
      const tilesetKeys = new Set(tilesetRows.keys());
      const regionIds = new Set(regionRows.map((r) => `${r.map}:${r.id}`));
      const grids = new Map<number, MapGrid>();
      const chunksByMap = new Map<number, (typeof mapChunks.schema._output)[]>();
      for (const c of v.rows(mapChunks)) {
        if (!mapRows.has(c.map)) v.error(`unknown map ${c.map}`, c.key);
        else chunksByMap.set(c.map, [...(chunksByMap.get(c.map) ?? []), c]);
      }
      const p2d = ctx.modules.api<P2dLike>('p2d');
      for (const m of mapRows.values()) {
        try {
          const grid = decodeChunks(
            { width: m.width, height: m.height, tileSize: m.tile_size },
            (chunksByMap.get(m.id) ?? []).map((c) => ({
              layer: c.layer as never,
              cx: c.cx,
              cy: c.cy,
              data: c.data,
            })),
          );
          grids.set(m.id, grid);
          const used = new Set<number>();
          for (const id of grid.region) if (id) used.add(id);
          for (const id of used) {
            if (!regionIds.has(`${m.id}:${id}`)) {
              v.error(
                `the region layer uses region ${id}, which is not a region of this map`,
                String(m.id),
              );
            }
          }
          for (const issue of p2d?.checkHeights(grid) ?? []) {
            v.warning(`tile ${issue.tx},${issue.ty}: ${issue.message}`, String(m.id));
          }
          // Roofs (B2.18) stay within the height range and have roof tiles to show.
          for (const issue of checkRoofs(grid)) {
            const text = `tile ${issue.tx},${issue.ty}: ${issue.message}`;
            if (issue.error) v.error(text, String(m.id));
            else v.warning(text, String(m.id));
          }
          // Every tile painted, walls and roofs included, is a cell of a tileset the map lists.
          const counts = m.tilesets.map((key) => {
            const set = key === '' ? null : tilesetRows.get(key);
            return set ? set.columns * set.rows : key === '' ? STARTER_TILE_COUNT : 0;
          });
          for (const layer of [...TILE_LAYERS, 'wall'] as const) {
            const ids = layer === 'wall' ? grid.wall : grid.tiles[layer];
            for (let at = 0; at < ids.length; at++) {
              const id = ids[at]!;
              if (id === 0) continue;
              const where = `tile ${at % m.width},${Math.floor(at / m.width)}: ${layer} tile`;
              const index = tileSetOf(id);
              const cell = tileCellOf(id);
              if (index >= counts.length) {
                v.error(
                  `${where} ${id} is from tileset ${index}, which the map does not list`,
                  String(m.id),
                );
                break;
              }
              // A tileset that is missing is reported once, below.
              if (counts[index]! > 0 && (cell < 1 || cell > counts[index]!)) {
                v.error(
                  `${where} ${id} is outside the tileset (${counts[index]} tiles)`,
                  String(m.id),
                );
                break;
              }
            }
          }
        } catch (err) {
          if (!(err instanceof MapFormatError)) throw err;
          v.error(`map data: ${err.message}`, String(m.id));
        }
        m.tilesets.forEach((key, at) => {
          if (key !== '' && !tilesetKeys.has(key)) v.error(`unknown tileset ${key}`, String(m.id));
          if (m.tilesets.indexOf(key) !== at) {
            v.error(`tileset ${key || 'starter'} is listed twice`, String(m.id));
          }
        });
        if (m.return_map !== null && !mapRows.has(m.return_map)) {
          v.error(`unknown return map ${m.return_map}`, String(m.id));
        }
        if (m.parent !== null) {
          if (!mapRows.has(m.parent)) {
            v.error(`the map is listed inside map ${m.parent}, which does not exist`, String(m.id));
          } else {
            // Walk up the parents: meeting this map again means it is inside itself.
            const seen = new Set<number>([m.id]);
            for (
              let up: number | null = m.parent;
              up !== null;
              up = mapRows.get(up)?.parent ?? null
            ) {
              if (seen.has(up)) {
                v.error(
                  `the map is listed inside itself (through map ${up}); move one of the maps in the loop to the top level`,
                  String(m.id),
                );
                break;
              }
              seen.add(up);
            }
          }
        }
        if (m.spawn_x >= m.width * m.tile_size || m.spawn_y >= m.height * m.tile_size) {
          v.error('the spawn point is outside the map', String(m.id));
        }
        for (const p of m.atmosphere.particles) {
          if (p.region !== 0 && !regionIds.has(`${m.id}:${p.region}`)) {
            v.error(
              `${p.kind} drift in region ${p.region}, which is not a region of this map`,
              String(m.id),
            );
          }
        }
      }
      const sets = new Map(v.rows(objectSets).map((s) => [s.key, s]));
      for (const o of v.rows(mapObjects)) {
        const key = String(o.id);
        const m = mapRows.get(o.map);
        const set = sets.get(o.set);
        if (!m) v.error(`unknown map ${o.map}`, key);
        else if (o.x >= m.width * m.tile_size || o.y >= m.height * m.tile_size) {
          v.error('the object is outside its map', key);
        }
        if (!set) v.error(`unknown object set ${o.set}`, key);
        else if (!set.objects.some((x) => x.id === o.object)) {
          v.error(`object set ${o.set} has no object ${o.object}`, key);
        }
      }
      for (const r of regionRows)
        if (!mapRows.has(r.map)) v.error(`unknown map ${r.map}`, String(r.id));
      for (const t of v.rows(loadingTips)) {
        if (!t.text) v.error('the tip has no text', String(t.id));
        if (t.map !== null && !mapRows.has(t.map)) v.error(`unknown map ${t.map}`, String(t.id));
      }
      for (const p of v.rows(portals)) {
        const key = String(p.id);
        const from = mapRows.get(p.map);
        const to = mapRows.get(p.target_map);
        if (!from) v.error(`unknown map ${p.map}`, key);
        else if (p.x >= from.width * from.tile_size || p.y >= from.height * from.tile_size) {
          v.error('the portal is outside its map', key);
        } else if (walledIn(grids.get(from.id), p)) {
          // A door's portal stands on the open ground in front of it, within reach.
          v.error('no one can reach the portal: no player fits within its radius', key);
        }
        if (!to) v.error(`unknown target map ${p.target_map}`, key);
        else if (p.target_x >= to.width * to.tile_size || p.target_y >= to.height * to.tile_size) {
          v.error('the target point is outside the target map', key);
        } else if (grids.get(to.id)?.solidAt(p.target_x, p.target_y)) {
          v.error('the target point is inside a wall', key);
        }
        if (p.requirement !== null) {
          for (const issue of ctx.conditions.validate(p.requirement)) {
            v.error(`requirement: ${issue.message}`, key);
          }
        }
      }
    });

    // The client draws a map from its layers. Players on a field map that has not switched
    // to the newest content yet (Review D18) get the version they walk on. The payload's
    // hash is its ETag (B3.10b): the client keeps it on the device by that hash, and a
    // browser that asks again with it gets 304. With `?hash=` (the hash sessions sent the
    // player) it is the version of the space the player is in, which an instance that kept
    // its version may not share with the field. A test play's private copy (B4.8b) is seen
    // by its members only: to anyone else an unpublished map is not found.
    ctx.http.route({
      method: 'GET',
      path: '/maps/:id',
      handler: (req) => {
        const id = Number(req.params.id);
        const hash = typeof req.query.hash === 'string' ? req.query.hash : undefined;
        const viewer = req.session?.accountId ?? null;
        const spaces = world
          .list()
          .filter((i) => i.mapId === id && world.canSee(i.space.id, viewer));
        const asked = hash
          ? spaces.map((i) => world.payloads.get(i.snapshot, id)).find((p) => p?.hash === hash)
          : undefined;
        // A live field first; a member's copy when only the copy has the map.
        const open =
          spaces.find((i) => i.kind === 'field' && i.copy === null) ??
          spaces.find((i) => i.kind === 'field');
        const payload = asked ?? world.payloads.get(open?.snapshot ?? ctx.content.snapshot(), id);
        if (!payload) return { status: 404, body: { error: 'not_found' } };
        const etag = `"${payload.hash}"`;
        // Asked again each time (the version a field runs on can change), never sent twice.
        const headers = { etag, 'cache-control': 'no-cache' };
        if (req.headers['if-none-match'] === etag) return { status: 304, headers };
        return {
          status: 200,
          headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
          body: payload.json,
        };
      },
    });

    // What the login, character select and loading screens show (B3.10b; owner,
    // title-loading-logo): a real map of the game behind the game's name (or an uploaded
    // logo), and the loading tips.
    ctx.http.route({
      method: 'GET',
      path: '/screens',
      handler: () => {
        const settings = settingsOf.get(ctx) ?? settingsSchema.parse({});
        const snapshot = ctx.content.snapshot();
        const all = [...snapshot.all(maps).values()];
        const map =
          (settings.titleMap ? snapshot.get(maps, settings.titleMap) : undefined) ??
          all.reduce<(typeof all)[number] | undefined>(
            (a, m) => (!a || m.id < a.id ? m : a),
            undefined,
          );
        const open =
          map &&
          world.list().find((i) => i.mapId === map.id && i.kind === 'field' && i.copy === null);
        const payload = map && world.payloads.get(open?.snapshot ?? snapshot, map.id);
        return {
          status: 200,
          headers: { 'cache-control': 'no-cache' },
          body: {
            title: map && payload ? { map: map.id, hash: payload.hash, name: map.name } : null,
            logo: settings.titleLogo ? `/assets/${settings.titleLogo}` : null,
            tips: [...snapshot.all(loadingTips).values()]
              .sort((a, b) => a.id - b.id)
              .map((t) => ({ text: t.text, map: t.map })),
          },
        };
      },
    });

    ctx.events.on(coreEvents.contentActivated, () => world.onContentActivated());
    ctx.scheduler.addSystem({
      name: 'core-world.regions',
      phase: 'post-simulate',
      spaceKinds: [MAP_SPACE],
      run: (_tick, space) => {
        if (space) world.updateRegions(space);
      },
    });
    ctx.interest.trackPositions(world.positions, (p) => p);

    ctx.commands.register({
      name: 'world.refresh',
      description: 'Move everyone on a field map into a fresh space on the active content version',
      permission: 'world.refresh',
      params: z.object({ map: z.number().int().positive() }),
      run: ({ map }) => {
        const space = world.refresh(map);
        return `map ${map} runs on content version ${space.contentVersion} (${space.world.size} entities)`;
      },
    });
    ctx.commands.register({
      name: 'world.spaces',
      description: 'List open map spaces',
      permission: 'world.refresh',
      params: z.object({}),
      run: () =>
        world
          .list()
          .map(
            (i) =>
              `${i.space.id} map ${i.mapId} ${i.kind}${i.copy ? ' (test play)' : ''} v${i.snapshot.versionId}${i.stale ? ' (stale)' : ''}: ${i.space.world.size} entities`,
          )
          .join('\n') || 'no map spaces',
    });
  },

  api: (ctx) => worldOf(ctx),

  /** A new game gets the starter field as map 1, so there is somewhere to walk. */
  async seed(ctx) {
    if ((await ctx.content.drafts(maps)).length > 0) return;
    const author = { author: 'seed' };
    // Map 1 is the starter map itself (shared/src/map/maps/starter.json), lane and all, so the
    // game starts on a map the editor can open and change — not on geometry made up in code.
    await ctx.content.saveDraft(
      maps,
      maps.schema.parse({
        id: STARTER_MAP.id,
        name: STARTER_MAP.name,
        width: STARTER_MAP.width,
        height: STARTER_MAP.height,
        tile_size: STARTER_MAP.tileSize,
        spawn_x: STARTER_MAP.spawn.x,
        spawn_y: STARTER_MAP.spawn.y,
        level: STARTER_MAP.level,
      }),
      author,
    );
    let id = 0;
    for (const text of Object.keys(SEEDED_TIPS)) {
      await ctx.content.saveDraft(loadingTips, { id: ++id, text, map: null }, author);
    }
  },

  async start(ctx) {
    const p2d = ctx.modules.api<P2dLike>('p2d');
    if (p2d) worldOf(ctx).ground = (grid, x, y) => p2d.surfaceZ(grid, x, y);
    const load = async () => void settingsOf.set(ctx, await ctx.settings.get(settingsSchema));
    await load();
    ctx.settings.watch(load);
  },
});

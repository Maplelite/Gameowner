import { createHash } from 'node:crypto';
import type { ContentSnapshot, ModuleContext } from '@mmorpg/sdk';
import { mapChunks, mapObjects, maps, objectSets, portals, tilesets } from './content.js';

/** A map as the client downloads it, with the hash it is kept under on the device. */
export interface MapPayload {
  /** sha256 of what the map draws with, the same across versions that did not change it. */
  hash: string;
  /** The JSON body: `version`, `hash`, the map row, chunks, tilesets, objects and portals. */
  json: string;
}

/**
 * Builds what the client needs to draw a map on a content version (B3.10b): only that map's
 * chunks, its tilesets and the object sets it uses, with asset URLs by content hash. Each is
 * built once per version and hashed without the version, so a publish that did not touch a
 * map keeps its hash and players keep the copy on their device (design 2.26.4).
 */
export class MapPayloads {
  /** Per loaded snapshot, so they go with it once no space runs on it. */
  private readonly built = new WeakMap<ContentSnapshot, Map<number, MapPayload>>();

  constructor(private readonly ctx: ModuleContext) {}

  get(snapshot: ContentSnapshot, mapId: number): MapPayload | undefined {
    let built = this.built.get(snapshot);
    if (!built) this.built.set(snapshot, (built = new Map()));
    const cached = built.get(mapId);
    if (cached) return cached;
    const map = Number.isInteger(mapId) ? snapshot.get(maps, mapId) : undefined;
    if (!map) return undefined;
    const chunks = [...snapshot.all(mapChunks).values()]
      .filter((c) => c.map === mapId)
      .map((c) => ({
        layer: c.layer,
        cx: c.cx,
        cy: c.cy,
        data: Buffer.from(c.data).toString('base64'),
      }));
    // In the map's order: a tile's set is its place here. The starter tileset is null.
    const sets = map.tilesets.map((key) => {
      const tileset = key ? snapshot.get(tilesets, key) : undefined;
      return tileset && { ...tileset, url: this.ctx.assets.url(tileset.image, tileset.image_mime) };
    });
    const objects = [...snapshot.all(mapObjects).values()].filter((o) => o.map === mapId);
    const setKeys = new Set(objects.map((o) => o.set));
    const objectSetRows = [...setKeys].flatMap((k) => {
      const set = snapshot.get(objectSets, k);
      return set ? [{ ...set, url: this.ctx.assets.url(set.image, set.image_mime) }] : [];
    });
    const body = {
      map,
      chunks,
      tilesets: sets.map((t) => t || null),
      objects: objects.map((o) => ({ set: o.set, object: o.object, x: o.x, y: o.y })),
      objectSets: objectSetRows,
      // Where the client offers the portal button; the server checks again on use. The
      // target's name lets the loading screen say where the player is going.
      portals: [...snapshot.all(portals).values()]
        .filter((p) => p.map === mapId)
        .map((p) => ({
          id: p.id,
          x: p.x,
          y: p.y,
          radius: p.radius,
          label: p.label,
          target_map: p.target_map,
          target_name: snapshot.get(maps, p.target_map)?.name ?? '',
        })),
    };
    const content = JSON.stringify(body);
    const hash = createHash('sha256').update(content).digest('hex');
    const payload = {
      hash,
      json: `{"version":${snapshot.versionId},"hash":"${hash}",${content.slice(1)}`,
    };
    built.set(mapId, payload);
    return payload;
  }
}

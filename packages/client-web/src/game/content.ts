import * as THREE from 'three';
import { assetHash, ContentCache, type BlobStore } from '@mmorpg/client-core';
import type { AtmosphereData, ObjectSetData, TilesetData } from '@mmorpg/render-core';
import type { LevelData } from '@mmorpg/shared';
import { ApiError } from './api.js';

/** A map as core-world serves it: its layers, its tileset and its placed objects. */
export interface MapPayload {
  /** The content version it was built on, and the hash it is kept under on the device. */
  version: number;
  hash: string;
  map: {
    id: number;
    /** String key of the map's name, for the loading screen. */
    name: string;
    width: number;
    height: number;
    tile_size: number;
    /** Tilt-shift by screen band (B2.9). */
    tilt_shift?: boolean;
    /** Fog, sun, shadows, glow, depth of field and particles (B2.17). */
    atmosphere?: AtmosphereData;
    /** The map's lane (side view): its footholds and ropes, in pixels. */
    level?: LevelData;
    /** The map's sky, furthest layer first: a colour that scrolls slower than the level. */
    background?: { color: string; parallax: number; distance: number }[];
    spawn_x: number;
    spawn_y: number;
  };
  chunks: { layer: string; cx: number; cy: number; data: string }[];
  /**
   * The map's tilesets in order (a tile's set is its place here); null is the starter
   * tileset. Maps kept on a device before maps had several carry `tileset` instead.
   */
  tilesets?: ((TilesetData & { url: string }) | null)[];
  tileset?: (TilesetData & { url: string }) | null;
  objects: { set: string; object: string; x: number; y: number }[];
  objectSets: (ObjectSetData & { url: string })[];
  portals: PortalInfo[];
}

/** A portal as the client needs it: where, how near, what it says and where it leads. */
export interface PortalInfo {
  id: number;
  x: number;
  y: number;
  radius: number;
  /** String key; empty for a plain portal. */
  label: string;
  target_map: number;
  /** String key of the target map's name, for the loading screen. */
  target_name?: string;
}

/** What the title and loading screens show (core-world's `/screens`). */
export interface Screens {
  /** The map behind the login and character screens, and the hash it is kept under. */
  title: { map: number; hash: string; name: string } | null;
  /** An uploaded logo in place of the game's name set in the title font. */
  logo: string | null;
  /** Loading tips: string keys, for every map (null) or for one. */
  tips: { text: string; map: number | null }[];
}

/**
 * One load's progress for the loading screen (B3.10b): steps of equal weight, and how far
 * the running download is. Steps found later (a map's tileset and object sets) hold the bar
 * where it is rather than move it back; it reaches 1 when every step is done.
 */
export class Progress {
  private done = 0;
  private part = 0;
  private shown = 0;

  constructor(
    private total: number,
    private readonly report: (fraction: number) => void,
  ) {
    this.emit();
  }

  /** More steps found (a map's tileset and object sets, once its data is in). */
  add(steps: number): void {
    this.total += steps;
    this.emit();
  }

  /** The running step is this far along (0 to 1). */
  partly(fraction: number): void {
    this.part = Math.min(1, Math.max(0, fraction));
    this.emit();
  }

  step(): void {
    this.done = Math.min(this.total, this.done + 1);
    this.part = 0;
    this.emit();
  }

  get fraction(): number {
    return this.shown;
  }

  private emit(): void {
    const now = this.total > 0 ? Math.min(1, (this.done + this.part) / this.total) : 0;
    this.shown = Math.max(this.shown, now);
    this.report(this.shown);
  }
}

/** Downloads bytes, saying how far along it is when the server gives the size. */
export async function download(
  url: string,
  onFraction?: (fraction: number) => void,
): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new ApiError(0, 'offline', 'The server cannot be reached. Try again in a moment.');
  }
  if (!res.ok) throw new ApiError(res.status, `http_${res.status}`, `${url} did not load.`);
  const size = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !onFraction || size <= 0) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.byteLength;
    onFraction(loaded / size);
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

const MIME: Record<string, string> = {
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

/**
 * What a map needs, kept on the device (B3.10b; design 2.26.4): its data by the hash the
 * server gives, and its tileset and object sets by the hashes in their URLs. Only the map
 * being entered is downloaded; a second visit reads all of it from the device.
 */
export class DeviceContent {
  readonly cache: ContentCache;

  constructor(store: BlobStore) {
    this.cache = new ContentCache(store);
  }

  /** A map: from the device when `hash` is kept there, else downloaded and kept. */
  async map(mapId: number, hash: string | undefined, progress?: Progress): Promise<MapPayload> {
    const kept = hash ? await this.cache.read(`map:${hash}`) : undefined;
    if (kept) {
      try {
        return JSON.parse(new TextDecoder().decode(kept)) as MapPayload;
      } catch {
        // A damaged entry: downloaded again below.
      }
    }
    this.cache.stats.misses++;
    // The version the player is on, by its hash, even where it differs from the field's.
    const url = `/api/core-world/maps/${mapId}${hash ? `?hash=${encodeURIComponent(hash)}` : ''}`;
    const bytes = await download(url, (f) => progress?.partly(f));
    let payload: MapPayload;
    try {
      payload = JSON.parse(new TextDecoder().decode(bytes)) as MapPayload;
    } catch {
      throw new ApiError(502, 'bad_map', 'The map did not load. Try again in a moment.');
    }
    // Kept by the hash it came with: the server may have moved on since `hash` was sent.
    await this.cache.write(`map:${payload.hash}`, bytes);
    return payload;
  }

  /** A texture from a server asset URL, kept on the device by the hash in the URL. */
  async texture(url: string, progress?: Progress): Promise<THREE.Texture> {
    const hash = assetHash(url);
    const fetchIt = () => download(url, (f) => progress?.partly(f));
    const bytes = hash ? await this.cache.get(`asset:${hash}`, fetchIt) : await fetchIt();
    const ext = /\.([a-z0-9]+)(?:[?#].*)?$/.exec(url)?.[1] ?? 'png';
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: MIME[ext] ?? 'image/png' });
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await new THREE.TextureLoader().loadAsync(objectUrl);
    } finally {
      // The image is decoded and stays with the texture.
      URL.revokeObjectURL(objectUrl);
    }
  }
}

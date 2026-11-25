import type { CharacterRef, EntityId, ModuleContext } from '@mmorpg/sdk';
import { audioDefs, playlists, type Playlist } from './content.js';
import { musicChanged, soundPlayed } from './messages.js';
import { settingsSchema, type AudioSettings } from './settings.js';

/** A character in the world, as audio follows it through the standard events. */
interface Listener {
  characterId: number;
  entity: EntityId | null;
  spaceId: string;
  mapId: number;
  regions: Set<number>;
  connectionId: string | null;
  /** The music last sent, and to which connection, so a change is sent once. */
  sent?: { signature: string; connectionId: string };
}

/** Who hears a sound: one character, everyone on a map space (or in one of its regions), or all. */
export type SoundTarget =
  { characterId: number } | { spaceId: string; regionId?: number } | { everyone: true };

/** Who a music override applies to: one character, or everyone on a map space (a boss room). */
export type MusicTarget = { characterId: number } | { spaceId: string };

interface PlaylistIndex {
  versionId: number;
  global: Playlist[];
  byMap: Map<number, Playlist[]>;
}

/**
 * Chooses each player's music and sends play requests (design 2.25). The server never plays
 * audio: it names playlists and audio ids, and the client plays them. Music is chosen again
 * on a map or region change, on publish, when an override changes, and every
 * `refreshSeconds` so conditions such as the time of day apply without a map change.
 */
export class AudioService {
  private readonly listeners = new Map<number, Listener>();
  private readonly spaceOverrides = new Map<string, string>();
  private readonly characterOverrides = new Map<number, string>();
  private index: PlaylistIndex | undefined;
  private current: AudioSettings = settingsSchema.parse({});

  constructor(private readonly ctx: ModuleContext) {}

  async loadSettings(): Promise<AudioSettings> {
    this.current = await this.ctx.settings.get(settingsSchema);
    return this.current;
  }

  get settings(): AudioSettings {
    return this.current;
  }

  // ------------------------------------------------------------- following characters

  mapChanged(p: CharacterRef & { toSpaceId: string; mapId: number }): void {
    let l = this.listeners.get(p.characterId);
    if (!l) {
      l = {
        characterId: p.characterId,
        entity: null,
        spaceId: p.toSpaceId,
        mapId: p.mapId,
        regions: new Set(),
        connectionId: null,
      };
      this.listeners.set(p.characterId, l);
    }
    l.entity = p.entity ?? null;
    l.spaceId = p.toSpaceId;
    l.mapId = p.mapId;
    l.regions.clear();
    this.update(l);
  }

  regionChanged(p: CharacterRef & { spaceId: string; regionId: string }, entered: boolean): void {
    const l = this.listeners.get(p.characterId);
    if (!l || l.spaceId !== p.spaceId) return;
    if (entered) l.regions.add(Number(p.regionId));
    else l.regions.delete(Number(p.regionId));
    this.update(l);
  }

  enteredWorld(characterId: number, connectionId: string): void {
    const l = this.listeners.get(characterId);
    if (!l) return;
    l.connectionId = connectionId;
    this.update(l);
  }

  leftWorld(characterId: number): void {
    this.listeners.delete(characterId);
    this.characterOverrides.delete(characterId);
  }

  connectionClosed(connectionId: string): void {
    for (const l of this.listeners.values()) {
      if (l.connectionId === connectionId) {
        l.connectionId = null;
        l.sent = undefined;
      }
    }
  }

  spaceDestroyed(spaceId: string): void {
    this.spaceOverrides.delete(spaceId);
  }

  /**
   * Chooses everyone's music again, and finds each character's connection afresh (a
   * character taken over after a disconnect has a new one).
   */
  refresh(): void {
    const byCharacter = new Map<number, string>();
    for (const conn of this.ctx.connections.list()) {
      const id = conn.session.characterId;
      if (id !== null && id !== undefined) byCharacter.set(id, conn.id);
    }
    for (const l of this.listeners.values()) {
      l.connectionId = byCharacter.get(l.characterId) ?? null;
      this.update(l);
    }
  }

  // ------------------------------------------------------------------------ music

  private playlistIndex(): PlaylistIndex {
    const snapshot = this.ctx.content.snapshot();
    if (this.index?.versionId === snapshot.versionId) return this.index;
    const index: PlaylistIndex = { versionId: snapshot.versionId, global: [], byMap: new Map() };
    for (const p of snapshot.all(playlists).values()) {
      if (p.map === null) index.global.push(p);
      else index.byMap.set(p.map, [...(index.byMap.get(p.map) ?? []), p]);
    }
    this.index = index;
    return index;
  }

  /**
   * The playlist a character hears now: an override for the character or its space, else
   * the applicable playlist with the highest priority, then a region's before a map's
   * before a global one, then the lowest key.
   */
  choose(characterId: number): Playlist | undefined {
    const l = this.listeners.get(characterId);
    if (!l) return undefined;
    const snapshot = this.ctx.content.snapshot();
    const override = this.characterOverrides.get(characterId) ?? this.spaceOverrides.get(l.spaceId);
    if (override !== undefined) {
      const p = snapshot.get(playlists, override);
      if (p) return p;
    }
    const index = this.playlistIndex();
    let best: Playlist | undefined;
    let bestRank: [number, number] = [0, 0];
    for (const p of [...(index.byMap.get(l.mapId) ?? []), ...index.global]) {
      if (p.region !== null && !l.regions.has(p.region)) continue;
      const rank: [number, number] = [p.priority, p.region !== null ? 2 : p.map !== null ? 1 : 0];
      if (best) {
        const order = rank[0] - bestRank[0] || rank[1] - bestRank[1];
        if (order < 0 || (order === 0 && p.key > best.key)) continue;
      }
      if (
        p.condition &&
        !this.ctx.conditions.evaluate(p.condition, l.entity, {
          spaceId: l.spaceId,
          data: { characterId, mapId: l.mapId },
        })
      ) {
        continue;
      }
      best = p;
      bestRank = rank;
    }
    return best;
  }

  private update(l: Listener): void {
    if (!l.connectionId) return;
    const p = this.choose(l.characterId);
    const tracks = p?.tracks ?? [];
    const signature = JSON.stringify([p?.key ?? '', tracks, p?.shuffle ?? false]);
    if (l.sent?.signature === signature && l.sent.connectionId === l.connectionId) return;
    const conn = this.ctx.connections.get(l.connectionId);
    if (!conn) return;
    conn.send(musicChanged, {
      playlist: p?.key ?? '',
      tracks,
      shuffle: p?.shuffle ?? false,
      crossfadeMs: Math.min(p?.crossfade_ms ?? 2000, 65_535),
    });
    l.sent = { signature, connectionId: l.connectionId };
  }

  /** The playlist a character was last sent ('' for silence), for tests and the GM. */
  playing(characterId: number): string | undefined {
    const sent = this.listeners.get(characterId)?.sent;
    return sent && (JSON.parse(sent.signature) as [string])[0];
  }

  /**
   * Plays a playlist instead of the chosen one, for one character or a whole map space (a
   * boss intro for everyone in the instance). Null goes back to the chosen playlist.
   */
  setMusic(target: MusicTarget, playlist: string | null): void {
    if (playlist !== null && !this.ctx.content.snapshot().get(playlists, playlist)) {
      throw new Error(`unknown playlist ${playlist}`);
    }
    const set = <K>(map: Map<K, string>, key: K) =>
      playlist === null ? map.delete(key) : map.set(key, playlist);
    if ('characterId' in target) set(this.characterOverrides, target.characterId);
    else set(this.spaceOverrides, target.spaceId);
    for (const l of this.listeners.values()) {
      if (
        'characterId' in target
          ? l.characterId === target.characterId
          : l.spaceId === target.spaceId
      ) {
        this.update(l);
      }
    }
  }

  // ----------------------------------------------------------------------- sounds

  /** Plays a sound for a target; with a point, it fades with distance. Returns how many heard it. */
  play(target: SoundTarget, id: string, at?: { x: number; y: number }): number {
    if (!this.ctx.content.snapshot().get(audioDefs, id)) throw new Error(`unknown audio id ${id}`);
    let heard = 0;
    for (const l of this.listeners.values()) {
      if (!l.connectionId) continue;
      if ('characterId' in target) {
        if (l.characterId !== target.characterId) continue;
      } else if ('spaceId' in target) {
        if (l.spaceId !== target.spaceId) continue;
        if (target.regionId !== undefined && !l.regions.has(target.regionId)) continue;
      }
      const conn = this.ctx.connections.get(l.connectionId);
      if (!conn) continue;
      conn.send(soundPlayed, { id, at });
      heard++;
    }
    return heard;
  }
}

import type { MessageDef } from '@mmorpg/sdk';
import { categoryOf, type AudioDef, type Category } from './content.js';
import { musicChanged, soundPlayed } from './messages.js';

export { musicChanged, soundPlayed } from './messages.js';

/** The part of client-core's GameClient this needs. */
export interface AudioNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
}

/** The part of client-core's Audio interface this drives (Howler in client-web). */
export interface AudioOut {
  play(
    src: string,
    options?: { volume?: number; loop?: boolean; category?: Category; rate?: number },
  ): void;
  music(
    tracks: readonly { src: string; volume?: number }[],
    options: { crossfadeMs: number; shuffle: boolean },
  ): void;
}

/** A definition as GET /api/audio/defs serves it. */
export type ClientAudioDef = Pick<
  AudioDef,
  'id' | 'asset' | 'kind' | 'category' | 'loop' | 'volume' | 'pitch_min' | 'pitch_max' | 'memory'
>;

export interface AudioClientOptions {
  /** Prefix for asset paths, for example the content root's URL. */
  baseUrl?: string;
  /** A positional sound is silent this far from the listener, in pixels on the ground plane. */
  hearingRadius?: number;
  random?: () => number;
}

/**
 * The client half of audio (design 2.25): plays the music and sounds the server names, by
 * audio id, through the platform's Audio. Music that arrives before the definitions waits
 * for them. Positional sounds fade with ground-plane distance from the listener (the
 * camera target) and are not played beyond the hearing radius.
 */
export class AudioClient {
  /** The playlist playing now; '' is silence. */
  playlist: string | undefined;
  private defs = new Map<string, ClientAudioDef>();
  private pendingMusic: { tracks: string[]; shuffle: boolean; crossfadeMs: number } | undefined;
  private listener: { x: number; y: number } | undefined;
  private readonly opts: Required<AudioClientOptions>;

  constructor(
    net: AudioNet,
    private readonly out: AudioOut,
    options: AudioClientOptions = {},
  ) {
    this.opts = { baseUrl: '', hearingRadius: 640, random: Math.random, ...options };
    net.on(musicChanged, (m) => {
      this.playlist = m.playlist;
      this.pendingMusic = { tracks: m.tracks, shuffle: m.shuffle, crossfadeMs: m.crossfadeMs };
      if (this.defs.size > 0) this.startMusic();
    });
    net.on(soundPlayed, (m) => this.sound(m.id, m.at));
  }

  setDefs(defs: readonly ClientAudioDef[]): void {
    this.defs = new Map(defs.map((d) => [d.id, d]));
    if (this.pendingMusic) this.startMusic();
  }

  /** Where the listener stands: the camera target, usually the player. */
  setListener(x: number, y: number): void {
    this.listener = { x, y };
  }

  private url(asset: string): string {
    return /^[a-z]+:|^\//i.test(asset) ? asset : this.opts.baseUrl + asset;
  }

  private startMusic(): void {
    const m = this.pendingMusic!;
    this.pendingMusic = undefined;
    const tracks = m.tracks.flatMap((id) => {
      const def = this.defs.get(id);
      return def ? [{ src: this.url(def.asset), volume: def.volume }] : [];
    });
    this.out.music(tracks, { crossfadeMs: m.crossfadeMs, shuffle: m.shuffle });
  }

  /** Plays a sound by audio id; the server's sound requests come here too. */
  sound(id: string, at?: { x: number; y: number }): void {
    const def = this.defs.get(id);
    if (!def) return;
    let volume = def.volume;
    if (at && this.listener) {
      const d = Math.hypot(at.x - this.listener.x, at.y - this.listener.y);
      if (d >= this.opts.hearingRadius) return;
      volume *= 1 - d / this.opts.hearingRadius;
    }
    const rate = def.pitch_min + (def.pitch_max - def.pitch_min) * this.opts.random();
    this.out.play(this.url(def.asset), {
      volume,
      loop: def.loop,
      category: categoryOf(def),
      rate,
    });
  }
}

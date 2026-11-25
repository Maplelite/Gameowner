import { Howl, Howler } from 'howler';
import type { Audio, AudioCategory } from '@mmorpg/client-core';

/** The parts of a Howl this uses, so tests can stand in for Howler. */
export interface HowlLike {
  play(): number;
  stop(id?: number): unknown;
  volume(volume: number, id: number): unknown;
  rate(rate: number, id?: number): unknown;
  fade(from: number, to: number, duration: number, id?: number): unknown;
  on(event: 'end', callback: (id: number) => void): unknown;
  unload(): unknown;
}

export interface HowlerLike {
  create(options: { src: string; loop: boolean; html5: boolean }): HowlLike;
  mute(muted: boolean): void;
}

export const howler: HowlerLike = {
  create: ({ src, loop, html5 }) => new Howl({ src: [src], loop, html5, preload: true }),
  mute: (muted) => void Howler.mute(muted),
};

export interface HowlerAudioOptions {
  /** Most sounds playing at once; past it the quietest stops (design 2.25). */
  maxSounds?: number;
  /** Mobile low-memory mode: effects are not kept loaded after they play. */
  lowMemory?: boolean;
  /** The player's volumes to start with, 0 to 1 (the settings keep them, B2.19b); else 1. */
  volumes?: Partial<Record<AudioCategory, number>>;
  random?: () => number;
}

const CATEGORIES: AudioCategory[] = ['master', 'music', 'effects', 'ambient', 'voice', 'interface'];

/** A sound asked for: what `play` was given. */
interface Sound {
  src: string;
  category: AudioCategory;
  base: number;
  loop: boolean;
  rate?: number;
}

interface Playing extends Sound {
  howl: HowlLike;
  id: number;
}

interface Music {
  key: string;
  tracks: readonly { src: string; volume?: number }[];
  order: number[];
  at: number;
  howl?: HowlLike;
  id?: number;
  base: number;
}

/**
 * client-core's Audio on Howler.js (design 2.25). Each category has a volume the master
 * scales; a muted category stays silent. Music streams, crossfades between playlists and
 * moves to the next track at the end of one. Short sounds keep their Howl loaded for the
 * next play, except in low-memory mode. The quietest sound stops when too many play.
 * Every volume and switch changes what plays now (the settings window, B2.19b): a muted
 * loop (the wind of a map) stops and waits, taking no place among the sounds playing,
 * and starts again when its volume comes back.
 */
export class HowlerAudio implements Audio {
  private readonly volumes = new Map<AudioCategory, number>();
  private readonly cache = new Map<string, HowlLike>();
  private playing: Playing[] = [];
  /** Loops muted now, to start again when their volume is raised. */
  private waiting: Sound[] = [];
  private current: Music | undefined;
  private readonly opts: Required<Omit<HowlerAudioOptions, 'volumes'>>;
  private muted = false;
  private stopBackground: (() => void) | undefined;

  constructor(
    private readonly lib: HowlerLike = howler,
    options: HowlerAudioOptions = {},
  ) {
    const { volumes, ...rest } = options;
    this.opts = { maxSounds: 24, lowMemory: false, random: Math.random, ...rest };
    for (const c of CATEGORIES) this.volumes.set(c, clamp(volumes?.[c] ?? 1));
  }

  volume(category: AudioCategory): number {
    return this.volumes.get(category)!;
  }

  private effective(category: AudioCategory, base: number): number {
    return base * this.volume(category) * (category === 'master' ? 1 : this.volume('master'));
  }

  play(
    src: string,
    options: { volume?: number; loop?: boolean; category?: AudioCategory; rate?: number } = {},
  ): void {
    const sound: Sound = {
      src,
      category: options.category ?? 'effects',
      base: options.volume ?? 1,
      loop: options.loop ?? false,
      rate: options.rate,
    };
    // A muted sound never starts; a muted loop waits, and is heard once its volume is up.
    if (this.effective(sound.category, sound.base) <= 0) {
      if (sound.loop) this.waiting.push(sound);
      return;
    }
    this.start(sound);
  }

  /** Plays a sound now; false when too many play and it is the quietest. */
  private start(sound: Sound): boolean {
    const volume = this.effective(sound.category, sound.base);
    if (this.playing.length >= this.opts.maxSounds) {
      let quietest = this.playing[0]!;
      for (const p of this.playing) {
        if (this.effective(p.category, p.base) < this.effective(quietest.category, quietest.base)) {
          quietest = p;
        }
      }
      if (this.effective(quietest.category, quietest.base) >= volume) return false;
      this.stopSound(quietest);
    }
    const howl = this.howlFor(sound.src, sound.loop);
    const id = howl.play();
    howl.volume(volume, id);
    if (sound.rate !== undefined && sound.rate !== 1) howl.rate(sound.rate, id);
    this.playing.push({ ...sound, howl, id });
    return true;
  }

  /** Starts the waiting loops that can be heard now (and fit among the sounds playing). */
  private resume(): void {
    if (this.waiting.length === 0) return;
    const still: Sound[] = [];
    for (const w of this.waiting) {
      if (this.effective(w.category, w.base) <= 0 || !this.start(w)) still.push(w);
    }
    this.waiting = still;
  }

  private howlFor(src: string, loop: boolean): HowlLike {
    const key = `${loop ? 'loop' : 'once'}:${src}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const howl = this.lib.create({ src, loop, html5: false });
    howl.on('end', (id) => {
      const p = this.playing.find((s) => s.howl === howl && s.id === id);
      if (!p || loop) return;
      this.forget(p);
      // A place came free: a loop that did not fit when raised may now.
      this.resume();
    });
    this.cache.set(key, howl);
    return howl;
  }

  private stopSound(p: Playing): void {
    p.howl.stop(p.id);
    this.forget(p);
  }

  private forget(p: Playing): void {
    this.playing = this.playing.filter((s) => s !== p);
    if (this.opts.lowMemory && !this.playing.some((s) => s.howl === p.howl)) {
      for (const [key, howl] of this.cache) if (howl === p.howl) this.cache.delete(key);
      p.howl.unload();
    }
  }

  /** How many sounds are playing now (not counting music or the muted loops waiting). */
  get sounds(): number {
    return this.playing.length;
  }

  /** How many muted loops wait for their volume. */
  get waitingLoops(): number {
    return this.waiting.length;
  }

  music(
    tracks: readonly { src: string; volume?: number }[],
    options: { crossfadeMs: number; shuffle: boolean },
  ): void {
    const key = JSON.stringify([tracks.map((t) => [t.src, t.volume ?? 1]), options.shuffle]);
    if (this.current?.key === key) return;
    if (this.current) this.fadeOut(this.current, options.crossfadeMs);
    this.current = undefined;
    if (tracks.length === 0) return;
    const order = tracks.map((_, i) => i);
    if (options.shuffle) this.shuffle(order);
    const m: Music = { key, tracks, order, at: 0, base: 1 };
    this.current = m;
    this.startTrack(m, options.crossfadeMs, options.shuffle);
  }

  /** The music track playing now, if any. */
  get track(): string | undefined {
    return this.current && this.current.tracks[this.current.order[this.current.at]!]!.src;
  }

  private shuffle(order: number[]): void {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(this.opts.random() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
  }

  private startTrack(m: Music, fadeMs: number, shuffle: boolean): void {
    const track = m.tracks[m.order[m.at]!]!;
    const howl = this.lib.create({ src: track.src, loop: m.tracks.length === 1, html5: true });
    m.howl = howl;
    m.base = track.volume ?? 1;
    m.id = howl.play();
    const target = this.effective('music', m.base);
    if (fadeMs > 0) {
      howl.volume(0, m.id);
      howl.fade(0, target, fadeMs, m.id);
    } else {
      howl.volume(target, m.id);
    }
    howl.on('end', () => {
      if (this.current !== m || m.tracks.length === 1) return;
      howl.unload();
      m.at = (m.at + 1) % m.order.length;
      if (m.at === 0 && shuffle) this.shuffle(m.order);
      this.startTrack(m, 0, shuffle);
    });
  }

  private fadeOut(m: Music, ms: number): void {
    const { howl, id } = m;
    if (!howl || id === undefined) return;
    if (ms <= 0) {
      howl.stop(id);
      howl.unload();
      return;
    }
    howl.fade(this.effective('music', m.base), 0, ms, id);
    setTimeout(() => {
      howl.stop(id);
      howl.unload();
    }, ms);
  }

  setVolume(category: AudioCategory, volume: number): void {
    this.volumes.set(category, clamp(volume));
    for (const p of [...this.playing]) {
      if (category !== 'master' && p.category !== category) continue;
      const now = this.effective(p.category, p.base);
      if (now > 0) {
        p.howl.volume(now, p.id);
        continue;
      }
      // A muted category stays silent: its short sounds stop, and its loops stop and wait
      // (taking no place a fight's sounds need), so a slider moved through 0 and back
      // brings them back.
      this.stopSound(p);
      if (p.loop) {
        this.waiting.push({
          src: p.src,
          category: p.category,
          base: p.base,
          loop: true,
          rate: p.rate,
        });
      }
    }
    this.resume();
    const m = this.current;
    if (m?.howl && m.id !== undefined && (category === 'master' || category === 'music')) {
      m.howl.volume(this.effective('music', m.base), m.id);
    }
  }

  /** Mutes everything while the tab is in the background (design 2.25). */
  muteInBackground(doc: Document = document): () => void {
    const sync = () => this.mute(doc.hidden);
    doc.addEventListener('visibilitychange', sync);
    sync();
    return () => doc.removeEventListener('visibilitychange', sync);
  }

  /** The player's switch: silent in the background, or playing on (sound comes back now). */
  setMuteInBackground(on: boolean, doc: Document = document): void {
    this.stopBackground?.();
    this.stopBackground = on ? this.muteInBackground(doc) : undefined;
    if (!on) this.mute(false);
  }

  /** Whether everything is muted now (the tab is in the background). */
  get mutedNow(): boolean {
    return this.muted;
  }

  // Howler makes its audio context on the first mute, so it is called only on a change.
  private mute(on: boolean): void {
    if (on === this.muted) return;
    this.muted = on;
    this.lib.mute(on);
  }

  /**
   * Mobile low-memory mode on or off (the player's switch). On, the short sounds kept
   * loaded that are not playing are let go at once.
   */
  setLowMemory(on: boolean): void {
    this.opts.lowMemory = on;
    if (!on) return;
    for (const [key, howl] of this.cache) {
      if (this.playing.some((p) => p.howl === howl)) continue;
      this.cache.delete(key);
      howl.unload();
    }
  }

  get lowMemory(): boolean {
    return this.opts.lowMemory;
  }

  stopAll(): void {
    this.waiting = [];
    for (const p of [...this.playing]) this.stopSound(p);
    if (this.current) this.fadeOut(this.current, 0);
    this.current = undefined;
  }
}

const clamp = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1);

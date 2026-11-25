import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HowlerAudio, type HowlerLike, type HowlLike } from '../src/platform/audio.js';

/** Records what a Howl was asked to do. */
class FakeHowl implements HowlLike {
  static made: FakeHowl[] = [];
  nextId = 1;
  volumes = new Map<number, number>();
  rates = new Map<number, number>();
  fades: [number, number, number, number | undefined][] = [];
  stopped: (number | undefined)[] = [];
  unloaded = false;
  private ended: ((id: number) => void)[] = [];
  constructor(
    readonly src: string,
    readonly loop: boolean,
    readonly html5: boolean,
  ) {
    FakeHowl.made.push(this);
  }
  play() {
    return this.nextId++;
  }
  stop(id?: number) {
    this.stopped.push(id);
  }
  volume(v: number, id: number) {
    this.volumes.set(id, v);
  }
  rate(r: number, id?: number) {
    this.rates.set(id ?? 0, r);
  }
  fade(from: number, to: number, ms: number, id?: number) {
    this.fades.push([from, to, ms, id]);
  }
  on(_event: 'end', fn: (id: number) => void) {
    this.ended.push(fn);
  }
  unload() {
    this.unloaded = true;
  }
  end(id: number) {
    for (const fn of this.ended) fn(id);
  }
}

const lib: HowlerLike & { muted: boolean } = {
  muted: false,
  create: ({ src, loop, html5 }) => new FakeHowl(src, loop, html5),
  mute(m) {
    this.muted = m;
  },
};

const made = (src: string) => FakeHowl.made.filter((h) => h.src === src);

beforeEach(() => {
  FakeHowl.made = [];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('HowlerAudio (B3.11)', () => {
  it('streams music, crossfades to a new playlist, and keeps the same one playing', () => {
    const audio = new HowlerAudio(lib);
    audio.music([{ src: 'day.ogg', volume: 0.8 }], { crossfadeMs: 2000, shuffle: false });
    const day = made('day.ogg')[0]!;
    expect(day).toMatchObject({ html5: true, loop: true });
    expect(day.fades).toEqual([[0, 0.8, 2000, 1]]);

    // The same playlist again changes nothing.
    audio.music([{ src: 'day.ogg', volume: 0.8 }], { crossfadeMs: 2000, shuffle: false });
    expect(FakeHowl.made).toHaveLength(1);

    audio.music([{ src: 'night.ogg' }], { crossfadeMs: 4000, shuffle: false });
    const night = made('night.ogg')[0]!;
    expect(night.fades).toEqual([[0, 1, 4000, 1]]);
    expect(day.fades.at(-1)).toEqual([0.8, 0, 4000, 1]);
    expect(day.unloaded).toBe(false);
    vi.advanceTimersByTime(4000);
    expect(day.unloaded).toBe(true);
    expect(audio.track).toBe('night.ogg');

    audio.music([], { crossfadeMs: 0, shuffle: false });
    expect(night.unloaded).toBe(true);
    expect(audio.track).toBeUndefined();
  });

  it('moves through a playlist track by track, in a shuffled order when asked', () => {
    const audio = new HowlerAudio(lib, { random: () => 0 });
    const tracks = [{ src: 'a.ogg' }, { src: 'b.ogg' }, { src: 'c.ogg' }];
    audio.music(tracks, { crossfadeMs: 0, shuffle: false });
    expect(made('a.ogg')[0]!.loop).toBe(false);
    made('a.ogg')[0]!.end(1);
    expect(audio.track).toBe('b.ogg');
    made('b.ogg')[0]!.end(1);
    made('c.ogg')[0]!.end(1);
    expect(audio.track).toBe('a.ogg');

    // random() = 0 moves each track to the front in turn: b, c, a.
    audio.music(tracks, { crossfadeMs: 0, shuffle: true });
    expect(audio.track).toBe('b.ogg');
  });

  it('mixes categories under the master volume; a muted category stays silent', () => {
    const audio = new HowlerAudio(lib);
    audio.play('hit.ogg', { volume: 0.5, category: 'effects', rate: 1.1 });
    const hit = made('hit.ogg')[0]!;
    expect(hit.volumes.get(1)).toBe(0.5);
    expect(hit.rates.get(1)).toBe(1.1);
    audio.music([{ src: 'theme.ogg' }], { crossfadeMs: 0, shuffle: false });
    const theme = made('theme.ogg')[0]!;

    audio.setVolume('master', 0.5);
    expect(hit.volumes.get(1)).toBe(0.25);
    expect(theme.volumes.get(1)).toBe(0.5);

    audio.setVolume('effects', 0);
    expect(hit.stopped).toEqual([1]);
    audio.play('hit.ogg', { category: 'effects' });
    audio.play('voice.ogg', { category: 'voice' });
    expect(made('voice.ogg')).toHaveLength(1);
    expect(audio.sounds).toBe(1); // only the voice line plays
    expect(hit.nextId).toBe(2); // the muted effect never started

    audio.setVolume('music', 0);
    expect(theme.volumes.get(1)).toBe(0);
    // The settings keep the volumes (B2.19b) and give them back at the start.
    const kept = new HowlerAudio(lib, { volumes: { master: 0.5, effects: 0, music: 7 } });
    expect(kept.volume('master')).toBe(0.5);
    expect(kept.volume('effects')).toBe(0);
    expect(kept.volume('music')).toBe(1);
    expect(kept.volume('voice')).toBe(1);
  });

  it('keeps a loop through a slider moved to 0 and back, silent meanwhile (B2.19b)', () => {
    const audio = new HowlerAudio(lib);
    audio.play('wind.ogg', { category: 'ambient', loop: true, volume: 0.8, rate: 0.9 });
    const wind = made('wind.ogg')[0]!;
    // Muted: it stops and waits, taking no place among the sounds playing.
    audio.setVolume('ambient', 0);
    expect(wind.stopped).toEqual([1]);
    expect(audio.sounds).toBe(0);
    expect(audio.waitingLoops).toBe(1);
    // Raised: it plays again, as it was asked for.
    audio.setVolume('ambient', 0.5);
    expect(wind.volumes.get(2)).toBe(0.4);
    expect(wind.rates.get(2)).toBe(0.9);
    expect(audio.waitingLoops).toBe(0);
    audio.setVolume('master', 0);
    audio.setVolume('master', 1);
    expect(wind.volumes.get(3)).toBe(0.4);
    expect(audio.sounds).toBe(1);

    // A loop that starts while its category is muted waits, and is heard once raised.
    audio.setVolume('ambient', 0);
    audio.play('river.ogg', { category: 'ambient', loop: true });
    expect(made('river.ogg')).toHaveLength(0);
    audio.setVolume('ambient', 1);
    expect(made('river.ogg')[0]!.volumes.get(1)).toBe(1);
    expect(audio.sounds).toBe(2);
    // A short sound still never starts muted.
    audio.setVolume('ambient', 0);
    audio.play('bird.ogg', { category: 'ambient' });
    expect(made('bird.ogg')).toHaveLength(0);
    // stopAll forgets the waiting loops too: a new map plays its own.
    audio.stopAll();
    audio.setVolume('ambient', 1);
    expect(audio.sounds).toBe(0);
  });

  it('never drops a muted loop for a fight full of sounds (B2.19b)', () => {
    const audio = new HowlerAudio(lib, { maxSounds: 3 });
    audio.play('wind.ogg', { category: 'ambient', loop: true, volume: 0.5 });
    audio.setVolume('ambient', 0);
    for (const n of [1, 2, 3, 4]) audio.play(`hit${n}.ogg`, { volume: 0.9 });
    expect(audio.sounds).toBe(3);
    // Raised during the fight: quieter than every hit, it waits for a place.
    audio.setVolume('ambient', 1);
    expect(made('wind.ogg')[0]!.nextId).toBe(2);
    expect(audio.waitingLoops).toBe(1);
    // A hit ends: the wind comes back.
    made('hit2.ogg')[0]!.end(1);
    expect(made('wind.ogg')[0]!.volumes.get(2)).toBe(0.5);
    expect(audio.waitingLoops).toBe(0);
    expect(audio.sounds).toBe(3);
  });

  it('stops the quietest sound when too many play, and drops one quieter than all', () => {
    const audio = new HowlerAudio(lib, { maxSounds: 2 });
    audio.play('a.ogg', { volume: 0.3 });
    audio.play('b.ogg', { volume: 0.9 });
    audio.play('c.ogg', { volume: 0.6 });
    expect(made('a.ogg')[0]!.stopped).toEqual([1]);
    expect(audio.sounds).toBe(2);
    audio.play('d.ogg', { volume: 0.1 });
    expect(made('d.ogg')[0]?.nextId ?? 1).toBe(1);
    expect(audio.sounds).toBe(2);
    // A sound that ends makes room.
    made('b.ogg')[0]!.end(1);
    expect(audio.sounds).toBe(1);
  });

  it('keeps short sounds loaded, except in low-memory mode', () => {
    const audio = new HowlerAudio(lib);
    audio.play('step.ogg');
    made('step.ogg')[0]!.end(1);
    audio.play('step.ogg');
    expect(made('step.ogg')).toHaveLength(1);

    FakeHowl.made = [];
    const small = new HowlerAudio(lib, { lowMemory: true });
    small.play('step.ogg');
    made('step.ogg')[0]!.end(1);
    expect(made('step.ogg')[0]!.unloaded).toBe(true);
    small.play('step.ogg');
    expect(made('step.ogg')).toHaveLength(2);
  });

  it('turns low-memory mode on and off while playing (B2.19b)', () => {
    const audio = new HowlerAudio(lib);
    expect(audio.lowMemory).toBe(false);
    audio.play('step.ogg');
    made('step.ogg')[0]!.end(1);
    audio.play('loop.ogg', { loop: true });
    // On: the loaded sounds that are not playing go at once; the loop plays on.
    audio.setLowMemory(true);
    expect(made('step.ogg')[0]!.unloaded).toBe(true);
    expect(made('loop.ogg')[0]!.unloaded).toBe(false);
    audio.setLowMemory(false);
    audio.play('step.ogg');
    made('step.ogg')[1]!.end(1);
    expect(made('step.ogg')[1]!.unloaded).toBe(false);
  });

  it('mutes while the tab is hidden', () => {
    const doc = new EventTarget() as EventTarget & { hidden: boolean };
    doc.hidden = false;
    const audio = new HowlerAudio(lib);
    const stop = audio.muteInBackground(doc as unknown as Document);
    expect(lib.muted).toBe(false);
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(lib.muted).toBe(true);
    stop();
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(lib.muted).toBe(true);
  });

  it('plays on in the background when the player turns that off, at once (B2.19b)', () => {
    lib.muted = false;
    const doc = new EventTarget() as EventTarget & { hidden: boolean };
    doc.hidden = false;
    const audio = new HowlerAudio(lib);
    const mutes: boolean[] = [];
    const watched = { ...lib, mute: (m: boolean) => (mutes.push(m), lib.mute(m)) };
    const watchedAudio = new HowlerAudio(watched);
    // Nothing is muted at the start, so Howler is not woken for nothing.
    watchedAudio.setMuteInBackground(true, doc as unknown as Document);
    expect(mutes).toEqual([]);
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(watchedAudio.mutedNow).toBe(true);
    // Switched off while hidden: the sound comes back now and stays on.
    watchedAudio.setMuteInBackground(false, doc as unknown as Document);
    expect(watchedAudio.mutedNow).toBe(false);
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(watchedAudio.mutedNow).toBe(false);
    // And on again: hidden still, so muted at once.
    watchedAudio.setMuteInBackground(true, doc as unknown as Document);
    expect(watchedAudio.mutedNow).toBe(true);
    expect(mutes).toEqual([true, false, true]);
    expect(audio.mutedNow).toBe(false);
  });
});

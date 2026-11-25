import type { AudioCategory, Storage } from '@mmorpg/client-core';
import { DEFAULT_FRAME_RATE, FRAME_RATES, type FrameRate } from './render/pacing.js';

/**
 * How the screen draws: `capped` renders at most 2 pixels per CSS pixel (pixel art gains
 * nothing above about 2x, and a phone at 3x fills 2.25 times the pixels for nothing);
 * `native` renders at the screen's own pixel ratio. Not an effect: every effect draws at
 * either.
 */
export type Resolution = 'capped' | 'native';

/** The sound categories, each with its own volume; master scales them all (design 2.25). */
export const VOLUME_CATEGORIES: readonly AudioCategory[] = [
  'master',
  'music',
  'effects',
  'ambient',
  'voice',
  'interface',
];

/** The volume sliders the Sound tab shows (B2.19c); the others keep their volume and follow master. */
export const VOLUME_SLIDERS: readonly AudioCategory[] = ['master', 'music', 'effects', 'interface'];

/** How a phone walks: the D-pad (default) or the analog stick (B5.9d). */
export type MoveControl = 'dpad' | 'stick';

/**
 * The interface sizes offered, in percent, in steps of 5 (B2.19b, B5.9e, B2.19c): windows, the HUD bars, chat, name
 * tags and hints, not the picture and not the phone controls.
 */
export const UI_SIZES = Array.from({ length: 21 }, (_, i) => 50 + i * 5) as readonly number[];

/** The phone controls' sizes offered, in percent (B5.9e): the buttons, the pad and the Menu button. */
export const CONTROLS_SIZES = Array.from({ length: 31 }, (_, i) => 50 + i * 5) as readonly number[];

/**
 * A locale name as a server may list it: the editor's Text panel takes `en`, `fr`,
 * `pt-BR`; the game's default comes from the server's config, so `EN` or `en_GB` too.
 */
const LOCALE = /^[A-Za-z]{2,8}([-_][A-Za-z0-9]{1,8})*$/;

/**
 * The player's settings, kept per device (design 2.25: player settings; B2.19, B2.19b).
 * Key bindings are kept by client-core's `KeyBindings` (`controls.keys`).
 */
export interface Settings {
  /** Display (B2.19). */
  frameRate: FrameRate;
  resolution: Resolution;
  /** The frame-rate overlay; undefined until the player chooses (the demos show it). */
  overlay: boolean | undefined;
  /** Sound (design 2.25): 0 to 1 per category; a muted category stays silent. */
  volumes: Readonly<Record<AudioCategory, number>>;
  /** Silent while the tab or app is in the background. */
  muteInBackground: boolean;
  /** Mobile low-memory mode; undefined until the player chooses (on for phones). */
  lowMemory: boolean | undefined;
  /** The language the player picked; undefined: the browser's, or the game's default. */
  language: string | undefined;
  /** Interface size in percent, one of `UI_SIZES`. */
  uiSize: number;
  /** The phone controls' size in percent, one of `CONTROLS_SIZES`; apart from `uiSize` (B5.9e). */
  controlsSize: number;
  /** The quest tracker shows on the screen; its close button turns it off (B5.9e). */
  showTracker: boolean;
  /**
   * The touch controls and the phone layout (B5.9c); undefined until the player chooses:
   * on where the screen's main pointer is a finger, off with a mouse.
   */
  touchControls: boolean | undefined;
  /**
   * The phone HUD (B5.9d): how the character walks (the D-pad, or the analog stick), how
   * many of the last chat lines show at the bottom (0 to 8), and the skill arc's page (kept per device).
   */
  moveControl: MoveControl;
  chatLines: number;
  skillPage: number;
  /**
   * Comfort switches (owner, effect-comfort-settings: "Comfort switches only"), each in the
   * window's Comfort group: depth blur, less screen shake and no flashes (B5.9b), the
   * target rings' style (B5.5). Every other effect stays on for everyone.
   */
  depthBlur: boolean;
  reduceShake: boolean;
  reduceFlashes: boolean;
  /** The target rings' style: `standard`, or a colour-blind style B5.5 names. */
  ringStyle: string;
  /**
   * Name tags (B7.6b): the player's own name, other players' names, monsters' names and the
   * badges beside names. Undefined until the player chooses: the game's default (set in the
   * editor, on unless it says otherwise) holds until then.
   */
  showMyName: boolean | undefined;
  showOtherNames: boolean | undefined;
  showMonsterNames: boolean | undefined;
  showBadges: boolean | undefined;
  /** Guild symbols beside guild names (design 16.4): everyone's, only the player's guild's, or none. */
  guildSymbols: 'all' | 'mine' | 'none';
  /** Others may see the gear this player wears (the server keeps the choice). */
  /** Label and chat rings shown plain: names and bubbles in the standard look (B6.13). */
  plainRings: boolean;
  shareGear: boolean;
  /**
   * Light or dark windows (B4.10), or whichever the device is set to. Dark until the player
   * chooses: it is the look the game had before themes.
   */
  colorMode: ColorMode;
  /**
   * The theme the player picked, when the game lets players pick one (B4.10); undefined: the
   * game's own.
   */
  themeId: string | undefined;
}

/** The colour choices the settings window offers (B4.10). */
export const COLOR_MODES = ['light', 'dark', 'device'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

/** How one setting is kept: read with its default for anything unknown, and written. */
interface Kept<T> {
  load(storage: Storage): T;
  save(storage: Storage, value: T): void;
}

/** A switch kept as two words; anything else (or nothing) is `fallback`. */
function flag(key: string, on: string, off: string, fallback: boolean): Kept<boolean> {
  return {
    load: (s) => (s.get(key) === on ? true : s.get(key) === off ? false : fallback),
    save: (s, v) => s.set(key, v ? on : off),
  };
}

/** A switch with no default until the player chooses. */
function choice(key: string): Kept<boolean | undefined> {
  return {
    load: (s) => (s.get(key) === 'on' ? true : s.get(key) === 'off' ? false : undefined),
    save: (s, v) => (v === undefined ? s.remove(key) : s.set(key, v ? 'on' : 'off')),
  };
}

/** One of a list, kept as its text. */
function oneOf<T extends string | number>(key: string, values: readonly T[], fallback: T): Kept<T> {
  return {
    load: (s) => values.find((v) => String(v) === s.get(key)) ?? fallback,
    save: (s, v) => s.set(key, String(v)),
  };
}

/** Text that matches a pattern, else the fallback (undefined: removed). */
function text<T extends string | undefined>(key: string, pattern: RegExp, fallback: T): Kept<T> {
  return {
    load: (s) => {
      const v = s.get(key);
      return (v !== undefined && pattern.test(v) ? v : fallback) as T;
    },
    save: (s, v) => (v === undefined ? s.remove(key) : s.set(key, v)),
  };
}

const KEPT: { [K in keyof Settings]: Kept<Settings[K]> } = {
  frameRate: oneOf('video.frame_rate', FRAME_RATES, DEFAULT_FRAME_RATE),
  resolution: oneOf<Resolution>('video.resolution', ['capped', 'native'], 'capped'),
  overlay: choice('video.overlay'),
  // The keys HowlerAudio kept them under before B2.19b, so saved volumes carry over.
  volumes: {
    load: (s) => {
      const out = {} as Record<AudioCategory, number>;
      for (const c of VOLUME_CATEGORIES) {
        const raw = s.get(`audio.volume.${c}`);
        const v = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
        out[c] = Number.isFinite(v) && v >= 0 && v <= 1 ? v : 1;
      }
      return out;
    },
    save: (s, volumes) => {
      for (const c of VOLUME_CATEGORIES) s.set(`audio.volume.${c}`, String(volumes[c]));
    },
  },
  muteInBackground: flag('audio.background', 'mute', 'play', true),
  lowMemory: choice('audio.low_memory'),
  language: text<string | undefined>('ui.language', LOCALE, undefined),
  uiSize: oneOf('ui.size', UI_SIZES, 100),
  controlsSize: oneOf('ui.controls_size', CONTROLS_SIZES, 100),
  showTracker: flag('ui.quest_tracker', 'show', 'hide', true),
  touchControls: choice('ui.touch'),
  moveControl: oneOf<MoveControl>('ui.move_control', ['dpad', 'stick'], 'dpad'),
  chatLines: oneOf('ui.chat_lines', [0, 1, 2, 3, 4, 5, 6, 7, 8] as readonly number[], 5),
  skillPage: oneOf(
    'ui.skill_page',
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as readonly number[],
    0,
  ),
  depthBlur: flag('comfort.depth_blur', 'on', 'off', true),
  reduceShake: flag('comfort.shake', 'reduced', 'full', false),
  reduceFlashes: flag('comfort.flashes', 'reduced', 'full', false),
  ringStyle: text('comfort.target_rings', /^[a-z][a-z-]{0,31}$/, 'standard'),
  showMyName: choice('names.mine'),
  showOtherNames: choice('names.others'),
  showMonsterNames: choice('names.monsters'),
  showBadges: choice('names.badges'),
  guildSymbols: oneOf<'all' | 'mine' | 'none'>(
    'names.guild_symbols',
    ['all', 'mine', 'none'],
    'all',
  ),
  shareGear: flag('social.share_gear', 'share', 'private', true),
  plainRings: flag('social.plain_rings', 'plain', 'styled', false),
  colorMode: oneOf<ColorMode>('ui.color_mode', COLOR_MODES, 'dark'),
  themeId: text<string | undefined>('ui.theme', /^[a-z][a-z0-9-]{1,31}$/, undefined),
};

/** The settings this device remembers; anything missing or unreadable is the default. */
export function loadSettings(storage: Storage): Settings {
  const out: Partial<Record<keyof Settings, unknown>> = {};
  for (const key of Object.keys(KEPT) as (keyof Settings)[]) out[key] = KEPT[key].load(storage);
  return out as Settings;
}

/** Remembers one setting on this device (storage that is blocked simply forgets). */
export function saveSetting<K extends keyof Settings>(
  storage: Storage,
  key: K,
  value: Settings[K],
): void {
  KEPT[key].save(storage, value);
}

/** Whether a locale name is one the settings can keep. */
export function isLocale(value: string): boolean {
  return LOCALE.test(value);
}

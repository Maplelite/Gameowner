import { describe, expect, it } from 'vitest';
import { MemoryStorage, type Storage } from '@mmorpg/client-core';
import {
  CONTROLS_SIZES,
  loadSettings,
  saveSetting,
  UI_SIZES,
  type Settings,
} from '../src/settings.js';

const DEFAULTS: Settings = {
  frameRate: 60,
  resolution: 'capped',
  overlay: undefined,
  volumes: { master: 1, music: 1, effects: 1, ambient: 1, voice: 1, interface: 1 },
  muteInBackground: true,
  lowMemory: undefined,
  language: undefined,
  uiSize: 100,
  controlsSize: 100,
  showTracker: true,
  touchControls: undefined,
  moveControl: 'dpad',
  chatLines: 5,
  skillPage: 0,
  depthBlur: true,
  reduceShake: false,
  reduceFlashes: false,
  ringStyle: 'standard',
  showMyName: undefined,
  showOtherNames: undefined,
  showMonsterNames: undefined,
  showBadges: undefined,
  guildSymbols: 'all',
  shareGear: true,
  plainRings: false,
  colorMode: 'dark',
  themeId: undefined,
};

describe('player settings (B2.19, B2.19b)', () => {
  it('defaults to 60 fps at the capped resolution, full volume, normal size, blur on', () => {
    expect(loadSettings(new MemoryStorage())).toEqual(DEFAULTS);
  });

  it('remembers each setting on the device', () => {
    const storage = new MemoryStorage();
    saveSetting(storage, 'frameRate', 30);
    saveSetting(storage, 'resolution', 'native');
    saveSetting(storage, 'overlay', false);
    saveSetting(storage, 'volumes', { ...DEFAULTS.volumes, music: 0.3, effects: 0 });
    saveSetting(storage, 'muteInBackground', false);
    saveSetting(storage, 'lowMemory', true);
    saveSetting(storage, 'language', 'pt-BR');
    saveSetting(storage, 'uiSize', 150);
    saveSetting(storage, 'touchControls', false);
    saveSetting(storage, 'moveControl', 'stick');
    saveSetting(storage, 'chatLines', 8);
    saveSetting(storage, 'skillPage', 2);
    saveSetting(storage, 'depthBlur', false);
    saveSetting(storage, 'reduceShake', true);
    saveSetting(storage, 'reduceFlashes', true);
    saveSetting(storage, 'ringStyle', 'deuteranopia');
    saveSetting(storage, 'showMyName', false);
    saveSetting(storage, 'showOtherNames', false);
    saveSetting(storage, 'showMonsterNames', false);
    saveSetting(storage, 'showBadges', false);
    saveSetting(storage, 'guildSymbols', 'mine');
    saveSetting(storage, 'shareGear', false);
    saveSetting(storage, 'plainRings', true);
    saveSetting(storage, 'colorMode', 'device');
    saveSetting(storage, 'themeId', 'ocean');
    expect(loadSettings(storage)).toEqual({
      frameRate: 30,
      resolution: 'native',
      overlay: false,
      volumes: { master: 1, music: 0.3, effects: 0, ambient: 1, voice: 1, interface: 1 },
      muteInBackground: false,
      lowMemory: true,
      language: 'pt-BR',
      uiSize: 150,
      controlsSize: 100,
      showTracker: true,
      touchControls: false,
      moveControl: 'stick',
      chatLines: 8,
      skillPage: 2,
      depthBlur: false,
      reduceShake: true,
      reduceFlashes: true,
      ringStyle: 'deuteranopia',
      showMyName: false,
      showOtherNames: false,
      showMonsterNames: false,
      showBadges: false,
      guildSymbols: 'mine',
      shareGear: false,
      plainRings: true,
      colorMode: 'device',
      themeId: 'ocean',
    });
    // Unknown colour choices and theme names fall back (dark, the game's own).
    storage.set('ui.color_mode', 'sepia');
    storage.set('ui.theme', 'Not A Theme!');
    expect(loadSettings(storage)).toMatchObject({ colorMode: 'dark', themeId: undefined });
    saveSetting(storage, 'frameRate', 120);
    saveSetting(storage, 'overlay', true);
    expect(loadSettings(storage)).toMatchObject({ frameRate: 120, overlay: true });
    // Back to "not chosen": the overlay's and the language's defaults again.
    saveSetting(storage, 'overlay', undefined);
    saveSetting(storage, 'language', undefined);
    saveSetting(storage, 'lowMemory', undefined);
    saveSetting(storage, 'touchControls', undefined);
    expect(loadSettings(storage)).toMatchObject({
      overlay: undefined,
      language: undefined,
      lowMemory: undefined,
      touchControls: undefined,
    });
    // The touch controls (B5.9c) forced on, as kept on the device.
    saveSetting(storage, 'touchControls', true);
    expect(storage.get('ui.touch')).toBe('on');
    storage.set('ui.touch', 'sometimes');
    expect(loadSettings(storage).touchControls).toBeUndefined();
  });

  it('keeps the keys players already have: frame rate, resolution, overlay and volumes', () => {
    const storage = new MemoryStorage();
    saveSetting(storage, 'volumes', { ...DEFAULTS.volumes, ambient: 0.25 });
    saveSetting(storage, 'uiSize', 80);
    saveSetting(storage, 'depthBlur', false);
    expect(storage.get('audio.volume.ambient')).toBe('0.25');
    expect(storage.get('ui.size')).toBe('80');
    expect(storage.get('comfort.depth_blur')).toBe('off');
    storage.set('video.frame_rate', '30');
    storage.set('video.resolution', 'native');
    storage.set('video.overlay', 'on');
    expect(loadSettings(storage)).toMatchObject({
      frameRate: 30,
      resolution: 'native',
      overlay: true,
    });
  });

  it('ignores values it does not know, and storage that is blocked', () => {
    const storage = new MemoryStorage();
    storage.set('video.frame_rate', '144');
    storage.set('video.resolution', 'huge');
    storage.set('video.overlay', 'maybe');
    storage.set('audio.volume.master', '2');
    storage.set('audio.volume.music', '-0.5');
    storage.set('audio.volume.effects', 'loud');
    storage.set('audio.volume.voice', '');
    storage.set('audio.background', 'sometimes');
    storage.set('audio.low_memory', 'yes');
    storage.set('ui.language', '../../etc');
    storage.set('ui.size', '175');
    storage.set('comfort.depth_blur', 'maybe');
    storage.set('comfort.shake', 'none');
    storage.set('comfort.target_rings', 'Rainbow <b>');
    expect(loadSettings(storage)).toEqual(DEFAULTS);
    // Every size offered reads back as itself; one between them does not.
    for (const size of UI_SIZES) {
      saveSetting(storage, 'uiSize', size);
      expect(loadSettings(storage).uiSize).toBe(size);
    }
    storage.set('ui.size', '107');
    expect(loadSettings(storage).uiSize).toBe(100);
    // Any locale a server can list is kept: the game's default comes from its config.
    for (const language of ['en', 'pt-BR', 'zh-Hant-TW', 'es-419', 'EN', 'en_GB']) {
      saveSetting(storage, 'language', language);
      expect(loadSettings(storage).language).toBe(language);
    }
    // A browser that blocks storage (BrowserStorage catches its errors and keeps nothing).
    const blocked: Storage = { get: () => undefined, set: () => {}, remove: () => {} };
    saveSetting(blocked, 'frameRate', 30);
    saveSetting(blocked, 'uiSize', 150);
    expect(loadSettings(blocked)).toEqual(DEFAULTS);
  });

  it('keeps the interface size and the controls size apart, with the wider ranges', () => {
    expect(UI_SIZES[0]).toBe(50);
    expect(UI_SIZES.at(-1)).toBe(150);
    expect(CONTROLS_SIZES[0]).toBe(50);
    expect(CONTROLS_SIZES.at(-1)).toBe(200);
    const storage = new MemoryStorage();
    // Settings saved before the controls size existed read as they did, controls at 100.
    storage.set('ui.size', '120');
    expect(loadSettings(storage).uiSize).toBe(120);
    expect(loadSettings(storage).controlsSize).toBe(100);
    expect(loadSettings(storage).showTracker).toBe(true);
    // Changing one never changes the other.
    saveSetting(storage, 'controlsSize', 200);
    expect(loadSettings(storage).controlsSize).toBe(200);
    expect(loadSettings(storage).uiSize).toBe(120);
    saveSetting(storage, 'uiSize', 50);
    expect(loadSettings(storage).uiSize).toBe(50);
    expect(loadSettings(storage).controlsSize).toBe(200);
    for (const size of CONTROLS_SIZES) {
      saveSetting(storage, 'controlsSize', size);
      expect(loadSettings(storage).controlsSize).toBe(size);
    }
    // Steps of 5 (B2.19c): 75 is a size, 77 is not.
    saveSetting(storage, 'uiSize', 75);
    expect(loadSettings(storage).uiSize).toBe(75);
    storage.set('ui.size', '77');
    expect(loadSettings(storage).uiSize).toBe(100);
    // Out of range or between steps: the default.
    storage.set('ui.controls_size', '250');
    expect(loadSettings(storage).controlsSize).toBe(100);
    storage.set('ui.controls_size', '45');
    expect(loadSettings(storage).controlsSize).toBe(100);
    storage.set('ui.controls_size', 'big');
    expect(loadSettings(storage).controlsSize).toBe(100);
    // The tracker stays closed once closed; anything unreadable shows it.
    saveSetting(storage, 'showTracker', false);
    expect(loadSettings(storage).showTracker).toBe(false);
    storage.set('ui.quest_tracker', 'maybe');
    expect(loadSettings(storage).showTracker).toBe(true);
  });

  it('keeps the phone HUD settings in range and falls back to the defaults for the rest', () => {
    const storage = new MemoryStorage();
    storage.set('ui.move_control', 'nonsense');
    storage.set('ui.chat_lines', '99');
    storage.set('ui.skill_page', '-3');
    expect(loadSettings(storage)).toMatchObject({
      moveControl: 'dpad',
      chatLines: 5,
      skillPage: 0,
    });
  });
});

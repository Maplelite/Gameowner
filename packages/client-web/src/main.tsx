import { revealApp } from './pwa/index.js';
import { createRoot } from 'react-dom/client';
import * as THREE from 'three';
import {
  atmosphereFromData,
  CharacterLayer,
  createLpcLibrary,
  DEFAULT_PRESET,
  MapView,
  ObjectLayer,
  starterTileset,
  type AtmosphereData,
  type PaperdollLibrary,
  type SpritePreset,
} from '@mmorpg/render-core';
import { createStarterMap, surfaceZ, type LpcManifest, type ObjectAtlas } from '@mmorpg/shared';
import type { AudioCategory } from '@mmorpg/client-core';
import { DemoCrowd, type DemoLooks } from './demo/crowd.js';
import {
  createGardenMap,
  GARDEN_ATMOSPHERE,
  GARDEN_FOCUS,
  gardenTileset,
  particleArt,
  placeGarden,
} from './demo/garden.js';
import { lpcDemoLooks } from './demo/lpc-looks.js';
import { placeScenery } from './demo/scenery.js';
import { createInteriorMap, INTERIOR_FOCUS } from './demo/room.js';
import {
  createTownMap,
  placeInterior,
  placeTown,
  TOWN_ATMOSPHERE,
  TOWN_EVERY_EFFECT,
  TOWN_FOCUS,
  TOWN_OBJECTS,
} from './demo/town.js';
import { boot, contentChanged, setWorldRunner, worldEnded } from './game/actions.js';
import { chooseLanguage, loadStrings, t } from './game/api.js';
import { DeviceContent } from './game/content.js';
import { useGame } from './game/state.js';
import { startThemes } from './game/theme.js';
import { loadGameLayout, padName, padStyle, usePad } from './game/pad.js';
import { Inputs, Pinch, touchInput } from './game/touch.js';
import { LiveWorld } from './game/world.js';
import { HowlerAudio } from './platform/audio.js';
import { BrowserStorage, isTouchDevice, KeyboardInput, onPhone } from './platform/browser.js';
import { deviceStore } from './platform/device-store.js';
import { GamepadPoller } from './platform/gamepad.js';
import { Stage, hasWebGL2 } from './render/stage.js';
import { playerActions, usePlayerUi } from './game/player-menu.js';
import { playerBadges } from './game/player-badges.js';
import { keyBindings, padBindings, padInput, useUi } from './store.js';
import { registerHudButton } from './ui/hud-buttons.js';
import { App } from './ui/App.js';
import { PadFocus, windowOpen } from './ui/focus.js';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
createRoot(document.getElementById('ui')!).render(<App />);

const ui = useUi.getState();
// The loading screen of index.html goes when the first screen is ready to draw (the sign-in
// or the character list, or what says why there is none) and the start check is done.
revealApp(
  new Promise<void>((resolve) => {
    const ready = () => {
      const { status, mode } = useUi.getState();
      if (status === 'no-webgl' || status === 'no-art') return true;
      return status === 'ready' && (mode === 'demo' || useGame.getState().screen !== 'loading');
    };
    if (ready()) return resolve();
    const stop = [
      useUi.subscribe(() => ready() && (stop.forEach((fn) => fn()), resolve())),
      useGame.subscribe(() => ready() && (stop.forEach((fn) => fn()), resolve())),
    ];
  }),
);
startThemes();
const params = new URLSearchParams(location.search);

/**
 * The interface size (B2.19b): `--ui-scale` zooms the HTML overlay (index.html's `#ui`),
 * never the canvas, its pixel ratio or the camera. The phone controls have their own size
 * (B5.9e): `--controls-scale` zooms them inside the overlay, on top of the part of
 * `--ui-scale` that is already there, so each size changes only its own parts.
 */
const sizeUi = (percent: number) =>
  document.documentElement.style.setProperty('--ui-scale', String(percent / 100));
const sizeControls = (percent: number) =>
  document.documentElement.style.setProperty('--controls-scale', String(percent / 100));
sizeUi(ui.uiSize);
sizeControls(ui.controlsSize);
// The language the strings load in (the browser's until the player picks one).
chooseLanguage(ui.language);
useUi.subscribe((s, was) => {
  if (s.uiSize !== was.uiSize) sizeUi(s.uiSize);
  if (s.controlsSize !== was.controlsSize) sizeControls(s.controlsSize);
  if (s.language !== was.language) chooseLanguage(s.language);
});

const ART = `${import.meta.env.BASE_URL}assets/`;

/**
 * This client's build (design 2.26.4): numbered by `vite build` (see build-number.ts), 1 on
 * the dev server. Raising the server's `minClientBuild` past it asks players to refresh.
 */
const CLIENT_BUILD = Math.max(1, Math.floor(Number(import.meta.env.VITE_CLIENT_BUILD ?? 1)) || 1);

/** The art is missing: the page says what to run instead of drawing anything else. */
class MissingArt extends Error {}

/**
 * The game's character art: the imported LPC sprites (B2.10), the only art it draws (owner,
 * 30 October). The demo crowd wears LPC looks too.
 */
async function loadArt(): Promise<{
  library: PaperdollLibrary;
  /** The same art for another sprite definition (the one the server publishes). */
  libraryFor(preset: SpritePreset): PaperdollLibrary;
  looks: DemoLooks;
}> {
  const base = `${ART}lpc/`;
  const res = await fetch(`${base}manifest.json`).catch(() => undefined);
  if (!res?.ok) throw new MissingArt('The LPC sprites are missing. Run pnpm lpc:import.');
  const manifest = (await res.json()) as LpcManifest;
  const library = createLpcLibrary(manifest, DEFAULT_PRESET, { baseUrl: base });
  return {
    library,
    libraryFor: (preset: SpritePreset) => createLpcLibrary(manifest, preset, { baseUrl: base }),
    looks: lpcDemoLooks(library),
  };
}

/** The LPC tiles `pnpm lpc:tiles` builds (B2.11), in the starter tileset's layout. */
async function loadTiles(): Promise<THREE.Texture> {
  try {
    return await new THREE.TextureLoader().loadAsync(`${ART}lpc-tiles/demo.png`);
  } catch {
    throw new MissingArt('The LPC tiles are missing. Run pnpm lpc:tiles.');
  }
}

/** The LPC trees and props `pnpm lpc:objects` builds (B2.13). */
async function loadObjects(): Promise<{ atlas: ObjectAtlas; texture: THREE.Texture }> {
  const base = `${ART}lpc-objects/demo-objects`;
  try {
    const res = await fetch(`${base}.json`);
    if (!res.ok) throw new Error(String(res.status));
    const atlas = (await res.json()) as ObjectAtlas;
    return { atlas, texture: await new THREE.TextureLoader().loadAsync(`${base}.png`) };
  } catch {
    throw new MissingArt('The LPC objects are missing. Run pnpm lpc:objects.');
  }
}

/**
 * The M2 demo (`?demo`): a crowd of 100 paper-doll characters on the starter field. The
 * garden (`?demo=garden`, B2.17) and the town square (`?demo=town`, B2.18) have a smaller
 * crowd and a player. `?fight` makes the crowd attack back to back (B2.19).
 */
function runDemo(
  stage: Stage,
  map: MapView,
  art: Art,
  input: KeyboardInput,
  count: number,
  player?: { x: number; y: number },
) {
  const characters = new CharacterLayer(DEFAULT_PRESET, art.library, {
    pitch: stage.view.settings.pitch,
  });
  stage.scene.add(characters.group);
  const crowd = new DemoCrowd(characters, map.grid, art.looks, count);
  if (player) {
    characters.add({
      look: art.looks.look(5),
      ...player,
      z: surfaceZ(map.grid, player.x, player.y),
      direction: 'up',
      animation: 'idle',
    });
  }
  if (params.has('fight')) crowd.fight(true);
  useUi.getState().setActions({ swapEquipment: () => crowd.swapEquipment() });
  // Until there is a player, the movement keys pan the camera.
  const goal = { x: 0, y: 0 };
  stage.each((dt) => {
    crowd.update(dt);
    characters.update(dt);
    useUi.getState().setScene(characters.size, characters.baker.bakes);
    const move = input.move();
    if (move.x === 0 && move.y === 0) return;
    goal.x = stage.view.goal.x + move.x * 0.3 * dt;
    goal.y = stage.view.goal.y + move.y * 0.3 * dt;
    stage.view.follow(goal);
  });
  return { characters, crowd };
}

/** The game (B3.12): log in, choose or create a character, and play on the server's maps. */
function runGame(
  stage: Stage,
  backdrop: MapView,
  objects: ObjectLayer,
  art: Art,
  tiles: THREE.Texture,
  keyboard: KeyboardInput,
  audio: HowlerAudio,
) {
  // The keys, the touch controls and the controller feed the same actions (B5.9c, B5.9g);
  // two fingers on the game zoom it on a touch screen.
  const input = new Inputs([keyboard, touchInput, padInput]);
  new Pinch(stage).bind();
  const backdropGroup = new THREE.Group();
  backdropGroup.add(backdrop.group, objects.group);
  stage.scene.add(backdropGroup);
  // What maps need, kept on the device (B3.10b).
  const content = new DeviceContent(deviceStore());
  const world = new LiveWorld({
    stage,
    input,
    audio,
    tileset: starterTileset,
    tiles,
    library: art.libraryFor,
    looks: art.looks,
    backdrop: backdropGroup,
    content,
    clientBuild: CLIENT_BUILD,
    notes: new BrowserStorage('mmorpg:', 'session'),
    onEnded: worldEnded,
    onContent: () => void contentChanged(),
  });
  setWorldRunner(world);
  // The target rings' style (a comfort switch, B5.5), now and whenever it changes.
  world.setRingStyle(useUi.getState().ringStyle);
  useUi.subscribe((s, was) => {
    if (s.ringStyle !== was.ringStyle) world.setRingStyle(s.ringStyle);
  });
  // A phone in the background counts as a disconnect (design 2.26.2); it comes back in front.
  const touch = isTouchDevice();
  document.addEventListener('visibilitychange', () => {
    if (!touch) return;
    if (document.visibilityState === 'hidden') world.background();
    else world.foreground();
  });
  window.addEventListener('pagehide', () => world.pageHidden());
  window.addEventListener('offline', () => world.offline());
  window.addEventListener('online', () => world.online());
  // Controllers (B5.9g): read once a frame; while a window is open the pad moves through it.
  const focus = new PadFocus();
  focus.attach(padInput);
  const poller = new GamepadPoller(padInput, {
    onChange: ({ kind, id, count }) => {
      usePad.getState().set({ connected: count });
      const name = padName(id, t('core.pad.unnamed'));
      world.announce(
        t(kind === 'connected' ? 'core.pad.connected' : 'core.pad.disconnected', { name }),
      );
    },
    onUse: ({ id }) => usePad.getState().set({ style: padStyle(id), name: padName(id, '') }),
    onActive: () => {
      if (!usePad.getState().using) usePad.getState().set({ using: true });
    },
  });
  // The mouse or keyboard taking over again shows key names and drops the pad's focus mark.
  const handBack = (e: Event) => {
    if (!e.isTrusted || !usePad.getState().using) return;
    usePad.getState().set({ using: false });
    focus.release();
  };
  window.addEventListener('pointerdown', handBack, true);
  window.addEventListener('keydown', handBack, true);
  input.onPress('menu', () => usePad.getState().set({ menuOpen: !usePad.getState().menuOpen }));
  input.onPress('settings', () => useUi.getState().setSettingsOpen(!useUi.getState().settingsOpen));
  padInput.onNav((nav) => {
    if (nav.kind === 'cursor') world.cursorTarget(nav.x, nav.y);
  });
  // The game's own default layout (the editor's Controls settings), as a player enters.
  void loadGameLayout(padBindings);
  useGame.subscribe((s, was) => {
    if (s.screen === 'world' && was.screen !== 'world') void loadGameLayout(padBindings);
  });
  // Behind the menus the camera drifts slowly over the title map (or the starter field).
  let drift = 0;
  const goal = { x: 0, y: 0 };
  stage.each((dt) => {
    const area =
      world.titleArea ??
      (backdropGroup.visible
        ? { width: backdrop.grid.pixelWidth, height: backdrop.grid.pixelHeight }
        : undefined);
    if (area) {
      stage.view.bounds = area;
      drift += dt;
      goal.x = area.width / 2 + Math.sin(drift / 9000) * Math.min(500, area.width / 4);
      goal.y = area.height / 2 + Math.cos(drift / 13000) * Math.min(200, area.height / 4);
      stage.view.follow(goal);
    }
    const padUsed = usePad.getState().using;
    poller.poll(performance.now(), () => padUsed && windowOpen());
    if (padUsed) focus.sync();
    world.update(dt);
    useUi.getState().setScene(world.characterCount, world.bakeCount);
  });
  void boot();
  // The language the player picks loads its strings at once (the demos have no server).
  useUi.subscribe((s, was) => {
    if (s.language !== was.language) void loadStrings();
  });
  // For tests and debugging: the device's downloads and the screens' store.
  return { world, content, game: useGame, touch: touchInput, pad: padInput, padState: usePad };
}

type Art = Awaited<ReturnType<typeof loadArt>>;

if (!hasWebGL2(canvas)) {
  ui.setStatus('no-webgl');
} else {
  const stage = new Stage(canvas, (stats) => useUi.getState().setFrameStats(stats));
  const resize = () => stage.resize(window.innerWidth, window.innerHeight);
  // A new pixel ratio without a resize (another screen) the stage sees for itself.
  window.addEventListener('resize', resize);
  // One sound for the page (the demos play none, but keep the volumes the same way).
  const audio = new HowlerAudio(undefined, {
    volumes: ui.volumes,
    // Phones get less decoded audio (design 2.25: 32 MB rather than 64 MB).
    lowMemory: ui.lowMemory ?? onPhone(),
  });
  audio.setMuteInBackground(ui.muteInBackground);
  // The player's settings (B2.19, B2.19b), now and whenever the window changes them.
  stage.setFrameRate(ui.frameRate);
  stage.setResolution(ui.resolution);
  stage.setDepthBlur(ui.depthBlur);
  useUi.subscribe((s, was) => {
    if (s.frameRate !== was.frameRate) stage.setFrameRate(s.frameRate);
    if (s.resolution !== was.resolution) stage.setResolution(s.resolution);
    if (s.depthBlur !== was.depthBlur) stage.setDepthBlur(s.depthBlur);
    if (s.volumes !== was.volumes) {
      for (const [category, volume] of Object.entries(s.volumes) as [AudioCategory, number][]) {
        if (volume !== was.volumes[category]) audio.setVolume(category, volume);
      }
    }
    if (s.muteInBackground !== was.muteInBackground) audio.setMuteInBackground(s.muteInBackground);
    if (s.lowMemory !== was.lowMemory) audio.setLowMemory(s.lowMemory ?? onPhone());
  });
  resize();
  // One keyboard for the page, on the player's keys: movement, and the overlay key (F3) in
  // the demos too.
  const input = new KeyboardInput(keyBindings);
  input.onPress('overlay', () => useUi.getState().setOverlay(!useUi.getState().overlay));
  let tiles: THREE.Texture;
  let loaded: Awaited<ReturnType<typeof loadObjects>>;
  let art: Art;
  try {
    // The first loading screen's progress: the tiles, the objects and the character art.
    let done = 0;
    const counted = <T,>(p: Promise<T>) =>
      p.then((v) => (useUi.getState().setProgress(++done / 3), v));
    [tiles, loaded, art] = await Promise.all([
      counted(loadTiles()),
      counted(loadObjects()),
      counted(loadArt()),
    ]);
  } catch (err) {
    ui.noArt(err instanceof MissingArt ? err.message : `The art did not load: ${String(err)}`);
    throw err;
  }
  const garden = params.get('demo') === 'garden';
  const town = params.get('demo') === 'town';
  const room = params.get('demo') === 'interior';
  const map = garden
    ? new MapView(createGardenMap(), gardenTileset, tiles)
    : new MapView(
        town ? createTownMap() : room ? createInteriorMap() : createStarterMap(),
        starterTileset,
        tiles,
      );
  // Trees, rocks and props from the LPC object atlas, with their credits.
  const objects = new ObjectLayer(loaded.atlas, loaded.texture, stage.view.settings.pitch);
  // The town's objects as placed, out of all it asks for (for its test).
  let placed = { placed: 0, of: 0 };
  if (garden) placeGarden(objects, map.grid);
  else if (town) placed = { placed: placeTown(objects, map.grid), of: TOWN_OBJECTS.length };
  else if (room) placeInterior(objects, map.grid);
  else placeScenery(objects, map.grid);
  // The demo's own player and the shot it is in.
  // ?effects=all turns every effect on in the town square (the frame-rate check's scene).
  const scene = garden
    ? { focus: GARDEN_FOCUS, atmosphere: GARDEN_ATMOSPHERE }
    : town
      ? {
          focus: TOWN_FOCUS,
          atmosphere: params.get('effects') === 'all' ? TOWN_EVERY_EFFECT : TOWN_ATMOSPHERE,
        }
      : room
        ? { focus: INTERIOR_FOCUS, atmosphere: {} }
        : null;
  // Falling leaves and petals are LPC art from the same atlas.
  stage.atmosphere.setParticleArt(particleArt(loaded.atlas, loaded.texture));
  let elapsed = 0;
  stage.each((dt) => {
    elapsed += dt;
    map.setTime(elapsed);
  });
  // ?focus=x,y places the camera (map pixels), for debugging and visual tests.
  const focus = params.get('focus')?.split(',').map(Number);
  stage.view.snap(
    focus?.length === 2 && focus.every(Number.isFinite)
      ? { x: focus[0]!, y: focus[1]! }
      : (scene?.focus ?? { x: map.grid.pixelWidth / 2, y: map.grid.pixelHeight / 2 }),
  );
  let debug: Record<string, unknown>;
  if (ui.mode === 'demo') {
    stage.scene.add(map.group, objects.group);
    // ?crowd=n sets the crowd's size.
    const crowd = Number(params.get('crowd') ?? (garden ? 12 : town ? 8 : room ? 0 : 100));
    debug = {
      ...runDemo(stage, map, art, input, Number.isInteger(crowd) ? crowd : 100, scene?.focus),
    };
    // The shot's atmosphere (?atmosphere=off draws the scene without it).
    if (scene && params.get('atmosphere') !== 'off')
      stage.setAtmosphere(atmosphereFromData(scene.atmosphere), map);
  } else {
    debug = { ...runGame(stage, map, objects, art, tiles, input, audio) };
  }
  if (import.meta.env.DEV) {
    // Inspection handle for tests and debugging; not part of production builds.
    (window as unknown as { mmorpgDebug: unknown }).mmorpgDebug = {
      stage,
      input,
      audio,
      map,
      objects,
      /** The HUD's store (status, the frame numbers, the display settings). */
      ui: useUi,
      /** The player menu's entries and the badges' looks, for modules' probes in tests (B7.6b). */
      playerActions,
      /** The player menu's store: tests open a player's menu without aiming a click. */
      playerUi: usePlayerUi,
      playerBadges,
      /** The HUD's button spots (B5.9d), for tests and for modules without a bundle yet. */
      hudButtons: { register: registerHudButton },
      ...debug,
      /** Sets the atmosphere from map-row data (null: every effect off). */
      atmosphere: (data: AtmosphereData | null) =>
        stage.setAtmosphere(data ? atmosphereFromData(data) : null, map),
      garden: GARDEN_ATMOSPHERE,
      town: TOWN_ATMOSPHERE,
      placed,
    };
  }
  // ?tiltshift=1 turns on tilt-shift without a map that sets it.
  if (params.get('tiltshift') === '1') stage.setTiltShift({});
  stage.start();
  ui.setStatus('ready', stage.describe());
}

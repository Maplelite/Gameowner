import { useEffect, useMemo, useRef, useState } from 'react';
import {
  composeFrame,
  FOURSEASONS_ATLAS,
  FOURSEASONS_CELLS,
  needsOversize,
  createPixelHeroesLibrary,
  PIXEL_HEROES_PRESET,
  type Direction,
  type Look,
  type PaperdollCatalog,
  type PaperdollLibrary,
  type PixelHeroesManifest,
  type SpritePreset,
} from '@mmorpg/render-core';
import { creationLook } from '@mmorpg/module-paperdoll/client';
import { fitLook, loadPreset } from '../game/looks.js';
import type { CreationChoice } from '../game/state.js';
import { t } from '../game/api.js';
import { theme } from './theme.js';

const ART = `${import.meta.env.BASE_URL}assets/pixelheroes/`;
const SCALE = 5;
const TILES = `${import.meta.env.BASE_URL}assets/tiles/`;
const THUMB = 52;
/** Categories shown as small heads rather than whole bodies. */
const HEAD_CATEGORIES = new Set(['hair', 'head', 'eyes', 'glasses', 'beard', 'ears', 'nose']);

interface Art {
  preset: SpritePreset;
  library: PaperdollLibrary & PaperdollCatalog;
}

let art: Promise<Art | null> | undefined;
/** The Pixel Heroes sheets, the art the game itself draws with. */
function loadArt(): Promise<Art | null> {
  art ??= (async () => {
    try {
      const res = await fetch(`${ART}heroes.json`);
      if (!res.ok) return null;
      const manifest = (await res.json()) as PixelHeroesManifest;
      const preset = await loadPreset();
      return {
        preset,
        library: createPixelHeroesLibrary(manifest, PIXEL_HEROES_PRESET, { baseUrl: ART }),
      };
    } catch {
      return null;
    }
  })();
  return art;
}

const humanize = (key: string) => key[0]!.toUpperCase() + key.slice(1).replace(/_/g, ' ');
const DIRECTIONS: { dir: Direction; label: string; arrow: string }[] = [
  { dir: 'left', label: 'left', arrow: '◀' },
  { dir: 'up', label: 'away', arrow: '▲' },
  { dir: 'down', label: 'forward', arrow: '▼' },
  { dir: 'right', label: 'right', arrow: '▶' },
];

const button: React.CSSProperties = {
  font: '600 13px system-ui, sans-serif',
  color: theme.text,
  background: 'transparent',
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
  cursor: 'pointer',
  minHeight: 40,
  minWidth: 40,
  padding: '0 10px',
};

/** Paints one composed frame (cropped when `crop` is given) onto a canvas, scaled up. */
function paint(
  el: HTMLCanvasElement,
  raster: { width: number; height: number; pixels: Uint8ClampedArray | Uint8Array },
  size: number,
  crop?: { x: number; y: number; w: number; h: number },
  scene?: HTMLCanvasElement,
  scale = 0,
) {
  const off = document.createElement('canvas');
  off.width = raster.width;
  off.height = raster.height;
  const image = off.getContext('2d')!.createImageData(raster.width, raster.height);
  image.data.set(raster.pixels);
  off.getContext('2d')!.putImageData(image, 0, 0);
  el.width = size;
  el.height = size;
  const ctx = el.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, size, size);
  if (scene) {
    // The ground sits under the character's feet, so it is drawn low in the frame.
    const h = size * 0.24;
    ctx.drawImage(scene, 0, 0, scene.width, scene.height, 0, size - h, size, h);
  }
  if (scale > 0) {
    // A frame wider than the body's (a swing) is centred on it at the same scale.
    const d = raster.width * scale;
    ctx.drawImage(off, (size - d) / 2, (size - d) / 2, d, d);
    return;
  }
  const c = crop ?? { x: 0, y: 0, w: raster.width, h: raster.height };
  ctx.drawImage(off, c.x, c.y, c.w, c.h, 0, 0, size, size);
}

/** One small picture of an option on the character, drawn with the same code as the big one. */
function Thumb({ look, art, crop }: { look: Look; art: Art; crop: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [, setReady] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { library, preset } = art;
    if (library.ready && !library.ready(look)) {
      void library.prepare?.(look).then(() => setReady((n) => n + 1));
      return;
    }
    const w = preset.frameWidth;
    paint(
      el,
      composeFrame(look, library, preset, 'idle', 'down', 0),
      THUMB * 2,
      crop ? { x: w * 0.2, y: 0, w: w * 0.6, h: w * 0.6 } : undefined,
    );
  });
  return (
    <canvas
      ref={ref}
      style={{ width: THUMB, height: THUMB, imageRendering: 'pixelated' }}
      aria-hidden="true"
    />
  );
}

let scene: Promise<HTMLCanvasElement | null> | undefined;
/**
 * A bit of ground to stand on, made of the game's own lane tiles (the fourSeasons sheet the
 * maps draw with): a strip of surface over the body it sits on, low in the picture.
 */
function loadScene(): Promise<HTMLCanvasElement | null> {
  scene ??= (async () => {
    try {
      const image = new Image();
      image.src = `${TILES}fourseasons.png`;
      await image.decode();
      const cell = 32;
      const cols = FOURSEASONS_ATLAS.columns;
      const out = document.createElement('canvas');
      out.width = cell * 4;
      out.height = cell * 2;
      const ctx = out.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      const tile = (id: number, tx: number, ty: number) =>
        ctx.drawImage(
          image,
          ((id - 1) % cols) * cell,
          Math.floor((id - 1) / cols) * cell,
          cell,
          cell,
          tx * cell,
          ty * cell,
          cell,
          cell,
        );
      for (let tx = 0; tx < 4; tx++) {
        tile(FOURSEASONS_CELLS.surface, tx, 0);
        tile(FOURSEASONS_CELLS.under, tx, 1);
      }
      return out;
    } catch {
      return null;
    }
  })();
  return scene;
}

/** The part of the weapon row's pick that the preview draws, for this body. */
function weaponPart(options: CreationChoice[], choices: Record<string, string>): string | null {
  const w = options.find((o) => o.category === 'weapon' && o.key === choices.weapon);
  return w?.part ? w.part.replaceAll('{body}', choices.body ?? '') : null;
}

/**
 * A character standing still, facing forward, for the select screen's slots: the same art
 * and paper-doll code as the game, from the choices it was created with.
 */
export function CharacterPortrait({
  options,
  choices,
  size = 96,
}: {
  options: CreationChoice[];
  choices: Record<string, string>;
  size?: number;
}) {
  const [loaded, setLoaded] = useState<Art | null | undefined>(undefined);
  const [, setReady] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    void loadArt().then(setLoaded);
  }, []);
  const look = useMemo(
    () => (loaded ? fitLook(creationLook(options, choices), loaded.library) : null),
    [loaded, options, choices],
  );
  useEffect(() => {
    const el = canvas.current;
    if (!el || !loaded || !look) return;
    const { library, preset } = loaded;
    if (library.ready && !library.ready(look)) {
      void library.prepare?.(look).then(() => setReady((n) => n + 1));
      return;
    }
    const scale = Math.max(1, Math.floor((size * 2) / preset.frameWidth));
    paint(
      el,
      composeFrame(look, library, preset, 'idle', 'down', 0),
      size * 2,
      undefined,
      undefined,
      scale,
    );
  });
  if (!loaded || !look) return <div style={{ width: size, height: size }} aria-hidden="true" />;
  return (
    <canvas
      ref={canvas}
      className="character-portrait"
      style={{ width: size, height: size, imageRendering: 'pixelated' }}
      aria-hidden="true"
    />
  );
}

/**
 * The character stage of the visual creator (design 5.2.5): the character stands on a patch
 * of LPC ground, large, animated and turnable, drawn with the published sprite definition
 * through the paper-doll code the game uses. A new weapon pick plays one swing with it.
 */
export function CreatorStage({
  options,
  choices,
}: {
  options: CreationChoice[];
  choices: Record<string, string>;
}) {
  const [loaded, setLoaded] = useState<Art | null | undefined>(undefined);
  const [ground, setGround] = useState<HTMLCanvasElement | null>(null);
  const [, setReady] = useState(0);
  const [direction, setDirection] = useState<Direction>('down');
  const [walking, setWalking] = useState(true);
  const [swing, setSwing] = useState(0);
  const [frame, setFrame] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    void loadArt().then(setLoaded);
    void loadScene().then(setGround);
  }, []);
  const look = useMemo(
    () => (loaded ? fitLook(creationLook(options, choices), loaded.library) : null),
    [loaded, options, choices],
  );
  // A weapon pick (after the first look) plays a swing with the weapon.
  const weapon = weaponPart(options, choices);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else if (weapon) setSwing((n) => n + 1);
  }, [weapon]);
  const [swinging, setSwinging] = useState(false);
  useEffect(() => {
    if (swing > 0) setSwinging(true);
  }, [swing]);
  const drawn = useMemo<Look | null>(() => {
    if (!look || !loaded) return null;
    if (swinging && weapon) {
      return { ...look, weapon_main: { part: weapon } };
    }
    return look;
  }, [look, loaded, swinging, weapon]);
  const animation = swinging ? 'slash' : walking ? 'walk' : 'idle';
  const def = loaded?.preset.animations[animation];
  const frames = def ? (def.cycle?.length ?? def.frames) : 1;
  useEffect(() => {
    setFrame(0);
    if (!def || (!walking && !swinging)) return;
    const timer = setInterval(() => {
      setFrame((f) => {
        if (swinging && f + 1 >= frames) {
          setSwinging(false);
          return 0;
        }
        return (f + 1) % frames;
      });
    }, def.frameMs);
    return () => clearInterval(timer);
  }, [def, frames, walking, swinging]);
  useEffect(() => {
    const el = canvas.current;
    if (!el || !loaded || !drawn || !def) return;
    const { library, preset } = loaded;
    if (library.ready && !library.ready(drawn)) {
      void library.prepare?.(drawn).then(() => setReady((n) => n + 1));
      return;
    }
    const size = needsOversize(drawn, library, preset, animation, direction)
      ? preset.oversizeFrame
      : preset.frameWidth;
    const raster = composeFrame(drawn, library, preset, animation, direction, frame % frames, size);
    paint(el, raster, preset.frameWidth * SCALE, undefined, ground ?? undefined, SCALE);
    // What the canvas shows, for tests: the parts and palettes drawn.
    el.dataset.drawn = JSON.stringify(look);
    el.dataset.direction = direction;
    el.dataset.animation = animation;
  });
  if (!loaded || !look) return null;
  return (
    <div className="creator-stage" style={{ display: 'grid', gap: 8, justifyItems: 'center' }}>
      <canvas
        ref={canvas}
        id="creation-preview"
        aria-label="Character preview"
        style={{
          width: 'min(320px, 100%)',
          aspectRatio: '1',
          background: '#2c3a2a',
          border: `1px solid ${theme.line}`,
          borderRadius: 10,
          imageRendering: 'pixelated',
        }}
      />
      <div role="group" aria-label="Turn" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {DIRECTIONS.map((d) => (
          <button
            key={d.dir}
            type="button"
            style={{
              ...button,
              ...(d.dir === direction && { borderColor: theme.accent, color: theme.accent }),
            }}
            aria-label={`Face ${d.label}`}
            aria-pressed={d.dir === direction}
            onClick={() => setDirection(d.dir)}
          >
            {d.arrow}
          </button>
        ))}
        <button
          type="button"
          style={button}
          aria-pressed={walking}
          onClick={() => setWalking(!walking)}
        >
          {walking ? 'Stand' : 'Walk'}
        </button>
        {weapon && (
          <button type="button" style={button} onClick={() => setSwing((n) => n + 1)}>
            Swing
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The "Character settings" panel: one row per part, with its name, the choice in words and
 * arrows to cycle it. Colour rows show swatches; a row's pictures open when it is tapped.
 */
export function CreatorSettings({
  options,
  categories,
  offers,
  choices,
  onPick,
}: {
  options: CreationChoice[];
  categories: string[];
  offers: Record<string, CreationChoice[]>;
  choices: Record<string, string>;
  onPick(category: string, key: string): void;
}) {
  const [loaded, setLoaded] = useState<Art | null | undefined>(undefined);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    void loadArt().then(setLoaded);
  }, []);
  if (!loaded) return null;
  const shown = categories.filter((c) => (offers[c]?.length ?? 0) > 1);
  const lookFor = (picks: Record<string, string>) =>
    fitLook(creationLook(options, picks), loaded.library);
  return (
    <section
      aria-label="Character settings"
      style={{ display: 'grid', gap: 10, alignContent: 'start', minWidth: 0 }}
    >
      <h2 style={{ margin: 0, font: '600 15px system-ui, sans-serif' }}>Character settings</h2>
      {shown.map((category) => {
        const list = offers[category]!;
        const at = Math.max(
          0,
          list.findIndex((o) => o.key === choices[category]),
        );
        const step = (by: number) =>
          onPick(category, list[(at + by + list.length) % list.length]!.key);
        const colour = list.every((o) => !o.part && o.palette);
        const pictures = !colour && open === category;
        return (
          <div key={category} className="creator-row" data-category={category}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                style={button}
                aria-label={`Previous ${humanize(category)}`}
                onClick={() => step(-1)}
              >
                {'\u2039'}
              </button>
              <label style={{ flex: 1, minWidth: 0, display: 'grid', gap: 2 }}>
                <span style={{ font: '11px system-ui, sans-serif', color: theme.muted }}>
                  {humanize(category)}
                </span>
                <select
                  style={{ ...button, fontWeight: 400, background: theme.field, width: '100%' }}
                  aria-label={humanize(category)}
                  value={choices[category]}
                  onChange={(e) => onPick(category, e.target.value)}
                >
                  {list.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label ? t(o.label) : o.key}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                style={button}
                aria-label={`Next ${humanize(category)}`}
                onClick={() => step(1)}
              >
                {'\u203a'}
              </button>
              {!colour && (
                <button
                  type="button"
                  style={button}
                  aria-label={`Pictures of ${humanize(category)}`}
                  aria-expanded={pictures}
                  onClick={() => setOpen(pictures ? null : category)}
                >
                  {'\u25a6'}
                </button>
              )}
            </div>
            {(colour || pictures) && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                {list.map((o) => {
                  const on = o.key === choices[category];
                  const name = o.label ? t(o.label) : o.key;
                  const palette = o.palette ? loaded.library.palette(o.palette) : undefined;
                  const swatch = palette?.[Math.floor(palette.length / 2)];
                  const thumb = colour ? null : lookFor({ ...choices, [category]: o.key });
                  return (
                    <button
                      key={o.key}
                      type="button"
                      data-option={o.key}
                      aria-label={name}
                      title={name}
                      aria-pressed={on}
                      onClick={() => onPick(category, o.key)}
                      style={{
                        ...button,
                        padding: 2,
                        minWidth: colour ? 40 : THUMB + 6,
                        background: swatch
                          ? `rgb(${swatch[0]}, ${swatch[1]}, ${swatch[2]})`
                          : theme.field,
                        ...(on && { borderColor: theme.accent, boxShadow: '0 0 0 2px #e7c35a' }),
                      }}
                    >
                      {thumb && (
                        <Thumb look={thumb} art={loaded} crop={HEAD_CATEGORIES.has(category)} />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

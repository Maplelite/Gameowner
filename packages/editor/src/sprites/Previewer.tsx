import { useEffect, useMemo, useRef, useState } from 'react';
import {
  composeFrame,
  createLpcLibrary,
  needsOversize,
  type Direction,
  type Look,
  type LpcLibrary,
  type PaperdollLayer,
  type SpritePreset,
} from '@mmorpg/render-core';
import type { LpcManifest } from '@mmorpg/shared';
import { loadManifest } from './lpc-art.js';
import { PartPicker } from './PartPicker.js';
import { bodyTypesOf, dress, layerRows, onBody, TEST_CHARACTERS } from './test-looks.js';

const DIRECTIONS: Direction[] = ['up', 'left', 'down', 'right'];
const SCALE = 3;
const STRIP_SCALE = 2;
/**
 * The most parts a layer's menu lists in the table (the worn one first): the whole set is
 * thousands of parts, searched and paged in "Find a part" below it.
 */
export const MENU_LIMIT = 400;

export { loadManifest };

/**
 * The paper-doll previewer (design 4): a test character in LPC parts with any part on any
 * layer, an animation played or scrubbed frame by frame in each direction, layers toggled,
 * and the draw order the sprite definition gives for it. The test characters include
 * monsters built from LPC monster parts (B2.20), and the monster layers (tails, wings,
 * horns, fins, ears) list every part LPC has for them.
 */
export function Previewer({ preset }: { preset: SpritePreset }) {
  const [lpc, setLpc] = useState<LpcManifest | null | undefined>(undefined);
  const [bodyType, setBodyType] = useState('male');
  const [character, setCharacter] = useState(TEST_CHARACTERS[0]!.key);
  const [look, setLook] = useState<Look>(() => dress(TEST_CHARACTERS[0]!, 'male'));
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const animations = Object.keys(preset.animations);
  const [animation, setAnimation] = useState(animations.includes('walk') ? 'walk' : animations[0]!);
  const [direction, setDirection] = useState<Direction>('down');
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [, setLoaded] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    void loadManifest().then(setLpc);
  }, []);

  const library = useMemo<LpcLibrary | null>(
    () => (lpc ? createLpcLibrary(lpc, preset, { baseUrl: '/assets/lpc/' }) : null),
    [lpc, preset],
  );
  // The parts of the body type, every layer, for the table's menus.
  const [partsOf, setPartsOf] = useState('');
  useEffect(() => {
    let live = true;
    if (library) void library.loadParts(bodyType).then(() => live && setPartsOf(bodyType));
    return () => {
      live = false;
    };
  }, [library, bodyType]);
  const bodyTypes = useMemo(() => (lpc ? bodyTypesOf(lpc) : []), [lpc]);
  // One row per layer, worked out when the parts change, not on every animation frame.
  const rows = useMemo(
    () => (library ? layerRows(library, bodyType) : []),
    // partsOf changes when the parts of the body type have loaded.
    [library, bodyType, partsOf],
  );
  const def = preset.animations[animation] ?? preset.animations[animations[0]!]!;
  const frames = def.cycle?.length ?? def.frames;

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setFrame((f) => (f + 1) % frames), def.frameMs);
    return () => clearInterval(timer);
  }, [playing, frames, def.frameMs]);

  // The look being drawn: the outfit minus hidden layers.
  const shown = useMemo<Look>(() => {
    const out: Look = {};
    for (const [layer, part] of Object.entries(look)) {
      if (part && !hidden.has(layer)) out[layer as PaperdollLayer] = part;
    }
    return out;
  }, [look, hidden]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !library || !preset.animations[animation]) return;
    if (library.ready && !library.ready(shown)) {
      // The sheets are loading: what is on the canvas is not this frame yet.
      el.dataset.drawn = '';
      void library.prepare?.(shown).then(() => setLoaded((n) => n + 1));
      return;
    }
    const size = needsOversize(shown, library, preset, animation, direction)
      ? preset.oversizeFrame
      : preset.frameWidth;
    const raster = composeFrame(shown, library, preset, animation, direction, frame % frames, size);
    const off = document.createElement('canvas');
    off.width = raster.width;
    off.height = raster.height;
    const image = off.getContext('2d')!.createImageData(raster.width, raster.height);
    image.data.set(raster.pixels);
    off.getContext('2d')!.putImageData(image, 0, 0);
    el.width = preset.oversizeFrame * SCALE;
    el.height = preset.oversizeFrame * SCALE;
    const ctx = el.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, el.width, el.height);
    const d = raster.width * SCALE;
    ctx.drawImage(off, (el.width - d) / 2, (el.height - d) / 2, d, d);
    // What the canvas shows, for tests: the look's layers and the frame drawn.
    el.dataset.drawn = `${Object.keys(shown).sort().join(',')}|${animation}:${direction}:${frame % frames}`;
  });

  // The same frame facing each way, side by side: what a look wears shows in all four.
  const strip = useRef<(HTMLCanvasElement | null)[]>([]);
  useEffect(() => {
    if (!library || !preset.animations[animation] || !library.ready(shown)) return;
    DIRECTIONS.forEach((d, i) => {
      const el = strip.current[i];
      if (!el) return;
      const size = needsOversize(shown, library, preset, animation, d)
        ? preset.oversizeFrame
        : preset.frameWidth;
      const raster = composeFrame(shown, library, preset, animation, d, frame % frames, size);
      const off = document.createElement('canvas');
      off.width = raster.width;
      off.height = raster.height;
      const image = off.getContext('2d')!.createImageData(raster.width, raster.height);
      image.data.set(raster.pixels);
      off.getContext('2d')!.putImageData(image, 0, 0);
      el.width = preset.oversizeFrame * STRIP_SCALE;
      el.height = preset.oversizeFrame * STRIP_SCALE;
      const ctx = el.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, el.width, el.height);
      const w = raster.width * STRIP_SCALE;
      ctx.drawImage(off, (el.width - w) / 2, (el.height - w) / 2, w, w);
      el.dataset.drawn = `${Object.keys(shown).sort().join(',')}|${animation}:${d}:${frame % frames}`;
    });
  });

  const order = preset.layerOrder(animation, direction);
  if (lpc === null) {
    return (
      <section className="previewer" aria-label="Previewer">
        <p className="error" role="alert">
          The LPC sprites are missing. Run pnpm lpc:import.
        </p>
      </section>
    );
  }
  if (!lpc || !library) return <p className="muted">Loading the LPC sprites…</p>;

  return (
    <section className="previewer" aria-label="Previewer">
      <div className="preview-stage">
        <canvas
          ref={canvas}
          className="preview-canvas"
          aria-label="Preview"
          data-frame={frame % frames}
        />
        <div className="direction-strip" aria-label="All directions">
          {DIRECTIONS.map((d, i) => (
            <canvas
              key={d}
              ref={(el) => {
                strip.current[i] = el;
              }}
              aria-label={`Facing ${d}`}
              style={{ imageRendering: 'pixelated' }}
            />
          ))}
        </div>
        <div className="preview-controls">
          <select
            aria-label="Animation"
            value={animation}
            onChange={(e) => (setAnimation(e.target.value), setFrame(0))}
          >
            {animations.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <div className="direction-buttons" role="radiogroup" aria-label="Direction">
            {DIRECTIONS.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={direction === d}
                onClick={() => setDirection(d)}
              >
                {d}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setPlaying(!playing)}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <label className="inline">
            Frame
            <input
              type="range"
              aria-label="Frame"
              min={0}
              max={frames - 1}
              value={frame % frames}
              onChange={(e) => {
                setPlaying(false);
                setFrame(Number(e.target.value));
              }}
            />
            <span className="muted">
              {(frame % frames) + 1} / {frames}
            </span>
          </label>
        </div>
      </div>

      <div className="preview-side">
        <div className="art-row">
          <label className="inline">
            Character
            <select
              aria-label="Test character"
              value={character}
              onChange={(e) => {
                const picked = TEST_CHARACTERS.find((c) => c.key === e.target.value)!;
                const body =
                  picked.body && bodyTypes.includes(picked.body) ? picked.body : bodyType;
                setCharacter(picked.key);
                setBodyType(body);
                setLook(dress(picked, body, lpc));
              }}
            >
              {TEST_CHARACTERS.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline">
            Body
            <select
              aria-label="Body type"
              value={bodyType}
              onChange={(e) => {
                setLook(onBody(look, bodyType, e.target.value, lpc));
                setBodyType(e.target.value);
              }}
            >
              {bodyTypes.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          <span className="muted">LPC art, credited in CREDITS.md</span>
        </div>
        <PartPicker
          key={bodyType}
          library={library}
          bodyTypes={bodyTypes}
          bodyType={bodyType}
          skin={look.body?.palette}
          onUse={(id, palette) => {
            const part = lpc.parts[id]!;
            const put = (base: Look): Look => ({
              ...base,
              [part.slot]: { part: id, ...(palette ? { palette } : {}) },
            });
            if (part.bodyType === bodyType) setLook(put(look));
            else {
              // Another body type: the outfit moves to it, with the part on top.
              void library.loadParts(part.bodyType).then(() => {
                setLook(put(onBody(look, bodyType, part.bodyType, lpc)));
                setBodyType(part.bodyType);
              });
            }
          }}
        />
        <table className="layers" data-parts-of={partsOf}>
          <thead>
            <tr>
              <th>Layer</th>
              <th>Part</th>
              <th>Palette</th>
              <th>Show</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ layer, parts: all, monster }) => {
              const current = look[layer];
              // Only so many in the menu, the worn one among them; "Find a part" has the rest.
              const parts =
                all.length > MENU_LIMIT
                  ? [...new Set([...(current ? [current.part] : []), ...all.slice(0, MENU_LIMIT)])]
                  : all;
              const palettes = current ? library.palettesFor(current.part) : [];
              return (
                <tr key={layer} data-layer={layer} className={monster ? 'monster' : undefined}>
                  <td
                    title={monster ? 'Monster layer: tails, wings, horns, fins, ears' : undefined}
                  >
                    {layer}
                  </td>
                  <td>
                    <select
                      aria-label={`${layer} part`}
                      value={current?.part ?? ''}
                      onChange={(e) => {
                        const next = { ...look };
                        if (!e.target.value) delete next[layer];
                        else {
                          const pal = library.palettesFor(e.target.value);
                          next[layer] = {
                            part: e.target.value,
                            ...(pal[0] ? { palette: pal[0] } : {}),
                          };
                        }
                        setLook(next);
                      }}
                    >
                      <option value="">none</option>
                      {parts.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    {palettes.length > 0 && (
                      <select
                        aria-label={`${layer} palette`}
                        value={current?.palette ?? ''}
                        onChange={(e) =>
                          setLook({ ...look, [layer]: { ...current!, palette: e.target.value } })
                        }
                      >
                        {palettes.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Show ${layer}`}
                      checked={!hidden.has(layer)}
                      onChange={(e) => {
                        const next = new Set(hidden);
                        if (e.target.checked) next.delete(layer);
                        else next.add(layer);
                        setHidden(next);
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <h3>
          Draw order for {animation} facing {direction}
        </h3>
        <ol className="draw-order" aria-label="Draw order">
          {order.map((l) => (
            <li key={l} className={shown[l] ? 'worn' : 'empty'}>
              {l}
            </li>
          ))}
        </ol>
        <p className="hint">Back to front; worn layers are bold.</p>
      </div>
    </section>
  );
}

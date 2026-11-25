import { useEffect, useMemo, useRef, useState } from 'react';
import {
  composeFrame,
  type Direction,
  type Look,
  type PaperdollLayer,
  type SpritePreset,
} from '@mmorpg/render-core';
import { HERO_FACINGS, heroBodies, heroKeyOf, useHeroesLibrary } from './hero-art.js';
import { dress, layerRows, onBody, TEST_CHARACTERS } from './test-looks.js';

const SCALE = 3;
const STRIP_SCALE = 2;

/**
 * The sprite previewer (design 4): a test character dressed in the character rig's parts,
 * with any part of the rig on any layer, an animation played or scrubbed frame by frame,
 * layers toggled, and the draw order the sprite definition gives for it.
 *
 * The rig (Pixel Heroes) draws a character facing right and the engine mirrors it for the
 * other way, so the preview draws the one sheet and flips it for the left — what the game
 * shows is exactly what is drawn here.
 */
export function Previewer({ preset }: { preset: SpritePreset }) {
  const rig = useHeroesLibrary(preset);
  const heroes = rig?.manifest;
  const bodies = useMemo(() => (heroes ? heroBodies(heroes) : []), [heroes]);
  const [body, setBody] = useState('');
  const [character, setCharacter] = useState(TEST_CHARACTERS[0]!.key);
  const [look, setLook] = useState<Look | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const animations = Object.keys(preset.animations);
  const [animation, setAnimation] = useState(animations.includes('walk') ? 'walk' : animations[0]!);
  const [facing, setFacing] = useState<(typeof HERO_FACINGS)[number]>('right');
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [, setLoaded] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);

  // The first body the rig draws, once the index is in, dresses the first test character.
  useEffect(() => {
    if (!heroes || body) return;
    const first = bodies.includes('Human') ? 'Human' : bodies[0]!;
    setBody(first);
    setLook(dress(TEST_CHARACTERS[0]!, first, heroes));
  }, [heroes, bodies, body]);

  const def = preset.animations[animation] ?? preset.animations[animations[0]!]!;
  const frames = def?.cycle?.length ?? def?.frames ?? 1;

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setFrame((f) => (f + 1) % frames), def?.frameMs ?? 100);
    return () => clearInterval(timer);
  }, [playing, frames, def?.frameMs]);

  // The look being drawn: the outfit minus hidden layers.
  const shown = useMemo<Look>(() => {
    const out: Look = {};
    for (const [layer, part] of Object.entries(look ?? {})) {
      if (part && !hidden.has(layer)) out[layer as PaperdollLayer] = part;
    }
    return out;
  }, [look, hidden]);

  /** Draws one frame of the look, flipped for the left facing. */
  const paint = (
    el: HTMLCanvasElement,
    ways: (typeof HERO_FACINGS)[number],
    at: number,
    scale: number,
  ) => {
    if (!rig || !heroes || !preset.animations[animation]) return;
    const size = heroes.frameSize;
    const raster = composeFrame(shown, rig, preset, animation, 'right', at, size);
    const off = document.createElement('canvas');
    off.width = raster.width;
    off.height = raster.height;
    const image = off.getContext('2d')!.createImageData(raster.width, raster.height);
    image.data.set(raster.pixels);
    off.getContext('2d')!.putImageData(image, 0, 0);
    el.width = size * scale;
    el.height = size * scale;
    const ctx = el.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, el.width, el.height);
    // The pack draws one side; the other way is the same frame, mirrored.
    ctx.save();
    if (ways === 'left') {
      ctx.translate(el.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(off, 0, 0, el.width, el.height);
    ctx.restore();
  };

  useEffect(() => {
    const el = canvas.current;
    if (!el || !rig) return;
    if (!rig.ready(shown)) {
      // The sheets are loading: what is on the canvas is not this frame yet.
      el.dataset.drawn = '';
      void rig.prepare(shown).then(() => setLoaded((n) => n + 1));
      return;
    }
    paint(el, facing, frame % frames, SCALE);
    // What the canvas shows, for tests: the look's layers and the frame drawn.
    el.dataset.drawn = `${Object.keys(shown).sort().join(',')}|${animation}:${facing}:${frame % frames}`;
  });

  // The same frame facing each way, side by side: what a look wears shows in both.
  const strip = useRef<(HTMLCanvasElement | null)[]>([]);
  useEffect(() => {
    if (!rig || !preset.animations[animation] || !rig.ready(shown)) return;
    HERO_FACINGS.forEach((ways, i) => {
      const el = strip.current[i];
      if (!el) return;
      paint(el, ways, frame % frames, STRIP_SCALE);
      el.dataset.drawn = `${Object.keys(shown).sort().join(',')}|${animation}:${ways}:${frame % frames}`;
    });
  });

  const order = preset.layerOrder(animation, 'right' as Direction);
  if (rig === null) {
    return (
      <section className="previewer" aria-label="Previewer">
        <p className="error" role="alert">
          The character sprites are missing. Run pnpm heroes:build.
        </p>
      </section>
    );
  }
  if (!rig || !heroes || !look || !body) return <p className="muted">Loading the sprites…</p>;

  return (
    <section className="previewer" aria-label="Previewer">
      <div className="preview-stage">
        <canvas
          ref={canvas}
          className="preview-canvas"
          aria-label="Preview"
          data-frame={frame % frames}
        />
        <div className="direction-strip" aria-label="Both facings">
          {HERO_FACINGS.map((ways, i) => (
            <canvas
              key={ways}
              ref={(el) => {
                strip.current[i] = el;
              }}
              aria-label={`Facing ${ways}`}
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
          <div className="direction-buttons" role="radiogroup" aria-label="Facing">
            {HERO_FACINGS.map((ways) => (
              <button
                key={ways}
                type="button"
                role="radio"
                aria-checked={facing === ways}
                onClick={() => setFacing(ways)}
              >
                {ways}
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
                const next = picked.body && bodies.includes(picked.body) ? picked.body : body;
                setCharacter(picked.key);
                setBody(next);
                setLook(dress(picked, next, heroes));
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
              aria-label="Body"
              value={body}
              onChange={(e) => {
                setLook(onBody(look, body, e.target.value, heroes));
                setBody(e.target.value);
              }}
            >
              {bodies.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          <span className="muted">Character rig (Pixel Heroes), credited in CREDITS.md</span>
        </div>
        <table className="layers" data-body={body}>
          <thead>
            <tr>
              <th>Layer</th>
              <th>Part</th>
              <th>Show</th>
            </tr>
          </thead>
          <tbody>
            {layerRows(rig, body).map(({ layer, parts, monster }) => {
              const current = look[layer];
              return (
                <tr key={layer} data-layer={layer} className={monster ? 'monster' : undefined}>
                  <td
                    title={monster ? 'Monster layers: tails, wings, horns, fins, ears' : undefined}
                  >
                    {layer}
                  </td>
                  <td>
                    {parts.length === 0 ? (
                      <span className="muted">the rig draws none</span>
                    ) : (
                      <select
                        aria-label={`${layer} part`}
                        value={current?.part ?? ''}
                        onChange={(e) => {
                          const next = { ...look };
                          if (!e.target.value) delete next[layer];
                          else next[layer] = { part: e.target.value };
                          setLook(next);
                        }}
                      >
                        <option value="">none</option>
                        {parts.map((p) => (
                          <option key={p} value={p}>
                            {heroKeyOf(p)}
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
          Draw order for {animation} facing {facing}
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

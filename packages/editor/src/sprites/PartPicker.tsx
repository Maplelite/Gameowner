import { useEffect, useMemo, useRef, useState } from 'react';
import {
  composeFrame,
  defaultPalette,
  DEFAULT_PRESET,
  PAPERDOLL_LAYERS,
  type Direction,
  type Look,
  type LpcLibrary,
  type PaperdollLayer,
} from '@mmorpg/render-core';
import type { LpcPart } from '@mmorpg/shared';

/** How many parts a page of results lists: ten thousand parts are paged, never all drawn. */
export const PAGE_SIZE = 40;

const DIRECTIONS: Direction[] = ['down', 'left', 'up', 'right'];
const SCALE = 2;

/** A part's search text: its name, its id and its layer. */
const textOf = (id: string, p: LpcPart) => `${p.name} ${id} ${p.slot}`.toLowerCase();

/** The colours a part comes in: its fixed colour, or the names of its material's palettes. */
function coloursOf(library: LpcLibrary, id: string, p: LpcPart): string[] {
  if (p.variant) return [p.variant];
  // A face has two colours, `body.light+eye.blue`: both names are searchable.
  return [
    ...new Set(
      library
        .palettesFor(id)
        .flatMap((pal) => pal.split('+').map((one) => one.slice(one.indexOf('.') + 1))),
    ),
  ];
}

export { defaultPalette };

export interface PartFilter {
  /** A layer, or '' for every kind. */
  layer: string;
  bodyType: string;
  /** A colour name, or '' for any. */
  colour: string;
  /** Words that must all be in the part's name, id or layer. */
  query: string;
}

/**
 * The parts of the loaded manifest that match, sorted by id. Kinds a player does not pick
 * (NPC and effect parts) are marked in the list, not hidden.
 */
export function findParts(library: LpcLibrary, f: PartFilter): string[] {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  const colour = f.colour.toLowerCase().replaceAll(' ', '_');
  const out: string[] = [];
  for (const [id, p] of Object.entries(library.manifest.parts)) {
    if (p.bodyType !== f.bodyType || (f.layer && p.slot !== f.layer)) continue;
    if (words.length > 0) {
      const text = textOf(id, p);
      if (!words.every((w) => text.includes(w))) continue;
    }
    if (colour && !coloursOf(library, id, p).some((c) => c.toLowerCase() === colour)) continue;
    out.push(id);
  }
  return out.sort();
}

/** The colour names of the loaded parts for a body type (and layer), for the filter. */
export function coloursFor(library: LpcLibrary, bodyType: string, layer: string): string[] {
  const seen = new Set<string>();
  for (const [id, p] of Object.entries(library.manifest.parts)) {
    if (p.bodyType !== bodyType || (layer && p.slot !== layer)) continue;
    for (const c of coloursOf(library, id, p)) seen.add(c);
  }
  return [...seen].sort();
}

/** A bare character to show a part on: the body and a human head of the body type. */
export function baseLook(library: LpcLibrary, bodyType: string): Look {
  const has = (id: string) => library.manifest.parts[id] !== undefined;
  const body = `lpc.${bodyType}.body`;
  const head = [
    `lpc.${bodyType}.heads_human_${bodyType}`,
    `lpc.${bodyType}.heads_human_male`,
    `lpc.${bodyType}.heads_human_child`,
  ].find(has);
  const look: Look = {};
  if (has(body)) look.body = { part: body, palette: 'body.light' };
  if (head) look.head = { part: head, palette: 'body.light' };
  return look;
}

/**
 * A part worn on a bare character, drawn facing four ways: the preview of a chosen part.
 * The part is loaded with its sheets when chosen, and drawn once they are there.
 */
export function PartPreview({
  library,
  partId,
  palette,
}: {
  library: LpcLibrary;
  partId: string;
  palette?: string;
}) {
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const [, setLoaded] = useState(0);
  const [based, setBased] = useState('');
  const part = library.manifest.parts[partId];
  const bodyType = part?.bodyType;
  // The bare character's body and head are listed in the manifest before it is dressed.
  useEffect(() => {
    let live = true;
    if (bodyType) {
      void library.loadParts(bodyType, ['body', 'head']).then(() => live && setBased(bodyType));
    }
    return () => {
      live = false;
    };
  }, [library, bodyType]);
  const look = useMemo<Look>(() => {
    if (!part || based !== part.bodyType) return {};
    const out = baseLook(library, part.bodyType);
    out[part.slot as PaperdollLayer] = { part: partId, ...(palette ? { palette } : {}) };
    return out;
  }, [library, part, partId, palette, based]);

  useEffect(() => {
    if (!part || based !== part.bodyType) return;
    if (!library.ready(look)) {
      for (const c of canvases.current) if (c) c.dataset.drawn = '';
      void library.prepare(look).then(() => setLoaded((n) => n + 1));
      return;
    }
    const animation = part.animations.includes('idle') ? 'idle' : 'stand';
    DIRECTIONS.forEach((direction, i) => {
      const el = canvases.current[i];
      if (!el) return;
      const raster = composeFrame(look, library, DEFAULT_PRESET, animation, direction, 0);
      const off = document.createElement('canvas');
      off.width = raster.width;
      off.height = raster.height;
      const image = off.getContext('2d')!.createImageData(raster.width, raster.height);
      image.data.set(raster.pixels);
      off.getContext('2d')!.putImageData(image, 0, 0);
      el.width = raster.width * SCALE;
      el.height = raster.height * SCALE;
      const ctx = el.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, el.width, el.height);
      ctx.drawImage(off, 0, 0, el.width, el.height);
      el.dataset.drawn = `${partId}|${animation}:${direction}`;
    });
  });

  if (!part) return null;
  return (
    <div className="part-preview" aria-label="Part preview">
      {DIRECTIONS.map((d, i) => (
        <canvas
          key={d}
          ref={(el) => {
            canvases.current[i] = el;
          }}
          aria-label={`Preview ${d}`}
          style={{ imageRendering: 'pixelated' }}
        />
      ))}
    </div>
  );
}

/**
 * Search the whole LPC set (B2.16b): by layer (kind), name, body type and colour, paged.
 * Choosing a part shows it on a bare character facing four ways; "Use" hands it back. The
 * parts of the body type (or just the layer) load when the filter asks for them.
 */
export function PartPicker({
  library,
  bodyTypes,
  bodyType: initialBody = 'male',
  layer: fixedLayer,
  skin,
  onUse,
  label = 'Find a part',
}: {
  library: LpcLibrary;
  bodyTypes: string[];
  bodyType?: string;
  /** Only this layer's parts (the picker for one slot of a look). */
  layer?: string;
  /** The skin palette of the look the part is for (`body.olive`), kept by faces. */
  skin?: string;
  /** The part and the palette chosen for it. */
  onUse(partId: string, palette: string): void;
  label?: string;
}) {
  const [layer, setLayer] = useState(fixedLayer ?? '');
  const [bodyType, setBodyType] = useState(initialBody);
  const [colour, setColour] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [chosen, setChosen] = useState('');
  const [palette, setPalette] = useState('');
  const [loaded, setLoaded] = useState(0);
  const [loading, setLoading] = useState(false);
  const activeLayer = fixedLayer ?? layer;

  useEffect(() => {
    let live = true;
    setLoading(true);
    void library.loadParts(bodyType, activeLayer ? [activeLayer] : undefined).then(() => {
      if (!live) return;
      setLoading(false);
      setLoaded((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [library, bodyType, activeLayer]);

  // `loaded` stands for the parts now in the manifest.
  const results = useMemo(
    () => findParts(library, { layer: activeLayer, bodyType, colour, query }),
    [library, activeLayer, bodyType, colour, query, loaded],
  );
  const colours = useMemo(
    () => coloursFor(library, bodyType, activeLayer),
    [library, bodyType, activeLayer, loaded],
  );
  const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const shown = results.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const chosenPart = chosen ? library.manifest.parts[chosen] : undefined;
  const palettes = chosen ? library.palettesFor(chosen) : [];

  const reset = () => setPage(0);
  return (
    <section className="part-picker" aria-label={label}>
      <div className="art-row">
        {!fixedLayer && (
          <label className="inline">
            Kind
            <select
              aria-label="Part kind"
              value={layer}
              onChange={(e) => (setLayer(e.target.value), reset())}
            >
              <option value="">every kind</option>
              {PAPERDOLL_LAYERS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="inline">
          Body
          <select
            aria-label="Part body type"
            value={bodyType}
            onChange={(e) => (setBodyType(e.target.value), reset())}
          >
            {bodyTypes.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          Colour
          <select
            aria-label="Part colour"
            value={colour}
            onChange={(e) => (setColour(e.target.value), reset())}
          >
            <option value="">any colour</option>
            {colours.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <input
          type="search"
          aria-label="Search parts"
          placeholder="Search by name"
          value={query}
          onChange={(e) => (setQuery(e.target.value), reset())}
        />
      </div>
      <p className="muted" aria-live="polite">
        {loading
          ? 'Loading the parts…'
          : `${results.length.toLocaleString('en')} parts` +
            (results.length > PAGE_SIZE ? `, page ${page + 1} of ${pages}` : '')}
      </p>
      <ul className="part-results" aria-label="Part results">
        {shown.map((id) => {
          const p = library.manifest.parts[id]!;
          return (
            <li key={id}>
              <button
                type="button"
                className={id === chosen ? 'chosen' : undefined}
                aria-pressed={id === chosen}
                onClick={() => {
                  setChosen(id);
                  setPalette(defaultPalette(library.palettesFor(id), skin));
                }}
              >
                <strong>{p.name}</strong>
                <span className="muted">
                  {' '}
                  {p.slot}
                  {p.use ? ` · ${p.use === 'npc' ? 'NPC only' : 'effect'}` : ''}
                </span>
                <code>{id}</code>
              </button>
            </li>
          );
        })}
      </ul>
      {pages > 1 && (
        <div className="art-row">
          <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
      {chosenPart && (
        <div className="part-chosen">
          <PartPreview library={library} partId={chosen} palette={palette} />
          <div className="art-row">
            <code>{chosen}</code>
            {palettes.length > 0 && (
              <select
                aria-label="Chosen part palette"
                value={palette}
                onChange={(e) => setPalette(e.target.value)}
              >
                {palettes.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            )}
            <button type="button" onClick={() => onUse(chosen, palette)}>
              Use this part
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

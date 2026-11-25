import { useEffect, useMemo, useRef, useState } from 'react';
import {
  choosableParts,
  codeToLook,
  composeFrame,
  concretePart,
  DEFAULT_PRESET,
  defaultPalette,
  drawable,
  isSpecialLayer,
  lookToCode,
  lpcSheetFinder,
  misfitParts,
  misfits,
  needsOversize,
  neutralPart,
  PAPERDOLL_LAYERS,
  randomLayer,
  randomLook,
  skinOf,
  baseLayers,
  withBodyType,
  withoutMisfits,
  type BuilderLook,
  type Direction,
  type LpcLibrary,
  type PaperdollLayer,
} from '@mmorpg/render-core';
import { coloursFor, findParts } from '../sprites/PartPicker.js';

/**
 * The look builder (B4.6b, owner, 8 November: "an npc builder that lets us create a character
 * from all options like a character creator"): a live preview that turns through the four
 * directions and plays each animation; the body type; and a row for every kind of part the
 * art has (eyes, eyebrows, nose, hair, clothes, armour, hats and their trims, capes, belts,
 * gloves, shoes, jewellery, backpacks, shields, weapons, wings, tails…) with its colours.
 * Parts are listed with pictures and searched by kind, name and colour. Randomise all or one
 * kind, and undo. A part the art has not made for the chosen body type is marked and left
 * out, of the preview and of what is saved. It only composes the imported LPC sheets; the rules are in render-core.
 */

const DIRECTIONS: Direction[] = ['down', 'left', 'up', 'right'];
const SCALE = 2;
const PAGE = 24;
const turnEvery = 1500;

/** Layers by kind, in the order a person thinks of them; layers in none are listed last. */
const GROUPS: { title: string; layers: PaperdollLayer[] }[] = [
  {
    title: 'Body and face',
    layers: [
      'body',
      'head',
      'expression',
      'expression_crying',
      'eyebrows',
      'nose',
      'wrinkles',
      'human_ears',
      'human_ears_inner',
      'face_overlay',
    ],
  },
  {
    title: 'Hair and beard',
    layers: [
      'hair_front',
      'hair_back',
      'hairextl',
      'hairextr',
      'updo',
      'hairtie',
      'hairtie_rune',
      'facial_hair',
      'facial_left',
      'facial_left_trim',
      'facial_right',
      'facial_right_trim',
    ],
  },
  {
    title: 'Clothes',
    layers: [
      'torso',
      'legs',
      'feet',
      'shoes_toe',
      'hands',
      'arms',
      'belt',
      'sleeves',
      'overalls',
      'apron',
      'dress_sleeves',
      'dress_sleeves_trim',
      'dress_trim',
      'jacket_collar',
      'jacket_pockets',
      'jacket_trim',
      'sash_tie',
      'buckles',
      'cargo',
      'bandages',
      'cape_back',
      'cape_front',
      'cape_trim',
    ],
  },
  { title: 'Armour', layers: ['bracers', 'wrists', 'bauldron', 'shoulders'] },
  {
    title: 'Hats and head wear',
    layers: [
      'hat',
      'hat_trim',
      'hat_overlay',
      'hat_buckle',
      'hat_accessory',
      'helmet_accessory',
      'visor',
      'bandana_overlay',
      'headcover_rune',
      'glasses',
      'facial_mask',
    ],
  },
  {
    title: 'Jewellery and packs',
    layers: [
      'accessory',
      'earrings',
      'earring_left',
      'earring_right',
      'charm',
      'ring',
      'backpack',
      'backpack_straps',
      'quiver',
      'ammo',
    ],
  },
  {
    title: 'Held',
    layers: [
      'weapon_main',
      'weapon_off',
      'weapon_magic_crystal',
      'shield',
      'shield_trim',
      'shield_pattern',
      'shield_paint',
    ],
  },
  {
    title: 'Wings, tails and horns',
    layers: ['tail', 'wings', 'wings_dots', 'wings_edge', 'horns', 'fins', 'ears', 'ears_skin'],
  },
];
const LISTED = new Set<string>(GROUPS.flatMap((g) => g.layers));
const OTHER: PaperdollLayer[] = PAPERDOLL_LAYERS.filter((l) => !LISTED.has(l));

const LABELS: Record<string, string> = {
  body: 'Body (skin colour)',
  head: 'Head',
  expression: 'Eyes',
  expression_crying: 'Crying eyes',
  eyebrows: 'Eyebrows',
  nose: 'Nose',
  wrinkles: 'Wrinkles',
  human_ears: 'Ears',
  human_ears_inner: 'Ears (inside)',
  face_overlay: 'Face overlay',
  hair_front: 'Hair',
  hair_back: 'Hair (back)',
  hairextl: 'Hair extension (left)',
  hairextr: 'Hair extension (right)',
  updo: 'Hair up',
  hairtie: 'Hair tie',
  hairtie_rune: 'Hair tie (rune)',
  facial_hair: 'Facial hair',
  facial_left: 'Facial hair (left)',
  facial_left_trim: 'Facial hair (left trim)',
  facial_right: 'Facial hair (right)',
  facial_right_trim: 'Facial hair (right trim)',
  torso: 'Torso',
  legs: 'Legs',
  feet: 'Feet',
  shoes_toe: 'Shoe toes',
  hands: 'Hands',
  arms: 'Arms',
  belt: 'Belt',
  sleeves: 'Sleeves',
  overalls: 'Overalls',
  apron: 'Apron',
  dress_sleeves: 'Dress sleeves',
  dress_sleeves_trim: 'Dress sleeves (trim)',
  dress_trim: 'Dress trim',
  jacket_collar: 'Jacket collar',
  jacket_pockets: 'Jacket pockets',
  jacket_trim: 'Jacket trim',
  sash_tie: 'Sash tie',
  buckles: 'Buckles',
  cargo: 'Cargo and bags',
  bandages: 'Bandages',
  cape_back: 'Cape (back)',
  cape_front: 'Cape (front)',
  cape_trim: 'Cape trim',
  bracers: 'Bracers',
  wrists: 'Wrist guards',
  bauldron: 'Shoulder guards',
  shoulders: 'Shoulder armour',
  hat: 'Hat',
  hat_trim: 'Hat trim',
  hat_overlay: 'Hat overlay',
  hat_buckle: 'Hat buckle',
  hat_accessory: 'Hat accessory',
  helmet_accessory: 'Helmet accessory',
  visor: 'Visor',
  bandana_overlay: 'Bandana',
  headcover_rune: 'Head cover (rune)',
  glasses: 'Glasses and eye patches',
  facial_mask: 'Face mask',
  accessory: 'Accessory',
  earrings: 'Earrings',
  earring_left: 'Earring (left)',
  earring_right: 'Earring (right)',
  charm: 'Necklace and charm',
  ring: 'Ring',
  backpack: 'Backpack',
  backpack_straps: 'Backpack straps',
  quiver: 'Quiver',
  ammo: 'Ammunition',
  weapon_main: 'Weapon',
  weapon_off: 'Off-hand weapon',
  weapon_magic_crystal: 'Magic crystal',
  shield: 'Shield',
  shield_trim: 'Shield trim',
  shield_pattern: 'Shield pattern',
  shield_paint: 'Shield paint',
  tail: 'Tail',
  wings: 'Wings',
  wings_dots: 'Wing spots',
  wings_edge: 'Wing edges',
  horns: 'Horns',
  fins: 'Fins',
  ears: 'Furry ears',
  ears_skin: 'Furry ears (inside)',
  prosthesis_hand: 'Prosthetic hand',
  prosthesis_leg: 'Prosthetic leg',
  wheelchair: 'Wheelchair',
  shadow: 'Shadow',
  wound_arm: 'Wound (arm)',
  wound_brain: 'Wound (head)',
  wound_eye_left: 'Wound (left eye)',
  wound_eye_right: 'Wound (right eye)',
  wound_mouth: 'Wound (mouth)',
  wound_ribs: 'Wound (ribs)',
};
export const layerLabel = (layer: string): string =>
  LABELS[layer] ?? layer.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

/** The animations in plain words. */
const ANIMATION_NAMES: Record<string, string> = {
  spellcast: 'Cast a spell',
  thrust: 'Thrust',
  walk: 'Walk',
  slash: 'Slash',
  shoot: 'Shoot',
  hurt: 'Hurt',
  stand: 'Stand',
  idle: 'Idle',
  run: 'Run',
  combat_idle: 'Ready to fight',
};
const animationLabel = (a: string): string =>
  ANIMATION_NAMES[a] ?? a.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

/** An LPC part's picture: the front-most plain sheet of the part, walking facing down. */
const sheetOf = lpcSheetFinder('/assets/lpc/');

/** One part's picture, found when it shows. */
function Thumb({ partId, size = 64 }: { partId: string; size?: number }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let live = true;
    void sheetOf(partId).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [partId]);
  return (
    <span className="look-thumb" style={{ width: size, height: size }} aria-hidden="true">
      {url && (
        <span
          style={{
            display: 'block',
            width: 64,
            height: 64,
            backgroundImage: `url(${url})`,
            backgroundPosition: '0 -640px',
            transform: `scale(${size / 64})`,
            transformOrigin: '0 0',
            imageRendering: 'pixelated',
          }}
        />
      )}
    </span>
  );
}

/** The first colours of a palette (or both of a face's), as small squares. */
function Swatch({ library, palette }: { library: LpcLibrary; palette: string }) {
  const colours = palette
    .split('+')
    .map(
      (p) =>
        library.manifest.palettes[p]?.[Math.floor((library.manifest.palettes[p]?.length ?? 0) / 2)],
    )
    .filter((c): c is string => c !== undefined);
  return (
    <span className="look-swatch" aria-hidden="true">
      {colours.map((c, i) => (
        <span key={i} style={{ background: c }} />
      ))}
    </span>
  );
}

/** The look drawn facing a direction, playing an animation; the canvas says what it shows. */
function Preview({ library, look }: { library: LpcLibrary; look: BuilderLook }) {
  const animations = Object.keys(DEFAULT_PRESET.animations);
  const [animation, setAnimation] = useState(animations.includes('walk') ? 'walk' : animations[0]!);
  const [direction, setDirection] = useState<Direction>('down');
  // Turning through the four directions until a direction button holds it on one.
  const [turning, setTurning] = useState(true);
  const [frame, setFrame] = useState(0);
  const [, setLoaded] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const def = DEFAULT_PRESET.animations[animation]!;
  const frames = def.cycle?.length ?? def.frames;
  const shown = useMemo(() => drawable(look, library.has), [look, library]);

  useEffect(() => {
    const timer = setInterval(() => setFrame((f) => (f + 1) % frames), def.frameMs);
    return () => clearInterval(timer);
  }, [frames, def.frameMs]);
  useEffect(() => {
    if (!turning) return;
    const timer = setInterval(
      () => setDirection((d) => DIRECTIONS[(DIRECTIONS.indexOf(d) + 1) % DIRECTIONS.length]!),
      turnEvery,
    );
    return () => clearInterval(timer);
  }, [turning]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    if (!library.ready(shown)) {
      el.dataset.drawn = '';
      void library.prepare(shown).then(() => setLoaded((n) => n + 1));
      return;
    }
    const at = frame % frames;
    const size = needsOversize(shown, library, DEFAULT_PRESET, animation, direction)
      ? DEFAULT_PRESET.oversizeFrame
      : DEFAULT_PRESET.frameWidth;
    const raster = composeFrame(shown, library, DEFAULT_PRESET, animation, direction, at, size);
    const off = document.createElement('canvas');
    off.width = raster.width;
    off.height = raster.height;
    const image = off.getContext('2d')!.createImageData(raster.width, raster.height);
    image.data.set(raster.pixels);
    off.getContext('2d')!.putImageData(image, 0, 0);
    el.width = DEFAULT_PRESET.oversizeFrame * SCALE;
    el.height = DEFAULT_PRESET.oversizeFrame * SCALE;
    const ctx = el.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, el.width, el.height);
    const d = raster.width * SCALE;
    ctx.drawImage(off, (el.width - d) / 2, (el.height - d) / 2, d, d);
    // What the canvas shows, for tests: the layers drawn, the animation, direction and frame.
    el.dataset.drawn = `${Object.keys(shown).sort().join(',')}|${animation}:${direction}:${at}`;
  });

  return (
    <div className="look-preview">
      <canvas
        ref={canvas}
        aria-label="Look preview"
        width={DEFAULT_PRESET.oversizeFrame * SCALE}
        height={DEFAULT_PRESET.oversizeFrame * SCALE}
        style={{ imageRendering: 'pixelated' }}
      />
      <div className="art-row" role="group" aria-label="Look direction">
        {DIRECTIONS.map((d) => (
          <button
            key={d}
            type="button"
            className="small"
            aria-pressed={!turning && direction === d}
            title={
              !turning && direction === d
                ? 'Press again to turn through the four directions'
                : `Hold on ${d}`
            }
            onClick={() => {
              // Pressing the held direction again lets the preview turn once more.
              if (!turning && direction === d) {
                setTurning(true);
                return;
              }
              setTurning(false);
              setDirection(d);
            }}
          >
            {d[0]!.toUpperCase() + d.slice(1)}
          </button>
        ))}
      </div>
      <div className="art-row">
        <label className="inline">
          Animation
          <select
            aria-label="Look animation"
            value={animation}
            onChange={(e) => {
              setAnimation(e.target.value);
              setFrame(0);
            }}
          >
            {animations.map((a) => (
              <option key={a} value={a}>
                {animationLabel(a)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

/**
 * The parts for a kind of part (or every kind) on the chosen body type, with pictures,
 * searched by name and filtered by colour. For one kind, parts made only for other bodies
 * follow the ones that fit: they are marked and cannot be worn.
 */
function PartTiles({
  library,
  layer: first,
  bodyType,
  bodyTypes,
  skin,
  onPick,
  onClose,
}: {
  library: LpcLibrary;
  layer: PaperdollLayer | '';
  bodyType: string;
  bodyTypes: string[];
  skin: string | undefined;
  onPick(layer: PaperdollLayer, partId: string, palette: string): void;
  onClose(): void;
}) {
  const [layer, setLayer] = useState<PaperdollLayer | ''>(first);
  const [query, setQuery] = useState('');
  const [colour, setColour] = useState('');
  const [page, setPage] = useState(0);
  const [loaded, setLoaded] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    // With one kind chosen, the other bodies' parts load too, to mark the ones that do not fit.
    const wanted = layer ? bodyTypes : [bodyType];
    void Promise.all(wanted.map((b) => library.loadParts(b, layer ? [layer] : undefined))).then(
      () => {
        if (!live) return;
        setLoading(false);
        setLoaded((n) => n + 1);
      },
    );
    return () => {
      live = false;
    };
  }, [library, bodyType, bodyTypes, layer]);

  const results = useMemo(
    () =>
      findParts(library, { layer, bodyType, colour, query }).filter(
        (id) => library.manifest.parts[id]?.use === undefined,
      ),
    [library, layer, bodyType, colour, query, loaded],
  );
  const colours = useMemo(
    () => coloursFor(library, bodyType, layer),
    [library, bodyType, layer, loaded],
  );
  const marked = useMemo(() => {
    if (!layer) return [];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return misfitParts(library, layer, bodyType, bodyTypes).filter((m) =>
      words.every((w) => `${m.name} ${m.id}`.toLowerCase().includes(w)),
    );
  }, [library, layer, bodyType, bodyTypes, query, loaded]);
  const pages = Math.max(1, Math.ceil(results.length / PAGE));
  const shown = results.slice(page * PAGE, (page + 1) * PAGE);
  const reset = () => setPage(0);

  return (
    <section className="look-parts" aria-label="Choose a part">
      <div className="art-row">
        <label className="inline">
          Kind
          <select
            aria-label="Part kind"
            value={layer}
            onChange={(e) => (setLayer(e.target.value as PaperdollLayer | ''), reset())}
          >
            <option value="">every kind</option>
            {PAPERDOLL_LAYERS.filter((l) => !isSpecialLayer(l)).map((l) => (
              <option key={l} value={l}>
                {layerLabel(l)}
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
        <button type="button" className="small" onClick={onClose}>
          Close the list
        </button>
      </div>
      <p className="muted" aria-live="polite">
        {loading
          ? 'Loading the parts…'
          : `${results.length.toLocaleString('en')} parts for the ${bodyType} body` +
            (results.length > PAGE ? `, page ${page + 1} of ${pages}` : '')}
      </p>
      <ul className="look-tiles" aria-label="Part choices">
        {shown.map((id) => {
          const p = library.manifest.parts[id]!;
          return (
            <li key={id}>
              <button
                type="button"
                title={id}
                onClick={() =>
                  onPick(
                    p.slot as PaperdollLayer,
                    neutralPart(id),
                    defaultPalette(library.palettesFor(id), skin),
                  )
                }
              >
                <Thumb partId={id} />
                <span className="look-tile-name">{p.name}</span>
                {layer === '' && <span className="muted">{layerLabel(p.slot)}</span>}
              </button>
            </li>
          );
        })}
        {marked.slice(0, PAGE).map((m) => (
          <li key={m.id} className="misfit" data-misfit={neutralPart(m.id)}>
            <button type="button" disabled title={m.id}>
              <Thumb partId={m.id} />
              <span className="look-tile-name">{m.name}</span>
              <span className="muted">Does not fit the {bodyType} body</span>
            </button>
          </li>
        ))}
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
    </section>
  );
}

export interface LookBuilderProps {
  library: LpcLibrary;
  /** The look to start from. Changing it (a different look opened) needs a new `key`. */
  start: BuilderLook;
  /** Called with every new look: after a pick, a colour, a random, an undo. */
  onChange(look: BuilderLook): void;
  canEdit: boolean;
  /** The body types the art has (the index), sorted. */
  bodyTypes: string[];
  /** The body types a player may be (not NPC-only), for "Randomise all". */
  playerBodyTypes?: string[];
}

/** A bare human of a body type: where a new look begins. */
export function bareLook(library: LpcLibrary, bodyType: string): BuilderLook {
  return { bodyType, layers: baseLayers(library, bodyType) };
}

/**
 * A bare human of a body type, once the art's parts for it are loaded: the index lists no
 * parts, so the body and head can only be told after `loadParts`.
 */
export async function loadedBareLook(library: LpcLibrary, bodyType: string): Promise<BuilderLook> {
  await library.loadParts(bodyType);
  return bareLook(library, bodyType);
}

/**
 * A look as it is written down (saved, typed code, an item's parts): the parts that do not
 * fit its body type left out, once its body type's parts are loaded.
 */
export async function fitForSave(library: LpcLibrary, look: BuilderLook): Promise<BuilderLook> {
  await library.loadParts(look.bodyType);
  return withoutMisfits(look, library.has);
}

export function LookBuilder({
  library,
  start,
  onChange,
  canEdit,
  bodyTypes,
  playerBodyTypes,
}: LookBuilderProps) {
  // Every look the builder has been in, newest last. Kept in a ref too, so a change that
  // finishes after parts load builds on the look as it is then, and no step is lost.
  const [history, setHistoryState] = useState<BuilderLook[]>([start]);
  const historyRef = useRef<BuilderLook[]>([start]);
  const look = history[history.length - 1]!;
  const [loaded, setLoaded] = useState(0);
  const [picking, setPicking] = useState<PaperdollLayer | '' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [codeBox, setCodeBox] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);

  const setHistory = (h: BuilderLook[]) => {
    historyRef.current = h;
    setHistoryState(h);
  };
  const commit = (next: BuilderLook) => {
    setHistory([...historyRef.current, next]);
    onChange(next);
  };
  const undo = () => {
    if (historyRef.current.length < 2) return;
    const h = historyRef.current.slice(0, -1);
    setHistory(h);
    onChange(h[h.length - 1]!);
  };
  const current = () => historyRef.current[historyRef.current.length - 1]!;

  // The parts of the look's body type (every kind) load so names and colours are known.
  useEffect(() => {
    let live = true;
    void library.loadParts(look.bodyType).then(() => live && setLoaded((n) => n + 1));
    return () => {
      live = false;
    };
  }, [library, look.bodyType]);

  const skin = skinOf(look);
  const left = useMemo(() => misfits(look, library.has), [look, library, loaded]);
  // The code is what is written down: a part that does not fit is left out of it.
  const code = useMemo(
    () => lookToCode(withoutMisfits(look, library.has)),
    [look, library, loaded],
  );
  const rows = (layers: PaperdollLayer[]) =>
    layers.filter((l) => look.layers[l] || choosableParts(library, l, look.bodyType).length > 0);

  const set = (layer: PaperdollLayer, part: { part: string; palette?: string } | undefined) => {
    const now = current();
    const layers = { ...now.layers };
    if (part) layers[layer] = part;
    else delete layers[layer];
    commit({ ...now, layers });
  };

  const changeBody = async (bodyType: string) => {
    // Both bodies' parts are needed to tell what fits.
    await Promise.all([library.loadParts(bodyType), library.loadParts(current().bodyType)]);
    // Built on the look as it is after the wait, so a pick made meanwhile stays.
    const moved = withBodyType(current(), bodyType, library);
    setNote(
      moved.left.length > 0
        ? `Left out, no version for the ${bodyType} body: ${moved.left.map(layerLabel).join(', ')}.`
        : null,
    );
    commit(moved.look);
  };

  const randomiseAll = async () => {
    const pool = playerBodyTypes ?? bodyTypes;
    const chosen = pool[Math.floor(Math.random() * pool.length)] ?? look.bodyType;
    await library.loadParts(chosen);
    setNote(null);
    commit(randomLook(library, Math.random, { bodyType: chosen }));
  };

  const applyCode = () => {
    const read = codeToLook(codeBox ?? '');
    if ('error' in read) {
      setCodeError(read.error);
      return;
    }
    setCodeError(null);
    setCodeBox(null);
    void library.loadParts(read.look.bodyType).then(() => commit(read.look));
  };

  const row = (layer: PaperdollLayer) => {
    const worn = look.layers[layer];
    const id = worn ? concretePart(worn.part, look.bodyType) : '';
    const part = id ? library.manifest.parts[id] : undefined;
    const palettes = id ? library.palettesFor(id) : [];
    const doesNotFit = left.includes(layer);
    return (
      <li key={layer} className={doesNotFit ? 'look-row misfit' : 'look-row'} data-layer={layer}>
        {worn && !doesNotFit ? <Thumb partId={id} size={40} /> : <span className="look-thumb" />}
        <span className="look-row-name">
          <b>{layerLabel(layer)}</b>
          <span className="muted">
            {worn ? (part?.name ?? worn.part) : 'none'}
            {doesNotFit && ` — does not fit the ${look.bodyType} body, left out`}
          </span>
        </span>
        {worn && palettes.length > 0 && (
          <span className="look-colour">
            <Swatch library={library} palette={worn.palette ?? palettes[0]!} />
            <select
              aria-label={`${layerLabel(layer)} colour`}
              value={worn.palette ?? ''}
              disabled={!canEdit}
              onChange={(e) =>
                set(layer, {
                  part: worn.part,
                  ...(e.target.value ? { palette: e.target.value } : {}),
                })
              }
            >
              {!worn.palette && <option value="">default</option>}
              {palettes.map((p) => (
                <option key={p} value={p}>
                  {p.replaceAll('+', ' + ')}
                </option>
              ))}
            </select>
          </span>
        )}
        {canEdit && (
          <span className="look-row-buttons">
            <button
              type="button"
              className="small"
              aria-label={`Choose ${layerLabel(layer)}`}
              onClick={() => setPicking(layer)}
            >
              Choose
            </button>
            <button
              type="button"
              className="small"
              aria-label={`Random ${layerLabel(layer)}`}
              onClick={() => commit(randomLayer(library, Math.random, current(), layer))}
            >
              Random
            </button>
            {layer !== 'body' && worn && (
              <button
                type="button"
                className="small"
                aria-label={`Remove ${layerLabel(layer)}`}
                onClick={() => set(layer, undefined)}
              >
                Remove
              </button>
            )}
          </span>
        )}
      </li>
    );
  };

  return (
    <section className="look-builder" aria-label="Look builder">
      <div className="look-builder-top">
        <Preview library={library} look={look} />
        <div className="look-builder-tools">
          <label className="inline">
            Body type
            <select
              aria-label="Look body type"
              value={look.bodyType}
              disabled={!canEdit}
              onChange={(e) => void changeBody(e.target.value)}
            >
              {bodyTypes.map((b) => (
                <option key={b} value={b}>
                  {b}
                  {library.manifest.bodyTypes?.[b]?.npcOnly ? ' (NPC only)' : ''}
                </option>
              ))}
            </select>
          </label>
          {canEdit && (
            <div className="art-row">
              <button type="button" className="small" disabled={history.length < 2} onClick={undo}>
                Undo
              </button>
              <button type="button" className="small" onClick={() => void randomiseAll()}>
                Randomise all
              </button>
              <button type="button" className="small" onClick={() => setPicking('')}>
                Find a part of any kind
              </button>
            </div>
          )}
          {note && (
            <p className="muted" role="note">
              {note}
            </p>
          )}
          {left.length > 0 && (
            <p className="error" role="alert">
              No version for the {look.bodyType} body, so these are left out:{' '}
              {left.map(layerLabel).join(', ')}.
            </p>
          )}
        </div>
      </div>

      {picking !== null && canEdit && (
        <PartTiles
          key={picking || 'any'}
          library={library}
          layer={picking}
          bodyType={look.bodyType}
          bodyTypes={bodyTypes}
          skin={skin}
          onClose={() => setPicking(null)}
          onPick={(layer, part, palette) => {
            set(layer, { part, ...(palette ? { palette } : {}) });
            setPicking(null);
          }}
        />
      )}

      {[...GROUPS, { title: 'NPC and effect parts', layers: OTHER }].map((g, i) => {
        const shown = rows(g.layers);
        if (shown.length === 0) return null;
        return (
          <details key={g.title} className="look-group" open={i < 2}>
            <summary>{g.title}</summary>
            <ul className="look-rows">{shown.map(row)}</ul>
          </details>
        );
      })}

      <details className="look-group">
        <summary>The typed code</summary>
        <p className="hint">
          The same look as words, <code>layer=part@palette</code> separated by spaces.
        </p>
        <textarea
          aria-label="Look code"
          rows={3}
          value={codeBox ?? code}
          readOnly={!canEdit}
          onChange={(e) => setCodeBox(e.target.value)}
        />
        {codeBox !== null && (
          <div className="art-row">
            <button type="button" className="small" onClick={applyCode}>
              Use this code
            </button>
            <button
              type="button"
              className="small"
              onClick={() => (setCodeBox(null), setCodeError(null))}
            >
              Cancel
            </button>
          </div>
        )}
        {codeError && (
          <p className="error" role="alert">
            {codeError}
          </p>
        )}
      </details>
    </section>
  );
}

/** A small still of a look, facing down: for lists. */
export function LookThumb({
  library,
  look,
  size = 48,
}: {
  library: LpcLibrary;
  look: BuilderLook;
  size?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [, setLoaded] = useState(0);
  const shown = useMemo(() => drawable(look, library.has), [look, library]);
  // The look's body type must be loaded before its parts can be told.
  useEffect(() => {
    let live = true;
    void library.loadParts(look.bodyType).then(() => live && setLoaded((n) => n + 1));
    return () => {
      live = false;
    };
  }, [library, look.bodyType]);
  useEffect(() => {
    const el = canvas.current;
    if (!el || Object.keys(shown).length === 0) return;
    if (!library.ready(shown)) {
      void library.prepare(shown).then(() => setLoaded((n) => n + 1));
      return;
    }
    const raster = composeFrame(shown, library, DEFAULT_PRESET, 'stand', 'down', 0);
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
    ctx.drawImage(off, 0, 0, size, size);
    el.dataset.drawn = 'yes';
  });
  return (
    <canvas
      ref={canvas}
      className="look-thumb-canvas"
      width={size}
      height={size}
      aria-hidden="true"
      style={{ imageRendering: 'pixelated' }}
    />
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  mergeTilesets,
  starterTileset,
  tileCell,
  tilesetFromData,
  type AtmosphereData,
  type MapSkyLayer,
  type Tileset,
  type TilesetData,
} from '@mmorpg/render-core';
import {
  BUILDING_TILES,
  COLLISION_CELL_PX,
  MAX_MAP_TILESETS,
  tileCellOf,
  tileRef,
  tileSetOf,
  TILE_LAYERS,
  unpackRoof,
  type ChunkBlob,
  type LayerName,
} from '@mmorpg/shared';
import { ApiError, editorApi, errorText, when } from '../api.js';
import { usePainterSaved } from '../painter.js';
import type { PlayAccess } from './MapsPanel.js';
import {
  chunkKey,
  MapDocument,
  mirrorClip,
  rotateClip,
  straight,
  type Clipboard,
  type TileFlags,
} from './document.js';
import {
  MapCanvas,
  PATH_POINT_PX,
  type DrawnObject,
  type Marker,
  type Rect,
  type View,
} from './MapCanvas.js';
import { helpSeen, MapHelp, rememberHelpSeen, ShortcutList } from './MapHelp.js';
import { Minimap } from './Minimap.js';
import { NpcPicker, ObjectPicker } from './PlacePicker.js';
import { isTouch, useTouch } from '../touch.js';
import { SplitHandle, trackWidth, useSplitState } from '../ui/Split.js';
import { MAP_3D_SIZE, MAP_SIDE_SIZE, MAP_TOOLS_SIZE } from '../ui/sizes.js';
import { LaneEditor } from './LaneEditor.js';
import { loadLaneSheet, type LaneSheet } from './lane-art.js';
import { Preview3D } from './Preview3D.js';
import {
  Ban,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Ellipsis,
  Eraser,
  Grid3x3,
  Hand,
  House,
  Layers,
  ListTree,
  Maximize,
  Mountain,
  Redo2,
  Trees,
  RotateCcw,
  Undo2,
  Users,
  Eye,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  readFlag,
  readPref,
  readView3D,
  VIEW3D_CHOICES,
  writePref,
  type View3D,
} from './viewPrefs.js';
import { ObjectThumb, setImageUrl, type ObjectSetRow } from '../assets/ObjectSets.js';
import {
  deleteRow,
  listRows,
  newPage,
  nextId as nextRowId,
  saveRow,
  type MapEventRow,
  type NpcRow,
  type PageRow,
  type PlacementRow,
} from '../events/data.js';
import { useStrings } from '../events/DialogText.js';
import { EventEditor } from '../events/EventEditor.js';
import { NpcForm, useNpcName } from '../events/NpcForm.js';
import { PATH_MODE_CHOICES } from '../events/npcOptions.js';
import { startTestPlay, stopTestPlay, type RunningPlay } from '../events/testPlay.js';
import {
  buildingFor,
  paintAt,
  paletteTiles,
  BUILD_DEFAULTS,
  groupOf,
  SCATTER_SPACING,
  scatterPoints,
  type ScatterDensity,
  LEVEL_UNITS,
  type BuildOptions,
  TOOLS,
  TOOL_GROUPS,
  TOOL_LOOKS,
  type PaintLayer,
  type Pointer,
  type RoofOptions,
  type ToolId,
  type ToolState,
} from './tools.js';

interface MapRow {
  id: number;
  name: string;
  width: number;
  height: number;
  tile_size: number;
  spawn_x: number;
  spawn_y: number;
  /** The map's tilesets in order; an empty key is the starter tileset. */
  tilesets?: string[];
  [k: string]: unknown;
}

interface ChunkRow {
  key: string;
  map: number;
  layer: string;
  cx: number;
  cy: number;
  data: string;
}

interface RegionRow {
  id: number;
  map: number;
  name: string;
  kind: string;
  data: Record<string, unknown>;
}

/** A monster spawner of the map (B5.10): an area where a monster appears and comes back. */
interface SpawnerRow {
  id: number;
  map: number;
  mob: number;
  region: number;
  x: number;
  y: number;
  width: number;
  height: number;
  count: number;
  respawn_ms: number;
  respawn_window_ms: number;
  region_cap: number;
  aggro: string;
  spawn_if: unknown;
  marker: boolean;
}

interface MobChoice {
  id: number;
  name: string;
}

interface PortalRow {
  id: number;
  map: number;
  x: number;
  y: number;
  radius: number;
  target_map: number;
  target_x: number;
  target_y: number;
  requirement: unknown;
  label: string;
}

/**
 * One portal in the side list: where it leads (map and point, in pixels) and its label, a
 * string key. Fields save when left, so typing a number saves it once.
 */
function PortalItem({
  portal,
  readOnly,
  onSave,
  onRemove,
}: {
  portal: { key: string; row: PortalRow };
  readOnly: boolean;
  onSave(change: Partial<PortalRow>): void;
  onRemove(): void;
}) {
  const { row } = portal;
  const fields = [
    ['target_map', 'map'],
    ['target_x', 'x'],
    ['target_y', 'y'],
  ] as const;
  const [values, setValues] = useState(() => ({
    target_map: String(row.target_map),
    target_x: String(row.target_x),
    target_y: String(row.target_y),
    label: row.label,
  }));
  const save = () => {
    const change: Partial<PortalRow> = {};
    for (const [field] of fields) {
      const v = Math.round(Number(values[field]));
      if (Number.isFinite(v) && v >= 0 && v !== row[field]) change[field] = v;
    }
    if (values.label !== row.label) change.label = values.label;
    if (Object.keys(change).length > 0) onSave(change);
  };
  return (
    <li data-portal={row.id}>
      <span>
        #{row.id} at {row.x},{row.y}
      </span>
      <span className="portal-target">
        to
        {fields.map(([field, name]) => (
          <label key={field}>
            {name}
            <input
              type="number"
              min={0}
              aria-label={`Portal ${row.id} target ${name}`}
              value={values[field]}
              disabled={readOnly}
              onChange={(e) => setValues({ ...values, [field]: e.target.value })}
              onBlur={save}
            />
          </label>
        ))}
      </span>
      <input
        aria-label={`Portal ${row.id} label`}
        placeholder="label string key"
        value={values.label}
        disabled={readOnly}
        onChange={(e) => setValues({ ...values, label: e.target.value })}
        onBlur={save}
      />
      <button type="button" className="small" disabled={readOnly} onClick={onRemove}>
        Remove
      </button>
    </li>
  );
}

/**
 * One spawner in the side list: how many of its monster stand there at a time and how many
 * seconds one takes to come back. Fields save when left.
 */
function SpawnerItem({
  spawner,
  name,
  readOnly,
  onSave,
  onRemove,
}: {
  spawner: { key: string; row: SpawnerRow };
  name: string;
  readOnly: boolean;
  onSave(change: Partial<SpawnerRow>): void;
  onRemove(): void;
}) {
  const { row } = spawner;
  const [values, setValues] = useState({
    count: String(row.count),
    seconds: String(row.respawn_ms / 1000),
  });
  const save = () => {
    const change: Partial<SpawnerRow> = {};
    const count = Math.round(Number(values.count));
    const ms = Math.round(Number(values.seconds) * 1000);
    // A number that cannot be kept (none at a time, a negative wait) goes back to the saved one.
    const next = {
      count: Number.isFinite(count) && count >= 1 ? count : row.count,
      seconds: Number.isFinite(ms) && ms >= 0 ? ms / 1000 : row.respawn_ms / 1000,
    };
    if (next.count !== row.count) change.count = next.count;
    if (next.seconds * 1000 !== row.respawn_ms) change.respawn_ms = next.seconds * 1000;
    setValues({ count: String(next.count), seconds: String(next.seconds) });
    if (Object.keys(change).length > 0) onSave(change);
  };
  return (
    <li data-spawner={row.id}>
      <span>
        #{row.id} {name}
      </span>
      <label>
        at a time
        <input
          type="number"
          min={1}
          aria-label={`Spawner ${row.id} count`}
          value={values.count}
          disabled={readOnly}
          onChange={(e) => setValues({ ...values, count: e.target.value })}
          onBlur={save}
        />
      </label>
      <label>
        back after (s)
        <input
          type="number"
          min={0}
          step={0.5}
          aria-label={`Spawner ${row.id} respawn seconds`}
          value={values.seconds}
          disabled={readOnly}
          onChange={(e) => setValues({ ...values, seconds: e.target.value })}
          onBlur={save}
        />
      </label>
      <button type="button" className="small" disabled={readOnly} onClick={onRemove}>
        Remove
      </button>
    </li>
  );
}

/** An image drawn onto a canvas, so tiles can be cut from it. */
async function imageCanvas(url: string): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d')!.drawImage(img, 0, 0);
  return canvas;
}

let starter: Promise<HTMLCanvasElement> | undefined;
/**
 * The starter tileset's image: the LPC tiles `pnpm lpc:tiles` builds (B2.11), for maps that
 * name no tileset. The art is LPC only (owner, 30 October).
 */
function starterTiles(): Promise<HTMLCanvasElement> {
  starter ??= imageCanvas('/assets/lpc-tiles/demo.png').catch((err: unknown) => {
    starter = undefined;
    throw new Error(`The LPC tiles are missing (run pnpm lpc:tiles): ${String(err)}`);
  });
  return starter;
}

/** A core-world.tileset row as the map editor reads it. */
type TilesetContent = Omit<TilesetData, 'tiles'> & {
  image: string;
  image_mime: string;
  tiles: (TilesetData['tiles'][number] & {
    solid: boolean;
    height: number | null;
    ramp: boolean;
  })[];
};

interface MapObjectRow {
  id: number;
  map: number;
  set: string;
  object: string;
  x: number;
  y: number;
}

/** A tileset of the library as the editor holds it: tiles by cell, and their flags. */
interface Lib {
  tileset: Tileset;
  tiles: HTMLCanvasElement;
  flags: Map<number, TileFlags>;
}

interface Listed<T> {
  key: string;
  row: T;
  revision: number;
}

interface Lease {
  holderName: string;
  expiresAt: string;
}

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
const base64 = (data: Uint8Array) => btoa(String.fromCharCode(...data));
const LEASE_RENEW_MS = 120_000;

const OVERLAYS: { id: string; label: string }[] = [
  { id: 'ground0', label: 'Ground' },
  { id: 'ground1', label: 'Decoration' },
  { id: 'ground2', label: 'Upper' },
  { id: 'overhead', label: 'Overhead' },
  { id: 'wall', label: 'Walls' },
  { id: 'roof', label: 'Roofs' },
  { id: 'height', label: 'Height' },
  { id: 'collision', label: 'Collision' },
  { id: 'region', label: 'Regions' },
  { id: 'objects', label: 'Objects' },
  { id: 'events', label: 'Events' },
  { id: 'npcs', label: 'NPCs' },
  { id: 'grid', label: 'Grid' },
];

/**
 * The layers a person turns on and off most while working (owner, 19 November: a layer
 * quick-switch), as buttons on the map on a touch screen.
 */
const QUICK_LAYERS = [
  { id: 'roof', label: 'roofs', icon: House },
  { id: 'objects', label: 'objects', icon: Trees },
  { id: 'npcs', label: 'NPCs', icon: Users },
  { id: 'collision', label: 'collision', icon: Ban },
  { id: 'height', label: 'height', icon: Mountain },
  { id: 'grid', label: 'the grid', icon: Grid3x3 },
] as const;

/**
 * What a person works on (owner, 19 November: "if im focused on ground layer why is it showing
 * stuff like objects in the side menu?"): one choice on a touch screen that sets the tools in
 * the rail, the paint layer and what "On this map" lists. A tile layer paints; the others place
 * or shape.
 */
interface WorkLayer {
  id: string;
  label: string;
  tools: ToolId[];
  paint?: PaintLayer;
  things?: ThingKind[];
}
const PAINT_TOOLS: ToolId[] = ['brush', 'rect', 'fill', 'autotile', 'terrain', 'eraser', 'picker'];
const WORK_LAYERS: WorkLayer[] = [
  { id: 'ground0', label: 'Ground', tools: PAINT_TOOLS, paint: 'ground0' },
  { id: 'ground1', label: 'Ground 2', tools: PAINT_TOOLS, paint: 'ground1' },
  { id: 'ground2', label: 'Ground 3', tools: PAINT_TOOLS, paint: 'ground2' },
  {
    id: 'overhead',
    label: 'Overhead',
    tools: ['brush', 'rect', 'fill', 'eraser', 'picker'],
    paint: 'overhead',
  },
  {
    id: 'objects',
    label: 'Objects',
    tools: ['object', 'scatter', 'stamp', 'select'],
    things: ['Object'],
  },
  { id: 'npcs', label: 'NPCs', tools: ['npc', 'select'], things: ['NPC'] },
  {
    id: 'events',
    label: 'Events and portals',
    tools: ['event', 'portal', 'start', 'path', 'select'],
    things: ['Event', 'Portal'],
  },
  { id: 'monsters', label: 'Monster spawns', tools: ['spawner', 'select'] },
  { id: 'shape', label: 'Walls, cliffs and roofs', tools: ['build', 'wall', 'collision', 'roof'] },
  { id: 'height', label: 'Height', tools: ['height', 'ramp'] },
  { id: 'regions', label: 'Regions and markers', tools: ['region', 'regionMove', 'select'] },
];
/** The work layer a tool belongs to (the first that has it, the paint layer deciding for tiles). */
function workOf(s: ToolState): WorkLayer {
  if (PAINT_TOOLS.includes(s.tool) || s.tool === 'eraser')
    return WORK_LAYERS.find((w) => w.paint === s.layer) ?? WORK_LAYERS[0]!;
  return WORK_LAYERS.find((w) => !w.paint && w.tools.includes(s.tool)) ?? WORK_LAYERS[0]!;
}

/** Tools that paint the chosen tile. */
const TILE_TOOLS = ['brush', 'autotile', 'terrain', 'fill', 'rect', 'wall'];

/** The layers the terrain brush paints. */
const GROUND_LAYERS: PaintLayer[] = ['ground0', 'ground1', 'ground2'];

/** The tool state after picking a tool: the terrain brush works on a ground layer. */
function withTool(s: ToolState, id: ToolId): ToolState {
  if (id !== 'terrain') return { ...s, tool: id };
  return {
    ...s,
    tool: id,
    layer: GROUND_LAYERS.includes(s.layer) ? s.layer : 'ground0',
  };
}

/** Layers the tile tools paint, with the wall layer's doors and windows (B2.18). */
const PAINT_LAYERS: PaintLayer[] = [...TILE_LAYERS, 'wall'];

const B = BUILDING_TILES;

/**
 * The roof tool's first choices: on the starter tileset a brick house with a red roof and
 * a stone cap; on a map's own tileset its first tile until the designer picks.
 */
const roofDefaults = (starter: boolean): RoofOptions => ({
  shape: 'hip',
  ridge: 'x',
  walls: 96,
  pitch: 32,
  height: 32,
  slopeTile: starter ? B.redRoof : 1,
  eaveTile: starter ? B.redRoof : 1,
  topTile: starter ? B.roofCap : 1,
  wallTile: starter ? B.brick : 1,
});

/**
 * The map editor (design 21, B4.4): paints a map's layers on a 2D canvas next to a live
 * perspective preview, holds the map's edit lock while it is open, and saves the chunks
 * that changed.
 */
export function MapEditor({
  mapId,
  onClose,
  access = { play: false, playUrl: '' },
  onPublish,
  onProperties,
}: {
  mapId: number;
  onClose(): void;
  access?: PlayAccess;
  /** Opens the publish panel. */
  onPublish?: () => void;
  /** Opens the Map properties window (the main window has it). */
  onProperties?: () => void;
}) {
  // The map's tilesets in one atlas (the first, until the map has loaded).
  const [art, setArt] = useState<{ keys: string[]; tileset: Tileset; tiles: HTMLCanvasElement }>(
    () => ({
      keys: [''],
      tileset: starterTileset,
      tiles: document.createElement('canvas'),
    }),
  );
  const { tileset, tiles } = art;
  /** Tilesets loaded from the library, with their tile flags, by key. */
  const libs = useRef(new Map<string, Lib>());
  /** The palette's tab: any tileset of the library, listed on the map or not. */
  const [palKey, setPalKey] = useState('');
  /** Set while the chosen tile is from a tileset the map does not list yet. */
  const [pending, setPending] = useState<string | null>(null);
  const [tilesetKeys, setTilesetKeys] = useState<string[]>([]);
  const mapRevision = useRef(0);
  const [map, setMap] = useState<MapRow | null>(null);
  const [doc, setDoc] = useState<MapDocument | null>(null);
  const revisions = useRef(new Map<string, number>());
  const [regions, setRegions] = useState<Listed<RegionRow>[]>([]);
  const [portals, setPortals] = useState<Listed<PortalRow>[]>([]);
  const [spawners, setSpawners] = useState<Listed<SpawnerRow>[]>([]);
  const [mobs, setMobs] = useState<MobChoice[]>([]);
  const [mobChoice, setMobChoice] = useState<number | null>(null);
  const [placed, setPlaced] = useState<Listed<MapObjectRow>[]>([]);
  const [sets, setSets] = useState<ObjectSetRow[]>([]);
  // Events and NPCs on this map (B6.9b).
  const [events, setEvents] = useState<Listed<MapEventRow>[]>([]);
  const [eventLooks, setEventLooks] = useState<Map<number, string>>(new Map());
  const [npcs, setNpcs] = useState<Listed<NpcRow>[]>([]);
  const [placements, setPlacements] = useState<Listed<PlacementRow>[]>([]);
  const [npcChoice, setNpcChoice] = useState<number | null>(null);
  const [picked, setPicked] = useState<{ kind: 'event' | 'npc'; id: number } | null>(null);
  const [openEvent, setOpenEvent] = useState<number | null>(null);
  const [openNpc, setOpenNpc] = useState<number | null>(null);
  /** The path point picked with the Path tool: which placement's, and its index. */
  const [pathPick, setPathPick] = useState<{ id: number; index: number } | null>(null);
  const [newNpc, setNewNpc] = useState({ name: '', sprite: '' });
  const strings = useStrings();
  const npcName = useNpcName();
  const mobName = (m: MobChoice | undefined) =>
    m ? (m.name ? strings.textOf(m.name) || m.name : '') || `Monster ${m.id}` : 'a monster';
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const placementsRef = useRef(placements);
  placementsRef.current = placements;
  const npcsRef = useRef(npcs);
  npcsRef.current = npcs;
  const dragging = useRef<{ kind: 'event' | 'npc'; id: number; moved: boolean } | null>(null);
  const pathDrag = useRef<{ id: number; index: number; moved: boolean } | null>(null);
  const placing = useRef<Promise<void>>(Promise.resolve());
  const markerSaves = useRef(Promise.resolve());
  const [setImages, setSetImages] = useState<Map<string, HTMLImageElement>>(new Map());
  const [objectChoice, setObjectChoice] = useState<{ set: string; object: string } | null>(null);
  const [lease, setLease] = useState<{ mine: boolean; holder?: Lease } | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  /** Where Play from here starts (the Start tool); the map's spawn point until one is picked. */
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [testPlay, setTestPlay] = useState<RunningPlay | null>(null);
  const [tool, setTool] = useState<ToolState>({
    tool: 'brush',
    layer: 'ground0',
    tile: 1,
    size: 1,
    heightMode: 'raise',
    heightAmount: 16,
    rampOn: true,
    solid: true,
    region: 0,
    roof: roofDefaults(true),
  });
  const [visible, setVisible] = useState<Set<string>>(
    () =>
      new Set([
        'ground0',
        'ground1',
        'ground2',
        'overhead',
        'wall',
        'roof',
        'height',
        'collision',
        'region',
        'objects',
        'events',
        'npcs',
        'grid',
      ]),
  );
  const [view, setView] = useState<View>({ x: -32, y: -32, zoom: 1 });
  // Tests place things at map points, so the debug handle follows the view.
  useEffect(() => {
    const debug = (window as unknown as { mapEditorDebug?: { view: View } }).mapEditorDebug;
    if (debug) debug.view = view;
  }, [view]);
  const [hover, setHover] = useState<Pointer | null>(null);
  /** Which view of the map the centre shows: its tiles from above, or the lane from the side. */
  const [mapTab, setMapTab] = useState<'tiles' | 'lane'>('tiles');
  /** The tile sheet the lane is drawn with, loaded once; null draws flat colours. */
  const [laneSheet, setLaneSheet] = useState<LaneSheet | null>(null);
  /** Where the lane view is looking: the 3D preview follows it while the Lane tab is open. */
  const [laneFocus, setLaneFocus] = useState<{ x: number; z: number } | null>(null);
  // The lane's tile art, once: the 2D lane view cuts cells out of it and the 3D preview
  // textures its platforms with it, so both show the ground the game will draw.
  useEffect(() => {
    let live = true;
    void loadLaneSheet().then((sheet) => {
      if (live) setLaneSheet(sheet);
    });
    return () => {
      live = false;
    };
  }, []);
  const [selection, setSelection] = useState<Rect | null>(null);
  const [clipboard, setClipboard] = useState<Clipboard | null>(null);
  const [, setTick] = useState(0);
  const [view3d, setView3d] = useState<View3D>(readView3D);
  const mapBox = useRef<HTMLDivElement>(null);
  const toolsSize = useSplitState('mapEditor.tools', MAP_TOOLS_SIZE);
  const sideSize = useSplitState('mapEditor.side', MAP_SIDE_SIZE);
  // The 3D view matters more than the 2D: with nothing saved it takes 58% of the centre (or the
  // share the old divider was left at), as it did before it had a handle.
  const view3dSize = useSplitState('mapEditor.view3d', MAP_3D_SIZE, () => {
    const w = centre.current?.getBoundingClientRect().width;
    if (!w) return null;
    const old = Number(readPref('split3d'));
    const share = old >= 0.2 && old <= 0.8 ? old : 0.58;
    return Math.round(w * share);
  });
  const [followPointer, setFollowPointer] = useState(() => readFlag('follow3d', true));
  const [resetCamera, setResetCamera] = useState(0);
  const [minimapOpen, setMinimapOpen] = useState(() => readFlag('minimapOpen', true));
  const [thingsOpen, setThingsOpen] = useState(() => readFlag('thingsOpen', true));
  const centre = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [help, setHelp] = useState<'none' | 'guide' | 'keys'>(() =>
    // On a touch screen the guide waits behind the ? button, so the map has the screen.
    helpSeen() || isTouch() ? 'none' : 'guide',
  );
  const touch = useTouch();
  /** Touch: the panel slid in from the right (the tiles, or what is on this map). */
  const [drawer, setDrawer] = useState<'none' | 'tiles' | 'side'>(() =>
    isTouch() && window.innerWidth >= 1000 ? 'tiles' : 'none',
  );
  /** Touch: the map bar's ⋯ menu is open. */
  const [barMore, setBarMore] = useState(false);
  /** Touch: the tool group whose tools are shown beside the rail. */
  const [railOpen, setRailOpen] = useState<string | null>(null);
  const [workOpen, setWorkOpen] = useState(false);
  const [showOpen, setShowOpen] = useState(false);
  /** Touch: the last tool picked in each group, one tap away on the rail. */
  const [railLast, setRailLast] = useState<Record<string, ToolId>>({});
  /** Touch: one finger moves the map (the hand button). */
  const [hand, setHand] = useState(false);
  /** Touch: taps remove (an object, NPC, event, spawner, roof) as Shift does with a mouse. */
  const [removing, setRemoving] = useState(false);
  /** Touch: the placed thing a long press opened a menu for, and where the finger was. */
  const [held, setHeld] = useState<(Thing & { x: number; y: number }) | null>(null);
  /** Stamp: the stamps kept in this browser, and the one to place. */
  const [stamps, setStamps] = useState<Stamp[]>(readStamps);
  const [stampOn, setStampOn] = useState<number>(0);
  const [stampName, setStampName] = useState('');
  /** Scatter: the objects ticked (`set/object`), how close, and the last scatter's objects. */
  const [scatterPicks, setScatterPicks] = useState<string[]>([]);
  const [density, setDensity] = useState<ScatterDensity>('medium');
  const [lastScatter, setLastScatter] = useState<number[]>([]);
  /** Touch: a thing being moved or copied: the next tap says where it goes. */
  const [carrying, setCarrying] = useState<(Thing & { copy: boolean }) | null>(null);
  // Touch: picking the Object or NPC tool opens the panel with its picker.
  useEffect(() => {
    if (touch && (tool.tool === 'object' || tool.tool === 'scatter' || tool.tool === 'npc'))
      setDrawer('tiles');
  }, [touch, tool.tool]);
  const [paletteSearch, setPaletteSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | ThingKind>('all');
  const work = workOf(tool);
  const [thingSel, setThingSel] = useState<string | null>(null);
  const anchor = useRef<Pointer | null>(null);
  /** Where the last stroke step painted, so a fast drag paints the line between events. */
  const lastStroke = useRef<Pointer | null>(null);
  /** Whether the stroke in progress takes terrain away (Shift at the press). */
  const eraseStroke = useRef(false);
  /** The pointer as of the last event, for keys pressed before React re-renders. */
  const hoverNow = useRef<Pointer | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const [areaSize, setAreaSize] = useState({ width: 800, height: 600 });

  const readOnly = !lease?.mine;

  /** A tileset of the library with its image and tile flags; the starter one for ''. */
  const loadLib = async (key: string): Promise<Lib> => {
    const have = libs.current.get(key);
    if (have) return have;
    let lib: Lib;
    if (!key) {
      lib = { tileset: starterTileset, tiles: await starterTiles(), flags: new Map() };
    } else {
      const r = await editorApi.get<{ row: TilesetContent | null }>(
        `/content/core-world.tileset/${encodeURIComponent(key)}`,
      );
      if (!r.row) throw new Error(`Tileset ${key} has no draft row.`);
      const row = r.row;
      const canvas = await imageCanvas(
        `/assets/${row.image}.${row.image_mime === 'image/webp' ? 'webp' : 'png'}`,
      );
      lib = {
        tileset: tilesetFromData(row),
        tiles: canvas,
        flags: new Map(
          row.tiles.map((t) => [t.id, { solid: t.solid, height: t.height, ramp: t.ramp }]),
        ),
      };
    }
    libs.current.set(key, lib);
    return lib;
  };

  /**
   * Draws and paints with the map's tilesets, loaded by now: one atlas of them all, and the
   * tile flags (by map tile id) given to the document, so a solid tile blocks its cells.
   */
  const composeArt = (keys: string[], d: MapDocument) => {
    const parts = keys.map((k) => libs.current.get(k)!);
    const merged = mergeTilesets(parts.map((p) => p.tileset));
    let canvas = parts[0]!.tiles;
    if (parts.length > 1) {
      canvas = document.createElement('canvas');
      canvas.width = merged.tileset.columns * merged.tileset.cellPx;
      canvas.height = merged.tileset.rows * merged.tileset.cellPx;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      parts.forEach((p, i) => {
        const at = merged.places[i]!;
        ctx.drawImage(
          p.tiles,
          0,
          0,
          p.tiles.width,
          p.tiles.height,
          at.x,
          at.y,
          at.width,
          at.height,
        );
      });
    }
    const flags = new Map<number, TileFlags>();
    parts.forEach((p, set) => {
      for (const [id, f] of p.flags) flags.set(tileRef(set, id), f);
    });
    d.flags = flags;
    setArt({ keys, tileset: merged.tileset, tiles: canvas });
  };

  const loadTilesetKeys = () => {
    editorApi
      .get<{ rows: { key: string }[] }>('/content/core-world.tileset')
      .then((r) => setTilesetKeys(r.rows.map((x) => x.key)))
      .catch(() => {});
  };
  useEffect(loadTilesetKeys, []);
  // What Painter saves is offered without closing the map (p34): the tileset tabs and the
  // object sets read again. Tilesets already drawn on the map keep their loaded picture.
  usePainterSaved(['core-world.tileset'], loadTilesetKeys);
  usePainterSaved(['core-world.object-set'], () => {
    editorApi
      .get<{ rows: Listed<ObjectSetRow>[] }>('/content/core-world.object-set')
      .then((r) => {
        const rows = r.rows.map((x) => x.row);
        setSets(rows);
        const first = rows[0];
        if (first?.objects[0]) {
          setObjectChoice((c) => c ?? { set: first.key, object: first.objects[0]!.id });
        }
      })
      .catch(() => {});
  });

  /** The map row as last known, and the saves of it in turn (each with the last revision). */
  const mapRow = useRef<MapRow | null>(null);
  /** The lane as last saved on the map row, so an unchanged one is not written again. */
  const savedLane = useRef('');
  const mapSaves = useRef(Promise.resolve());

  /** Shows and keeps the map's tileset list: at once on screen, saved on the map row. */
  const setMapTilesets = (keys: string[]) => {
    if (!mapRow.current) return;
    const row = { ...mapRow.current, tilesets: keys };
    mapRow.current = row;
    setMap(row);
    mapSaves.current = mapSaves.current.then(async () => {
      try {
        const saved = await editorApi.put<{ revision: number }>(
          `/content/core-world.map/${mapId}`,
          { row, revision: mapRevision.current },
        );
        mapRevision.current = saved.revision;
      } catch (err) {
        setMessage({ kind: 'error', text: errorText(err) });
      }
    });
  };

  /** The palette's tab: loads the tileset (any of the library) and shows its tiles. */
  const choosePalette = async (key: string) => {
    try {
      await loadLib(key);
      setPalKey(key);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  /**
   * Lists the pending tileset on the map once a tile of it is painted. Returns the new
   * atlas for the stroke that starts it; the tile ids already say its place.
   */
  const claimPending = (): Tileset | undefined => {
    if (!pending || !doc || art.keys.includes(pending) || !libs.current.has(pending)) return;
    const keys = [...art.keys, pending];
    composeArt(keys, doc);
    setMapTilesets(keys);
    setPending(null);
    return mergeTilesets(keys.map((k) => libs.current.get(k)!.tileset)).tileset;
  };

  /** Takes a tileset off the map's list; refused while tiles of it are painted. */
  const removeTileset = (index: number) => {
    if (!doc || readOnly) return;
    const key = art.keys[index]!;
    if (art.keys.length === 1) {
      setMessage({ kind: 'error', text: 'A map needs at least one tileset.' });
    } else if (doc.tilesetUsed(index)) {
      setMessage({
        kind: 'error',
        text: `Tiles on the map are still from ${key || 'the starter tileset'}. Erase or repaint them first.`,
      });
    } else {
      doc.dropTileset(index);
      const keys = art.keys.filter((_, i) => i !== index);
      setClipboard(null);
      composeArt(keys, doc);
      setMapTilesets(keys);
      setPending(null);
      setTool((t) => ({ ...t, tile: tileRef(0, 1) }));
      setMessage({ kind: 'ok', text: `Took ${key || 'the starter tileset'} off the map.` });
    }
  };

  /** The map's events (with each one's first page look), NPC placements and the NPCs to place. */
  const loadMarkers = useCallback(async () => {
    const quiet = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
    const [evs, pages, places, defs] = await Promise.all([
      quiet(listRows<MapEventRow>('events.event', { map: mapId })),
      quiet(listRows<PageRow>('events.page')),
      quiet(listRows<PlacementRow>('npcs.placement', { map: mapId })),
      quiet(listRows<NpcRow>('npcs.npc')),
    ]);
    const mine = new Set(evs.map((e) => e.row.id));
    const first = new Map<number, PageRow>();
    for (const p of pages) {
      if (!mine.has(p.row.event)) continue;
      const was = first.get(p.row.event);
      if (!was || p.row.page < was.page) first.set(p.row.event, p.row);
    }
    setEvents(evs.sort((a, b) => a.row.id - b.row.id));
    setEventLooks(new Map([...first].map(([id, p]) => [id, p.look])));
    setPlacements(places.sort((a, b) => a.row.id - b.row.id));
    setNpcs(defs.sort((a, b) => a.row.id - b.row.id));
    setNpcChoice((c) => c ?? defs[0]?.row.id ?? null);
  }, [mapId]);
  useEffect(() => {
    void loadMarkers();
  }, [loadMarkers]);

  // Load the map, its chunks, regions and portals, and take its edit lock.
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [m, chunks, regs, ports, objs, objectSets, spawns, mobRows] = await Promise.all([
          editorApi.get<{ row: MapRow | null; revision: number }>(
            `/content/core-world.map/${mapId}`,
          ),
          editorApi.get<{ rows: Listed<ChunkRow>[] }>(`/content/core-world.map-chunk?map=${mapId}`),
          editorApi.get<{ rows: Listed<RegionRow>[] }>(`/content/core-world.region?map=${mapId}`),
          editorApi.get<{ rows: Listed<PortalRow>[] }>(`/content/core-world.portal?map=${mapId}`),
          editorApi.get<{ rows: Listed<MapObjectRow>[] }>(
            `/content/core-world.object?map=${mapId}`,
          ),
          editorApi.get<{ rows: Listed<ObjectSetRow>[] }>('/content/core-world.object-set'),
          // A game without the mobs module has no spawners: the map still opens.
          editorApi
            .get<{ rows: Listed<SpawnerRow>[] }>(`/content/mobs.spawner?map=${mapId}`)
            .catch(() => ({ rows: [] as Listed<SpawnerRow>[] })),
          editorApi
            .get<{ rows: Listed<{ id: number; name: string }>[] }>('/content/mobs.mob')
            .catch(() => ({ rows: [] as Listed<{ id: number; name: string }>[] })),
        ]);
        if (!live) return;
        if (!m.row) throw new Error(`Map ${mapId} has no draft row.`);
        const blobs: ChunkBlob[] = chunks.rows.map((c) => ({
          layer: c.row.layer as LayerName,
          cx: c.row.cx,
          cy: c.row.cy,
          data: bytes(c.row.data),
        }));
        revisions.current = new Map(chunks.rows.map((c) => [c.key, c.revision]));
        const d = new MapDocument(
          mapId,
          { width: m.row.width, height: m.row.height, tileSize: m.row.tile_size },
          blobs,
        );
        mapRevision.current = m.revision;
        // The lane the map already has: what the side view previews and the game runs on.
        d.level.load(m.row.level ?? {});
        savedLane.current = d.level.signature;
        const keys = m.row.tilesets?.length ? m.row.tilesets : [''];
        await Promise.all(keys.map((k) => loadLib(k)));
        if (!live) return;
        composeArt(keys, d);
        setPalKey(keys[0]!);
        if (keys[0] !== '') setTool((t) => ({ ...t, roof: roofDefaults(false) }));
        mapRow.current = m.row;
        setMap(m.row);
        setDoc(d);
        setRegions(regs.rows);
        setPortals(ports.rows);
        setSpawners(spawns.rows);
        setMobs(mobRows.rows.map((r) => ({ id: r.row.id, name: r.row.name })));
        setMobChoice((c) => c ?? mobRows.rows[0]?.row.id ?? null);
        setPlaced(objs.rows);
        setSets(objectSets.rows.map((r) => r.row));
        if (objectSets.rows[0]?.row.objects[0]) {
          setObjectChoice({
            set: objectSets.rows[0].row.key,
            object: objectSets.rows[0].row.objects[0].id,
          });
        }
        (window as unknown as { mapEditorDebug?: unknown }).mapEditorDebug = { doc: d, view };
      } catch (err) {
        if (live) setMessage({ kind: 'error', text: errorText(err) });
      }
    })();
    return () => {
      live = false;
    };
  }, [mapId]);

  useEffect(() => {
    const resource = `map:${mapId}`;
    let stopped = false;
    const take = async () => {
      try {
        await editorApi.post('/leases', { resource });
        if (!stopped) setLease({ mine: true });
      } catch (err) {
        if (stopped) return;
        const holder = err instanceof ApiError ? (err.body.lease as Lease | undefined) : undefined;
        setLease({ mine: false, holder });
      }
    };
    void take();
    const timer = setInterval(() => void take(), LEASE_RENEW_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
      void editorApi.del(`/leases/${encodeURIComponent(resource)}`).catch(() => {});
    };
  }, [mapId]);

  // Re-render the toolbar state (undo, unsaved) after edits.
  useEffect(() => (doc ? doc.onChange(() => setTick((t) => t + 1)) : undefined), [doc]);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const ro = new ResizeObserver(() =>
      setAreaSize({ width: el.clientWidth, height: el.clientHeight }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);

  const save = useCallback(async () => {
    if (!doc || readOnly) return;
    setSaving(true);
    setMessage(null);
    try {
      // The map row first: its tileset list says what the chunks' tile ids mean.
      await mapSaves.current;
      // The lane goes with it: it is the ground a body stands on, not a drawing.
      const lane = doc.level.signature;
      let laneSaved = false;
      if (mapRow.current && lane !== savedLane.current) {
        const row = { ...mapRow.current, level: doc.level.toJSON() };
        const saved = await editorApi.put<{ revision: number }>(
          `/content/core-world.map/${mapId}`,
          { row, revision: mapRevision.current },
        );
        mapRevision.current = saved.revision;
        mapRow.current = row;
        savedLane.current = lane;
        laneSaved = true;
      }
      const changed = doc.changedChunks();
      const rows = changed.map((c) => ({
        row: {
          key: chunkKey(mapId, c),
          map: mapId,
          layer: c.layer,
          cx: c.cx,
          cy: c.cy,
          data: base64(c.data),
        },
        revision: revisions.current.get(chunkKey(mapId, c)) ?? 0,
      }));
      const res = await editorApi.post<{
        ok: boolean;
        results: { key: string; ok: boolean; revision?: number; error?: string }[];
      }>('/content/core-world.map-chunk/batch', { rows });
      const saved = changed.filter((c, i) => {
        const r = res.results[i]!;
        if (r.ok) revisions.current.set(chunkKey(mapId, c), r.revision!);
        return r.ok;
      });
      doc.markSaved(saved);
      setTick((t) => t + 1);
      const failed = res.results.filter((r) => !r.ok);
      setMessage(
        failed.length
          ? { kind: 'error', text: `${failed.length} chunks were not saved (${failed[0]!.error}).` }
          : {
              kind: 'ok',
              text: `${changed.length ? `Saved ${changed.length} chunks.` : 'Nothing to save.'}${laneSaved ? ' The lane was saved too.' : ''} Saved as a draft: players do not see it yet.`,
            },
      );
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setSaving(false);
    }
  }, [doc, mapId, readOnly]);

  // Each object set's atlas image, for the 2D canvas and the 3D preview.
  useEffect(() => {
    let live = true;
    void Promise.all(
      sets.map(async (set) => {
        const img = new Image();
        img.src = setImageUrl(set);
        await img.decode().catch(() => {});
        return [set.key, img] as const;
      }),
    ).then((pairs) => live && setSetImages(new Map(pairs)));
    return () => {
      live = false;
    };
  }, [sets]);

  const objectOf = (setKey: string, id: string) =>
    sets.find((x) => x.key === setKey)?.objects.find((o) => o.id === id);

  const drawn = useMemo<DrawnObject[]>(
    () =>
      placed.flatMap((p) => {
        const o = objectOf(p.row.set, p.row.object);
        const image = setImages.get(p.row.set);
        return o && image
          ? [{ x: p.row.x, y: p.row.y, image, sprite: o.sprite, foot: o.foot, flat: o.flat }]
          : [];
      }),
    // objectOf reads sets, which is listed.
    [placed, sets, setImages],
  );

  /** Events and NPCs as the canvas draws them: a square or ring, its number and its name. */
  const markers = useMemo<Marker[]>(() => {
    const object = (look: string | undefined) => {
      const m = look ? /^object:([^/]+)\/(.+)$/.exec(look) : null;
      const o = m ? objectOf(m[1]!, m[2]!) : undefined;
      const image = m ? setImages.get(m[1]!) : undefined;
      return o && image ? { image, sprite: o.sprite, foot: o.foot, flat: o.flat } : undefined;
    };
    return [
      ...events.map((e) => ({
        kind: 'event' as const,
        id: e.row.id,
        x: e.row.x,
        y: e.row.y,
        size: e.row.size,
        label: e.row.name ? strings.textOf(e.row.name) || e.row.name : '',
        selected: picked?.kind === 'event' && picked.id === e.row.id,
        object: object(eventLooks.get(e.row.id)),
      })),
      ...placements.map((p) => ({
        kind: 'npc' as const,
        id: p.row.id,
        x: p.row.x,
        y: p.row.y,
        size: Math.max(
          24,
          (Number(npcs.find((n) => n.row.id === p.row.npc)?.row.radius) || 12) * 2,
        ),
        label: npcName(npcs.find((n) => n.row.id === p.row.npc)),
        selected: picked?.kind === 'npc' && picked.id === p.row.id,
        ...(p.row.path.length > 0
          ? {
              path: p.row.path,
              pathLoop: p.row.path_mode === 'loop',
              pathPoint: pathPick?.id === p.row.id ? pathPick.index : null,
            }
          : {}),
      })),
    ];
    // objectOf reads sets, which is listed.
  }, [events, placements, npcs, eventLooks, picked, pathPick, sets, setImages, strings, npcName]);

  /** Places the chosen object with its foot at the pointer; a solid one blocks its cells. */
  const addObject = async (at: Pointer, what = objectChoice) => {
    if (!what || !doc) return;
    try {
      const all = await editorApi.get<{ rows: Listed<MapObjectRow>[] }>(
        '/content/core-world.object',
      );
      const id = nextId(all.rows);
      const row: MapObjectRow = {
        id,
        map: mapId,
        set: what.set,
        object: what.object,
        x: Math.round(at.px),
        y: Math.round(at.py),
      };
      const saved = await editorApi.put<{ revision: number }>(`/content/core-world.object/${id}`, {
        row,
        revision: 0,
      });
      setPlaced((list) => [...list, { key: String(id), row, revision: saved.revision }]);
      if (objectOf(row.set, row.object)?.solid) doc.collision(at.cx, at.cy, true, 2);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const removeObject = async (p: Listed<MapObjectRow>) => {
    try {
      await editorApi.del(`/content/core-world.object/${p.row.id}?revision=${p.revision}`);
      setPlaced((list) => list.filter((x) => x.key !== p.key));
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  /** The placed object nearest a point, within a tile. */
  const nearestObject = (at: Pointer) => {
    let best: Listed<MapObjectRow> | undefined;
    // A fingertip covers about 22 screen pixels, however far the map is zoomed out.
    let dist = Math.max(map ? map.tile_size : 32, touch ? 22 / view.zoom : 0);
    for (const p of placed) {
      const d = Math.hypot(p.row.x - at.px, p.row.y - at.py);
      if (d <= dist) {
        best = p;
        dist = d;
      }
    }
    return best;
  };

  const pointer = (phase: 'down' | 'move' | 'up', at: Pointer, event?: { shift: boolean }) => {
    if (!doc || !map) return;
    const t = tool.tool;
    if (dragging.current) {
      if (phase === 'move') dragMarker(at);
      else if (phase === 'up') dropMarker();
      return;
    }
    if (pathDrag.current) {
      if (phase === 'move') movePathPoint(at);
      else if (phase === 'up') dropPathPoint();
      return;
    }
    // The first tile painted from a tileset the map does not list yet lists it.
    let atlas = tileset;
    if (
      phase === 'down' &&
      !readOnly &&
      (PAINT_LAYERS as readonly string[]).includes(tool.layer) &&
      TILE_TOOLS.includes(t)
    ) {
      atlas = claimPending() ?? tileset;
    }
    if (phase === 'down' && carrying) {
      anchor.current = null;
      if (!readOnly) carryTo(carrying, at);
      setCarrying(null);
      return;
    }
    if (phase === 'down') {
      anchor.current = at;
      if (t === 'build') {
        if (readOnly) return;
        const b = tool.build ?? BUILD_DEFAULTS;
        if (b.mode === 'arch') {
          anchor.current = null;
          const rect = { x0: at.tx, y0: at.ty, x1: at.tx, y1: at.ty };
          doc.arch(
            at.tx,
            at.ty,
            b.roofed
              ? buildingFor({ ...tool.roof, wallTile: 0 }, rect, groundAround(doc, rect))
              : undefined,
          );
          return;
        }
        setSelection(buildArea(b.mode, at, at, tool.size));
        return;
      }
      if (t === 'path') {
        pathDown(at);
        return;
      }
      if (t === 'spawner') {
        if (readOnly) return;
        const near = event?.shift ? spawnerAt(at) : undefined;
        if (near) {
          void removeSpawner(near);
          anchor.current = null;
        } else if (!event?.shift) {
          setSelection({ x0: at.tx, y0: at.ty, x1: at.tx, y1: at.ty });
        } else {
          anchor.current = null;
        }
        return;
      }
      if (t === 'event' || t === 'npc') {
        const hit = markerAt(at, t);
        if (hit) {
          setPicked({ kind: hit.kind, id: hit.id });
          if (readOnly) return;
          if (event?.shift) void removeMarker(hit);
          else dragging.current = { kind: hit.kind, id: hit.id, moved: false };
        } else if (!readOnly && !event?.shift) {
          placing.current = placeMarker(t, at);
        }
        return;
      }
      if (t === 'picker') {
        const id = doc.get(tool.layer, at.tx, at.ty);
        if (id) {
          setPending(null);
          setPalKey(art.keys[tileSetOf(id)] ?? palKey);
        }
        setTool({ ...tool, tile: id || tool.tile, tool: 'brush' });
        return;
      }
      // Picking where a test play starts edits nothing, so it works without the lock too.
      if (t === 'start') {
        setStart({ x: Math.floor(at.px), y: Math.floor(at.py) });
        return;
      }
      if (t === 'stamp') {
        anchor.current = null;
        if (!readOnly) placeStamp(at);
        return;
      }
      if (t === 'select' || t === 'rect' || t === 'roof' || t === 'scatter') {
        setSelection({ x0: at.tx, y0: at.ty, x1: at.tx, y1: at.ty });
        return;
      }
      if (t === 'portal') {
        if (!readOnly) void addPortal(at);
        return;
      }
      if (t === 'object') {
        if (readOnly) return;
        const near = event?.shift || touch ? nearestObject(at) : undefined;
        if (near && event?.shift) void removeObject(near);
        // A finger on a placed object picks it (its menu is a long press), never stacks another.
        else if (!near && !event?.shift) void addObject(at);
        return;
      }
      if (readOnly) return;
      doc.begin();
      eraseStroke.current = Boolean(event?.shift);
      paintAt(doc, tool, at, 'down', atlas, eraseStroke.current);
      lastStroke.current = at;
    } else if (phase === 'move') {
      if (t === 'build') {
        if (anchor.current)
          setSelection(
            buildArea((tool.build ?? BUILD_DEFAULTS).mode, anchor.current, at, tool.size),
          );
        return;
      }
      if (
        (t === 'select' || t === 'rect' || t === 'roof' || t === 'spawner' || t === 'scatter') &&
        anchor.current
      ) {
        setSelection({ x0: anchor.current.tx, y0: anchor.current.ty, x1: at.tx, y1: at.ty });
        return;
      }
      if (readOnly) return;
      // Pointer events can be far apart in a quick drag: paint every half cell between them.
      const from = lastStroke.current ?? at;
      const steps = Math.max(1, Math.ceil(Math.hypot(at.px - from.px, at.py - from.py) / 8));
      const ts = doc.grid.size.tileSize;
      for (let i = 1; i <= steps; i++) {
        const px = from.px + ((at.px - from.px) * i) / steps;
        const py = from.py + ((at.py - from.py) * i) / steps;
        const step: Pointer = {
          px,
          py,
          tx: Math.floor(px / ts),
          ty: Math.floor(py / ts),
          cx: Math.floor(px / COLLISION_CELL_PX),
          cy: Math.floor(py / COLLISION_CELL_PX),
        };
        paintAt(doc, tool, step, 'move', tileset, eraseStroke.current);
      }
      lastStroke.current = at;
    } else {
      lastStroke.current = null;
      const a = anchor.current;
      anchor.current = null;
      if (t === 'build') {
        setSelection(null);
        const b = tool.build ?? BUILD_DEFAULTS;
        if (a && !readOnly) {
          const amount = b.levels * LEVEL_UNITS;
          if (b.mode === 'cliff') doc.cliff(a.tx, a.ty, at.tx, at.ty, amount);
          else if (b.mode === 'slope') doc.slope(a.tx, a.ty, at.tx, at.ty, tool.size);
          else if (b.mode === 'wall')
            doc.wallLine(a.tx, a.ty, at.tx, at.ty, Math.max(LEVEL_UNITS, amount), tool.size);
        }
      } else if (t === 'scatter') {
        setSelection(null);
        if (a && !readOnly) void scatter(a, at);
      } else if (t === 'rect' && a && !readOnly) {
        doc.rect(tool.layer, a.tx, a.ty, at.tx, at.ty, tool.tile);
        setSelection(null);
      } else if (t === 'roof' && a && !readOnly) {
        const rect = { x0: a.tx, y0: a.ty, x1: at.tx, y1: at.ty };
        if (event?.shift) doc.clearRoof(rect.x0, rect.y0, rect.x1, rect.y1);
        else doc.roof(buildingFor(tool.roof, rect, groundAround(doc, rect)));
        setSelection(null);
      } else if (t === 'roof') {
        setSelection(null);
      } else if (t === 'spawner') {
        setSelection(null);
        if (a && !readOnly && !event?.shift) {
          void addSpawner({ x0: a.tx, y0: a.ty, x1: at.tx, y1: at.ty });
        }
      } else if (t !== 'select') {
        doc.end();
      }
    }
  };

  const nextId = (rows: { row: { id: number } }[]) => Math.max(0, ...rows.map((r) => r.row.id)) + 1;

  const addRegion = async () => {
    // Region ids are unique across maps; ask the server for the highest one in use.
    try {
      const all = await editorApi.get<{ rows: Listed<RegionRow>[] }>('/content/core-world.region');
      const id = nextId(all.rows);
      const row: RegionRow = { id, map: mapId, name: `Region ${id}`, kind: '', data: {} };
      const saved = await editorApi.put<{ revision: number }>(`/content/core-world.region/${id}`, {
        row,
        revision: 0,
      });
      setRegions([...regions, { key: String(id), row, revision: saved.revision }]);
      setTool({ ...tool, tool: 'region', region: id });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  // Portal saves and removals run one after another, each from the row and revision the last
  // save returned: a second edit made before the first one's answer keeps the first, and a
  // removal right after an edit is not refused for an old revision.
  const portalSaves = useRef(Promise.resolve());
  const portalLatest = useRef(new Map<string, { row: PortalRow; revision: number }>());
  const portalNow = (p: Listed<PortalRow>) => {
    const last = portalLatest.current.get(p.key);
    return last && last.revision >= p.revision ? last : { row: p.row, revision: p.revision };
  };
  const savePortal = (p: Listed<PortalRow>, change: Partial<PortalRow>) => {
    portalSaves.current = portalSaves.current.then(async () => {
      try {
        const now = portalNow(p);
        const row = { ...now.row, ...change };
        const saved = await editorApi.put<{ revision: number }>(
          `/content/core-world.portal/${p.row.id}`,
          { row, revision: now.revision },
        );
        portalLatest.current.set(p.key, { row, revision: saved.revision });
        setPortals((all) =>
          all.map((x) => (x.key === p.key ? { ...x, row, revision: saved.revision } : x)),
        );
      } catch (err) {
        setMessage({ kind: 'error', text: errorText(err) });
      }
    });
    return portalSaves.current;
  };

  const addPortal = async (at: Pointer) => {
    if (!map) return;
    try {
      const all = await editorApi.get<{ rows: Listed<PortalRow>[] }>('/content/core-world.portal');
      const id = nextId(all.rows);
      const ts = map.tile_size;
      const row: PortalRow = {
        id,
        map: mapId,
        x: at.tx * ts + ts / 2,
        y: at.ty * ts + ts / 2,
        radius: 24,
        target_map: mapId,
        target_x: at.tx * ts + ts / 2,
        target_y: at.ty * ts + ts / 2,
        requirement: null,
        label: '',
      };
      const saved = await editorApi.put<{ revision: number }>(`/content/core-world.portal/${id}`, {
        row,
        revision: 0,
      });
      setPortals([...portals, { key: String(id), row, revision: saved.revision }]);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const removePortal = (p: Listed<PortalRow>) => {
    portalSaves.current = portalSaves.current.then(async () => {
      try {
        const { revision } = portalNow(p);
        await editorApi.del(`/content/core-world.portal/${p.row.id}?revision=${revision}`);
        portalLatest.current.delete(p.key);
        setPortals((list) => list.filter((x) => x.key !== p.key));
      } catch (err) {
        setMessage({ kind: 'error', text: errorText(err) });
      }
    });
    return portalSaves.current;
  };

  // Spawner saves and removals run one after another, each from the row and revision the last
  // save returned: a second edit made before the first one's answer keeps the first, and a
  // removal right after an edit is not refused for an old revision.
  const spawnerSaves = useRef(Promise.resolve());
  const spawnerLatest = useRef(new Map<string, { row: SpawnerRow; revision: number }>());
  const spawnerNow = (p: Listed<SpawnerRow>) => {
    const last = spawnerLatest.current.get(p.key);
    return last && last.revision >= p.revision ? last : { row: p.row, revision: p.revision };
  };
  const saveSpawner = (p: Listed<SpawnerRow>, change: Partial<SpawnerRow>) => {
    spawnerSaves.current = spawnerSaves.current.then(async () => {
      try {
        const now = spawnerNow(p);
        const row = { ...now.row, ...change };
        const saved = await editorApi.put<{ revision: number }>(
          `/content/mobs.spawner/${p.row.id}`,
          { row, revision: now.revision },
        );
        spawnerLatest.current.set(p.key, { row, revision: saved.revision });
        setSpawners((all) =>
          all.map((x) => (x.key === p.key ? { ...x, row, revision: saved.revision } : x)),
        );
      } catch (err) {
        setMessage({ kind: 'error', text: errorText(err) });
      }
    });
    return spawnerSaves.current;
  };

  /**
   * Puts the chosen monster in a dragged area (tiles, both corners included); a click makes
   * an area of 3 by 3 tiles round the clicked one. The area stays inside the map.
   */
  const addSpawner = async (tiles: { x0: number; y0: number; x1: number; y1: number }) => {
    if (!map) return;
    if (mobChoice === null) {
      setMessage({
        kind: 'error',
        text: 'Choose a monster to spawn first, or make one in the Monsters tab.',
      });
      return;
    }
    try {
      const ts = map.tile_size;
      const click = tiles.x0 === tiles.x1 && tiles.y0 === tiles.y1;
      const pad = click ? 1 : 0;
      const x0 = Math.max(0, Math.min(tiles.x0, tiles.x1) - pad);
      const y0 = Math.max(0, Math.min(tiles.y0, tiles.y1) - pad);
      const x1 = Math.min(map.width - 1, Math.max(tiles.x0, tiles.x1) + pad);
      const y1 = Math.min(map.height - 1, Math.max(tiles.y0, tiles.y1) + pad);
      const all = await editorApi.get<{ rows: Listed<SpawnerRow>[] }>('/content/mobs.spawner');
      const id = nextId(all.rows);
      const row: SpawnerRow = {
        id,
        map: mapId,
        mob: mobChoice,
        region: 0,
        x: x0 * ts,
        y: y0 * ts,
        width: (x1 - x0 + 1) * ts,
        height: (y1 - y0 + 1) * ts,
        count: 3,
        respawn_ms: 7000,
        respawn_window_ms: 0,
        region_cap: 0,
        aggro: 'map',
        spawn_if: null,
        marker: false,
      };
      const saved = await editorApi.put<{ revision: number }>(`/content/mobs.spawner/${id}`, {
        row,
        revision: 0,
      });
      setSpawners((list) => [...list, { key: String(id), row, revision: saved.revision }]);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const removeSpawner = (p: Listed<SpawnerRow>) => {
    spawnerSaves.current = spawnerSaves.current.then(async () => {
      try {
        const { revision } = spawnerNow(p);
        await editorApi.del(`/content/mobs.spawner/${p.row.id}?revision=${revision}`);
        spawnerLatest.current.delete(p.key);
        setSpawners((list) => list.filter((x) => x.key !== p.key));
      } catch (err) {
        setMessage({ kind: 'error', text: errorText(err) });
      }
    });
    return spawnerSaves.current;
  };

  /** The spawner whose area holds a point (the smallest, when several do). */
  const spawnerAt = (at: Pointer) =>
    spawners
      .filter(
        (p) =>
          at.px >= p.row.x &&
          at.px <= p.row.x + p.row.width &&
          at.py >= p.row.y &&
          at.py <= p.row.y + p.row.height,
      )
      .sort((a, b) => a.row.width * a.row.height - b.row.width * b.row.height)[0];

  /** The event or NPC under a point (within its square or ring and a few pixels), the tool's kind first. */
  const markerAt = (at: Pointer, prefer: 'event' | 'npc') => {
    const found: { kind: 'event' | 'npc'; id: number; d: number }[] = [];
    // A fingertip covers about 22 screen pixels, however far the map is zoomed out.
    const slop = touch ? 22 / view.zoom : 0;
    for (const e of eventsRef.current) {
      const d = Math.max(Math.abs(e.row.x - at.px), Math.abs(e.row.y - at.py));
      if (d <= Math.max(e.row.size / 2 + 2, slop)) found.push({ kind: 'event', id: e.row.id, d });
    }
    for (const p of placementsRef.current) {
      const r = (Number(npcsRef.current.find((n) => n.row.id === p.row.npc)?.row.radius) || 12) + 2;
      const d = Math.hypot(p.row.x - at.px, p.row.y - at.py);
      if (d <= Math.max(r, 14, slop)) found.push({ kind: 'npc', id: p.row.id, d });
    }
    found.sort((a, b) => Number(b.kind === prefer) - Number(a.kind === prefer) || a.d - b.d);
    return found[0];
  };

  // ---------------------------------------------------------------- the Path tool

  /** The placement whose path the Path tool edits: the NPC picked on the map. */
  const pathRow =
    picked?.kind === 'npc' ? placements.find((p) => p.row.id === picked.id) : undefined;
  /** The picked path point of that placement, or null. */
  const pathIndex =
    pathRow && pathPick?.id === pathRow.row.id && pathPick.index < pathRow.row.path.length
      ? pathPick.index
      : null;

  /** Changes a placement's row in the editor at once (the save is queued apart). */
  const patchPlacement = (id: number, change: (row: PlacementRow) => PlacementRow) => {
    const list = placementsRef.current.map((p) =>
      p.row.id === id ? { ...p, row: change(p.row) } : p,
    );
    placementsRef.current = list;
    setPlacements(list);
  };

  /** Saves a placement's row as it is now, after the saves queued before. */
  const savePlacement = (id: number) =>
    queueMarker(async () => {
      const p = placementsRef.current.find((x) => x.row.id === id);
      if (!p) return;
      const revision = await saveRow('npcs.placement', id, p.row, p.revision);
      const list = placementsRef.current.map((x) => (x.row.id === id ? { ...x, revision } : x));
      placementsRef.current = list;
      setPlacements(list);
    });

  /** The path point under a map point (its dot and a few pixels), or -1. */
  const pathPointAt = (row: PlacementRow, at: Pointer) =>
    row.path.findIndex(
      (p) => Math.hypot(p.x - at.px, p.y - at.py) <= PATH_POINT_PX / view.zoom + 4,
    );

  const tileCentre = (at: Pointer) => {
    const ts = map?.tile_size ?? 32;
    return { x: at.tx * ts + ts / 2, y: at.ty * ts + ts / 2 };
  };

  /**
   * A press with the Path tool: on a point of the picked NPC's path it picks the point (and
   * drags it); on another NPC it picks that NPC; elsewhere it adds a point to the picked NPC's
   * path, which then walks it.
   */
  const pathDown = (at: Pointer) => {
    const row = pathRow?.row;
    const hit = row ? pathPointAt(row, at) : -1;
    if (row && hit >= 0) {
      setPathPick({ id: row.id, index: hit });
      if (!readOnly) pathDrag.current = { id: row.id, index: hit, moved: false };
      return;
    }
    const npc = markerAt(at, 'npc');
    if (npc?.kind === 'npc') {
      setPicked({ kind: 'npc', id: npc.id });
      setPathPick(null);
      return;
    }
    if (!row) {
      setMessage({ kind: 'error', text: 'Click an NPC on the map first, then add its points.' });
      return;
    }
    if (readOnly) return;
    const { x, y } = tileCentre(at);
    patchPlacement(row.id, (r) => ({
      ...r,
      movement: 'path',
      path: [...r.path, { x, y, wait_ms: 0 }],
    }));
    setPathPick({ id: row.id, index: row.path.length });
    void savePlacement(row.id);
  };

  const movePathPoint = (at: Pointer) => {
    const d = pathDrag.current;
    if (!d) return;
    const { x, y } = tileCentre(at);
    patchPlacement(d.id, (r) => ({
      ...r,
      path: r.path.map((p, i) => (i === d.index ? { ...p, x, y } : p)),
    }));
    d.moved = true;
  };

  const dropPathPoint = () => {
    const d = pathDrag.current;
    pathDrag.current = null;
    if (d?.moved) void savePlacement(d.id);
  };

  const removePathPoint = (id: number, index: number) => {
    patchPlacement(id, (r) => ({ ...r, path: r.path.filter((_, i) => i !== index) }));
    setPathPick(null);
    void savePlacement(id);
  };

  /** Marker writes go one after another, each with the revision the last one returned. */
  const queueMarker = (work: () => Promise<void>) => {
    markerSaves.current = markerSaves.current.then(work).catch((err: unknown) => {
      setMessage({ kind: 'error', text: errorText(err) });
      void loadMarkers();
    });
    return markerSaves.current;
  };

  const placeMarker = (kind: 'event' | 'npc', at: Pointer, npcId = npcChoice) => {
    if (!map) return Promise.resolve();
    const ts = map.tile_size;
    const x = at.tx * ts + ts / 2;
    const y = at.ty * ts + ts / 2;
    return queueMarker(async () => {
      if (kind === 'event') {
        const id = await nextRowId('events.event');
        const row: MapEventRow = { id, name: '', map: mapId, x, y, size: ts, self_scope: 'player' };
        const revision = await saveRow('events.event', id, row, 0);
        const pageId = await nextRowId('events.page');
        const page = newPage(pageId, id, 1);
        await saveRow('events.page', pageId, page, 0);
        setEvents((all) => [...all, { key: String(id), row, revision }]);
        setEventLooks((m) => new Map(m).set(id, ''));
        setPicked({ kind, id });
      } else {
        if (npcId === null) {
          setMessage({ kind: 'error', text: 'Choose an NPC to place first, or make a new one.' });
          return;
        }
        const id = await nextRowId('npcs.placement');
        const row: PlacementRow = {
          id,
          npc: npcId,
          map: mapId,
          x,
          y,
          facing: 'down',
          movement: 'stand',
          wander_radius: 0,
          path: [],
          path_mode: 'loop',
          idle_animation: 'stand',
          show_if: null,
          event: null,
          common_event: null,
        };
        const revision = await saveRow('npcs.placement', id, row, 0);
        setPlacements((all) => [...all, { key: String(id), row, revision }]);
        setPicked({ kind, id });
      }
    });
  };

  const removeMarker = (m: { kind: 'event' | 'npc'; id: number }) =>
    queueMarker(async () => {
      if (m.kind === 'npc') {
        const p = placementsRef.current.find((x) => x.row.id === m.id);
        if (p) await deleteRow('npcs.placement', m.id, p.revision);
        setPlacements((all) => all.filter((x) => x.row.id !== m.id));
      } else {
        const e = eventsRef.current.find((x) => x.row.id === m.id);
        if (!e) return;
        // Its pages go with it, and an NPC that ran it goes back to its greeting.
        for (const page of await listRows<PageRow>('events.page', { event: m.id })) {
          await deleteRow('events.page', page.row.id, page.revision);
        }
        for (const p of placementsRef.current.filter((x) => x.row.event === m.id)) {
          const next = { ...p.row, event: null };
          const revision = await saveRow('npcs.placement', p.row.id, next, p.revision);
          setPlacements((all) =>
            all.map((x) => (x.row.id === p.row.id ? { ...x, row: next, revision } : x)),
          );
        }
        await deleteRow('events.event', m.id, e.revision);
        setEvents((all) => all.filter((x) => x.row.id !== m.id));
      }
      setPicked((p) => (p && p.kind === m.kind && p.id === m.id ? null : p));
    });

  /** Moves a marker in the editor while it is dragged; the save comes when it is let go. */
  const dragMarker = (at: Pointer) => {
    const d = dragging.current;
    if (!d || !map) return;
    const ts = map.tile_size;
    const x = at.tx * ts + ts / 2;
    const y = at.ty * ts + ts / 2;
    if (d.kind === 'event') {
      setEvents((all) =>
        all.map((e) => (e.row.id === d.id ? { ...e, row: { ...e.row, x, y } } : e)),
      );
    } else {
      setPlacements((all) =>
        all.map((p) => (p.row.id === d.id ? { ...p, row: { ...p.row, x, y } } : p)),
      );
    }
    d.moved = true;
  };

  const dropMarker = () => {
    const d = dragging.current;
    dragging.current = null;
    if (!d?.moved) return;
    void queueMarker(async () => {
      if (d.kind === 'event') {
        const e = eventsRef.current.find((x) => x.row.id === d.id);
        if (!e) return;
        const revision = await saveRow('events.event', d.id, e.row, e.revision);
        setEvents((all) => all.map((x) => (x.row.id === d.id ? { ...x, revision } : x)));
      } else {
        const p = placementsRef.current.find((x) => x.row.id === d.id);
        if (!p) return;
        const revision = await saveRow('npcs.placement', d.id, p.row, p.revision);
        setPlacements((all) => all.map((x) => (x.row.id === d.id ? { ...x, revision } : x)));
      }
    });
  };

  /** Double click on an event or NPC opens its editor or form. */
  const openMarker = async (at: Pointer) => {
    if (tool.tool !== 'event' && tool.tool !== 'npc') return;
    // A click that placed one is still being saved: wait for it.
    await placing.current;
    await markerSaves.current;
    const hit = markerAt(at, tool.tool);
    if (!hit) return;
    setPicked({ kind: hit.kind, id: hit.id });
    if (hit.kind === 'event') setOpenEvent(hit.id);
    else setOpenNpc(hit.id);
  };

  /** Makes an NPC to place: its name is a string key whose text is set here. */
  const createNpc = async () => {
    const name = newNpc.name.trim();
    if (!name) return;
    try {
      const id = await nextRowId('npcs.npc');
      const key = `npcs.npc.${id}.name`;
      await strings.put(key, name);
      const row = { id, name: key, sprite: newNpc.sprite.trim() } as NpcRow;
      const revision = await saveRow('npcs.npc', id, row, 0);
      setNpcs((all) => [...all, { key: String(id), row, revision }]);
      setNpcChoice(id);
      setNewNpc({ name: '', sprite: '' });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  // Keyboard: undo, redo, copy, paste, save, and tool letters.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!doc || (e.target as HTMLElement).closest('input, textarea, select, .modal')) return;
      // A window over the map (the Database) has the keys, not the map behind it.
      if (document.querySelector('.map-editor')?.closest('[inert]')) return;
      if (e.key === '?') {
        e.preventDefault();
        setHelp('keys');
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (!readOnly) doc.undo();
      } else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
        e.preventDefault();
        if (!readOnly) doc.redo();
      } else if (mod && key === 'c' && selection) {
        e.preventDefault();
        setClipboard(doc.copy(selection.x0, selection.y0, selection.x1, selection.y1));
        setMessage({ kind: 'ok', text: 'Copied the selection.' });
      } else if (mod && key === 'v' && clipboard && hoverNow.current) {
        e.preventDefault();
        if (!readOnly) doc.paste(clipboard, hoverNow.current.tx, hoverNow.current.ty);
      } else if (mod && key === 's') {
        e.preventDefault();
        void save();
      } else if (e.key === 'Delete' && tool.tool === 'path') {
        // With the Path tool Delete takes away the picked point, never the NPC.
        e.preventDefault();
        if (!readOnly && pathPick) removePathPoint(pathPick.id, pathPick.index);
      } else if (e.key === 'Delete' && picked && !readOnly) {
        e.preventDefault();
        void removeMarker(picked);
      } else if (!mod) {
        const t = TOOLS.find((x) => x.key === key);
        if (t) setTool((s) => withTool(s, t.id));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doc, readOnly, selection, clipboard, save, picked, tool.tool, pathPick]);

  // Warn before leaving the page with changes that are not saved.
  const hasUnsaved = doc ? doc.edits > 0 : false;
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  /**
   * Play from here (B4.8b): saves the map, then starts a test play of the drafts at the
   * start spot and opens the game in a tab of its own, in a private copy of the world.
   */
  const playHere = async () => {
    if (!doc || !map) return;
    setMessage(null);
    try {
      const spot = start ?? { x: map.spawn_x, y: map.spawn_y };
      setTestPlay(
        await startTestPlay(access, { map: mapId, ...spot }, async () => {
          if (doc.edits > 0 && !readOnly) await save();
          if (doc.edits > 0 && !readOnly) {
            throw new Error('The map did not save, so it cannot be played.');
          }
        }),
      );
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const stopPlay = async () => {
    if (!testPlay) return;
    try {
      await stopTestPlay(testPlay.id);
      setTestPlay(null);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  if (!doc || !map) {
    return (
      <div className="map-editor loading">
        {message ? (
          <p className="error">{message.text}</p>
        ) : (
          <p className="muted">Loading the map…</p>
        )}
        <button type="button" onClick={onClose}>
          Back to maps
        </button>
      </div>
    );
  }

  const tileLayer = (PAINT_LAYERS as readonly string[]).includes(tool.layer);
  const tileLabel = (id: number) => {
    const name = tileset.names?.[id] ?? `tile ${tileCellOf(id)}`;
    return art.keys.length > 1 ? `${name} (${art.keys[tileSetOf(id)] || 'starter'})` : name;
  };
  const tileChoices = paletteTiles(tileset).map((id) => ({ id, name: tileLabel(id) }));
  // The palette's tab: its tiles by cell, and where the chosen tile would go on the map.
  const pal = libs.current.get(palKey) ?? { tileset, tiles, flags: new Map<number, TileFlags>() };
  const palIndex = art.keys.indexOf(palKey);
  const palSlot = palIndex >= 0 ? palIndex : art.keys.length;
  const chosenHere = tileSetOf(tool.tile) === palSlot && (palIndex >= 0 || pending === palKey);
  // The chosen tile's art: from the atlas when its tileset is on the map, else from the tab.
  const chosenPending = tileSetOf(tool.tile) >= art.keys.length && pending !== null;
  const chosenLib = chosenPending ? (libs.current.get(pending) ?? pal) : null;
  const chosenId = chosenLib ? tileCellOf(tool.tile) : tool.tile;
  const chosenSet = chosenLib ? chosenLib.tileset : tileset;
  const chosenName = chosenSet.names?.[chosenId] ?? `tile ${tileCellOf(tool.tile)}`;
  /** Chooses a cell of the palette's tileset to paint with (its terrain's first fill tile too). */
  const pickTile = (id: number) => {
    if (palIndex < 0 && art.keys.length >= MAX_MAP_TILESETS) {
      setMessage({
        kind: 'error',
        text: `A map can use ${MAX_MAP_TILESETS} tilesets.`,
      });
      return;
    }
    setPending(palIndex < 0 ? palKey : null);
    setTool({
      ...tool,
      tile: tileRef(palSlot, id),
      tool:
        tool.tool === 'eraser' ||
        !tileLayer ||
        // A tile that no terrain of this tileset fills cannot be painted by the terrain tool.
        (tool.tool === 'terrain' && !(pal.tileset.terrains ?? []).some((t) => t.fill.includes(id)))
          ? 'brush'
          : tool.tool,
    });
  };
  const roof = tool.roof;
  const setRoof = (change: Partial<RoofOptions>) =>
    setTool({ ...tool, roof: { ...roof, ...change } });
  const unsaved = doc.edits > 0;
  const tileSize = map.tile_size || 32;
  const tilePos = (px: number, py: number) => ({
    x: Math.floor(px / tileSize),
    y: Math.floor(py / tileSize),
  });
  /** Centres the canvas on a map point. */
  const centreOn = (px: number, py: number) =>
    setView((v) => ({
      ...v,
      x: px - areaSize.width / 2 / v.zoom,
      y: py - areaSize.height / 2 / v.zoom,
    }));
  const things = [
    ...placed.map((p) => {
      const o = objectOf(p.row.set, p.row.object);
      const set = sets.find((x) => x.key === p.row.set);
      return {
        key: `object:${p.row.id}`,
        kind: 'Object' as ThingKind,
        name: o?.label || p.row.object,
        px: p.row.x,
        py: p.row.y,
        attr: { 'data-object': p.row.object },
        icon: o && set ? <ObjectThumb set={set} object={o} size={24} /> : null,
        onSelect: () => {},
        onEdit: undefined as (() => void) | undefined,
        onRemove: () => void removeObject(p),
      };
    }),
    ...placements.map((p) => ({
      key: `npc:${p.row.id}`,
      kind: 'NPC' as ThingKind,
      name: npcName(npcs.find((n) => n.row.id === p.row.npc)) || `NPC ${p.row.npc}`,
      px: p.row.x,
      py: p.row.y,
      attr: { 'data-placement': p.row.id },
      icon: null,
      onSelect: () => setPicked({ kind: 'npc', id: p.row.id }),
      onEdit: () => {
        setPicked({ kind: 'npc', id: p.row.id });
        setOpenNpc(p.row.id);
      },
      onRemove: () => void removeMarker({ kind: 'npc', id: p.row.id }),
    })),
    ...events.map((e) => ({
      key: `event:${e.row.id}`,
      kind: 'Event' as ThingKind,
      name: (e.row.name ? strings.textOf(e.row.name) || e.row.name : '') || `Event ${e.row.id}`,
      px: e.row.x,
      py: e.row.y,
      attr: { 'data-event': e.row.id },
      icon: null,
      onSelect: () => setPicked({ kind: 'event', id: e.row.id }),
      onEdit: () => {
        setPicked({ kind: 'event', id: e.row.id });
        setOpenEvent(e.row.id);
      },
      onRemove: () => void removeMarker({ kind: 'event', id: e.row.id }),
    })),
    ...portals.map((p) => ({
      key: `portal:${p.row.id}`,
      kind: 'Portal' as ThingKind,
      name: p.row.label || `Portal ${p.row.id}`,
      px: p.row.x,
      py: p.row.y,
      attr: { 'data-portal-row': p.row.id },
      icon: null,
      onSelect: () => {},
      onEdit: undefined as (() => void) | undefined,
      onRemove: () => void removePortal(p),
    })),
  ].filter((t) => kindFilter === 'all' || t.kind === kindFilter);
  const hoverTile = hover && doc.grid.inBounds(hover.tx, hover.ty) ? hover : null;
  const closeHelp = () => {
    rememberHelpSeen();
    setHelp('none');
  };
  const preview3d = (
    <div className={`preview-3d-wrap ${view3d}`}>
      <Preview3D
        doc={doc}
        art={laneSheet?.art ?? null}
        sky={
          (map.background as { color: string; parallax: number; distance: number }[] | undefined) ??
          undefined
        }
        atmosphere={map.atmosphere as AtmosphereData | undefined}
        resetSignal={resetCamera}
        paused={view3d === 'beside' && view3dSize.saved.folded}
        focus={
          followPointer && hover && doc.grid.inBounds(hover.tx, hover.ty)
            ? {
                x: (hover.tx + 0.5) * map.tile_size,
                z: doc.level.height - (hover.ty + 0.5) * map.tile_size,
              }
            : mapTab === 'lane' && laneFocus
              ? // The tile view is not on screen on the Lane tab: look at the lane instead.
                laneFocus
              : {
                  x: view.x + areaSize.width / 2 / view.zoom,
                  z: doc.level.height - (view.y + areaSize.height / 2 / view.zoom),
                }
        }
      />
      <div className="preview-3d-bar" role="toolbar" aria-label="3D view options">
        <button
          type="button"
          aria-pressed={followPointer}
          title="The camera follows the tile under the pointer; off, it stays on the centre of the map view"
          onClick={() => {
            setFollowPointer(!followPointer);
            writePref('follow3d', followPointer ? '0' : '1');
          }}
        >
          <Crosshair size={14} aria-hidden="true" /> Follow the pointer
        </button>
        <button
          type="button"
          title="Jump the camera to where it is meant to look"
          onClick={() => setResetCamera((n) => n + 1)}
        >
          <RotateCcw size={14} aria-hidden="true" /> Reset camera
        </button>
      </div>
    </div>
  );

  /**
   * Scatter (owner, 19 November): the objects ticked in the picker spread at random over the
   * tiles from `a` to `b`, saved one after another with ids in a row.
   */
  const scatter = async (a: Pointer, b: Pointer) => {
    if (!doc || !map) return;
    const picks = scatterPicks
      .map((id) => {
        const [set, object] = id.split('/') as [string, string];
        return { set, object };
      })
      .filter((p) => objectOf(p.set, p.object));
    if (picks.length === 0) {
      setMessage({ kind: 'error', text: 'Tick one or more objects in the picker to scatter.' });
      return;
    }
    const ts = map.tile_size;
    const points = scatterPoints(
      {
        x0: Math.min(a.tx, b.tx) * ts,
        y0: Math.min(a.ty, b.ty) * ts,
        x1: (Math.max(a.tx, b.tx) + 1) * ts,
        y1: (Math.max(a.ty, b.ty) + 1) * ts,
      },
      SCATTER_SPACING[density] * ts,
    );
    const made = await putObjects(
      points.map((pt) => ({ ...picks[Math.floor(Math.random() * picks.length)]!, ...pt })),
    );
    if (made.length === 0) return;
    setLastScatter(made.map((m) => m.row.id));
    setMessage({ kind: 'ok', text: `Scattered ${made.length} objects.` });
  };

  /** Places objects (set, object, map pixels), saved one after another with ids in a row. */
  const putObjects = async (
    list: { set: string; object: string; x: number; y: number }[],
  ): Promise<Listed<MapObjectRow>[]> => {
    if (!doc || list.length === 0) return [];
    const made: Listed<MapObjectRow>[] = [];
    try {
      const all = await editorApi.get<{ rows: Listed<MapObjectRow>[] }>(
        '/content/core-world.object',
      );
      let id = nextId(all.rows);
      for (const o of list) {
        const row: MapObjectRow = {
          id,
          map: mapId,
          set: o.set,
          object: o.object,
          x: Math.round(o.x),
          y: Math.round(o.y),
        };
        const saved = await editorApi.put<{ revision: number }>(
          `/content/core-world.object/${id}`,
          { row, revision: 0 },
        );
        made.push({ key: String(id), row, revision: saved.revision });
        if (objectOf(row.set, row.object)?.solid)
          doc.collision(
            Math.floor(row.x / COLLISION_CELL_PX),
            Math.floor(row.y / COLLISION_CELL_PX),
            true,
            2,
          );
        id++;
      }
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
    setPlaced((l) => [...l, ...made]);
    return made;
  };

  /** Saves the selected area (its tiles and the objects on it) as a stamp in this browser. */
  const saveStamp = () => {
    if (!doc || !map || !selection) return;
    const ts = map.tile_size;
    const x0 = Math.min(selection.x0, selection.x1);
    const y0 = Math.min(selection.y0, selection.y1);
    const x1 = Math.max(selection.x0, selection.x1);
    const y1 = Math.max(selection.y0, selection.y1);
    const objects = placed
      .filter(
        (p) =>
          p.row.x >= x0 * ts &&
          p.row.x < (x1 + 1) * ts &&
          p.row.y >= y0 * ts &&
          p.row.y < (y1 + 1) * ts,
      )
      .map((p) => ({
        set: p.row.set,
        object: p.row.object,
        x: p.row.x - x0 * ts,
        y: p.row.y - y0 * ts,
      }));
    const stamp: Stamp = {
      name: stampName.trim() || `Stamp ${stamps.length + 1}`,
      clip: doc.copy(x0, y0, x1, y1),
      objects,
    };
    const next = [...stamps, stamp];
    setStamps(next);
    writeStamps(next);
    setStampOn(next.length - 1);
    setStampName('');
    setTool({ ...tool, tool: 'stamp' });
  };

  /** Turns or mirrors the chosen stamp, objects included, and keeps it so. */
  const changeStamp = (how: 'turn' | 'mirror') => {
    const st = stamps[stampOn];
    if (!st || !doc || !map) return;
    const ts = map.tile_size;
    const k = doc.grid.cellsPerTile;
    const W = st.clip.width * ts;
    const H = st.clip.height * ts;
    const changed: Stamp =
      how === 'turn'
        ? {
            ...st,
            clip: rotateClip(st.clip, k),
            objects: st.objects.map((o) => ({ ...o, x: H - o.y, y: o.x })),
          }
        : {
            ...st,
            clip: mirrorClip(st.clip, k),
            objects: st.objects.map((o) => ({ ...o, x: W - o.x })),
          };
    const next = stamps.map((x, i) => (i === stampOn ? changed : x));
    setStamps(next);
    writeStamps(next);
  };

  const deleteStamp = () => {
    const next = stamps.filter((_, i) => i !== stampOn);
    setStamps(next);
    writeStamps(next);
    setStampOn(0);
  };

  /** Places the chosen stamp with its top-left corner on a tile. */
  const placeStamp = (at: Pointer) => {
    const st = stamps[stampOn];
    if (!st || !doc || !map) {
      setMessage({ kind: 'error', text: 'Select an area and save it as a stamp first.' });
      return;
    }
    const ts = map.tile_size;
    doc.paste(st.clip, at.tx, at.ty);
    void putObjects(st.objects.map((o) => ({ ...o, x: at.tx * ts + o.x, y: at.ty * ts + o.y })));
  };

  /** Takes the last scatter's objects away again. */
  const undoScatter = async () => {
    const gone = placed.filter((p) => lastScatter.includes(p.row.id));
    setLastScatter([]);
    for (const p of gone) await removeObject(p);
  };

  /** The placed thing under a point: an NPC or event first, else an object. */
  const thingAt = (at: Pointer): Thing | null => {
    const m = markerAt(at, 'npc');
    if (m) return { kind: m.kind, id: m.id };
    const o = nearestObject(at);
    return o ? { kind: 'object', id: o.row.id } : null;
  };

  /** Puts a moved or copied thing at a point. */
  const carryTo = (c: Thing & { copy: boolean }, at: Pointer) => {
    if (c.kind === 'object') {
      const o = placed.find((p) => p.row.id === c.id);
      if (!o) return;
      void addObject(at, { set: o.row.set, object: o.row.object }).then(() => {
        if (!c.copy) void removeObject(o);
      });
    } else if (c.copy && c.kind === 'npc') {
      const p = placementsRef.current.find((x) => x.row.id === c.id);
      if (p) placing.current = placeMarker('npc', at, p.row.npc);
    } else {
      dragging.current = { kind: c.kind, id: c.id, moved: false };
      dragMarker(at);
      dropMarker();
    }
  };

  /** What the long-press menu does. */
  const heldAction = (what: 'edit' | 'move' | 'copy' | 'delete') => {
    const h = held;
    setHeld(null);
    if (!h) return;
    if (what === 'edit') {
      setPicked({ kind: h.kind as 'event' | 'npc', id: h.id });
      if (h.kind === 'event') setOpenEvent(h.id);
      else setOpenNpc(h.id);
    } else if (what === 'delete') {
      if (h.kind === 'object') {
        const o = placed.find((p) => p.row.id === h.id);
        if (o) void removeObject(o);
      } else void removeMarker({ kind: h.kind, id: h.id });
    } else setCarrying({ kind: h.kind, id: h.id, copy: what === 'copy' });
  };

  /** Zooms around the middle of the map view (the touch rail's buttons). */
  const zoomBy = (f: number) => {
    const zoom = Math.min(4, Math.max(0.25, view.zoom * f));
    const cx = areaSize.width / 2;
    const cy = areaSize.height / 2;
    setView({
      zoom,
      x: view.x + cx / view.zoom - cx / zoom,
      y: view.y + cy / view.zoom - cy / zoom,
    });
  };
  /** Shows the whole map in the view. */
  const fitMap = () => {
    const ts = doc.grid.size.tileSize;
    const w = map.width * ts;
    const h = map.height * ts;
    const zoom = Math.min(4, Math.max(0.25, Math.min(areaSize.width / w, areaSize.height / h)));
    setView({ zoom, x: w / 2 - areaSize.width / 2 / zoom, y: h / 2 - areaSize.height / 2 / zoom });
  };

  return (
    <div
      className="map-editor"
      data-map={mapId}
      data-unsaved={unsaved}
      data-view3d={view3d}
      data-touch={touch}
      data-drawer={touch ? drawer : undefined}
      ref={mapBox}
      style={
        touch
          ? undefined
          : {
              gridTemplateColumns: `${trackWidth(toolsSize.width, 300)} 10px minmax(0, 1fr) 10px ${trackWidth(sideSize.width, 300)}`,
            }
      }
    >
      <header className="map-bar">
        <button
          type="button"
          aria-label="Back to maps"
          onClick={() => {
            if (!unsaved || window.confirm('You have unsaved changes. Leave without saving?'))
              onClose();
          }}
        >
          ← Maps
        </button>
        <strong>
          Map {map.id}
          {map.name ? ` · ${strings.textOf(map.name) || map.name}` : ''}
        </strong>
        <span className="muted">
          {map.width}×{map.height} tiles
        </span>
        {lease && !lease.mine && (
          <span className="notice" role="alert">
            {lease.holder
              ? `${lease.holder.holderName} is editing this map until ${when(lease.holder.expiresAt)}.`
              : 'Someone else is editing this map.'}{' '}
            Read only.
          </span>
        )}
        <span className="spacer" />
        <button
          type="button"
          disabled={!doc.canUndo || readOnly}
          onClick={() => doc.undo()}
          title="Ctrl+Z"
          aria-label="Undo"
        >
          {touch ? <Undo2 size={18} aria-hidden="true" /> : 'Undo'}
        </button>
        <button
          type="button"
          disabled={!doc.canRedo || readOnly}
          onClick={() => doc.redo()}
          title="Ctrl+Y"
          aria-label="Redo"
        >
          {touch ? <Redo2 size={18} aria-hidden="true" /> : 'Redo'}
        </button>
        {!touch && (
          <>
            <button
              type="button"
              disabled={!selection}
              onClick={() =>
                selection &&
                setClipboard(doc.copy(selection.x0, selection.y0, selection.x1, selection.y1))
              }
              title="Ctrl+C"
            >
              Copy
            </button>
            <button
              type="button"
              disabled={!clipboard || readOnly || !selection}
              onClick={() =>
                clipboard &&
                selection &&
                doc.paste(
                  clipboard,
                  Math.min(selection.x0, selection.x1),
                  Math.min(selection.y0, selection.y1),
                )
              }
              title="Ctrl+V pastes at the pointer"
            >
              Paste
            </button>
            {onProperties && (
              <button
                type="button"
                title="The map's name, place in the map list, music, type, start point and camera"
                onClick={onProperties}
              >
                Map properties
              </button>
            )}
            <div className="seg" role="radiogroup" aria-label="3D view">
              <span className="seg-label" aria-hidden="true">
                3D view
              </span>
              {VIEW3D_CHOICES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={view3d === c.id}
                  className={view3d === c.id ? 'on' : ''}
                  onClick={() => {
                    setView3d(c.id);
                    writePref('view3d', c.id);
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>
            {access.play && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void playHere()}
                title="Play the drafts from the start spot (the Start tool), in a private copy"
              >
                Play from here
              </button>
            )}
          </>
        )}
        <button
          type="button"
          className="primary"
          disabled={readOnly || saving}
          onClick={() => void save()}
          title="Ctrl+S"
        >
          Save
        </button>
        {touch ? (
          <>
            <button
              type="button"
              aria-pressed={drawer === 'tiles'}
              aria-label="Tiles and brush"
              title="The tiles, the paint layer and the brush"
              onClick={() => setDrawer(drawer === 'tiles' ? 'none' : 'tiles')}
            >
              <Layers size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={drawer === 'side'}
              aria-label="On this map"
              title="What is placed on this map, and the minimap"
              onClick={() => setDrawer(drawer === 'side' ? 'none' : 'side')}
            >
              <ListTree size={18} aria-hidden="true" />
            </button>
            <div className="map-bar-more">
              <button
                type="button"
                aria-label="More map actions"
                aria-haspopup="menu"
                aria-expanded={barMore}
                onClick={() => setBarMore(!barMore)}
              >
                <Ellipsis size={18} aria-hidden="true" />
              </button>
              {barMore && (
                <div
                  className="map-bar-menu"
                  role="menu"
                  onClick={(e) => {
                    // A pick closes the menu; the 3D view choice stays open to show its pick.
                    if ((e.target as HTMLElement).closest('button:not([role="radio"])'))
                      setBarMore(false);
                  }}
                >
                  <button
                    type="button"
                    disabled={!selection}
                    onClick={() =>
                      selection &&
                      setClipboard(doc.copy(selection.x0, selection.y0, selection.x1, selection.y1))
                    }
                    title="Ctrl+C"
                  >
                    Copy
                  </button>
                  <button
                    type="button"
                    disabled={!clipboard || readOnly || !selection}
                    onClick={() =>
                      clipboard &&
                      selection &&
                      doc.paste(
                        clipboard,
                        Math.min(selection.x0, selection.x1),
                        Math.min(selection.y0, selection.y1),
                      )
                    }
                    title="Ctrl+V pastes at the pointer"
                  >
                    Paste
                  </button>
                  {onProperties && (
                    <button
                      type="button"
                      title="The map's name, place in the map list, music, type, start point and camera"
                      onClick={onProperties}
                    >
                      Map properties
                    </button>
                  )}
                  <div className="seg" role="radiogroup" aria-label="3D view">
                    <span className="seg-label" aria-hidden="true">
                      3D view
                    </span>
                    {VIEW3D_CHOICES.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={view3d === c.id}
                        className={view3d === c.id ? 'on' : ''}
                        onClick={() => {
                          setView3d(c.id);
                          writePref('view3d', c.id);
                        }}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                  {access.play && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void playHere()}
                      title="Play the drafts from the start spot (the Start tool), in a private copy"
                    >
                      Play from here
                    </button>
                  )}
                  {onPublish && (
                    <button
                      type="button"
                      disabled={saving}
                      title="Opens the publish panel, so players can see your saved drafts."
                      onClick={async () => {
                        if (doc.edits > 0 && !readOnly) await save();
                        if (doc.edits === 0 || readOnly) onPublish();
                      }}
                    >
                      Publish
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Map editor help"
                    title="How to use the map editor"
                    onClick={() => {
                      // The guide opens at the top of the tiles panel.
                      setHelp('guide');
                      setDrawer('tiles');
                    }}
                  >
                    Help
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            {onPublish && (
              <button
                type="button"
                disabled={saving}
                title="Opens the publish panel, so players can see your saved drafts."
                onClick={async () => {
                  if (doc.edits > 0 && !readOnly) await save();
                  if (doc.edits === 0 || readOnly) onPublish();
                }}
              >
                Publish
              </button>
            )}
            <button
              type="button"
              aria-label="Map editor help"
              title="How to use the map editor"
              onClick={() => setHelp('guide')}
            >
              ?
            </button>
          </>
        )}
        {testPlay && (
          <div className="test-play-bar" role="status" data-test-play={testPlay.id}>
            <span>
              Test play running on the drafts as saved when it started
              {testPlay.errors > 0
                ? `, with ${testPlay.errors} problems publish would refuse (see Publish).`
                : '.'}{' '}
              Only you and the staff you invite can enter it.
            </span>
            <a href={testPlay.link} target="_blank" rel="noreferrer">
              Open the game
            </a>
            <label className="inline">
              Invite link
              <input readOnly value={testPlay.link} onFocus={(e) => e.target.select()} />
            </label>
            <button type="button" onClick={() => void stopPlay()}>
              Stop test play
            </button>
          </div>
        )}
      </header>

      {touch ? (
        <>
          <nav className="map-rail" aria-label="Tool groups">
            <div className="rail-group">
              <button
                type="button"
                className="rail-button rail-layer"
                aria-expanded={workOpen}
                aria-label={`Working on: ${work.label}`}
                onClick={() => {
                  setWorkOpen(!workOpen);
                  setRailOpen(null);
                }}
              >
                <span className="tool-icon" aria-hidden="true">
                  <Layers size={18} />
                </span>
                <span className="rail-label">{work.label}</span>
              </button>
              {workOpen && (
                <div className="rail-flyout" role="radiogroup" aria-label="Work on">
                  {WORK_LAYERS.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      role="radio"
                      aria-checked={work.id === w.id}
                      onClick={() => {
                        const first = w.tools[0]!;
                        setTool({
                          ...withTool(tool, first),
                          ...(w.paint ? { layer: w.paint } : {}),
                        });
                        setKindFilter(w.things?.length === 1 ? w.things[0]! : 'all');
                        setWorkOpen(false);
                      }}
                    >
                      <span>{w.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {TOOL_GROUPS.map((g) => ({
              ...g,
              tools: g.tools.filter((t) => work.tools.includes(t)),
            }))
              .filter((g) => g.tools.length > 0)
              .map((g) => {
                const inGroup = g.tools.includes(tool.tool);
                const shown = inGroup ? tool.tool : (railLast[g.id] ?? g.tools[0]!);
                return (
                  <div className="rail-group" key={g.id}>
                    <button
                      type="button"
                      className="rail-button"
                      aria-pressed={inGroup}
                      aria-expanded={g.tools.length > 1 ? railOpen === g.id : undefined}
                      aria-label={`${g.label}: ${TOOLS.find((t) => t.id === shown)?.label}`}
                      onClick={() => {
                        // A tap picks the group's tool; the group's other tools open beside it.
                        if (!inGroup) setTool(withTool(tool, shown));
                        setRailOpen(g.tools.length > 1 && railOpen !== g.id ? g.id : null);
                      }}
                    >
                      <span className="tool-icon" aria-hidden="true">
                        {TOOL_LOOKS[shown].icon}
                      </span>
                      <span className="rail-label">{g.label}</span>
                    </button>
                    {railOpen === g.id && (
                      <div
                        className="rail-flyout"
                        role="radiogroup"
                        aria-label={`${g.label} tools`}
                      >
                        {g.tools.map((id) => (
                          <button
                            key={id}
                            type="button"
                            role="radio"
                            aria-checked={tool.tool === id}
                            title={TOOL_LOOKS[id].tip}
                            onClick={() => {
                              setTool(withTool(tool, id));
                              setRailLast({ ...railLast, [groupOf(id)]: id });
                              setRailOpen(null);
                            }}
                          >
                            <span className="tool-icon" aria-hidden="true">
                              {TOOL_LOOKS[id].icon}
                            </span>
                            <span>{TOOLS.find((t) => t.id === id)?.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
          </nav>
          <div className="map-layers" role="toolbar" aria-label="Show on the map">
            {/* One eye button: what to show or hide, so the switches never read as layers. */}
            <button
              type="button"
              className="zoom-button"
              aria-expanded={showOpen}
              aria-label="Show or hide"
              title="Show or hide roofs, objects, NPCs, collision, height and the grid"
              onClick={() => setShowOpen(!showOpen)}
            >
              <Eye size={18} aria-hidden="true" />
            </button>
            {showOpen && (
              <div className="map-show-list" role="group" aria-label="Show on the map">
                {QUICK_LAYERS.map(({ id, label, icon: Icon }) => (
                  <label key={id} className="inline">
                    <input
                      type="checkbox"
                      checked={visible.has(id)}
                      aria-label={`Show ${label}`}
                      onChange={() => {
                        const next = new Set(visible);
                        if (next.has(id)) next.delete(id);
                        else next.add(id);
                        setVisible(next);
                      }}
                    />
                    <Icon size={16} aria-hidden="true" /> {label}
                  </label>
                ))}
              </div>
            )}
          </div>
          <div className="map-zoom" role="toolbar" aria-label="View">
            <button
              type="button"
              className="zoom-button"
              aria-pressed={removing}
              aria-label="Remove instead of place"
              title="On: a tap removes the object, NPC, event or spawner under it, a roof drag takes roofs off, and Terrain erases."
              onClick={() => setRemoving(!removing)}
            >
              <Eraser size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="zoom-button"
              aria-pressed={hand}
              aria-label="Move the map with one finger"
              title="On: one finger moves the map. Two fingers always zoom and move it."
              onClick={() => setHand(!hand)}
            >
              <Hand size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="zoom-button"
              aria-label="Zoom in"
              onClick={() => zoomBy(1.25)}
            >
              <ZoomIn size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="zoom-button"
              aria-label="Zoom out"
              onClick={() => zoomBy(0.8)}
            >
              <ZoomOut size={20} aria-hidden="true" />
            </button>
            <button type="button" className="zoom-button" aria-label="Fit the map" onClick={fitMap}>
              <Maximize size={20} aria-hidden="true" />
            </button>
          </div>
        </>
      ) : (
        <div className="map-toolbar" role="radiogroup" aria-label="Tool">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={tool.tool === t.id}
              aria-label={t.label}
              title={`${TOOL_LOOKS[t.id].tip} (key ${t.key.toUpperCase()})`}
              onClick={() => setTool(withTool(tool, t.id))}
            >
              <span className="tool-icon" aria-hidden="true">
                {TOOL_LOOKS[t.id].icon}
              </span>
              <span className="tool-name">{t.label}</span>
              <kbd>{t.key.toUpperCase()}</kbd>
            </button>
          ))}
        </div>
      )}

      <aside className="map-tools" aria-label="Tools" data-folded={toolsSize.saved.folded}>
        {help === 'guide' && <MapHelp onClose={closeHelp} />}
        <label>
          Brush size
          <select
            value={tool.size}
            onChange={(e) => setTool({ ...tool, size: Number(e.target.value) })}
          >
            {[1, 2, 3, 5, 7].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label style={touch ? { display: 'none' } : undefined}>
          Paint layer
          <select
            value={tool.layer}
            onChange={(e) => setTool({ ...tool, layer: e.target.value as PaintLayer })}
          >
            {PAINT_LAYERS.filter((l) => tool.tool !== 'terrain' || GROUND_LAYERS.includes(l)).map(
              (l) => (
                <option key={l} value={l}>
                  {OVERLAYS.find((o) => o.id === l)?.label ?? l}
                </option>
              ),
            )}
          </select>
        </label>
        {tool.tool === 'height' && (
          <div className="tool-options">
            <select
              aria-label="Height mode"
              value={tool.heightMode}
              onChange={(e) =>
                setTool({ ...tool, heightMode: e.target.value as ToolState['heightMode'] })
              }
            >
              <option value="raise">Raise</option>
              <option value="lower">Lower</option>
              <option value="set">Set to</option>
            </select>
            <input
              aria-label="Height amount"
              type="number"
              min={0}
              max={255}
              value={tool.heightAmount}
              onChange={(e) => setTool({ ...tool, heightAmount: Number(e.target.value) })}
            />
          </div>
        )}
        {tool.tool === 'ramp' && (
          <label className="inline">
            <input
              type="checkbox"
              checked={tool.rampOn}
              onChange={(e) => setTool({ ...tool, rampOn: e.target.checked })}
            />
            Ramp on (off clears it)
          </label>
        )}
        {tool.tool === 'collision' && (
          <label className="inline">
            <input
              type="checkbox"
              checked={tool.solid}
              onChange={(e) => setTool({ ...tool, solid: e.target.checked })}
            />
            Solid (off clears it)
          </label>
        )}
        {(tool.tool === 'stamp' || tool.tool === 'select') && (
          <div className="tool-options stamp-options">
            <label>
              Stamp name
              <input
                aria-label="Stamp name"
                placeholder="A house with its yard"
                value={stampName}
                onChange={(e) => setStampName(e.target.value)}
              />
            </label>
            <button type="button" disabled={!selection} onClick={saveStamp}>
              Make a stamp from the selection
            </button>
            {tool.tool === 'stamp' &&
              (stamps.length === 0 ? (
                <p className="hint">
                  No stamps yet: select an area with Select, then save it here.
                </p>
              ) : (
                <>
                  <div className="pick-list" role="listbox" aria-label="Stamps">
                    {stamps.map((st, i) => (
                      <button
                        key={i}
                        type="button"
                        role="option"
                        aria-selected={i === stampOn}
                        onClick={() => setStampOn(i)}
                      >
                        {st.name} · {st.clip.width}×{st.clip.height}
                        {st.objects.length > 0 && `, ${st.objects.length} objects`}
                      </button>
                    ))}
                  </div>
                  <div className="item-row">
                    <button type="button" onClick={() => changeStamp('turn')}>
                      Turn
                    </button>
                    <button type="button" onClick={() => changeStamp('mirror')}>
                      Mirror
                    </button>
                    <button type="button" className="danger" onClick={deleteStamp}>
                      Delete stamp
                    </button>
                  </div>
                  <p className="hint">Tap the map: the stamp's top-left corner goes there.</p>
                </>
              ))}
          </div>
        )}
        {tool.tool === 'build' && (
          <BuildPanel
            value={tool.build ?? BUILD_DEFAULTS}
            onChange={(build) => setTool({ ...tool, build })}
          />
        )}
        {tool.tool === 'roof' && (
          <div className="tool-options roof-options">
            <label>
              Shape
              <select
                aria-label="Roof shape"
                value={roof.shape}
                onChange={(e) => setRoof({ shape: e.target.value as RoofOptions['shape'] })}
              >
                <option value="hip">Hip (four slopes)</option>
                <option value="gable">Gable (two slopes)</option>
              </select>
            </label>
            {roof.shape === 'gable' && (
              <label>
                Ridge
                <select
                  aria-label="Ridge"
                  value={roof.ridge}
                  onChange={(e) => setRoof({ ridge: e.target.value as RoofOptions['ridge'] })}
                >
                  <option value="x">East to west</option>
                  <option value="y">North to south</option>
                </select>
              </label>
            )}
            {(
              [
                ['walls', 'Wall height', 'Walls (pixels above the ground)'],
                ['pitch', 'Roof pitch', 'Pitch (pixels it rises per tile)'],
                ['height', 'Roof height', 'Roof height (pixels; lower leaves a flat top)'],
              ] as const
            ).map(([key, label, text]) => (
              <label key={key}>
                {text}
                <input
                  aria-label={label}
                  type="number"
                  min={0}
                  max={252}
                  value={roof[key]}
                  onChange={(e) => setRoof({ [key]: Math.max(0, Number(e.target.value) || 0) })}
                />
              </label>
            ))}
            {(
              [
                ['slopeTile', 'Roof tile', 'Roof tile'],
                ['eaveTile', 'Eave tile', 'Along the eaves'],
                ['topTile', 'Top tile', 'Flat top (cap or deck)'],
                ['wallTile', 'Wall tile', 'Walls (the tile on top; its wall face)'],
              ] as const
            ).map(([key, label, text]) => (
              <label key={key}>
                {text}
                <select
                  aria-label={label}
                  value={roof[key]}
                  onChange={(e) => setRoof({ [key]: Number(e.target.value) })}
                >
                  {key === 'wallTile' && <option value={0}>None: a roof over open ground</option>}
                  {tileChoices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <p className="hint">
              Drag the footprint. Doors and windows: the Wall tool puts the chosen tile at the foot
              of a wall. Shift-drag takes roofs off.
            </p>
          </div>
        )}

        <h3>Tilesets on this map</h3>
        <ul className="map-list" aria-label="Tilesets on this map">
          {art.keys.map((key, index) => (
            <li key={key} data-tileset-key={key}>
              <span>{key || 'Starter'}</span>
              <button
                type="button"
                className="small"
                aria-label={`Remove tileset ${key || 'Starter'}`}
                disabled={readOnly}
                onClick={() => removeTileset(index)}
              >
                Remove
              </button>
            </li>
          ))}
          {pending && !art.keys.includes(pending) && (
            <li className="muted">{pending} joins the map when you paint with it.</li>
          )}
        </ul>

        <h3>Tiles</h3>
        <div className="tileset-tabs" role="tablist" aria-label="Tilesets">
          {[{ k: '', n: 'Starter' }, ...tilesetKeys.map((k) => ({ k, n: k }))]
            .filter((t) => matches(t.n, paletteSearch) || t.k === palKey)
            .map((t) => (
              <button
                key={t.k}
                type="button"
                role="tab"
                aria-selected={palKey === t.k}
                title={art.keys.includes(t.k) ? 'On this map' : 'Not on this map yet'}
                onClick={() => palKey !== t.k && void choosePalette(t.k)}
              >
                {t.n}
              </button>
            ))}
        </div>
        <input
          type="search"
          aria-label="Search tiles"
          placeholder="Search tiles or tilesets"
          value={paletteSearch}
          onChange={(e) => setPaletteSearch(e.target.value)}
        />
        <div className="picked-tile">
          <PaletteTile
            id={chosenId}
            tileset={chosenSet}
            tiles={chosenLib ? chosenLib.tiles : tiles}
            size={64}
            selected={false}
            name={chosenName}
            autotile={false}
            onPick={() => {}}
            plain
          />
          <span>
            <strong data-testid="picked-tile-name">{chosenName}</strong>
            <br />
            <span className="muted">Chosen tile {tileCellOf(tool.tile)}</span>
          </span>
        </div>
        {tool.tool === 'terrain' && (
          <div className="palette terrain-palette" role="listbox" aria-label="Terrains">
            {(pal.tileset.terrains ?? []).map((t) => (
              <PaletteTile
                key={`${palKey}:${t.name}`}
                id={t.fill[0]!}
                tileset={pal.tileset}
                tiles={pal.tiles}
                selected={chosenHere && tileCellOf(tool.tile) === t.fill[0]}
                name={t.name}
                autotile={false}
                onPick={() => pickTile(t.fill[0]!)}
              />
            ))}
            {(pal.tileset.terrains ?? []).length === 0 && (
              <p className="muted">
                This tileset has no terrains. Add them in the tileset editor, in Assets.
              </p>
            )}
          </div>
        )}
        <div className="palette" role="listbox" aria-label="Tiles">
          {paletteTiles(pal.tileset)
            .filter(
              (id) =>
                paletteSearch.trim() === '' ||
                matches(pal.tileset.names?.[id] ?? `tile ${id}`, paletteSearch) ||
                matches(palKey, paletteSearch),
            )
            .map((id) => (
              <PaletteTile
                key={`${palKey}:${id}`}
                id={id}
                tileset={pal.tileset}
                tiles={pal.tiles}
                selected={chosenHere && tileCellOf(tool.tile) === id}
                name={pal.tileset.names?.[id] ?? `tile ${id}`}
                autotile={Boolean(pal.tileset.autotile?.some((r) => r.tile === id))}
                onPick={() => pickTile(id)}
              />
            ))}
        </div>

        <h3>Show</h3>
        <div className="layer-toggles">
          {OVERLAYS.map((o) => (
            <label key={o.id} className="inline">
              <input
                type="checkbox"
                checked={visible.has(o.id)}
                onChange={(e) => {
                  const next = new Set(visible);
                  if (e.target.checked) next.add(o.id);
                  else next.delete(o.id);
                  setVisible(next);
                }}
              />
              {o.label}
            </label>
          ))}
        </div>

        <h3>Regions</h3>
        <ul className="map-list">
          <li>
            <label className="inline">
              <input
                type="radio"
                name="region"
                checked={tool.region === 0}
                onChange={() => setTool({ ...tool, tool: 'region', region: 0 })}
              />
              None (erase)
            </label>
          </li>
          {regions.map((r) => (
            <li key={r.key}>
              <label className="inline">
                <input
                  type="radio"
                  name="region"
                  checked={tool.region === r.row.id}
                  onChange={() => setTool({ ...tool, tool: 'region', region: r.row.id })}
                />
                {r.row.name || `Region ${r.row.id}`} <span className="muted">#{r.row.id}</span>
              </label>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="small"
          disabled={readOnly}
          onClick={() => void addRegion()}
        >
          New region
        </button>
        <p className="hint">Name and kind are edited in Content → core-world.region.</p>

        <section
          className="tool-section"
          aria-label="Objects"
          data-active={tool.tool === 'object' || tool.tool === 'scatter'}
        >
          <h3>Objects</h3>
          {tool.tool === 'scatter' && (
            <div className="scatter-options">
              <p className="hint">
                Tick the objects to scatter, then drag an area on the map.
                {scatterPicks.length > 0 && ` ${scatterPicks.length} ticked.`}
              </p>
              <div className="pick-chips" role="radiogroup" aria-label="How close">
                {(['sparse', 'medium', 'dense'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    role="radio"
                    aria-checked={density === d}
                    onClick={() => setDensity(d)}
                  >
                    {d}
                  </button>
                ))}
              </div>
              {lastScatter.length > 0 && (
                <button type="button" className="small" onClick={() => void undoScatter()}>
                  Take the last scatter away ({lastScatter.length})
                </button>
              )}
            </div>
          )}
          <ObjectPicker
            sets={sets}
            choice={objectChoice}
            onPick={(c) => {
              setObjectChoice(c);
              setTool({ ...tool, tool: 'object' });
            }}
            ticked={tool.tool === 'scatter' ? scatterPicks : undefined}
            onTick={
              tool.tool === 'scatter'
                ? (id) =>
                    setScatterPicks((l) =>
                      l.includes(id) ? l.filter((x) => x !== id) : [...l, id],
                    )
                : undefined
            }
          />
          <p className="hint">
            {touch
              ? 'Object tool: tap to place.'
              : 'Object tool: click to place; Shift-click removes the nearest.'}
          </p>
        </section>

        <h3>Events</h3>
        <p className="hint">
          Event tool: click to place, drag to move, double click to edit, Shift-click or Delete
          removes.
        </p>

        <section className="tool-section" aria-label="NPCs" data-active={tool.tool === 'npc'}>
          <h3>NPCs</h3>
          <NpcPicker
            npcs={npcs.map((n) => ({ id: n.row.id, name: npcName(n) }))}
            choice={npcChoice}
            onPick={(id) => {
              setNpcChoice(id);
              setTool({ ...tool, tool: 'npc' });
            }}
          />
          <div className="new-npc">
            <input
              aria-label="New NPC name"
              placeholder="New NPC name"
              value={newNpc.name}
              onChange={(e) => setNewNpc({ ...newNpc, name: e.target.value })}
            />
            <input
              aria-label="New NPC sprite"
              placeholder="sprite (sheet:name, or empty)"
              value={newNpc.sprite}
              onChange={(e) => setNewNpc({ ...newNpc, sprite: e.target.value })}
            />
            <button
              type="button"
              className="small"
              disabled={readOnly || newNpc.name.trim() === ''}
              onClick={() => void createNpc()}
            >
              Make NPC
            </button>
          </div>
          <p className="hint">
            NPC tool: click to place the chosen NPC, drag to move, double click for its form.
          </p>
        </section>
        {tool.tool === 'path' && (
          <section className="path-panel" aria-label="Path">
            <h4>Path</h4>
            {!pathRow ? (
              <p className="hint">Click an NPC on the map to edit its path.</p>
            ) : (
              <>
                <label>
                  At the last point
                  <select
                    aria-label="Path mode"
                    value={pathRow.row.path_mode}
                    disabled={readOnly}
                    onChange={(e) => {
                      const mode = e.target.value as PlacementRow['path_mode'];
                      patchPlacement(pathRow.row.id, (r) => ({ ...r, path_mode: mode }));
                      void savePlacement(pathRow.row.id);
                    }}
                  >
                    {PATH_MODE_CHOICES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {strings.textOf(c.key) || c.english}
                      </option>
                    ))}
                  </select>
                </label>
                {pathRow.row.movement !== 'path' && (
                  <p className="hint">
                    This NPC does not walk its path. Set its movement to “Walk a path” in its form.
                  </p>
                )}
                {pathRow.row.path.length === 0 && (
                  <p className="hint">Click the map to add the first point.</p>
                )}
                <ol className="path-points" aria-label="Path points">
                  {pathRow.row.path.map((pt, i) => (
                    <li key={i} className={pathIndex === i ? 'selected' : ''}>
                      <button
                        type="button"
                        className="small"
                        onClick={() => setPathPick({ id: pathRow.row.id, index: i })}
                      >
                        Point {i + 1} ({Math.round(pt.x)}, {Math.round(pt.y)})
                      </button>{' '}
                      <label>
                        Wait (s)
                        <input
                          type="number"
                          aria-label={`Wait at point ${i + 1} (seconds)`}
                          min={0}
                          step={0.5}
                          disabled={readOnly}
                          value={pt.wait_ms / 1000}
                          onChange={(e) =>
                            patchPlacement(pathRow.row.id, (r) => ({
                              ...r,
                              path: r.path.map((q, j) =>
                                j === i
                                  ? {
                                      ...q,
                                      wait_ms: Math.round(
                                        Math.max(0, Number(e.target.value) || 0) * 1000,
                                      ),
                                    }
                                  : q,
                              ),
                            }))
                          }
                          onBlur={() => void savePlacement(pathRow.row.id)}
                        />
                      </label>{' '}
                      <button
                        type="button"
                        className="small"
                        disabled={readOnly}
                        onClick={() => removePathPoint(pathRow.row.id, i)}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            )}
            <p className="hint">
              Path tool: click an NPC, then click the map to add points. Drag a point to move it;
              Delete removes the picked point.
            </p>
          </section>
        )}

        <h3>Monsters</h3>
        <label>
          Monster to spawn
          <select
            aria-label="Monster to spawn"
            value={mobChoice ?? ''}
            onChange={(e) => {
              setMobChoice(Number(e.target.value));
              setTool({ ...tool, tool: 'spawner' });
            }}
          >
            {mobs.length === 0 && <option value="">none yet: make one in the Monsters tab</option>}
            {mobs.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id} · {mobName(m)}
              </option>
            ))}
          </select>
        </label>
        <ul className="map-list spawners" aria-label="Spawners">
          {spawners.map((p) => (
            <SpawnerItem
              key={p.key}
              spawner={p}
              name={mobName(mobs.find((m) => m.id === p.row.mob))}
              readOnly={readOnly}
              onSave={(change) => void saveSpawner(p, change)}
              onRemove={() => void removeSpawner(p)}
            />
          ))}
        </ul>
        <p className="hint">
          Spawner tool: drag an area for the chosen monster to appear in (a click makes a small
          one); Shift-click removes. Set how many at a time and how fast they come back here.
        </p>

        <h3>Portals</h3>
        <ul className="map-list portals">
          {portals.map((p) => (
            <PortalItem
              key={p.key}
              portal={p}
              readOnly={readOnly}
              onSave={(change) => void savePortal(p, change)}
              onRemove={() => void removePortal(p)}
            />
          ))}
        </ul>
        <p className="hint">
          Portal tool: click the map to place one, then give it a target map and the point it leads
          to (pixels). Its requirement: Content → core-world.portal.
        </p>
      </aside>
      <SplitHandle
        label="tools palette"
        side="start"
        range={MAP_TOOLS_SIZE}
        box={mapBox}
        state={toolsSize}
        className="map-handle map-handle-start"
      />

      <div className="map-centre" ref={centre}>
        <div className="map-area" ref={area} data-tab={mapTab}>
          <div className="map-tabs" role="tablist" aria-label="Map view">
            <button
              type="button"
              role="tab"
              aria-selected={mapTab === 'tiles'}
              title="The map's tiles, from above"
              onClick={() => setMapTab('tiles')}
            >
              Tiles
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mapTab === 'lane'}
              title="The map's ground and climbs, from the side: what a body stands on"
              onClick={() => setMapTab('lane')}
            >
              Lane
            </button>
          </div>
          <MapCanvas
            hand={touch && hand}
            doc={doc}
            tileset={tileset}
            tiles={tiles}
            view={view}
            onView={setView}
            visible={visible}
            selection={selection}
            portals={portals.map((p) => p.row)}
            spawners={spawners.map((p) => p.row)}
            start={start ?? { x: map.spawn_x, y: map.spawn_y }}
            objects={drawn}
            markers={markers}
            onDoubleClick={(at) => void openMarker(at)}
            holdable={(at) => touch && !readOnly && thingAt(at) !== null}
            onLongPress={(at, screen) => {
              const thing = thingAt(at);
              if (thing) setHeld({ ...thing, ...screen });
            }}
            brush={
              ['brush', 'eraser', 'autotile', 'height', 'ramp', 'region', 'wall'].includes(
                tool.tool,
              )
                ? tool.size
                : 1
            }
            onPointer={(phase, at, ev) =>
              // Touch has no Shift key: the Remove button stands in for it.
              pointer(phase, at, { shift: ev.shift || (touch && removing) })
            }
            onHover={(at) => {
              hoverNow.current = at;
              setHover(at);
            }}
          />
          {mapTab === 'lane' && (
            <LaneEditor
              doc={doc}
              readOnly={readOnly}
              sheet={laneSheet}
              sky={map.background as MapSkyLayer[] | undefined}
              onFocus={setLaneFocus}
            />
          )}
          {held && (
            <div
              className="held-menu"
              role="menu"
              aria-label={`${held.kind === 'object' ? 'Object' : held.kind === 'npc' ? 'NPC' : 'Event'} menu`}
              style={{
                // Beside the finger, kept on the screen.
                left: `min(${held.x + 8}px, calc(100vw - 180px))`,
                top: `min(${held.y + 8}px, calc(100vh - 270px))`,
              }}
            >
              {held.kind !== 'object' && (
                <button type="button" role="menuitem" onClick={() => heldAction('edit')}>
                  Edit
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => heldAction('move')}>
                Move
              </button>
              {held.kind !== 'event' && (
                <button type="button" role="menuitem" onClick={() => heldAction('copy')}>
                  Copy
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="danger"
                onClick={() => heldAction('delete')}
              >
                Delete
              </button>
              <button type="button" role="menuitem" onClick={() => setHeld(null)}>
                Cancel
              </button>
            </div>
          )}
          {carrying && (
            <div className="carry-note" role="status">
              Tap where the{' '}
              {carrying.kind === 'object' ? 'object' : carrying.kind === 'npc' ? 'NPC' : 'event'}{' '}
              {carrying.copy ? 'copy goes' : 'goes'}.
              <button type="button" className="small" onClick={() => setCarrying(null)}>
                Cancel
              </button>
            </div>
          )}
          <div className="map-status" aria-live="polite">
            {hover && doc.grid.inBounds(hover.tx, hover.ty)
              ? `tile ${hover.tx},${hover.ty} · height ${doc.grid.heightAt(hover.tx, hover.ty)}${doc.grid.isRamp(hover.tx, hover.ty) ? ' (ramp)' : ''} · tile ${doc.get(tool.layer, hover.tx, hover.ty)} · region ${doc.grid.regionAt(hover.tx, hover.ty)}${roofText(doc.grid.roofAt(hover.tx, hover.ty))}`
              : touch
                ? 'One finger uses the tool; two fingers zoom and move the map.'
                : 'Left button paints; right button drags; the wheel zooms.'}
          </div>
          {message && (
            <p
              className={`map-message ${message.kind}`}
              role={message.kind === 'error' ? 'alert' : 'status'}
            >
              {message.text}
            </p>
          )}
        </div>
        {view3d === 'beside' && (
          <>
            <SplitHandle
              label="3D view"
              side="end"
              range={MAP_3D_SIZE}
              box={centre}
              state={view3dSize}
              className="map-3d-handle"
            />
            <div
              className="map-3d"
              data-folded={view3dSize.saved.folded}
              style={{ flex: `0 0 ${trackWidth(view3dSize.width, 240)}` }}
            >
              {preview3d}
            </div>
          </>
        )}
      </div>

      <SplitHandle
        label="side panel"
        side="end"
        range={MAP_SIDE_SIZE}
        box={mapBox}
        state={sideSize}
        className="map-handle map-handle-end"
      />
      <aside className="map-side" data-folded={sideSize.saved.folded}>
        {view3d === 'panel' && preview3d}
        <div className="side-section">
          <h3>
            <button
              type="button"
              className="section-head"
              aria-expanded={minimapOpen}
              onClick={() => {
                setMinimapOpen(!minimapOpen);
                writePref('minimapOpen', minimapOpen ? '0' : '1');
              }}
            >
              {minimapOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Minimap
            </button>
          </h3>
          {minimapOpen && (
            <Minimap
              doc={doc}
              tileset={tileset}
              tiles={tiles}
              view={view}
              viewSize={areaSize}
              onCenter={(x, y) =>
                setView({
                  ...view,
                  x: x - areaSize.width / 2 / view.zoom,
                  y: y - areaSize.height / 2 / view.zoom,
                })
              }
            />
          )}
        </div>
        {!(touch && work.paint) && (
          <section className="things" aria-label="Placed things">
            <h3>
              <button
                type="button"
                className="section-head"
                aria-expanded={thingsOpen}
                onClick={() => {
                  setThingsOpen(!thingsOpen);
                  writePref('thingsOpen', thingsOpen ? '0' : '1');
                }}
              >
                {thingsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} On this map
              </button>
            </h3>
            {thingsOpen && (
              <>
                <label className="inline">
                  Show
                  <select
                    aria-label="Filter by kind"
                    value={kindFilter}
                    onChange={(e) => setKindFilter(e.target.value as 'all' | ThingKind)}
                  >
                    <option value="all">Everything</option>
                    {THING_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k === 'NPC' ? 'NPCs' : `${k}s`}
                      </option>
                    ))}
                  </select>
                </label>
                <ul className="map-list thing-list">
                  {things.length === 0 && <li className="hint">Nothing placed yet.</li>}
                  {things.map((t) => {
                    const at = tilePos(t.px, t.py);
                    return (
                      <li
                        key={t.key}
                        data-thing={t.kind}
                        {...t.attr}
                        className={thingSel === t.key ? 'selected' : ''}
                      >
                        <button
                          type="button"
                          className="thing-main"
                          title={`${t.kind} ${t.name}`}
                          onClick={() => {
                            setThingSel(t.key);
                            t.onSelect();
                            centreOn(t.px, t.py);
                          }}
                        >
                          <span className="thing-icon" aria-hidden="true">
                            {t.icon ?? THING_ICONS[t.kind]}
                          </span>
                          <span className="thing-kind">{t.kind}</span>
                          <span className="thing-name">{t.name}</span>
                          <span className="thing-pos">
                            x {at.x}, y {at.y}
                          </span>
                        </button>
                        {t.onEdit && (
                          <button type="button" className="small" onClick={t.onEdit}>
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          className="small"
                          disabled={readOnly}
                          onClick={t.onRemove}
                        >
                          Remove
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        )}
      </aside>
      <footer className="map-statusbar" aria-label="Status">
        <span>
          Tool: <strong data-status="tool">{TOOLS.find((t) => t.id === tool.tool)?.label}</strong>
        </span>
        <span>
          Layer:{' '}
          <strong data-status="layer">
            {OVERLAYS.find((o) => o.id === tool.layer)?.label ?? tool.layer}
          </strong>
        </span>
        <span data-status="coords">
          {hoverTile ? `x ${hoverTile.tx}, y ${hoverTile.ty}` : 'x -, y -'}
        </span>
        <span data-status="map">
          {(map.name && (strings.textOf(map.name) || map.name)) || `Map ${map.id}`} · {map.width}×
          {map.height} tiles
        </span>
        <span className="spacer" />
        <span className={unsaved ? 'notice' : 'muted'} data-status="saved">
          {unsaved ? 'Unsaved changes' : 'All changes saved as a draft: players do not see it yet'}
        </span>
      </footer>
      {help === 'keys' && <ShortcutList onClose={closeHelp} />}
      {openEvent !== null && (
        <EventEditor
          key={openEvent}
          eventId={openEvent}
          mapId={mapId}
          readOnly={readOnly}
          access={access}
          speaker={npcName(
            npcs.find(
              (n) => n.row.id === placements.find((p) => p.row.event === openEvent)?.row.npc,
            ),
          )}
          onClose={() => setOpenEvent(null)}
          onChanged={() => void loadMarkers()}
          beforeTest={async () => {
            if (doc.edits > 0 && !readOnly) await save();
            if (doc.edits > 0 && !readOnly) throw new Error('The map did not save.');
          }}
          onTestPlay={setTestPlay}
        />
      )}
      {openNpc !== null &&
        (() => {
          const placement = placements.find((p) => p.row.id === openNpc);
          return placement ? (
            <NpcForm
              key={`${openNpc}:${placement.revision}`}
              placement={placement}
              npcs={npcs}
              events={events}
              readOnly={readOnly}
              onSaved={(saved) =>
                setPlacements((all) => all.map((p) => (p.row.id === saved.row.id ? saved : p)))
              }
              onEventMade={(e) => {
                setEvents((all) => [...all, e]);
                setEventLooks((m) => new Map(m).set(e.row.id, ''));
              }}
              onOpenEvent={(id) => {
                setOpenNpc(null);
                setOpenEvent(id);
              }}
              onClose={() => setOpenNpc(null)}
            />
          ) : null;
        })()}
    </div>
  );
}

function PaletteTile({
  id,
  tileset,
  tiles,
  selected,
  name,
  autotile,
  onPick,
  size = 40,
  plain = false,
}: {
  id: number;
  tileset: Tileset;
  tiles: HTMLCanvasElement;
  selected: boolean;
  name: string;
  autotile: boolean;
  onPick(): void;
  size?: number;
  plain?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!;
    const c = tileset.cellPx;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    const at = tileCell(tileset, id);
    if (at) ctx.drawImage(tiles, at.col * c, at.row * c, c, c, 0, 0, size, size);
  }, [id, tileset, tiles, size]);
  if (plain) {
    return (
      <canvas
        ref={ref}
        width={size}
        height={size}
        className="picked-tile-art"
        role="img"
        aria-label={name}
      />
    );
  }
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      aria-label={name}
      title={`${name} (${id})${autotile ? ' · has an autotile rule' : ''}`}
      className="palette-tile"
      onClick={onPick}
    >
      <canvas ref={ref} width={size} height={size} />
    </button>
  );
}

/** The ground a building's walls stand on: the lowest ground just around its footprint. */
function groundAround(
  doc: MapDocument,
  r: { x0: number; y0: number; x1: number; y1: number },
): number {
  const x0 = Math.min(r.x0, r.x1) - 1;
  const x1 = Math.max(r.x0, r.x1) + 1;
  const y0 = Math.min(r.y0, r.y1) - 1;
  const y1 = Math.max(r.y0, r.y1) + 1;
  let low = Infinity;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const ring = x === x0 || x === x1 || y === y0 || y === y1;
      if (ring && doc.grid.inBounds(x, y)) low = Math.min(low, doc.grid.heightAt(x, y));
    }
  }
  return low === Infinity ? doc.grid.heightAt(r.x0, r.y0) : low;
}

/** The roof over a tile for the status line. */
function roofText(packed: number): string {
  const r = unpackRoof(packed);
  if (!r) return '';
  const gable = ['hip', 'ridge east-west', 'ridge north-south'][r.gable];
  return ` · roof at ${r.eave}, rises ${r.rise} (${gable})`;
}

/** Whether a name contains what was typed in a search box, ignoring case. */
function matches(name: string, search: string): boolean {
  const q = search.trim().toLowerCase();
  return q === '' || name.toLowerCase().includes(q);
}

type ThingKind = 'Object' | 'NPC' | 'Event' | 'Portal';
const THING_KINDS: ThingKind[] = ['Object', 'NPC', 'Event', 'Portal'];
const THING_ICONS: Record<ThingKind, string> = { Object: '♣', NPC: '☺', Event: '❗', Portal: '⎆' };

/** The tiles a Build drag covers, for its outline while dragging: a rectangle or a straight line. */
function buildArea(
  mode: BuildOptions['mode'],
  a: Pointer,
  b: Pointer,
  width: number,
): { x0: number; y0: number; x1: number; y1: number } {
  if (mode === 'cliff') return { x0: a.tx, y0: a.ty, x1: b.tx, y1: b.ty };
  const [ex, ey] = straight(a.tx, a.ty, b.tx, b.ty);
  const off = Math.floor((width - 1) / 2);
  return ey === a.ty
    ? { x0: a.tx, y0: a.ty - off, x1: ex, y1: a.ty - off + width - 1 }
    : { x0: a.tx - off, y0: a.ty, x1: a.tx - off + width - 1, y1: ey };
}

const BUILD_MODES: { id: BuildOptions['mode']; label: string; how: string }[] = [
  {
    id: 'cliff',
    label: 'Cliff',
    how: 'Drag a rectangle: it rises (or sinks) with cliffs round it.',
  },
  {
    id: 'slope',
    label: 'Slope',
    how: 'Drag from the low ground up onto a cliff: a walkable slope.',
  },
  {
    id: 'wall',
    label: 'Wall',
    how: 'Drag a line: a straight wall that blocks the way; corners join.',
  },
  {
    id: 'arch',
    label: 'Arch',
    how: 'Tap a wall or a cliff: an opening to walk through, with a roof over it if Roofed is on.',
  },
];

/** The Build tool's choices: what a drag makes, how high, and whether an arch has a roof. */
function BuildPanel(props: { value: BuildOptions; onChange(v: BuildOptions): void }) {
  const v = props.value;
  const mode = BUILD_MODES.find((m) => m.id === v.mode)!;
  return (
    <div className="tool-options build-options">
      <div className="build-modes" role="radiogroup" aria-label="Build">
        {BUILD_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={v.mode === m.id}
            onClick={() => props.onChange({ ...v, mode: m.id })}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="hint">{mode.how}</p>
      {(v.mode === 'cliff' || v.mode === 'wall') && (
        <label>
          {v.mode === 'cliff' ? 'Levels up (below 0: down)' : 'Wall height (levels)'}
          <input
            type="number"
            aria-label={v.mode === 'cliff' ? 'Cliff levels' : 'Wall height'}
            min={v.mode === 'cliff' ? -7 : 1}
            max={7}
            value={v.levels}
            onChange={(e) => props.onChange({ ...v, levels: Number(e.target.value) || 1 })}
          />
        </label>
      )}
      {v.mode === 'arch' && (
        <label className="inline">
          <input
            type="checkbox"
            checked={v.roofed}
            onChange={(e) => props.onChange({ ...v, roofed: e.target.checked })}
          />
          Roofed (uses the Roof tool's tiles)
        </label>
      )}
      <p className="hint">The brush size sets how wide a slope or a wall is.</p>
    </div>
  );
}

/** A thing placed on a map, for the long-press menu. */
type Thing = { kind: 'object' | 'event' | 'npc'; id: number };

/** A saved area to stamp (owner, 19 November): its tiles and the objects on it. */
interface Stamp {
  name: string;
  clip: Clipboard;
  /** Objects, in map pixels from the area's top-left corner. */
  objects: { set: string; object: string; x: number; y: number }[];
}

function readStamps(): Stamp[] {
  try {
    const v = JSON.parse(readPref('mapStamps') ?? '[]') as unknown;
    return Array.isArray(v) ? (v as Stamp[]) : [];
  } catch {
    return [];
  }
}

function writeStamps(list: Stamp[]): void {
  writePref('mapStamps', JSON.stringify(list));
}

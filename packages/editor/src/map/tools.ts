import type { Tileset } from '@mmorpg/render-core';
import { tileRef, type RoofPlan, type TileLayerName } from '@mmorpg/shared';
import type { Building, MapDocument } from './document.js';

/** Layers the tile tools paint: the four tile layers and the wall layer (doors, windows). */
export type PaintLayer = TileLayerName | 'wall';

export type ToolId =
  | 'stamp'
  | 'build'
  | 'scatter'
  | 'brush'
  | 'rect'
  | 'fill'
  | 'autotile'
  | 'terrain'
  | 'eraser'
  | 'picker'
  | 'height'
  | 'ramp'
  | 'collision'
  | 'region'
  | 'regionMove'
  | 'select'
  | 'portal'
  | 'object'
  | 'event'
  | 'npc'
  | 'path'
  | 'spawner'
  | 'roof'
  | 'wall'
  | 'start';

export const TOOLS: { id: ToolId; label: string; key: string; hint: string }[] = [
  {
    id: 'stamp',
    label: 'Stamp',
    key: 'l',
    hint: 'Save a selection as a stamp, then tap to place it, turned or mirrored',
  },
  {
    id: 'scatter',
    label: 'Scatter',
    key: 'y',
    hint: 'Drag an area to fill it with the objects ticked in the picker, spread at random',
  },
  {
    id: 'build',
    label: 'Build',
    key: 'q',
    hint: 'Drag a cliff, a slope or a wall; tap a wall for an arch',
  },
  { id: 'brush', label: 'Brush', key: 'b', hint: 'Paint the chosen tile' },
  { id: 'rect', label: 'Rectangle', key: 'r', hint: 'Drag a rectangle of the chosen tile' },
  { id: 'fill', label: 'Fill', key: 'f', hint: 'Fill the connected area of one tile' },
  { id: 'autotile', label: 'Autotile', key: 'a', hint: 'Paint with the tile’s border rule' },
  {
    id: 'terrain',
    label: 'Terrain',
    key: 'x',
    hint: 'Paint a terrain on a ground layer with blended edges; Shift-click erases it',
  },
  { id: 'eraser', label: 'Eraser', key: 'e', hint: 'Clear tiles on the active layer' },
  { id: 'picker', label: 'Picker', key: 'i', hint: 'Pick the tile under the pointer' },
  { id: 'height', label: 'Height', key: 'h', hint: 'Raise, lower or set the ground height' },
  { id: 'ramp', label: 'Ramp', key: 'p', hint: 'Mark slopes between heights' },
  { id: 'collision', label: 'Collision', key: 'c', hint: 'Paint 16-pixel cells solid or open' },
  { id: 'region', label: 'Region', key: 'g', hint: 'Paint the chosen region' },
  {
    id: 'regionMove',
    label: 'Move region',
    key: 'G',
    hint: 'Press on a region and drag: the whole region moves',
  },
  { id: 'select', label: 'Select', key: 's', hint: 'Drag a rectangle to copy' },
  { id: 'portal', label: 'Portal', key: 'o', hint: 'Place a portal' },
  {
    id: 'object',
    label: 'Object',
    key: 'j',
    hint: 'Place the chosen object; Shift-click removes one',
  },
  {
    id: 'event',
    label: 'Event',
    key: 'v',
    hint: 'Click to place an event, drag one to move it, double click to edit; Shift-click removes',
  },
  {
    id: 'npc',
    label: 'NPC',
    key: 'n',
    hint: 'Click to place the chosen NPC, drag one to move it, double click for its form; Shift-click removes',
  },
  {
    id: 'path',
    label: 'Path',
    key: 'k',
    hint: 'Click an NPC, then click to add path points; drag a point to move it, Delete removes it',
  },
  {
    id: 'spawner',
    label: 'Spawner',
    key: 'm',
    hint: 'Drag an area (or click) for the chosen monster to appear in; Shift-click removes one',
  },
  {
    id: 'roof',
    label: 'Roof',
    key: 'u',
    hint: 'Drag a building’s footprint: walls and a roof; Shift-drag takes roofs off',
  },
  {
    id: 'wall',
    label: 'Wall',
    key: 'w',
    hint: 'Paint the chosen tile at the foot of a building’s walls: a door, a window',
  },
  { id: 'start', label: 'Start', key: 't', hint: 'Click where Play from here puts you' },
];

/** The roof tool's choices (B2.18); the footprint comes from the drag. */
export type RoofOptions = Omit<Building, 'x0' | 'y0' | 'x1' | 'y1' | 'eave'> & {
  /** How tall the walls are above the ground, in pixels: the eave sits on them. */
  walls: number;
};

/** The building the roof tool makes over a footprint, its eave on walls standing on `ground`. */
export function buildingFor(
  r: RoofOptions,
  rect: Pick<RoofPlan, 'x0' | 'y0' | 'x1' | 'y1'>,
  ground: number,
): Building {
  const { walls, ...rest } = r;
  return { ...rest, ...rect, eave: Math.min(255, ground + walls) };
}

export interface ToolState {
  tool: ToolId;
  layer: PaintLayer;
  tile: number;
  size: number;
  heightMode: 'raise' | 'lower' | 'set';
  heightAmount: number;
  rampOn: boolean;
  solid: boolean;
  region: number;
  roof: RoofOptions;
  /** The Build tool (owner, 19 November): what a drag makes, and how many levels high. */
  build?: BuildOptions;
}

/** The Build tool's choices: a cliff, a slope, a wall or an arch, and its height in levels. */
export interface BuildOptions {
  mode: 'cliff' | 'slope' | 'wall' | 'arch';
  /** Levels up (down, below 0) for a cliff, or a wall's height; a level is a tile high. */
  levels: number;
  /** An arch gets a roof (the Roof tool's tiles, with no walls); off: a plain doorway. */
  roofed: boolean;
}

export const BUILD_DEFAULTS: BuildOptions = { mode: 'cliff', levels: 1, roofed: true };

/** Height units in one level: a tile high. */
export const LEVEL_UNITS = 32;

export interface Pointer {
  /** Map pixel under the pointer. */
  px: number;
  py: number;
  /** Tile under the pointer. */
  tx: number;
  ty: number;
  /** Collision cell under the pointer. */
  cx: number;
  cy: number;
}

/** Tools that paint while dragging; the others act on press or on release. */
const DRAGS: ToolId[] = [
  'regionMove',
  'brush',
  'autotile',
  'terrain',
  'eraser',
  'height',
  'ramp',
  'collision',
  'region',
  'wall',
];

/** The region a Move region drag holds, and the tile it is at. */
let grab: { id: number; x: number; y: number } | null = null;

/** Applies a painting tool at a pointer; returns false for tools the editor handles itself. */
export function paintAt(
  doc: MapDocument,
  s: ToolState,
  p: Pointer,
  phase: 'down' | 'move',
  tileset: Tileset,
  /** The terrain tool takes terrain away instead (Shift held at the press). */
  erase = false,
): boolean {
  if (phase === 'move' && !DRAGS.includes(s.tool)) return true;
  switch (s.tool) {
    case 'brush':
      doc.paint(s.layer, p.tx, p.ty, s.tile, s.size);
      return true;
    case 'eraser':
      doc.paint(s.layer, p.tx, p.ty, 0, s.size);
      return true;
    case 'autotile': {
      const rule = tileset.autotile?.find((r) => r.tile === s.tile);
      if (rule && s.layer !== 'wall') doc.autotile(s.layer, p.tx, p.ty, rule, s.size);
      else doc.paint(s.layer, p.tx, p.ty, s.tile, s.size);
      return true;
    }
    case 'terrain': {
      // The chosen tile is the terrain's first fill tile, so it names its tileset too.
      const terrains = tileset.terrains ?? [];
      const index = terrains.findIndex((t) => t.fill.includes(s.tile));
      if (index >= 0 && s.layer !== 'wall' && s.layer !== 'overhead')
        doc.terrain(s.layer, terrains, index, p.tx, p.ty, s.size, erase);
      return true;
    }
    case 'fill':
      doc.fill(s.layer, p.tx, p.ty, s.tile);
      return true;
    case 'height':
      // Raising and lowering apply once per tile per stroke; dragging spreads it.
      doc.height(s.heightMode, p.tx, p.ty, s.heightAmount, s.size);
      return true;
    case 'ramp':
      doc.ramp(p.tx, p.ty, s.rampOn, s.size);
      return true;
    case 'collision':
      doc.collision(p.cx, p.cy, s.solid, s.size);
      return true;
    case 'region':
      doc.paint('region', p.tx, p.ty, s.region, s.size);
      return true;
    case 'regionMove': {
      // The press picks the region under it; each tile the drag crosses moves it one step on.
      if (phase === 'down') {
        const id = doc.get('region', p.tx, p.ty);
        grab = id === 0 ? null : { id, x: p.tx, y: p.ty };
        return true;
      }
      if (grab && (p.tx !== grab.x || p.ty !== grab.y)) {
        doc.moveRegion(grab.id, p.tx - grab.x, p.ty - grab.y);
        grab = { ...grab, x: p.tx, y: p.ty };
      }
      return true;
    }
    case 'wall':
      doc.paint('wall', p.tx, p.ty, s.tile, s.size);
      return true;
    default:
      return false;
  }
}

/** Tiles a palette offers: every cell in use except animation frames after the first. */
export function paletteTiles(tileset: Tileset): number[] {
  const skip = new Set<number>();
  for (const [first, a] of Object.entries(tileset.animated)) {
    for (let f = 1; f < a.frames; f++) skip.add(Number(first) + f);
  }
  const out: number[] = [];
  // Tilesets that share an atlas list one after another, their tile ids in the map's form.
  const parts = tileset.parts ?? [
    { columns: tileset.columns, rows: tileset.rows, used: tileset.used },
  ];
  parts.forEach((part, set) => {
    const count = Math.min(part.used ?? Infinity, part.columns * part.rows);
    for (let cell = 1; cell <= count; cell++) {
      const id = tileRef(set, cell);
      if (!skip.has(id)) out.push(id);
    }
  });
  return out;
}

/** A symbol and a one-sentence tip for each tool, for the toolbar. */
export const TOOL_LOOKS: Record<ToolId, { icon: string; tip: string }> = {
  stamp: {
    icon: '⎘',
    tip: 'Saves a selected area (tiles and objects) as a stamp to place anywhere, turned or mirrored.',
  },
  scatter: {
    icon: '⁂',
    tip: 'Drag an area: the objects you tick are spread over it at random, like a wood or a meadow.',
  },
  build: {
    icon: '⛫',
    tip: 'Drag to raise a cliff, run a slope up one, or draw a wall; tap a wall to open an arch.',
  },
  brush: { icon: '✎', tip: 'Paints the chosen tile where you click or drag.' },
  rect: { icon: '▭', tip: 'Drag to fill a rectangle with the chosen tile.' },
  fill: { icon: '▨', tip: 'Fills the whole connected area of one tile with the chosen tile.' },
  autotile: {
    icon: '▦',
    tip: 'Paints the chosen tile and fits its borders to the tiles around it.',
  },
  terrain: {
    icon: '▩',
    tip: 'Paints a terrain, such as sand or water, and fits its edges and corners to its neighbours. Shift-click erases.',
  },
  eraser: { icon: '⌫', tip: 'Clears tiles on the layer you are painting.' },
  picker: { icon: '⌖', tip: 'Click a tile on the map to choose it for painting.' },
  height: { icon: '⛰', tip: 'Raises, lowers or sets the ground height.' },
  ramp: { icon: '◢', tip: 'Marks a slope between two heights.' },
  collision: { icon: '▣', tip: 'Marks small squares as solid or open for walking.' },
  region: { icon: '◍', tip: 'Paints the chosen region, a named area of the map.' },
  regionMove: {
    icon: '✥',
    tip: 'Press on a region (a quest marker, a monster area) and drag: all of it moves with you.',
  },
  select: { icon: '⬚', tip: 'Drag a rectangle to select tiles, then copy and paste them.' },
  portal: { icon: '⎆', tip: 'Places a portal that takes players to another map.' },
  object: { icon: '♣', tip: 'Places the chosen object, such as a tree. Shift-click removes one.' },
  event: { icon: '❗', tip: 'Places an event. Drag to move it, double click to edit it.' },
  npc: { icon: '☺', tip: 'Places the chosen NPC. Drag to move it, double click for its form.' },
  path: { icon: '↝', tip: 'Click an NPC, then click the map to set where it walks.' },
  spawner: {
    icon: '☠',
    tip: 'Drag an area for the chosen monster to appear in. Shift-click removes one.',
  },
  roof: { icon: '⌂', tip: 'Drag over a building’s footprint to give it walls and a roof.' },
  wall: { icon: '▥', tip: 'Paints a door or window at the foot of a building’s wall.' },
  start: { icon: '⚑', tip: 'Click where Play from here should start you.' },
};

/**
 * The tools in four groups, for the touch layout's tool rail (owner, 19 November: "access tools
 * quickly and better organization"): painting tiles, shaping the ground, placing things, and
 * selecting.
 */
export const TOOL_GROUPS: { id: string; label: string; tools: ToolId[] }[] = [
  {
    id: 'paint',
    label: 'Paint',
    tools: ['brush', 'rect', 'fill', 'autotile', 'terrain', 'eraser', 'picker'],
  },
  {
    id: 'shape',
    label: 'Shape',
    tools: ['build', 'roof', 'height', 'ramp', 'collision', 'wall', 'region', 'regionMove'],
  },
  {
    id: 'place',
    label: 'Place',
    tools: ['object', 'scatter', 'npc', 'event', 'portal', 'spawner', 'path', 'start'],
  },
  { id: 'select', label: 'Select', tools: ['select', 'stamp'] },
];

/** The group a tool is in. */
export function groupOf(tool: ToolId): string {
  return TOOL_GROUPS.find((g) => g.tools.includes(tool))?.id ?? 'paint';
}

/** How close together Scatter puts things: the space each one gets, in tiles. */
export const SCATTER_SPACING = { sparse: 3, medium: 2, dense: 1.25 } as const;
export type ScatterDensity = keyof typeof SCATTER_SPACING;

/**
 * Points spread over a rectangle of map pixels for Scatter (owner, 19 November): one in each
 * cell of a grid `spacing` pixels apart, at a random spot in the cell's middle part, so they
 * look natural but never pile up. `random` gives numbers from 0 to 1 (seeded in tests).
 */
export function scatterPoints(
  rect: { x0: number; y0: number; x1: number; y1: number },
  spacing: number,
  random: () => number = Math.random,
): { x: number; y: number }[] {
  const left = Math.min(rect.x0, rect.x1);
  const top = Math.min(rect.y0, rect.y1);
  const right = Math.max(rect.x0, rect.x1);
  const bottom = Math.max(rect.y0, rect.y1);
  const out: { x: number; y: number }[] = [];
  for (let y = top; y < bottom; y += spacing) {
    for (let x = left; x < right; x += spacing) {
      const w = Math.min(spacing, right - x);
      const h = Math.min(spacing, bottom - y);
      out.push({
        x: Math.round(x + w * (0.2 + 0.6 * random())),
        y: Math.round(y + h * (0.2 + 0.6 * random())),
      });
    }
  }
  return out;
}

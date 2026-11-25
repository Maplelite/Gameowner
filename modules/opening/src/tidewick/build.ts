import {
  BUILDING_TILES,
  COLLISION_CELL_PX,
  MapGrid,
  planRoof,
  STARTER_TILES,
  type RoofPlan,
} from '@mmorpg/sdk';

/** Map building shared by Tidewick's town and rooms (after demo-world's maps). */
export const TILE = 32;
export const T = STARTER_TILES;
export const B = BUILDING_TILES;
/** The garden tileset's paving and cobbles (ids 16 and 17 of the starter tileset). */
export const PAVING = 16;
export const COBBLES = 17;
/** Ground height everywhere, so water and walls can sit around it. */
export const GROUND = 16;

/** [object id in the object set, tile x, tile y]: where each object's foot stands. */
export type Placement = readonly [string, number, number];

/** A tile position's middle, in pixels (a half tile is its centre). */
export const px = (tiles: number) => Math.round(tiles * TILE);

/** Paints a rectangle of tiles (inclusive) on ground0 and clears the decoration over it. */
export function fill(
  g: MapGrid,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  tile: number,
): void {
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      g.setTile('ground0', x, y, tile);
      g.setTile('ground1', x, y, 0);
    }
}

/** Makes a tile solid for walking (every collision cell in it), or open again. */
export function solid(g: MapGrid, tx: number, ty: number, on = true): void {
  const k = g.cellsPerTile;
  for (let cy = ty * k; cy < (ty + 1) * k; cy++)
    for (let cx = tx * k; cx < (tx + 1) * k; cx++) g.setSolidCell(cx, cy, on);
}

/** Grass with darker tufts and a sprinkle of flowers. */
export function grass(g: MapGrid, flowers: number): void {
  for (let y = 0; y < g.size.height; y++)
    for (let x = 0; x < g.size.width; x++) {
      g.setHeight(x, y, GROUND);
      g.setTile('ground0', x, y, (x * 7 + y * 13) % 5 === 0 ? T.grassDark : T.grass);
      if ((x * 31 + y * 17) % flowers === 0) g.setTile('ground1', x, y, T.flowers);
    }
}

/** A house of the town: its footprint (tiles, inclusive), roof, walls, doors and windows. */
export interface House {
  at: [number, number, number, number];
  roof: Pick<RoofPlan, 'shape' | 'ridge' | 'pitch' | 'height'>;
  /** Roof tiles: slopes, eaves, flat top. */
  tiles: [number, number, number];
  wall: number;
  doors: number[];
  door: number;
  windows: number[];
  window: number;
  /** Wall height above the ground; walls and roof together stay under 255. */
  rise?: number;
}

/** The house's walls and roof on the map: raised, solid ground with the roof on top. */
export function build(g: MapGrid, h: House): void {
  const [x0, y0, x1, y1] = h.at;
  const eave = GROUND + (h.rise ?? 128);
  planRoof({ x0, y0, x1, y1, eave, ...h.roof }, (tx, ty, packed, part) => {
    g.setHeight(tx, ty, eave);
    g.setRamp(tx, ty, false);
    g.setTile('ground0', tx, ty, h.wall);
    g.setTile('ground1', tx, ty, 0);
    g.setTile('ground2', tx, ty, 0);
    g.setRoof(tx, ty, packed);
    g.setTile(
      'overhead',
      tx,
      ty,
      part === 'top' ? h.tiles[2] : part === 'eave' ? h.tiles[1] : h.tiles[0],
    );
    solid(g, tx, ty);
  });
  for (const x of h.doors) g.setWall(x, y1, h.door);
  for (const x of h.windows) g.setWall(x, y1, h.window);
}

/** What the seed needs of an object in the atlas: its kind and sprite width. */
export interface AtlasObject {
  kind?: string;
  sprite: { w: number };
}

/**
 * Makes the ground each object stands on solid, as the map editor does when it places one:
 * a band as wide as most of the sprite, a tree only at its trunk. Answers the objects the
 * atlas has (others are left out).
 */
export function standObjects(
  g: MapGrid,
  places: readonly Placement[],
  atlas: Readonly<Record<string, AtlasObject>>,
): Placement[] {
  const cell = COLLISION_CELL_PX;
  const placed: Placement[] = [];
  for (const p of places) {
    const [id, tx, ty] = p;
    const o = atlas[id];
    if (!o) continue;
    const x = tx * TILE;
    const y = ty * TILE;
    const half = (o.sprite.w * (o.kind === 'tree' ? 0.25 : 0.6)) / 2;
    for (let cx = Math.floor((x - half) / cell); cx <= Math.floor((x + half) / cell); cx++)
      g.setSolidCell(cx, Math.floor((y - 1) / cell), true);
    placed.push(p);
  }
  return placed;
}

/**
 * A room inside a building: a wooden floor walled by walls three tiles tall whose tops are
 * dark, the back wall panelled; the south wall, nearest the camera, is a low dark ledge
 * with a doorway at `doorX`, so the room stays in view (the buildings test's room, any
 * size). Row `height - 1` is void.
 */
export function roomMap(width: number, height: number, doorX: number): MapGrid {
  const g = new MapGrid({ width, height, tileSize: TILE });
  const k = g.cellsPerTile;
  for (let y = 0; y < height - 1; y++)
    for (let x = 0; x < width; x++) {
      const south = y === height - 2;
      const wall = x === 0 || y === 0 || x === width - 1 || south;
      const door = south && x === doorX;
      g.setHeight(x, y, !wall || door ? GROUND : south ? GROUND + 16 : GROUND + 96);
      g.setTile('ground0', x, y, wall && !door ? B.darkTop : B.woodFloor);
      if (south && !door) g.setWall(x, y, B.darkTop);
      if (y === 0) g.setWall(x, y, B.interiorWallFoot);
      if (wall && !door)
        for (let cy = y * k; cy < (y + 1) * k; cy++)
          for (let cx = x * k; cx < (x + 1) * k; cx++) g.setSolidCell(cx, cy, true);
    }
  return g;
}

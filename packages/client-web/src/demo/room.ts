import { BUILDING_TILES, MapGrid } from '@mmorpg/shared';

const B = BUILDING_TILES;
/** The room's floor height, as the town's ground. */
const GROUND = 16;

/** Where the player stands in the room: inside the door, the back wall ahead. */
export const INTERIOR_FOCUS = { x: 7.5 * 32, y: 8.2 * 32 };

/**
 * A room inside one of the houses (`?demo=interior`, and the house's interior map in the
 * buildings test), after the mansion shot: a wooden floor walled by walls three tiles tall
 * whose tops are dark, as in LPC interiors, the back wall with its skirting and moulding (a
 * wall-layer stack); the south wall, nearest the camera, is a low dark ledge with a doorway,
 * so the room stays in view; furniture stands on the floor and against the back wall.
 * Beyond the room is void.
 */
export function createInteriorMap(): MapGrid {
  const g = new MapGrid({ width: 15, height: 12, tileSize: 32 });
  const k = g.cellsPerTile;
  for (let y = 0; y < 11; y++)
    for (let x = 0; x < 15; x++) {
      const south = y === 10;
      const wall = x === 0 || y === 0 || x === 14 || south;
      const door = south && x === 7;
      g.setHeight(x, y, !wall || door ? GROUND : south ? GROUND + 16 : GROUND + 96);
      g.setTile('ground0', x, y, wall && !door ? B.darkTop : B.woodFloor);
      // The ledge's outer face is dark like its top; the back wall's face is panelled.
      if (south && !door) g.setWall(x, y, B.darkTop);
      if (y === 0) g.setWall(x, y, B.interiorWallFoot);
      if (wall && !door)
        for (let cy = y * k; cy < (y + 1) * k; cy++)
          for (let cx = x * k; cx < (x + 1) * k; cx++) g.setSolidCell(cx, cy, true);
    }
  return g;
}

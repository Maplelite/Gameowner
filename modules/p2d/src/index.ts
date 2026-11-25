import {
  checkHeights,
  defineModule,
  CLIFF_STEP,
  crossesCliff,
  isCliffStep,
  mapToWorld,
  surfaceZ,
  tileOf,
  worldToMap,
  type MapGrid,
  type MapPoint,
  type P2dIssue,
} from '@mmorpg/sdk';

/**
 * P2D on the server (design 3.2): where the ground is, which moves cross a cliff, and
 * whether a map's ramps lead anywhere. The rules live in @mmorpg/shared, so the server
 * and the client's terrain meshes agree to the pixel. core-world checks maps with it and
 * movement blocks cliffs with it; without p2d both treat maps as flat.
 */
export interface P2dApi {
  /** Height steps above this are cliffs unless the tiles are ramps. */
  readonly cliffStep: number;
  surfaceZ(grid: MapGrid, x: number, y: number): number;
  crossesCliff(grid: MapGrid, from: MapPoint, to: MapPoint, step?: number): boolean;
  isCliffStep(fromZ: number, toZ: number): boolean;
  checkHeights(grid: MapGrid): P2dIssue[];
  tileOf(grid: MapGrid, x: number, y: number): { tx: number; ty: number };
  mapToWorld(x: number, y: number, z?: number): [number, number, number];
  worldToMap(wx: number, wy: number): MapPoint;
}

export const p2d: P2dApi = {
  cliffStep: CLIFF_STEP,
  surfaceZ,
  crossesCliff,
  isCliffStep,
  checkHeights,
  tileOf,
  mapToWorld,
  worldToMap,
};

export default defineModule<P2dApi>({
  manifest: { id: 'p2d', version: '0.1.0', layer: 'foundation' },
  api: () => p2d,
});

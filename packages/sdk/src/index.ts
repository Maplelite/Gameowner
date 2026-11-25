export { z } from 'zod';
export {
  c,
  type Codec,
  type CodecType,
  updateNote,
  firstPublishNote,
  parseUpdateNote,
} from '@mmorpg/shared';
// Map data and the P2D height rules (design 3.1, 3.2), shared with the client.
export {
  BUILDING_TILES,
  checkHeights,
  checkRoofs,
  CHUNK_TILES,
  circleBlocked,
  circleHitsObstacle,
  CLIFF_STEP,
  COLLISION_CELL_PX,
  createStarterMap,
  crossesCliff,
  DIRECTION_NAMES,
  decodeChunk,
  DEFAULT_SPRITE_DEF,
  decodeChunks,
  effectArt,
  encodeChunks,
  isCliffStep,
  isMonsterPart,
  LAYERS,
  layerOrderFor,
  MapFormatError,
  MapGrid,
  mapToWorld,
  MAX_HEIGHT,
  MAX_MAP_TILES,
  MAX_MAP_TILESETS,
  MAX_TILESET_CELLS,
  tileCellOf,
  tileRef,
  tileSetOf,
  applyTerrainChanges,
  cornersText,
  missingCorners,
  TERRAIN_FALLBACK,
  brushCells,
  cornersOfCells,
  paintTerrain,
  paintTerrainBrush,
  terrainInSet,
  terrainFromBlock,
  readTiledTerrains,
  EFFECT_LAYERS,
  LAYERS_BEFORE_B2_16B,
  NPC_ONLY_LAYERS,
  MONSTER_LAYERS,
  moveCircle,
  parseMobLook,
  savedLookCode,
  savedLookKey,
  packRoof,
  PAPERDOLL_LAYERS,
  planRoof,
  roofTop,
  STARTER_SPAWN,
  STARTER_TILE_COUNT,
  STARTER_TILES,
  surfaceZ,
  TILE_LAYERS,
  tileOf,
  unpackRoof,
  worldToMap,
  type AnimationData,
  type ChunkBlob,
  type EffectName,
  type LayerName,
  type LayerOrderRule,
  type MapPoint,
  type MapSize,
  type MobLook,
  type MoveOptions,
  type MoveResult,
  type Obstacle,
  type P2dIssue,
  type RoofIssue,
  type RoofPlan,
  type Shape,
  type SpriteDefData,
  type TileLayerName,
  type Terrain,
  type TerrainChange,
  type TerrainGrid,
  type TerrainOp,
  type TerrainTile,
} from '@mmorpg/shared';
// The platformer's footholds and physics (design 3.2, side view), shared with the client.
export {
  bodyAt,
  emptyPlatformerMap,
  footholdMax,
  footholdMin,
  groundBetween,
  isWall,
  jumpArc,
  floorAt,
  LANE_DEPTH,
  levelOf,
  type LevelData,
  newBody,
  ontoLane,
  PLATFORMER_DEFAULTS,
  ropeNear,
  starterPlatformerMap,
  STARTER_LEVEL_SPAWN,
  STARTER_MAP,
  type StarterMap,
  stepPlatformer,
  supportAt,
  surfaceAt,
  wallBetween,
  type Foothold,
  type Ground,
  type PlatformerBody,
  type PlatformerInput,
  type PlatformerMap,
  type PlatformerSettings,
  type Rope,
} from '@mmorpg/shared';
export * from './manifest.js';
export * from './events.js';
export * from './ecs.js';
export * from './protocol.js';
export * from './limiter.js';
export * from './content.js';
export * from './expressions.js';
export * from './formula.js';
export * from './text-key.js';
export * from './secret.js';
export * from './server-local.js';
export * from './ref.js';
export * from './describe-schema.js';
export * from './registries.js';
export * from './condition-schema.js';
export * from './services.js';
export * from './origin.js';
export * from './interest.js';
export * from './core-events.js';
export * from './standard-events.js';
export * from './module.js';

export const SDK_VERSION = '0.1.0';
// The pure sign-in code of modules/accounts (packages/auth-kit, H7a0): tokens, TOTP,
// password hashes, the lockout rule and the OpenID Connect client.
export * from '@mmorpg/auth-kit';
export { zodDef, type ZodDef } from './zod-def.js';

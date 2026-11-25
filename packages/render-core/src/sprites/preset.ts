/**
 * Paper-doll sprite definitions (design 4). Everything here is the default preset; a
 * game's sprite definitions (content, edited in the editor) can change frame sizes,
 * animations and layer orders.
 */

import {
  DEFAULT_SPRITE_DEF,
  layerOrderFor,
  PAPERDOLL_LAYERS,
  type SpriteDefData,
} from '@mmorpg/shared';

export type Direction = 'up' | 'left' | 'down' | 'right';
export const DIRECTIONS: readonly Direction[] = ['up', 'left', 'down', 'right'];

/** The way an angle on the map faces (radians: 0 east, PI/2 south), as sprites are drawn. */
export function directionOfAngle(angle: number): Direction {
  const a = Math.atan2(Math.sin(angle), Math.cos(angle));
  if (a > -Math.PI / 4 && a <= Math.PI / 4) return 'right';
  if (a > Math.PI / 4 && a <= (3 * Math.PI) / 4) return 'down';
  if (a < -Math.PI / 4 && a >= (-3 * Math.PI) / 4) return 'up';
  return 'left';
}

export interface AnimationDef {
  /** Sheet row of the first direction (rows follow DIRECTIONS order). */
  row: number;
  frames: number;
  frameMs: number;
  loop: boolean;
  /** 4 for one row per direction, 1 for a single row used for every direction. */
  directions: 1 | 4;
  /** First frame to show, for animations that reuse another's row (stand). */
  firstFrame?: number;
  /** Sheet columns in play order, when frames repeat (LPC idle holds column 0 twice). */
  cycle?: readonly number[];
  /** Played instead by parts that have no art for this animation. */
  fallback?: string;
  /** An attack: the weapon shows while it plays and for a moment after (design 4). */
  armed?: boolean;
}

/** Layers that hold weapons, shown only around attacks (design 4: weapon display). */
export const WEAPON_LAYERS: readonly PaperdollLayer[] = ['weapon_main', 'weapon_off'];

export { PAPERDOLL_LAYERS };
export type PaperdollLayer = (typeof PAPERDOLL_LAYERS)[number];

export interface SpritePreset {
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  animations: Record<string, AnimationDef>;
  /** Draw order per animation and direction; first is drawn first (furthest back). */
  layerOrder: (animation: string, direction: Direction) => PaperdollLayer[];
  /** Frame size for oversize weapons, anchored at the hand point (design 4). */
  oversizeFrame: number;
  /**
   * Directions drawn with another direction's frames, flipped left to right. Art drawn
   * from one side (a side-scroller's character) bakes that side once and faces the other
   * way by mirroring: `{ left: 'right' }` draws a left-facing sprite as the right-facing
   * frames, backwards. A direction listed here and also drawn by the art itself keeps its
   * own frames, so LPC's four directions are unaffected.
   */
  mirror?: Partial<Record<Direction, Direction>>;
}

/** The preset render-core bakes with, from a sprite definition (content or the default). */
export function presetFromData(data: SpriteDefData): SpritePreset {
  const known = new Set<string>(PAPERDOLL_LAYERS);
  return {
    frameWidth: data.frame_width,
    frameHeight: data.frame_height,
    columns: data.columns,
    rows: data.rows,
    oversizeFrame: data.oversize_frame,
    animations: Object.fromEntries(
      data.animations.map((a) => [
        a.name,
        {
          row: a.row,
          frames: a.frames,
          frameMs: a.frame_ms,
          loop: a.loop,
          directions: a.directions,
          ...(a.first_frame !== null ? { firstFrame: a.first_frame } : {}),
          ...(a.cycle ? { cycle: a.cycle } : {}),
          ...(a.fallback ? { fallback: a.fallback } : {}),
          ...(a.armed ? { armed: true } : {}),
        },
      ]),
    ),
    layerOrder: (animation, direction) =>
      layerOrderFor(data.layer_order, animation, direction).filter((l) =>
        known.has(l),
      ) as PaperdollLayer[],
  };
}

/** The default preset (design 4): DEFAULT_SPRITE_DEF, the LPC Universal layout. */
export const DEFAULT_PRESET: SpritePreset = presetFromData(DEFAULT_SPRITE_DEF);

/** The sheet column of an animation's nth frame. */
export function frameColumn(a: AnimationDef, frame: number): number {
  return a.cycle ? a.cycle[frame % a.cycle.length]! : (a.firstFrame ?? 0) + (frame % a.frames);
}

/** Sheet pixel rectangle of one frame. */
export function frameRect(
  preset: SpritePreset,
  animation: string,
  direction: Direction,
  frame: number,
): { x: number; y: number; w: number; h: number } {
  const a = preset.animations[animation];
  if (!a) throw new Error(`unknown animation ${animation}`);
  const row = a.row + (a.directions === 4 ? DIRECTIONS.indexOf(direction) : 0);
  const col = frameColumn(a, frame);
  return {
    x: col * preset.frameWidth,
    y: row * preset.frameHeight,
    w: preset.frameWidth,
    h: preset.frameHeight,
  };
}

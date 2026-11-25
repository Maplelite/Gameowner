/**
 * The quest arrow's look (owner, 7 November: colour, shape, arrow style, opacity and more,
 * set in the editor). The game draws it and the editor previews it from the same shapes.
 */

/** Each shape as a CSS clip path, pointing right (the game turns it toward the target). */
export const QUEST_ARROW_SHAPES = {
  arrow: 'polygon(0 12%, 100% 50%, 0 88%, 22% 50%)',
  triangle: 'polygon(0 10%, 100% 50%, 0 90%)',
  chevron: 'polygon(0 0, 50% 0, 100% 50%, 50% 100%, 0 100%, 50% 50%)',
  pointer: 'polygon(0 36%, 52% 36%, 52% 8%, 100% 50%, 52% 92%, 52% 64%, 0 64%)',
  diamond: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
  dot: 'circle(38% at 50% 50%)',
} as const;

export type QuestArrowShape = keyof typeof QUEST_ARROW_SHAPES;
export const QUEST_ARROW_SHAPE_NAMES = Object.keys(QUEST_ARROW_SHAPES) as [
  QuestArrowShape,
  ...QuestArrowShape[],
];

export interface QuestArrowStyle {
  /** `#rrggbb`. */
  color: string;
  shape: string;
  /** Pixels across. */
  size: number;
  /** 0.1 to 1. */
  opacity: number;
  /** Pixels from the character's feet to the arrow. */
  distance: number;
  /** A gentle pulse. */
  pulse: boolean;
  /** A dark edge so it reads on bright ground. */
  outline: boolean;
}

export const DEFAULT_QUEST_ARROW: QuestArrowStyle = {
  color: '#ffd84a',
  shape: 'arrow',
  size: 28,
  opacity: 1,
  distance: 70,
  pulse: false,
  outline: true,
};

/** The clip path for a shape name, the plain arrow for one it does not know. */
export function questArrowPath(shape: string): string {
  return (QUEST_ARROW_SHAPES as Record<string, string>)[shape] ?? QUEST_ARROW_SHAPES.arrow;
}

/** The keyframes the pulse uses, once per page. */
export const QUEST_ARROW_CSS =
  '@keyframes quest-arrow-pulse { 0%, 100% { scale: 1; } 50% { scale: 1.18; } }';

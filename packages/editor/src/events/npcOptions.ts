import type { PlacementRow } from './data.js';

/**
 * The choices the NPC placement form and the Path panel offer. Each has a string key in the
 * string table (npcs registers the English), so a game can rename them; the English here is
 * what shows until the table is read.
 */
export interface Choice<T extends string> {
  value: T;
  key: string;
  english: string;
}

export const MOVEMENT_CHOICES: Choice<PlacementRow['movement']>[] = [
  { value: 'stand', key: 'npcs.movement.stand', english: 'Stand still' },
  { value: 'wander', key: 'npcs.movement.wander', english: 'Wander in an area' },
  { value: 'path', key: 'npcs.movement.path', english: 'Walk a path' },
];

export const PATH_MODE_CHOICES: Choice<PlacementRow['path_mode']>[] = [
  { value: 'loop', key: 'npcs.path_mode.loop', english: 'Loop' },
  { value: 'back_and_forth', key: 'npcs.path_mode.back_and_forth', english: 'Back and forth' },
];

/** The animations the LPC sheets and the sprite definition have for a standing NPC. */
export const IDLE_CHOICES: Choice<PlacementRow['idle_animation']>[] = [
  { value: 'stand', key: 'npcs.idle.stand', english: 'Stand still' },
  { value: 'idle', key: 'npcs.idle.idle', english: 'Idle' },
  { value: 'combat_idle', key: 'npcs.idle.combat_idle', english: 'Combat stance' },
];

/** A row's path as the editor edits it: movement path with its points. */
export const hasPath = (row: Pick<PlacementRow, 'movement' | 'path'>) =>
  row.movement === 'path' && row.path.length > 0;

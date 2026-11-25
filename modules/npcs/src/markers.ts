/**
 * What a marker over an NPC's head says (design 2.12.2), drawn as plain shapes by clients
 * (owner, engine-drawn-shapes): `talk` a speech marker, and the quest markers quests gives
 * each player (B7.1): `available` (!), `in_progress` (a grey ?) and `ready` (?). Later in the
 * list wins when two say something: a quest to hand in shows over a speech marker.
 */
export const MARKERS = ['none', 'talk', 'in_progress', 'available', 'ready'] as const;
export type Marker = (typeof MARKERS)[number];

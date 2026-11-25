import { NPCS } from '../ids.js';
import { STORY } from './ids.js';

/**
 * The people who offer or take back an island quest. They get the `quests` role, so their talk
 * shows the Quests button (B4). A teacher runs its E2 tip instead of a greeting, so the
 * teachers' quest steps are talks and their side quests are offered in the tip.
 */
export const QUEST_NPCS: readonly number[] = [
  NPCS.nell,
  NPCS.hobb,
  NPCS.marta,
  NPCS.dorran,
  NPCS.wenna,
  NPCS.oona,
  NPCS.saro,
  NPCS.odo,
  NPCS.liesl,
  NPCS.gus,
  // Teague offers FQ-06, the choice (G7).
  NPCS.teague,
  // Side quest givers (SQ-I1, SQ-I5); Rusk and Aldo offer theirs in their tips (story/side.ts),
  // and the role puts the quest mark over them.
  NPCS.pim,
  NPCS.abel,
  NPCS.rusk,
  NPCS.aldo,
];

/** Each teacher's tip (E2), by NPC id: the common event a talk runs in place of a greeting. */
export const TEACHER_EVENTS: Readonly<Record<number, number>> = {
  [NPCS.corwin]: STORY.common.corwin,
  [NPCS.ione]: STORY.common.ione,
  [NPCS.rusk]: STORY.common.rusk,
  [NPCS.mags]: STORY.common.mags,
  [NPCS.aldo]: STORY.common.aldo,
};

/** The five base jobs (J1): a player with a family has one of them. */
export const FAMILY_JOBS = [1, 2, 3, 4, 5] as const;

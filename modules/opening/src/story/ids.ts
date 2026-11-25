/**
 * The island story's ids (G5, opening.md B0 to B16). Quests take the design's number: MS-01 is
 * quest 101 (AU, SO and the other lines take their own hundreds later). Switches and variables
 * are the story's own; map events and common events take 7000 on.
 */

/** The quest id of an island quest: MS-01 is 101, MS-14 is 114. */
export const MS = (n: number): number => 100 + n;
/** The island's earlier main quests, MS-02 to MS-13, as side quests 152 to 163 (Block 0 took their place). */
export const OLD_SIDE = (n: number): number => 150 + n;

/** The quest id of an island side quest: SQ-I1 is 301, SQ-I12 is 312. */
export const SQ = (n: number): number => 300 + n;

export const STORY = {
  switches: { kichiSpoke: 1 },
  variables: { kichiStep: 1 },
  /** Map events (E1, the touch steps of Kichi's walk, the post office's postcard). */
  events: {
    wake: 7001,
    touch1: 7002,
    touch2: 7003,
    touch3: 7004,
    postcard: 7005,
  },
  /** Common events: the five teacher tips (E2) and Kichi speaks (E5). */
  common: {
    corwin: 7101,
    ione: 7102,
    rusk: 7103,
    mags: 7104,
    aldo: 7105,
    kichiSpeaks: 7106,
    /** Kichi in a capital: she speaks there once the job is picked (the pick moved, 19 November). */
    kichiCapital: 7107,
  },
  /** Mail template of the paw-print postcard (MS-08 done, at the post office). */
  postcard: 'opening.postcard',
} as const;

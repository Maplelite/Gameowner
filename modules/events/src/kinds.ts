/**
 * What starts a page's commands (design 2.11.3): the action key, a click or a tap in range
 * (`action`), the player stepping onto or against it (`touch`), the page becoming active,
 * again each time its run ends (`autorun`, which holds the player's other events while it
 * runs for them), or always, in the background (`parallel`). `none` runs only when called
 * (an NPC that names the event).
 */
export const TRIGGERS = ['none', 'action', 'touch', 'autorun', 'parallel'] as const;
export type Trigger = (typeof TRIGGERS)[number];

/** Drawn flat on the ground under characters, among them, or over them (RPG Maker's priority). */
export const PRIORITIES = ['below', 'same', 'above'] as const;
export type Priority = (typeof PRIORITIES)[number];

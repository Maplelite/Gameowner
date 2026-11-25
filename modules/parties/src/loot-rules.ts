/**
 * How a party's drops are owned: shared (every member on the map may take a drop), free (anyone
 * at once), round-robin (each drop to the next member in turn) or leader (the leader first).
 */
export const LOOT_RULES = ['shared', 'free', 'round-robin', 'leader'] as const;
export type LootRule = (typeof LOOT_RULES)[number];

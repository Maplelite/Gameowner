/**
 * The browser half of characters (B5.9): the HUD's bars (resources, level and EXP), the
 * death box and its wake-up request, with the death box's strings. No server code, so
 * client-web can bundle it.
 */
export {
  DEATH_STRINGS,
  deathMessage,
  progressMessage,
  resourcesMessage,
  respawnRequest,
} from './messages.js';
export type { ResourceLine, StatLine, StatsView } from './stats.js';
export { STATS_STRINGS } from './strings.js';

/**
 * The browser half of mobs (B5.9b, B8.4): the message that says which monster an entity is,
 * a boss's HP bar and shout, and a field boss announcement. No server code, so client-web
 * can bundle it.
 */
export { MOB_RANKS, mobInfo, type MobRank } from './messages.js';
export { announce, bossBar, bossShout } from './messages.js';

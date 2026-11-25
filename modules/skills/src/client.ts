/**
 * The browser half of skills: the skill bar's messages (the hotbar, what each skill costs,
 * cooldowns, casts and refusals) and the skills' error strings (B5.9), and the casts other
 * clients see, to play the caster's animation and the skill's look (B5.9b). No server
 * code, so client-web can bundle it.
 */
export {
  barMessage,
  castAt,
  castEnded,
  castRefused,
  castReleased,
  castSkill,
  castOn,
  castStarted,
  chargeStageMessage,
  cooldownMessage,
  HOTBAR_KINDS,
  hotbarMessage,
  masterRolledMessage,
  releaseCast,
  revivedNotice,
  setHotbarSlot,
  swapHotbarSlots,
  toggleMessage,
  triggeredMessage,
} from './messages.js';
export type { SkillLook } from './looks.js';
export { columnNameKey, inSeconds, plainNumber } from './columns.js';
export { SKILL_WINDOW_STRINGS } from './strings.js';
export type { LearnError, SkillWindow, SkillWindowSkill } from './skills.js';

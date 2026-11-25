/**
 * The browser half of combat: its messages for the HUD's HP bar, damage and heal numbers
 * and the attack key (B5.9), and the messages a fight is drawn from (B5.9b): hits, hit
 * reactions, deaths and revives, swings, projectiles and ground telegraphs. No server code, so
 * client-web can bundle it.
 */
export {
  basicAttack,
  diedMessage,
  healedMessage,
  healthMessage,
  hitMessage,
  NUMBER_STRINGS,
  attackRefusedMessage,
  outOfAmmoMessage,
  projectileEndMessage,
  projectileMessage,
  reactionMessage,
  revivedMessage,
  swingMessage,
  TELEGRAPH_SHAPES,
  telegraphMessage,
} from './messages.js';

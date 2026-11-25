/**
 * The browser half of sessions: the messages a client sends and receives, and their
 * player-visible strings. No server code, so client-web can bundle it.
 */
export { enteredWorld, enterRefused, enterWorld, mapEntered, resumeWorld } from './messages.js';
export { SESSION_STRINGS, type CloseReason, type RefuseReason } from './strings.js';

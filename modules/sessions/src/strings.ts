/** Why entering the world was refused; the client shows `sessions.<reason>`. */
export type RefuseReason =
  | 'not_signed_in'
  | 'already_in_world'
  | 'not_found'
  | 'already_online'
  | 'no_map'
  | 'bad_token'
  | 'device_busy';

/** Why the server closed a playing connection. */
export type CloseReason =
  'idle' | 'logged_in_elsewhere' | 'one_per_device' | 'replaced' | 'test_play_ended';

/** Why a test play could not start or be joined (B4.8b), as the editor and the game say. */
export type TestPlayRefusal =
  | 'test_play.no_map'
  | 'test_play.bad_spot'
  | 'test_play.spot_blocked'
  | 'test_play.map_invalid'
  | 'test_play.not_found'
  | 'test_play.not_owner'
  | 'test_play.bad_request';

/** What the client shows while it comes back after a drop (B3.10b). */
export type RejoinState = 'rejoining' | 'waiting';

/** What the game shows while a test play runs. */
type TestPlayText = TestPlayRefusal | 'test_play.banner';

const STRINGS: Record<RefuseReason | CloseReason | RejoinState | TestPlayText, string> = {
  not_signed_in: 'Log in first.',
  already_in_world: 'You are already in the world.',
  not_found: 'That character does not exist.',
  already_online: 'That character is online on another server. Try again in a moment.',
  no_map: 'That character is on a map that no longer exists. Contact a GM.',
  bad_token: 'That session has ended. Choose your character again.',
  device_busy: 'Another character is entering the world on this device. Try again in a moment.',
  idle: 'Disconnected after a long time without input.',
  logged_in_elsewhere: 'Your character logged in on another device.',
  one_per_device: 'Another character started playing on this device. One plays at a time.',
  replaced: 'The game went on over a new connection.',
  test_play_ended: 'The test play ended.',
  'test_play.no_map': 'That map is not in the drafts. Save it first.',
  'test_play.bad_spot': 'That spot is outside the map.',
  'test_play.spot_blocked': 'That spot is inside a wall. Pick an open spot.',
  'test_play.map_invalid': 'The map’s layers do not load. Fix them, save, and try again.',
  'test_play.not_found': 'That test play has ended, or the link is not right.',
  'test_play.not_owner': 'Only the person who started a test play can stop it.',
  'test_play.bad_request': 'The request was not understood.',
  'test_play.banner':
    'Test play of unpublished changes. Only you and the staff you invite are here, and nothing done here reaches your characters.',
  rejoining: 'Connection lost. Coming back…',
  waiting: 'No connection. Waiting for the network…',
};

export const SESSION_STRINGS = Object.fromEntries(
  Object.entries(STRINGS).map(([k, v]) => [`sessions.${k}`, v]),
);

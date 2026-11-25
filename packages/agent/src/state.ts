/**
 * The game server's status as the control panel shows it (H1): stopped, starting, running,
 * stopping. Pure: the manager feeds it what happens and acts on what it returns.
 */

export type Status = 'stopped' | 'starting' | 'running' | 'stopping';

export type GameEvent =
  /** Launch or Restart asked for. */
  | { type: 'launch' }
  /** The game answered /healthz with ok. */
  | { type: 'ready' }
  /** Shutdown, Restart or a restore asked the game to stop. */
  | { type: 'stop' }
  /** The game process ended; `asked` is true when a stop was asked for first. */
  | { type: 'exited'; asked: boolean };

export interface Transition {
  status: Status;
  /** Whether the event changed anything (an event that does not fit is ignored). */
  changed: boolean;
  /** The game ended on its own, not asked to: the manager may start it again. */
  crashed: boolean;
}

export function transition(status: Status, event: GameEvent): Transition {
  const to = (next: Status, crashed = false): Transition => ({
    status: next,
    changed: next !== status,
    crashed,
  });
  switch (event.type) {
    case 'launch':
      return status === 'stopped' ? to('starting') : to(status);
    case 'ready':
      return status === 'starting' ? to('running') : to(status);
    case 'stop':
      return status === 'starting' || status === 'running' ? to('stopping') : to(status);
    case 'exited':
      if (status === 'stopped') return to('stopped');
      return to('stopped', !event.asked && status !== 'stopping');
  }
}

/**
 * Whether a game that ended on its own should be started again: at most `max` times within
 * `windowMs`, so a game that cannot start does not loop forever. `crashes` holds the times
 * (ms) of the earlier crashes and includes the one just now.
 */
export function mayRestart(crashes: number[], now: number, max = 3, windowMs = 10 * 60_000) {
  return crashes.filter((t) => now - t <= windowMs).length <= max;
}

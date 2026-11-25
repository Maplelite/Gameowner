import { describe, expect, it } from 'vitest';
import { mayRestart, transition, type GameEvent, type Status } from '../src/state.js';

const run = (start: Status, events: GameEvent[]): Status =>
  events.reduce((s, e) => transition(s, e).status, start);

describe('the server status', () => {
  it('goes stopped, starting, running, stopping, stopped', () => {
    expect(
      run('stopped', [
        { type: 'launch' },
        { type: 'ready' },
        { type: 'stop' },
        { type: 'exited', asked: true },
      ]),
    ).toBe('stopped');
    expect(transition('stopped', { type: 'launch' })).toEqual({
      status: 'starting',
      changed: true,
      crashed: false,
    });
    expect(transition('starting', { type: 'ready' }).status).toBe('running');
    expect(transition('running', { type: 'stop' }).status).toBe('stopping');
  });

  it('ignores what does not fit', () => {
    expect(transition('running', { type: 'launch' }).changed).toBe(false);
    expect(transition('stopped', { type: 'ready' }).status).toBe('stopped');
    expect(transition('stopped', { type: 'stop' }).changed).toBe(false);
    expect(transition('stopping', { type: 'stop' }).changed).toBe(false);
    expect(transition('stopped', { type: 'exited', asked: false }).crashed).toBe(false);
  });

  it('can stop while it is still starting', () => {
    expect(transition('starting', { type: 'stop' }).status).toBe('stopping');
  });

  it('calls an exit nobody asked for a crash, a stop asked for not', () => {
    expect(transition('running', { type: 'exited', asked: false })).toEqual({
      status: 'stopped',
      changed: true,
      crashed: true,
    });
    expect(transition('stopping', { type: 'exited', asked: true }).crashed).toBe(false);
    expect(transition('stopping', { type: 'exited', asked: false }).crashed).toBe(false);
  });
});

describe('starting a crashed game again', () => {
  it('allows 3 restarts in 10 minutes, then gives up', () => {
    const t0 = 1_000_000;
    expect(mayRestart([t0], t0)).toBe(true);
    expect(mayRestart([t0, t0 + 1000, t0 + 2000], t0 + 2000)).toBe(true);
    expect(mayRestart([t0, t0 + 1000, t0 + 2000, t0 + 3000], t0 + 3000)).toBe(false);
  });

  it('forgets crashes older than the window', () => {
    const t0 = 1_000_000;
    const old = [t0, t0 + 1000, t0 + 2000, t0 + 3000];
    expect(mayRestart([...old, t0 + 11 * 60_000], t0 + 11 * 60_000)).toBe(true);
  });
});

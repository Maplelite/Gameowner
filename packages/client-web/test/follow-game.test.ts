import { describe, expect, it, vi } from 'vitest';
import { followGame, type UpdateSlice } from '../src/pwa/follow-game.js';

/** B3.10c: how an open page learns of a newer build from the game's state. */
const state = (over: Partial<UpdateSlice> = {}): UpdateSlice => ({
  screen: 'characters',
  updateAvailable: false,
  world: null,
  ...over,
});
const worker = () => ({
  playChanged: vi.fn(),
  markNewer: vi.fn(),
  checkBuild: vi.fn(async () => undefined),
});

describe('the game state and the update check', () => {
  it('tells the worker when the screen changes, so a page that left play takes a known update', () => {
    const w = worker();
    followGame(w)(state({ screen: 'world' }), state());
    expect(w.playChanged).toHaveBeenCalledTimes(1);
    followGame(w)(state(), state());
    expect(w.playChanged).toHaveBeenCalledTimes(1);
  });

  it("makes the server's word (minClientBuild) an update known, once", () => {
    const w = worker();
    followGame(w)(state({ updateAvailable: true }), state());
    expect(w.markNewer).toHaveBeenCalledTimes(1);
    followGame(w)(state({ updateAvailable: true }), state({ updateAvailable: true }));
    expect(w.markNewer).toHaveBeenCalledTimes(1);
  });

  it('reads the build number again when the link to the world comes back after a drop', () => {
    const w = worker();
    followGame(w)(
      state({ screen: 'world', world: { link: null } }),
      state({ screen: 'world', world: { link: {} } }),
    );
    expect(w.checkBuild).toHaveBeenCalledWith(true);
    // A link that is up, or a first entry with no earlier link, reads nothing.
    const quiet = worker();
    followGame(quiet)(
      state({ screen: 'world', world: { link: {} } }),
      state({ screen: 'world', world: { link: {} } }),
    );
    followGame(quiet)(state({ screen: 'world', world: { link: null } }), state());
    expect(quiet.checkBuild).not.toHaveBeenCalled();
  });

  it('looks for the newer build when play is refused for an older one, then takes it by itself', async () => {
    const w = worker();
    followGame(w)(state({ screen: 'update' }), state());
    expect(w.checkBuild).toHaveBeenCalledWith(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(w.markNewer).toHaveBeenCalledTimes(1);
    // Staying on that screen asks nothing more.
    followGame(w)(state({ screen: 'update' }), state({ screen: 'update' }));
    expect(w.checkBuild).toHaveBeenCalledTimes(1);
  });
});

import type { ServiceWorkerHandle } from '@mmorpg/shared';

/** What the update wiring reads of the game's state. */
export interface UpdateSlice {
  screen: string;
  updateAvailable: boolean;
  world?: { link?: unknown } | null;
}

/**
 * How a page that is open learns of a newer build (B3.10c): the screen it is on decides
 * whether it loads the build by itself (anywhere but the world) or asks (in the world); the
 * server's word (`minClientBuild`) and a connection that came back after a drop read the
 * build number again; a refused play (the `update` screen) looks for the newer build and
 * takes it by itself. Returns the listener to subscribe to the game's state.
 */
export function followGame(
  worker: Pick<ServiceWorkerHandle, 'playChanged' | 'markNewer' | 'checkBuild'>,
): (s: UpdateSlice, was: UpdateSlice) => void {
  return (s, was) => {
    if (s.screen !== was.screen) worker.playChanged();
    if (s.updateAvailable && !was.updateAvailable) worker.markNewer();
    // The connection to the server came back after a drop: read the build number again.
    if (was.world?.link && s.world && !s.world.link) void worker.checkBuild(true);
    // Play was refused for an older build: a page not in play loads the newer one by itself.
    if (s.screen === 'update' && was.screen !== 'update') {
      void worker.checkBuild(true).then(() => worker.markNewer());
    }
  };
}

import { ApiError, call, errorText } from '../api.js';
import type { PlayAccess } from '../map/MapsPanel.js';

/** A test play started from the editor (B4.8b), as the editor shows it. */
export interface RunningPlay {
  id: string;
  code: string;
  link: string;
  /** Problems publish would refuse; the test plays anyway. */
  errors: number;
}

/**
 * Starts a test play of the drafts at a point of a map and opens the game in a tab of its
 * own (the event editor's test run: the event's tile). Call it from the click itself: the
 * tab is opened before anything is awaited, so the browser does not block it.
 */
export async function startTestPlay(
  access: PlayAccess,
  at: { map: number; x: number; y: number },
  before?: () => Promise<void>,
): Promise<RunningPlay> {
  const tab = window.open('', '_blank');
  try {
    await before?.();
    const r = await call<{
      testPlay: { id: string; code: string };
      issues: { severity: string }[];
    }>('POST', '/sessions/test-plays', { map: at.map, x: Math.floor(at.x), y: Math.floor(at.y) });
    const link = `${access.playUrl.replace(/\/+$/, '')}/#test-play=${r.testPlay.id}.${r.testPlay.code}`;
    if (tab) tab.location.href = link;
    else window.open(link, '_blank');
    return {
      id: r.testPlay.id,
      code: r.testPlay.code,
      link,
      errors: r.issues.filter((i) => i.severity === 'error').length,
    };
  } catch (err) {
    tab?.close();
    throw err;
  }
}

/** Ends a test play; one that is already gone counts as ended. */
export async function stopTestPlay(id: string): Promise<void> {
  try {
    await call('DELETE', `/sessions/test-plays/${encodeURIComponent(id)}`);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw new Error(errorText(err));
  }
}

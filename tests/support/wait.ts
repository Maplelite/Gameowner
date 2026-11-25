/**
 * Polls until the condition holds. Network tests wait on real sockets. The deadline is on
 * the monotonic clock, so a test that fakes `Date.now` still times out.
 */
export async function until(
  cond: () => boolean,
  timeoutMs = 3000,
  what = 'condition',
): Promise<void> {
  const start = performance.now();
  while (!cond()) {
    if (performance.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

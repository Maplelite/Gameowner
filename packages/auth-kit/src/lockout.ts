/**
 * The login lockout rule: each failure past the free ones doubles the delay (2 seconds,
 * then 4, 8 and so on), up to a maximum. The accounts module keeps the counts per account
 * and per address; this is the rule itself, for the hub to use with its own storage.
 * modules/accounts computes the same delay in SQL; its tests check that both agree. The first
 * failure of a key never waits, even with no free failures (the SQL inserts its row unlocked).
 */
export function lockSeconds(failures: number, freeFailures: number, maxSeconds: number): number {
  if (failures <= freeFailures || failures <= 1) return 0;
  return Math.min(maxSeconds, 2 ** (failures - freeFailures));
}

/** What a rank may do (design 16.3), one bit each. The master (rank 1) may do everything. */
export const RIGHTS = ['invite', 'kick', 'promote', 'notice', 'symbol', 'skills'] as const;
export type Right = (typeof RIGHTS)[number];

export const ALL_RIGHTS = (1 << RIGHTS.length) - 1;

export const bit = (right: Right): number => 1 << RIGHTS.indexOf(right);

/** Whether `rights` (one number per rank, rank 1 first) lets `rank` do `right`. */
export function may(rights: readonly number[], rank: number, right: Right): boolean {
  if (rank === 1) return true;
  return ((rights[rank - 1] ?? 0) & bit(right)) !== 0;
}

/** The game's default rights per rank, from the settings' lowest ranks for each right. */
export function defaultRights(s: {
  inviteRank: number;
  kickRank: number;
  promoteRank: number;
  noticeRank: number;
}): number[] {
  const out: number[] = [];
  for (let rank = 1; rank <= 5; rank++) {
    if (rank === 1) {
      out.push(ALL_RIGHTS);
      continue;
    }
    let r = 0;
    if (rank <= s.inviteRank) r |= bit('invite');
    if (rank <= s.kickRank) r |= bit('kick');
    if (rank <= s.promoteRank) r |= bit('promote');
    if (rank <= s.noticeRank) r |= bit('notice');
    out.push(r);
  }
  return out;
}

/** The price of the next purchase of places: the fee times how many were bought before, plus one. */
export function slotPrice(
  s: { startSlots: number; slotStep: number; slotFee: number },
  slots: number,
): number {
  const bought = Math.max(0, Math.ceil((slots - s.startSlots) / s.slotStep));
  return s.slotFee * (bought + 1);
}

import { defaultWeek, hotTimeSlots } from '@mmorpg/module-hot-time';
import { rows, type Part, type Row } from '../write.js';

/**
 * KichiTale's hot time week (owner, 18 November): the default calendar, four a day at 00:00,
 * 06:00, 12:00 and 18:00 UTC, an hour each; Sunday, Tuesday, Thursday and Saturday give +50% EXP
 * and gold, the other days +50% drops and crafting EXP. Changed in the editor's Hot time tab.
 */
export const HOT_TIME_WEEK: Row[] = rows(
  hotTimeSlots,
  defaultWeek(50) as unknown as Record<string, unknown>[],
);

export const hotTime: Part = {
  id: 'hot-time',
  write: (w) => w.saveAll(HOT_TIME_WEEK),
};

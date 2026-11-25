import { savedLookKey, type ContentTypeDef, type ValidationContext } from '@mmorpg/sdk';
import { looks } from './content.js';

/**
 * The content types whose look text can name a saved look (`look:<key>`), and the field
 * that holds it. Read by id, so paperdoll needs none of these modules: when one is off it
 * has no rows and nothing is checked.
 */
const NAMING_LOOKS = [
  { type: 'npcs.npc', field: 'sprite' },
  { type: 'mobs.mob', field: 'sprite' },
  { type: 'summons.summon', field: 'sprite' },
  { type: 'events.page', field: 'look' },
] as const;

/**
 * Publish refuses an NPC, monster, summon or event page that names a saved look the game
 * does not have (a typo, or a look deleted while something still uses it): players would
 * see a stand-in person.
 */
export function checkLookReferences(v: ValidationContext): void {
  const have = new Set(v.rows(looks).map((r) => r.key));
  for (const { type, field } of NAMING_LOOKS) {
    const rows = v.rows({ id: type } as unknown as ContentTypeDef) as Record<string, unknown>[];
    for (const row of rows) {
      const text = row[field];
      const key = typeof text === 'string' ? savedLookKey(text) : undefined;
      if (key !== undefined && !have.has(key)) {
        v.error(
          `${field} names the saved look ${key}, which does not exist (it was never saved, or it was deleted)`,
          String(row.id),
          type,
        );
      }
    }
  }
}

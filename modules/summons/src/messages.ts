import { c, defineMessage } from '@mmorpg/sdk';

/**
 * Which summon an entity is (B5.9b), to each client the first time the entity comes into
 * its view (again after it left view and came back): the
 * `summons.summon` id, its owner's entity (0 for none), its name (a string key), level,
 * look (its `sprite` text, as monsters write theirs), size in pixels and HP. Later HP comes
 * with combat's hits.
 */
export const summonInfo = defineMessage(
  'summons.info',
  c.object({
    entity: c.u32,
    summon: c.u32,
    owner: c.u32,
    name: c.string,
    level: c.u16,
    look: c.string,
    radius: c.f32,
    hp: c.u32,
    maxHp: c.u32,
  }),
  { direction: 'server' },
);

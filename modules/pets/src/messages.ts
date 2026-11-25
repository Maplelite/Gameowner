import { c, defineMessage } from '@mmorpg/sdk';

const pet = c.object({
  id: c.u32,
  species: c.u32,
  rarity: c.string,
  name: c.string,
  skills: c.array(c.string),
  slots: c.u16,
  slotsUsed: c.u16,
  stats: c.array(c.object({ stat: c.string, value: c.f64 })),
  out: c.bool,
});

/** The pet window: every pet the character keeps and the upgrade rules. */
export const listMessage = defineMessage(
  'pets.list',
  c.object({
    pets: c.array(pet),
    upgradeCost: c.array(c.u16),
    successPercent: c.u16,
  }),
  { direction: 'server' },
);

export const noticeMessage = defineMessage(
  'pets.notice',
  c.object({
    messageKey: c.string,
    refused: c.bool,
    params: c.array(c.object({ key: c.string, value: c.string })),
  }),
  { direction: 'server' },
);

const limit = { perSecond: 2, burst: 4 };

export const openMessage = defineMessage('pets.open', c.empty, {
  direction: 'client',
  rateLimit: limit,
});
export const summonMessage = defineMessage('pets.summon', c.object({ pet: c.u32 }), {
  direction: 'client',
  rateLimit: limit,
});
export const dismissMessage = defineMessage('pets.dismiss', c.empty, {
  direction: 'client',
  rateLimit: limit,
});
export const renameMessage = defineMessage(
  'pets.rename',
  c.object({ pet: c.u32, name: c.string }),
  {
    direction: 'client',
    rateLimit: limit,
  },
);
export const upgradeMessage = defineMessage(
  'pets.upgrade',
  c.object({ pet: c.u32, size: c.u8, support: c.bool, saver: c.bool }),
  { direction: 'client', rateLimit: limit },
);
export const turnInMessage = defineMessage('pets.turn-in', c.object({ pet: c.u32 }), {
  direction: 'client',
  rateLimit: limit,
});

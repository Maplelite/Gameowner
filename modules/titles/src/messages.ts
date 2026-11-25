import { c, defineMessage } from '@mmorpg/sdk';

/** The character's titles: each earned one, and the one shown (0: none). */
export const stateMessage = defineMessage(
  'titles.state',
  c.object({
    shown: c.u32,
    titles: c.array(c.object({ id: c.u32, name: c.string, color: c.string, rule: c.string })),
  }),
  { direction: 'server' },
);

/** Shows an earned title under the name, or none (0). */
export const showMessage = defineMessage('titles.show', c.object({ title: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 6 },
});

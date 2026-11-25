import { c, defineMessage } from '@mmorpg/sdk';

/** The player's own statuses whenever they change: the buff bar (design 9.6). */
export const statusesMessage = defineMessage(
  'status-effects.list',
  c.object({
    statuses: c.array(c.object({ key: c.string, stacks: c.u8, remainingMs: c.u32 })),
  }),
  { direction: 'server' },
);

/** The player cancels one of their own cancellable statuses. */
export const cancelStatus = defineMessage('status-effects.cancel', c.object({ key: c.string }), {
  direction: 'client',
  rateLimit: { perSecond: 5, burst: 10 },
});

/**
 * How an entity's statuses look (B5.9b), to every client that sees it (the holder's own
 * too): when it comes into view and whenever its statuses change. Each status's key and
 * category, its colour (`#rrggbb`, empty for the category's), its looping effect (empty for
 * none), and whether it hides (stealth: drawn faded) or protects (invincible). An empty
 * list: nothing shows any more.
 */
export const statusLooksMessage = defineMessage(
  'status-effects.looks',
  c.object({
    entity: c.u32,
    statuses: c.array(
      c.object({
        key: c.string,
        category: c.string,
        tint: c.string,
        effect: c.string,
        stealth: c.bool,
        invincible: c.bool,
      }),
    ),
  }),
  { direction: 'server' },
);

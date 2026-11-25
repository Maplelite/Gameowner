import { c, defineMessage } from '@mmorpg/sdk';

/** The player uses a portal it stands by (design 6: the context button in range). */
export const usePortal = defineMessage('core-world.use-portal', c.object({ portal: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 5, burst: 10 },
});

/** The portal was not used: a reason code and a string key for the player. */
export const portalRefused = defineMessage(
  'core-world.portal-refused',
  c.object({ reason: c.string, messageKey: c.string }),
  { direction: 'server' },
);

/** Player-visible text for refused portals. */
export const PORTAL_STRINGS: Record<string, string> = {
  'core-world.portal.too_far': 'Step closer to the portal.',
  'core-world.portal.requirement_unmet': 'You cannot use this portal yet.',
  'core-world.portal.not_here': 'That portal is not on this map.',
  'core-world.portal.no_target': 'This portal leads nowhere right now.',
  'core-world.portal.dead': 'You cannot use a portal while you are down.',
};

/** What the loading screens and the phone prompt say (B3.10b): keys with their English. */
export const SCREEN_STRINGS: Record<string, string> = {
  'core-world.loading': 'Loading…',
  'core-world.loading.region': 'Loading {region}',
  'core-world.turn-phone': 'Turn your phone sideways to play.',
};

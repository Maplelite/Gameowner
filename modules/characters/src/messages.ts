import { c, defineMessage } from '@mmorpg/sdk';

/**
 * The player's own resources for the HUD bars (design 5.1, B5.9): each with its label,
 * colour and HUD slot (`characters.resource-def`), its value and maximum. On entering the
 * world and after a change; HP's value also comes from combat (`combat.health`), and the
 * newest of the two is right.
 */
export const resourcesMessage = defineMessage(
  'characters.resources',
  c.object({
    resources: c.array(
      c.object({
        key: c.string,
        label: c.string,
        color: c.string,
        slot: c.u8,
        value: c.u32,
        max: c.u32,
        /** A class bar's icon (a content asset hash, or empty) and whether it shows as pips (B5.12). */
        icon: c.string,
        pips: c.bool,
      }),
    ),
  }),
  { direction: 'server' },
);

/**
 * The player's level and EXP for the HUD's EXP bar (design 5.1, B5.9): on entering the
 * world and after each change. `expToNext` is 0 at the level cap.
 */
export const progressMessage = defineMessage(
  'characters.progress',
  c.object({ level: c.u16, exp: c.f64, expToNext: c.f64 }),
  { direction: 'server' },
);

/**
 * The player died (design 5.2.4, B5.9): the EXP the death cost (after the penalty
 * modifiers), where it will wake up (`town`, `spawn` or `here`), and how long until it
 * wakes up by itself (0: only when it asks). Sent once the EXP is taken, and again to a
 * client that takes over a dead character.
 */
export const deathMessage = defineMessage(
  'characters.died',
  c.object({ expLost: c.f64, place: c.string, autoMs: c.u32 }),
  { direction: 'server' },
);

/** The dead player asks to wake up (the death box's button, B5.9). */
export const respawnRequest = defineMessage('characters.respawn', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

/** What the death box says (B5.9), as string keys with their English. */
export const DEATH_STRINGS: Record<string, string> = {
  'characters.death.title': 'You have fallen.',
  'characters.death.exp_lost': 'You lost {exp} EXP.',
  'characters.death.no_loss': 'You lost no EXP.',
  'characters.death.wake.town': 'Wake up in town',
  'characters.death.wake.spawn': 'Wake up at the start of the map',
  'characters.death.wake.here': 'Wake up here',
  'characters.death.auto': 'You wake up by yourself in {seconds} s.',
};

import { z } from '@mmorpg/sdk';

/**
 * controls settings, per game in core_module_settings (B5.9g): the controller layout a
 * player starts with. Each slot names an action (the ids of the keys list: `attack`,
 * `interact`, `pickup`, `hotbar.1` to `hotbar.12`, `inventory`, `skills`, `target.cycle`,
 * `menu`, `settings` and the rest, and the controller-only `pad.quick.l`, `pad.quick.r`,
 * `pad.ok`, `pad.cancel`). Left empty, a slot keeps the engine's default (the one in its
 * description); `none` leaves it with no action. Players change their own in the game.
 */
const slot = (standard: string) =>
  z
    .string()
    .max(48)
    .regex(/^[A-Za-z0-9._-]*$/, 'an action id, such as attack or hotbar.3')
    .default('')
    .describe(
      standard === ''
        ? 'An action id, or none. Empty: nothing.'
        : `An action id, or none. Empty: ${standard}.`,
    );

const quick = (standard: Record<string, string>) =>
  z.object({
    a: slot(standard.a!),
    b: slot(standard.b!),
    x: slot(standard.x!),
    y: slot(standard.y!),
    up: slot(standard.up!),
    right: slot(standard.right!),
    down: slot(standard.down!),
    left: slot(standard.left!),
  });

export const settingsSchema = z.object({
  base: z
    .object({
      a: slot('attack'),
      b: slot('pad.cancel'),
      x: slot('pickup'),
      y: slot('interact'),
      lb: slot('target.cycle_back'),
      rb: slot('target.cycle'),
      lt: slot('pad.quick.l'),
      rt: slot('pad.quick.r'),
      back: slot('settings'),
      start: slot('menu'),
      l3: slot(''),
      r3: slot('target.clear'),
      up: slot('hotbar.1'),
      right: slot('hotbar.2'),
      down: slot('hotbar.3'),
      left: slot('hotbar.4'),
    })
    .prefault({})
    .describe(
      'The buttons on their own. A trigger or bumper holding pad.quick.l or pad.quick.r switches the face buttons (and the D-pad on Auto-Switch) to the L or R quick slots while it is held.',
    ),
  l: quick({
    a: 'hotbar.5',
    b: 'hotbar.6',
    x: 'hotbar.7',
    y: 'hotbar.8',
    up: 'inventory',
    right: 'skills',
    down: 'quests',
    left: 'party',
  })
    .prefault({})
    .describe('The L quick slots, used while the button holding pad.quick.l is held.'),
  r: quick({
    a: 'hotbar.9',
    b: 'hotbar.10',
    x: 'hotbar.11',
    y: 'hotbar.12',
    up: 'stats',
    right: 'equipment',
    down: 'friends',
    left: 'mail',
  })
    .prefault({})
    .describe('The R quick slots, used while the button holding pad.quick.r is held.'),
  dpad: z
    .enum(['auto', 'fixed'])
    .default('auto')
    .describe(
      'D-Pad Slots. Auto-Switch: the D-pad uses the quick slots of the trigger that is held, else its own. Fixed: the D-pad always uses its own.',
    ),
});

export type ControlsSettings = z.output<typeof settingsSchema>;

import { z } from '@mmorpg/sdk';

const color = (fallback: string) =>
  z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default(fallback);

/** players settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /** How often other modules' facts (party, guild) are read again, in milliseconds. */
  factsMs: z
    .number()
    .int()
    .min(200)
    .max(60_000)
    .default(1000)
    .describe('How often facts others add to a player (party, guild) are read again.'),
  /** What a player's "others may see my gear" is until the player says otherwise. */
  shareGear: z.boolean().default(true).describe('Players let others see their worn gear.'),
  /** The look of name tags (B7.6b). */
  nameTags: z
    .object({
      selfColor: color('#ffe9a8').describe('Name colour of your own character (#rrggbb).'),
      otherColor: color('#f4f1e8').describe('Name colour of other players (#rrggbb).'),
      partyColor: color('#7fd6ff').describe('Name colour of a player in your party (#rrggbb).'),
      friendColor: color('#8dff8d').describe('Name colour of a friend (#rrggbb).'),
      guildColor: color('#c9d6ff').describe('Colour of the guild line under a name (#rrggbb).'),
      textSize: z.number().int().min(8).max(24).default(11).describe('Text size in pixels.'),
      boxColor: color('#0c0e14').describe('Colour of the box behind a name (#rrggbb).'),
      boxOpacity: z
        .number()
        .min(0)
        .max(1)
        .default(0.62)
        .describe('How solid the box is: 0 is see-through, 1 is solid.'),
      showLevel: z.boolean().default(false).describe('Write the level before the name.'),
      showGuild: z.boolean().default(true).describe('Show the guild under the name.'),
      showMine: z.boolean().default(true).describe('Show your own name unless you hide it.'),
      showOthers: z
        .boolean()
        .default(true)
        .describe('Show other players’ names unless you hide them.'),
      showMonsters: z.boolean().default(true).describe('Show monster names unless you hide them.'),
    })
    .prefault({})
    .describe('How name tags look. Players can still hide names in their settings window.'),
  /** Staff roles: their own colours. First match in the list wins. */
  staff: z
    .array(
      z.object({
        role: z.string().min(1).max(40).describe('The account role (admin, gm, ...).'),
        textColor: color('#ffd24a').describe('Name colour of this role (#rrggbb).'),
        boxColor: color('#3a2a00').describe('Colour of the box behind the name (#rrggbb).'),
        badge: z.string().max(40).default('').describe('Badge id shown beside the name, or empty.'),
      }),
    )
    .default([
      { role: 'admin', textColor: '#ffd24a', boxColor: '#3a2a00', badge: '' },
      { role: 'gm', textColor: '#8dffb0', boxColor: '#0b3320', badge: '' },
      { role: 'designer', textColor: '#b8a2ff', boxColor: '#241a4a', badge: '' },
      { role: 'publisher', textColor: '#ffa2d0', boxColor: '#4a1a33', badge: '' },
    ])
    .describe(
      'Staff name colours. The first role in the list a player has decides. Others only get the colours, never the role.',
    ),
  /** Badges beside names (honor ranks and so on): on or off, and how each looks. */
  badgesOn: z.boolean().default(true).describe('Show badges beside names for the whole game.'),
  badges: z
    .array(
      z.object({
        id: z.string().min(1).max(40).describe('The badge id a module gives.'),
        label: z.string().max(40).default('').describe('Its name when hovered.'),
        text: z.string().max(3).default('').describe('A short mark drawn when there is no icon.'),
        icon: z.string().max(200).default('').describe('A picture from the asset library.'),
        color: color('#ffd24a').describe('Colour of the mark (#rrggbb).'),
      }),
    )
    .default([])
    .describe(
      'How each badge looks (per faction too: the faction rank badges give their own ids).',
    ),
});

export type PlayerSettings = z.output<typeof settingsSchema>;

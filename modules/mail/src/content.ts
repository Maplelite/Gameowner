import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

const KEY = /^[a-z][a-z0-9_.-]*$/;

/** What happens to mail nobody took when it expires. */
export const EXPIRE_RULES = ['delete', 'return'] as const;
export type ExpireRule = (typeof EXPIRE_RULES)[number];

/**
 * A mail template (design 2.22, `mail_templates`): the text and the gift of a system mail
 * that events and modules send by name (`mail.send`). Items are made when the player takes
 * them, from the definition, so a reward is never lost to a full bag or a changed roll.
 * `expire_days` 0: the setting's days.
 */
export const templates = defineContentType({
  id: 'mail.template',
  table: 'mail_templates',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().regex(KEY, 'lowercase letters, digits, . - and _, starting with a letter'),
    /** Who it is from, as the player reads it: a string key or a plain name. */
    sender: textKey().default(''),
    subject: textKey().default(''),
    body: textKey().default(''),
    gold: z.number().int().nonnegative().max(2_000_000_000).default(0),
    items: z
      .array(
        z.object({
          item: ref('items.item', z.number().int().positive()),
          quantity: z.number().int().positive().max(10_000).default(1),
        }),
      )
      .max(20)
      .default([]),
    expire_days: z.number().int().nonnegative().max(365).default(0),
    /** `delete`: gone at expiry. `return`: back to whoever the sender names (a quest giver). */
    on_expire: z.enum(EXPIRE_RULES).default('delete'),
  }),
});

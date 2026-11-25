import { z } from '@mmorpg/sdk';

/** security settings, per game in core_module_settings, edited in the editor. */
export const settingsSchema = z.object({
  /** How far back logins from one device or network are compared, in days. */
  sharedWindowDays: z
    .number()
    .positive()
    .default(30)
    .describe('How far back logins from one device or network are compared, in days.'),
  /** An account is flagged when this many accounts, itself included, used its device. */
  deviceAccounts: z
    .number()
    .int()
    .min(2)
    .default(2)
    .describe('Accounts on one device at which they are flagged for staff.'),
  /**
   * The same for a network address. Households, schools and phone networks share
   * addresses, so this is higher; it is a hint, never proof.
   */
  networkAccounts: z
    .number()
    .int()
    .min(2)
    .default(4)
    .describe('Accounts on one network address at which they are flagged (a hint, never proof).'),
  /** A connection in play this long without a break is flagged (a bot hint). */
  longSessionHours: z
    .number()
    .positive()
    .default(12)
    .describe('Hours in play without a break before a connection is flagged.'),
  /** How often long sessions are looked for. */
  longSessionCheckMinutes: z
    .number()
    .positive()
    .default(10)
    .describe('How often long sessions are looked for, in minutes.'),
  /** At most one stored write per connection and kind this often; more add to its count. */
  flagEverySeconds: z
    .number()
    .nonnegative()
    .default(5)
    .describe('At most one stored flag per connection and kind this often.'),
  /** Logins and reviewed or dismissed flags are deleted after this many days. */
  retentionDays: z
    .number()
    .positive()
    .default(90)
    .describe('Days logins and closed flags are kept.'),
});

export type SecuritySettings = z.output<typeof settingsSchema>;

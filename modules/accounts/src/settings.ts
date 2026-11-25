import { MIN_PASSWORD_LENGTH, serverLocal, z, type SettingsInfo } from '@mmorpg/sdk';
import { signInBoundSecrets, signInIssues, signInNotes, signInSchema } from './providers.js';

/** The development client's address: what `publicUrl` is until someone sets it. */
export const DEV_PUBLIC_URL = 'http://localhost:5173';

/**
 * The age below which each country asks for a parent's consent to an online service
 * (GDPR article 8), where it is above the general minimum. Defaults for the operator to
 * review against local law (owner, minimum-age: under 13 turned away, or under 16 where a
 * European country requires it; countries that set 14 or 15 use their own age).
 */
export const CONSENT_AGES: Record<string, number> = {
  AT: 14,
  BG: 14,
  CY: 14,
  ES: 14,
  IT: 14,
  LT: 14,
  CZ: 15,
  FR: 15,
  GR: 15,
  SI: 15,
  DE: 16,
  HR: 16,
  HU: 16,
  IE: 16,
  LI: 16,
  LU: 16,
  NL: 16,
  PL: 16,
  RO: 16,
  SK: 16,
};

/**
 * The second password's default (B9.0b): SECOND_PASSWORD when the environment sets it (the
 * deploy image makes it optional, so a demo's players go straight in), else required in
 * production.
 */
function secondPasswordDefault(): 'required' | 'optional' | 'off' {
  const set = process.env.SECOND_PASSWORD;
  if (set === 'required' || set === 'optional' || set === 'off') return set;
  if (set) throw new Error('SECOND_PASSWORD must be required, optional or off');
  return process.env.NODE_ENV === 'production' ? 'required' : 'optional';
}

/** accounts settings, stored per game in core_module_settings and edited in the editor. */
export const settingsSchema = z.object({
  minPasswordLength: z
    .number()
    .int()
    .min(8)
    .default(MIN_PASSWORD_LENGTH)
    .describe('The shortest password a player may choose.'),
  /**
   * Players confirm their email before they can log in. Off by default (owner, 30 October:
   * "Play first, plus Google"): they play at once and confirm later; until then they cannot
   * trade, send mail, use the auction house or the cash shop, or reset a password.
   */
  requireVerifiedEmail: z
    .boolean()
    .default(false)
    .describe(
      'Players confirm their email before they can log in. Off: they play at once, and until they confirm they cannot trade, send mail, use the auction house or cash shop, or reset a password.',
    ),
  /**
   * Whether an account must confirm its email (B3.1f; owner, 7 November: "If it isn't set up
   * don't require it"). `auto` asks for it only while the server's mail mode is `smtp`, read
   * at the moment it matters, so setting mail up later turns it back on. While it is not
   * asked for, staff roles count without a confirmed email (except with `off` while mail is
   * set up) and players get every feature that waits for confirmation. Each server's own: a game moved from a test server must not
   * turn it off on the live one.
   */
  emailConfirmation: serverLocal(
    z
      .enum(['auto', 'always', 'off'])
      .default('auto')
      .describe(
        'Confirming the email. auto: asked for only while the server sends mail (mail mode smtp). always: asked for. off: players are never asked, and staff roles are still held for a confirmed email while mail is set up. Before you turn it off, or set mail to log, check who holds a staff role without a confirmed email: it counts at once. While it is not asked for, whoever signs up first with the staff email gets the staff role, so sign up with it before you share the address.',
      ),
  ),
  /**
   * The versions of the terms and the privacy policy a player accepts (design 2.26.7, owner
   * launch-markets: a consent step from day one). Raise one when its text changes: players
   * accept it again before they next play.
   */
  termsVersion: z
    .string()
    .default('1')
    .describe('Raise it when the terms change: players accept them again.'),
  privacyVersion: z
    .string()
    .default('1')
    .describe('Raise it when the privacy policy changes: players accept it again.'),
  /**
   * What the legal pages and emails name (owner, game-name and legal-entity): the game, a
   * working title until the lore names it, and the operator, who fills in their own legal
   * name and contact. Nothing else in the engine names them.
   */
  legal: z
    .object({
      gameName: z
        .string()
        .default('Sample Realm')
        .describe('The game, as the legal pages and emails name it.'),
      /** The operator's legal name, shown on the policies (and later on receipts). */
      // The operator's own name, email and address stay on this server: they are personal data
      // and must not travel in a game file or be committed by Save to GitHub (H4b).
      operatorName: serverLocal(
        z.string().default('').describe('Your legal name or company, shown on the policies.'),
      ),
      contactEmail: serverLocal(
        z.string().default('').describe('Where players write about their data and the terms.'),
      ),
      /** A postal address, where the operator lists one. */
      address: serverLocal(z.string().default('').describe('A postal address, if you list one.')),
      /** The date the current versions took effect, as shown on the pages. */
      effectiveDate: z
        .string()
        .default('')
        .describe('When the current terms and policy took effect, as the pages show it.'),
      /** Days backups are kept (owner, backups-and-retention: 30), for the privacy policy. */
      backupDays: z
        .number()
        .int()
        .nonnegative()
        .default(30)
        .describe('Days backups are kept, as the privacy policy says.'),
      /**
       * The server's own address, for links on the pages (the store listing links to
       * `<siteUrl>/api/accounts/legal/privacy`). Empty: links on the same server.
       */
      // Each server's own address (B4.8b: it stays when a game moves to another server).
      siteUrl: serverLocal(
        z
          .string()
          .default('')
          .describe('The server address for links on the pages; empty: this server.'),
      ),
      /** Days a deleted character can be restored, for the policy (characters' recoveryDays). */
      characterDays: z
        .number()
        .nonnegative()
        .default(7)
        .describe('Days a deleted character can be restored, as the policy says.'),
    })
    .prefault({})
    .describe(
      'What the privacy policy, the terms and the emails name. Empty fields show as not filled in yet.',
    ),
  /**
   * The age check at sign-up (owner, minimum-age): a neutral birth-date question. Younger
   * players are turned away; nothing else is limited. Only that the check passed is stored.
   */
  minimumAge: z
    .number()
    .int()
    .min(0)
    .max(30)
    .default(13)
    .describe('Younger players are turned away at sign-up.'),
  /** A higher age per country (ISO code), where the law sets one. */
  minimumAgeByCountry: z
    .record(z.string(), z.number().int().min(0).max(30))
    .default(CONSENT_AGES)
    .describe('A higher minimum age by country code, where the law sets one.'),
  /** A browser that was turned away waits this long before it may try again. */
  ageRetryHours: z
    .number()
    .nonnegative()
    .default(24)
    .describe('Hours a browser that was turned away waits before it may try again.'),
  /**
   * Days a player can still keep a deleted account by signing in (design 2.26.7: 30). With
   * backups kept 30 days, deleted data is gone from them within 60 (owner,
   * backups-and-retention); a longer window breaks that promise.
   */
  deletionDays: z
    .number()
    .positive()
    .default(30)
    .describe('Days a player can still keep a deleted account by signing in.'),
  /** How long an emailed deletion link works (the request from the web page). */
  deletionLinkMinutes: z
    .number()
    .positive()
    .default(60)
    .describe('Minutes an emailed deletion link works.'),
  sessionDays: z.number().positive().default(30).describe('Days a sign-in lasts.'),
  /** A session older than this gets a fresh token on its next rotation request. */
  rotateAfterMinutes: z
    .number()
    .positive()
    .default(60)
    .describe('Minutes before a session gets a fresh token.'),
  ticketSeconds: z
    .number()
    .int()
    .positive()
    .default(60)
    .describe('Seconds the game has to connect with its ticket.'),
  verifyHours: z
    .number()
    .positive()
    .default(48)
    .describe('Hours an email confirmation link works.'),
  resetMinutes: z.number().positive().default(30).describe('Minutes a password reset link works.'),
  /**
   * Failures before delays start, and the longest delay (design 2.26.7: growing delays).
   * Each server's own (B4.8b): a test server that raised them does not lower live's guard.
   */
  freeFailures: serverLocal(
    z.number().int().nonnegative().default(5).describe('Failed logins before the waits start.'),
  ),
  maxLockSeconds: serverLocal(
    z
      .number()
      .int()
      .positive()
      .default(900)
      .describe('The longest wait after failed logins, in seconds.'),
  ),
  /**
   * Staff roles: they count only in a session that passed two-factor where it is required
   * (design 2.26.7; required in production, off in development, by default, questionnaire:
   * totp), and only once the account confirmed its email (B3.1c: playing first must not
   * hand a role granted by email to whoever registered that address).
   */
  // Security switches and addresses are each server's own (B4.8b): a game moved from a
  // test server never turns them off on the live one. A role left out of this list counts
  // with no confirmed email and no authenticator code, so the list is one of them.
  totpRoles: serverLocal(
    z
      .array(z.string())
      .default(['admin', 'gm', 'designer', 'publisher'])
      .describe(
        'Staff roles: they count only for a confirmed email (where confirmation is asked for), and after an authenticator code at login where that is required.',
      ),
  ),
  totpRequired: serverLocal(
    z
      .boolean()
      .default(process.env.TWO_STEP !== 'off' && process.env.NODE_ENV === 'production')
      .describe(
        'Staff roles need the authenticator code (on in production by default, off with TWO_STEP=off). The settings screen needs it too, unless TWO_STEP=off.',
      ),
  ),
  /**
   * Trusted devices (B3.1e; owner, 7 November: "allow devices to become trusted for users.
   * Don't require it if they are using from trusted device"). A person who enters their
   * authenticator code can trust the browser for this many days, and is then not asked for
   * the code there. 0 turns the feature off. It ends earlier when the password changes,
   * two-step is turned off or reset, the account is locked or deleted, or the device is
   * removed. Each server's own: a test server's choice must not loosen the live one.
   */
  trustedDeviceDays: serverLocal(
    z
      .number()
      .int()
      .min(0)
      .max(365)
      .default(30)
      .describe(
        'Days a browser stays trusted after its owner enters the authenticator code and ticks "Trust this device". 0: the feature is off.',
      ),
  ),
  /**
   * Staff roles that always need the code (default none): on a trusted device they do not
   * count until the code is entered in that session.
   */
  trustCodeRoles: serverLocal(
    z
      .array(z.string())
      .default([])
      .describe(
        'Staff roles that always need the authenticator code, even on a trusted device (none by default).',
      ),
  ),
  /**
   * The second password asked at character select (owner, 30 October; like MapleStory's
   * PIC): once per session, before playing or deleting a character, and reset by email.
   * 'required' makes every player set one before playing; 'optional' asks only players who
   * set one; 'off' never asks. Required in production and optional in development, by
   * default, as two-factor is for staff; SECOND_PASSWORD in the environment sets another.
   */
  secondPassword: serverLocal(
    z
      .enum(['required', 'optional', 'off'])
      .default(secondPasswordDefault())
      .describe('The second password at character select (required in production by default).'),
  ),
  secondPasswordMinLength: z.number().int().min(4).default(6).describe('Its shortest length.'),
  secondPasswordMaxLength: z
    .number()
    .int()
    .min(4)
    .max(128)
    .default(16)
    .describe('Its longest length.'),
  /**
   * Absolute base URL for links in emails, and for the sign-in providers' redirect addresses.
   * PUBLIC_URL in the environment when no value is saved (B9.0b: a deployed server, where
   * the server entry reads Railway's domain into it), else the development client.
   */
  publicUrl: serverLocal(
    z
      .string()
      .default((process.env.PUBLIC_URL || DEV_PUBLIC_URL).replace(/\/+$/, ''))
      .describe(
        'The address of the game for links in emails and sign-in redirects, for example https://play.example.com.',
      ),
  ),
  emailSignIn: z
    .boolean()
    .default(true)
    .describe(
      'Email and password sign-in and sign-up. Turn it off to let players in only with the other sign-ins (it cannot be turned off while none of them is on).',
    ),
  // Sign-in providers are set up per server: their redirect addresses name it.
  signIn: serverLocal(signInSchema),
  /** Secure cookies need HTTPS; development runs on plain HTTP. */
  secureCookies: serverLocal(
    z
      .boolean()
      .default(process.env.NODE_ENV === 'production')
      .describe(
        'Sign-in cookies only over HTTPS (on in production by default). On a plain-HTTP server it signs everyone out.',
      ),
  ),
});

export type AccountSettings = z.output<typeof settingsSchema>;

/** What the settings screen shows beyond the schema: sign-in providers' secrets and notes. */
export const settingsInfo: SettingsInfo<AccountSettings> = {
  boundSecrets: signInBoundSecrets,
  notes: (s) => signInNotes(s.publicUrl),
  check: (s) => signInIssues(s.signIn, s.emailSignIn),
};

/**
 * Where the game's pages are, for the links in emails and the sign-in returns: the public
 * address, with `/play` after it when the website is at the front of it (W0w; `/client` before
 * 13 November, which the server redirects to `/play`). The API paths
 * (the sign-in providers' redirect addresses) stay on the plain address.
 */
export function gameAddress(publicUrl: string, website: boolean): string {
  return `${publicUrl.replace(/\/+$/, '')}${website ? '/play' : ''}`;
}

/**
 * L16: the page an account mail opens (confirm, reset, delete, second password). Where the
 * website is at the front of the address (the hub, a game with a website) it is the website's own
 * account page, `/#/account/<kind>`, the same page everywhere; a game without a website keeps
 * the game client's page.
 */
export function accountPage(
  publicUrl: string,
  website: boolean,
  kind: string,
  token: string,
): string {
  const query = `token=${encodeURIComponent(token)}`;
  return website
    ? `${publicUrl.replace(/\/+$/, '')}/#/account/${kind}?${query}`
    : `${gameAddress(publicUrl, false)}/account/${kind}?${query}`;
}

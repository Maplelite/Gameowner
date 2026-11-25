import { disconnectAccount } from './disconnect.js';
import { timingSafeEqual } from 'node:crypto';
import {
  ageCheck,
  base32Decode,
  hashPassword,
  hashToken,
  newToken,
  newTotpSecret,
  standardEvents,
  totp,
  verifyPassword,
  verifyPasswordOrDummy,
  z,
  type AuthResult,
  type HttpSession,
  type ModuleContext,
} from '@mmorpg/sdk';
import { isProviderId, providerOf } from './providers.js';
import { runtimeOf } from './runtime.js';
import { accountPage, settingsSchema, type AccountSettings } from './settings.js';
import { TrustService, type EndedTrust, type Trusted } from './trust.js';

export type AccountError =
  | 'invalid_email'
  | 'weak_password'
  | 'terms_required'
  | 'email_taken'
  | 'invalid_credentials'
  | 'locked'
  | 'unverified'
  | 'totp_required'
  | 'totp_invalid'
  | 'invalid_token'
  | 'second_password_required'
  | 'second_password_unset'
  | 'second_password_invalid'
  | 'second_password_weak'
  | 'second_password_same'
  | 'second_password_kept'
  | 'second_password_off'
  | 'privacy_required'
  | 'invalid_birth_date'
  | 'invalid_country'
  | 'age_refused'
  | 'consent_required'
  | 'deletion_pending'
  | 'not_deleting'
  | 'email_unconfirmed'
  | 'sign_in_failed'
  | 'sign_in_cancelled'
  | 'provider_unavailable'
  | 'sign_in_expired'
  | 'provider_unknown'
  | 'password_sign_in_off'
  | 'identity_taken'
  | 'provider_linked'
  | 'not_linked'
  | 'last_sign_in'
  | 'totp_used';

/** Why a session may not play or delete a character yet (B3.1b). */
export type SecondPasswordRefusal = 'second_password_required' | 'second_password_unset';

/** Where an account stands with its second password, for the character select screen. */
export interface SecondPasswordState {
  mode: AccountSettings['secondPassword'];
  /** The account has one. */
  set: boolean;
  /** This session typed it (or needs none). */
  passed: boolean;
}

export class AccountFailure extends Error {
  constructor(
    readonly code: AccountError,
    readonly retryAfterSeconds?: number,
    /** Values for the message's {placeholders}. */
    readonly params?: Record<string, string | number>,
  ) {
    super(code);
  }
}

/** A staff role that does not count yet, and what it waits for (B3.1f). */
export interface HeldBack {
  role: string;
  waitingFor: ('email' | 'two-step')[];
}

export interface RolesState {
  /** The roles that count in this session. */
  roles: string[];
  heldBack: HeldBack[];
}

export interface SessionInfo {
  token: string;
  expiresAt: Date;
  mfa: boolean;
  /** Set when the account is being deleted: when it goes for good unless the player keeps it. */
  purgeAfter?: Date;
  /** The browser was just trusted (B3.1e): the route sets the trust cookie. */
  trust?: Trusted;
}

/** What a player accepts at sign-up and again after a version changes (design 2.26.7). */
export interface ConsentState {
  terms: string;
  privacy: string;
  /** The account accepted older versions: it accepts these before it plays again. */
  needed: boolean;
}

/** The answers of the sign-up form that are not the email and password (B3.2b). */
export interface SignUpAnswers {
  acceptTerms: string;
  acceptPrivacy: string;
  /** YYYY-MM-DD. Only checked, never stored. */
  birthDate: string;
  /** ISO 3166-1 alpha-2, for the country's minimum age. Only checked, never stored. */
  country: string;
}

const email = z.string().trim().toLowerCase().email().max(254);

export type TokenKind = 'verify' | 'reset' | 'second-password' | 'delete';

/** What a password reset removed because it was set up before the email was confirmed. */
export interface ResetRemoved {
  /** The linked sign-ins, by their labels. */
  signIns: string[];
  secondPassword: boolean;
  authenticator: boolean;
}

/** What an account being deleted can still reach over HTTP: its profile, and keeping it. */
const KEEP_ROUTES = new Set(['/api/accounts/me', '/api/accounts/delete/cancel']);
/** At most one deletion link per account in this many minutes. */
const DELETION_MAIL_MINUTES = 5;

type SessionRow = {
  id: number;
  account_id: number;
  mfa: boolean;
  age: number;
  email: string;
  verified: boolean;
  deletion_requested_at: Date | null;
  ip: string | null;
  user_agent: string | null;
  device_id: string | null;
  second_password_at: Date | null;
  second_password_hash: string | null;
  /** Its two-step came from a trusted device, not from a code (B3.1e). */
  mfa_trusted: boolean;
};

/**
 * Account logic (design 2.7, 2.26.7), separate from HTTP so it can be tested and reused.
 * Tokens are random; only their SHA-256 hashes are stored.
 */
export class AccountService {
  /** Browsers trusted after the authenticator code (B3.1e). */
  readonly trust: TrustService;

  constructor(private readonly ctx: ModuleContext) {
    this.trust = new TrustService(ctx);
  }

  settings(): Promise<AccountSettings> {
    return this.ctx.settings.get(settingsSchema);
  }

  /**
   * Creates an account. The player accepts the current terms and privacy policy and passes
   * the age check; a browser that was turned away (`refusedBefore`) is turned away again.
   */
  async register(
    input: { email: string; password: string; refusedBefore?: boolean } & SignUpAnswers,
  ): Promise<number> {
    const s = await this.settings();
    if (!s.emailSignIn) throw new AccountFailure('password_sign_in_off');
    const addr = email.safeParse(input.email);
    if (!addr.success) throw new AccountFailure('invalid_email');
    if (input.password.length < s.minPasswordLength) throw new AccountFailure('weak_password');
    if (input.acceptTerms !== s.termsVersion) throw new AccountFailure('terms_required');
    if (input.acceptPrivacy !== s.privacyVersion) throw new AccountFailure('privacy_required');
    if (input.refusedBefore) throw new AccountFailure('age_refused');
    this.checkAge(input.birthDate, input.country, s);
    const passwordHash = await hashPassword(input.password);
    const rows = await this.ctx.db.query<{ id: number }>(
      `INSERT INTO accounts_accounts (game_id, email, password_hash, terms_version, terms_accepted_at,
         privacy_version, privacy_accepted_at, age_checked_at)
       VALUES ($1, $2, $3, $4, now(), $5, now(), now())
       ON CONFLICT DO NOTHING RETURNING id`,
      [this.ctx.gameId, addr.data, passwordHash, s.termsVersion, s.privacyVersion],
    );
    if (rows.length === 0) throw new AccountFailure('email_taken');
    const id = rows[0]!.id;
    await this.sendToken(id, addr.data, 'verify', s.verifyHours * 60, s);
    return id;
  }

  /**
   * The age check at sign-up (owner, minimum-age): the player's age on today's date (UTC)
   * must reach the country's minimum, else the general one. Every way to create an account
   * calls this (B3.1c's sign-in with Google and Discord too). Nothing is stored.
   */
  checkAge(birthDate: string, country: string, s: AccountSettings, today = new Date()): void {
    const refused = ageCheck(birthDate, country, s, today);
    if (refused) throw new AccountFailure(refused);
  }

  /** Mails a single-use link of `kind` (also the sign-in flows' confirmation mail). */
  async sendToken(
    accountId: number,
    to: string,
    kind: TokenKind,
    minutes: number,
    s: AccountSettings,
    mailKind: string = kind,
  ): Promise<void> {
    const token = newToken();
    await this.ctx.db.query(
      `INSERT INTO accounts_tokens (token_hash, account_id, kind, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
      [hashToken(token), accountId, kind, minutes],
    );
    const link = accountPage(s.publicUrl, this.ctx.website, kind, token);
    await this.mail(to, mailKind, { link }, s);
  }

  /** What the mails call the game. */
  mailName(s: AccountSettings): string {
    return s.legal.gameName;
  }

  /** Sends one of the module's mails; the game's name comes from the settings. */
  async mail(
    to: string,
    kind: string,
    params: Record<string, string | number>,
    s: AccountSettings,
  ): Promise<void> {
    const all = { ...params, game: this.mailName(s) };
    await this.ctx.mailer.send({
      to,
      subject: this.ctx.strings.t(`accounts.mail.${kind}.subject`, all),
      text: this.ctx.strings.t(`accounts.mail.${kind}.body`, all),
    });
  }

  /** Marks a single-use token used and returns its account, or fails. */
  private async consumeToken(token: string, kind: TokenKind): Promise<number> {
    const rows = await this.ctx.db.query<{ account_id: number }>(
      `UPDATE accounts_tokens SET used_at = now()
       WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now()
       RETURNING account_id`,
      [hashToken(token), kind],
    );
    if (rows.length === 0) throw new AccountFailure('invalid_token');
    return rows[0]!.account_id;
  }

  async verifyEmail(token: string): Promise<void> {
    await this.confirmed(await this.consumeToken(token, 'verify'));
  }

  /**
   * The account's email is confirmed (B3.1c): by its link, the console, or a provider that
   * vouches for it. Trading, mail, the auction house, the cash shop and password resets
   * open for it.
   */
  async confirmed(accountId: number): Promise<void> {
    const rows = await this.ctx.db.query(
      `UPDATE accounts_accounts SET email_verified_at = now()
       WHERE id = $1 AND email_verified_at IS NULL RETURNING id`,
      [accountId],
    );
    if (rows.length > 0) this.announceConfirmed(accountId);
    else runtimeOf(this.ctx).verified.set(accountId, true);
  }

  /** Tells the check and other modules that the account's email was just confirmed. */
  announceConfirmed(accountId: number): void {
    runtimeOf(this.ctx).verified.set(accountId, true);
    this.ctx.events.emit(standardEvents.accountEmailConfirmed, { accountId });
  }

  /**
   * Whether this server asks for a confirmed email (B3.1f): always, or never, or with
   * `auto` only while its mail mode is `smtp`. The mail mode is read each time, so setting
   * mail up later turns confirmation back on.
   */
  confirmationRequired(s: AccountSettings): boolean {
    if (s.emailConfirmation === 'auto') return this.ctx.mailer.mode === 'smtp';
    return s.emailConfirmation === 'always';
  }

  /**
   * Whether staff roles ask for a confirmed email: wherever confirmation is asked for, and
   * always while mail is set up (smtp), even with `off`: the setting lifts the player
   * features, never the gate on a staff role while a stranger could have registered the
   * address first and the real owner can still be mailed.
   */
  staffConfirmationRequired(s: AccountSettings): boolean {
    return this.confirmationRequired(s) || this.ctx.mailer.mode === 'smtp';
  }

  /**
   * Whether a staff role granted now would count as far as the email goes: the account's
   * email is confirmed, or staff roles do not ask for that. Nothing is parked on an
   * unconfirmed account that would switch on when confirmation stops being asked for.
   */
  async staffEmailOk(accountId: number): Promise<boolean> {
    const s = await this.settings();
    const [row] = await this.ctx.db.query<{ verified: boolean }>(
      `SELECT email_verified_at IS NOT NULL AS verified FROM accounts_accounts
       WHERE id = $1 AND deleted_at IS NULL`,
      [accountId],
    );
    return !!row && (row.verified || !this.staffConfirmationRequired(s));
  }

  /**
   * Whether the account counts as confirmed (B3.1c): trading, mail, the auction house and
   * the cash shop ask this before they let an account act. Refuse with
   * `accounts.error.email_unconfirmed`. Where confirmation is not asked for (B3.1f), every
   * account that exists counts.
   */
  async isVerified(accountId: number): Promise<boolean> {
    const s = await this.settings();
    const [row] = await this.ctx.db.query<{ verified: boolean }>(
      `SELECT email_verified_at IS NOT NULL AS verified FROM accounts_accounts
       WHERE id = $1 AND deleted_at IS NULL`,
      [accountId],
    );
    const verified = !!row && (row.verified || !this.confirmationRequired(s));
    runtimeOf(this.ctx).verified.set(accountId, verified);
    return verified;
  }

  /**
   * Fills the `accounts.verified` memory for these accounts, as at start after a reload
   * for the players still connected (design 2.26.5: memory is only a cache). Returns the
   * accounts whose email is really confirmed.
   */
  async loadVerified(accountIds: number[]): Promise<Set<number>> {
    const confirmed = new Set<number>();
    if (accountIds.length === 0) return confirmed;
    const asked = this.confirmationRequired(await this.settings());
    const rows = await this.ctx.db.query<{ id: number; verified: boolean }>(
      `SELECT id, email_verified_at IS NOT NULL AS verified FROM accounts_accounts
       WHERE id = ANY($1) AND deleted_at IS NULL`,
      [accountIds],
    );
    for (const r of rows) {
      runtimeOf(this.ctx).verified.set(r.id, r.verified || !asked);
      if (r.verified) confirmed.add(r.id);
    }
    return confirmed;
  }

  /**
   * Reads again whether the players in the game confirmed their email (a job, each
   * minute): a confirmation made by another process, such as the console's
   * `accounts.verify`, reaches this one, and `account.email-confirmed` goes out here too.
   */
  async refreshVerified(): Promise<void> {
    const memory = runtimeOf(this.ctx).verified;
    const ids = [
      ...new Set(
        this.ctx.connections
          .list()
          .map((c) => c.session.accountId)
          .filter((id): id is number => typeof id === 'number'),
      ),
    ];
    const unconfirmed = ids.filter((id) => memory.get(id) === false);
    const confirmedAt = await this.loadVerified(ids);
    for (const id of unconfirmed) {
      // Only a real confirmation is announced, not confirmation ceasing to be asked for.
      if (confirmedAt.has(id)) {
        this.ctx.events.emit(standardEvents.accountEmailConfirmed, { accountId: id });
      }
    }
  }

  /** A fresh confirmation link, for a player who lost the first (play first, B3.1c). */
  async resendVerification(accountId: number): Promise<boolean> {
    const s = await this.settings();
    const [a] = await this.ctx.db.query<{ email: string }>(
      'SELECT email FROM accounts_accounts WHERE id = $1 AND email_verified_at IS NULL',
      [accountId],
    );
    if (!a) return false;
    await this.sendToken(accountId, a.email, 'verify', s.verifyHours * 60, s);
    return true;
  }

  /**
   * Always succeeds from the caller's view, so it does not reveal which emails exist. Only
   * a confirmed email gets a reset link (B3.1c): an unconfirmed one may be mistyped, or someone
   * else's. Where confirmation is asked, an unconfirmed account gets a fresh confirmation link
   * instead (L16): playing first, a player who never confirmed and forgot the password is not
   * locked out for good; after confirming, Forgot works.
   */
  async forgotPassword(address: string): Promise<void> {
    const s = await this.settings();
    const addr = email.safeParse(address);
    if (!addr.success) return;
    const asked = this.confirmationRequired(s);
    const rows = await this.ctx.db.query<{ id: number; email: string; confirmed: boolean }>(
      `SELECT id, email, email_verified_at IS NOT NULL AS confirmed FROM accounts_accounts
       WHERE game_id = $1 AND lower(email) = $2 AND deleted_at IS NULL`,
      [this.ctx.gameId, addr.data],
    );
    const a = rows[0];
    if (!a) return;
    if (a.confirmed || !asked) await this.sendToken(a.id, a.email, 'reset', s.resetMinutes, s);
    else await this.sendToken(a.id, a.email, 'verify', s.verifyHours * 60, s, 'verify-forgot');
  }

  /**
   * Sets a new password and signs out every session and game connection. An account that
   * signs in only with a provider sets its first password this way. The link proves the
   * email's owner, and whoever registered the address first may not be them (B3.1c, play
   * first): what was set up before the email was confirmed (linked sign-ins, the second
   * password, an authenticator app) goes, as when a provider claims the account. Returns
   * what went.
   */
  async resetPassword(token: string, password: string): Promise<ResetRemoved> {
    const s = await this.settings();
    if (password.length < s.minPasswordLength) throw new AccountFailure('weak_password');
    const id = await this.consumeToken(token, 'reset');
    if (!(await this.isVerified(id))) throw new AccountFailure('invalid_token');
    const passwordHash = await hashPassword(password);
    let newlyConfirmed = false;
    let endedTrust: EndedTrust = { devices: [], signedOut: [] };
    const removed = await this.ctx.db.transaction(async (tx) => {
      // The link proves the mailbox: confirm the email first, so what was set up before it
      // (by whoever registered the address first) goes below, where confirmation is not asked
      // for as well as where it is.
      const [was] = await tx.query<{ unconfirmed: boolean }>(
        'SELECT email_verified_at IS NULL AS unconfirmed FROM accounts_accounts WHERE id = $1 FOR UPDATE',
        [id],
      );
      if (was?.unconfirmed === true) {
        await tx.query('UPDATE accounts_accounts SET email_verified_at = now() WHERE id = $1', [
          id,
        ]);
        newlyConfirmed = true;
      }
      const [a] = await tx.query<{ second: boolean; totp: boolean }>(
        `SELECT coalesce(second_password_hash IS NOT NULL
             AND second_password_set_at < email_verified_at, false) AS second,
           coalesce(totp_enabled_at < email_verified_at, false) AS totp
         FROM accounts_accounts WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const gone = await tx.query<{ provider: string }>(
        `DELETE FROM accounts_identities i USING accounts_accounts a
         WHERE a.id = i.account_id AND i.account_id = $1 AND i.created_at < a.email_verified_at
         RETURNING i.provider`,
        [id],
      );
      await tx.query(
        `UPDATE accounts_accounts SET password_hash = $2,
           second_password_hash = CASE WHEN $3 THEN NULL ELSE second_password_hash END,
           second_password_set_at = CASE WHEN $3 THEN NULL ELSE second_password_set_at END,
           totp_secret = CASE WHEN $4 THEN NULL ELSE totp_secret END,
           totp_enabled_at = CASE WHEN $4 THEN NULL ELSE totp_enabled_at END
         WHERE id = $1`,
        [id, passwordHash, a?.second === true, a?.totp === true],
      );
      await tx.query(
        'DELETE FROM accounts_tickets t USING accounts_sessions x WHERE x.id = t.session_id AND x.account_id = $1',
        [id],
      );
      await tx.query(
        'UPDATE accounts_sessions SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL',
        [id],
      );
      // Sign-ins on their way could link a provider or finish at its code afterwards.
      await tx.query('DELETE FROM accounts_oauth_states WHERE account_id = $1', [id]);
      await tx.query('DELETE FROM accounts_oauth_pending WHERE account_id = $1', [id]);
      // A new password ends every trusted device (B3.1e), in the same transaction: each asks
      // for the code again.
      endedTrust = await this.trust.endIn(tx, id);
      return {
        signIns: gone.map((r) => this.providerLabel(s, r.provider)),
        secondPassword: a?.second === true,
        authenticator: a?.totp === true,
      };
    });
    if (newlyConfirmed) this.announceConfirmed(id);
    await this.trust.ended(id, 'password-changed', endedTrust);
    disconnectAccount(this.ctx, id, 'password_reset', 'accounts.disconnect.reset');
    await this.clearFailures([`email:${(await this.emailOf(id)) ?? ''}`, `second-password:${id}`]);
    if (removed.signIns.length > 0 || removed.secondPassword || removed.authenticator) {
      await this.ctx.audit.write({
        actor: `account:${id}`,
        action: 'password-reset.cleared',
        target: `account:${id}`,
        data: removed,
      });
      this.ctx.log.info('a password reset removed what was set up before the email was confirmed', {
        accountId: id,
      });
    }
    return removed;
  }

  private providerLabel(s: AccountSettings, id: string): string {
    return isProviderId(id) ? providerOf(s.signIn, id).label : id;
  }

  private async emailOf(id: number): Promise<string | undefined> {
    const rows = await this.ctx.db.query<{ email: string }>(
      'SELECT email FROM accounts_accounts WHERE id = $1',
      [id],
    );
    return rows[0]?.email.toLowerCase();
  }

  // ------------------------------------------------------------ login and rate limits

  /** Seconds the keys are still locked for (also the sign-in flows). */
  async lockedFor(keys: string[]): Promise<number> {
    const rows = await this.ctx.db.query<{ wait: number }>(
      `SELECT ceil(extract(epoch FROM locked_until - now()))::int AS wait FROM accounts_login_attempts
       WHERE key = ANY($1) AND locked_until > now()`,
      [keys],
    );
    return Math.max(0, ...rows.map((r) => r.wait));
  }

  async recordFailure(keys: string[], s: AccountSettings): Promise<void> {
    for (const key of keys) {
      // Each failure past the free ones doubles the delay, up to the maximum.
      await this.ctx.db.query(
        `INSERT INTO accounts_login_attempts (key, failures, updated_at) VALUES ($1, 1, now())
         ON CONFLICT (key) DO UPDATE SET failures = accounts_login_attempts.failures + 1, updated_at = now(),
           locked_until = CASE WHEN accounts_login_attempts.failures + 1 > $2
             THEN now() + make_interval(secs => least($3, power(2, accounts_login_attempts.failures + 1 - $2)))
             ELSE accounts_login_attempts.locked_until END`,
        [key, s.freeFailures, s.maxLockSeconds],
      );
    }
  }

  async clearFailures(keys: string[]): Promise<void> {
    await this.ctx.db.query('DELETE FROM accounts_login_attempts WHERE key = ANY($1)', [keys]);
  }

  async login(input: {
    email: string;
    password: string;
    totp?: string;
    ip: string;
    userAgent?: string;
    /** The device this browser signs in from (a hash of its device cookie). */
    deviceId?: string;
    /** The browser's trust token (B3.1e): with a trusted device, no code is asked. */
    trust?: string;
    /** The code was typed with "Trust this device" ticked (B3.1e). */
    trustDevice?: boolean;
  }): Promise<SessionInfo> {
    const s = await this.settings();
    if (!s.emailSignIn) throw new AccountFailure('password_sign_in_off');
    const addr = (email.safeParse(input.email).data ?? input.email).toLowerCase();
    const keys = [`email:${addr}`, `ip:${input.ip}`];
    const wait = await this.lockedFor(keys);
    if (wait > 0) throw new AccountFailure('locked', wait);
    const rows = await this.ctx.db.query<{
      id: number;
      password_hash: string | null;
      email_verified_at: Date | null;
      totp_secret: string | null;
      totp_enabled_at: Date | null;
      purge_after: Date | null;
    }>(
      `SELECT id, password_hash, email_verified_at, totp_secret, totp_enabled_at,
         deletion_requested_at + make_interval(secs => $3) AS purge_after
       FROM accounts_accounts
       WHERE game_id = $1 AND lower(email) = $2 AND deleted_at IS NULL`,
      [this.ctx.gameId, addr, s.deletionDays * 86_400],
    );
    const account = rows[0];
    // An account with no password (it signs in with a provider) fails as a wrong one does.
    const ok = await verifyPasswordOrDummy(account?.password_hash, input.password);
    if (!account || !ok) {
      await this.failed(keys, account?.id, s);
      throw new AccountFailure('invalid_credentials');
    }
    // Only where confirmation is asked for (B3.1f): else no one could sign in.
    if (s.requireVerifiedEmail && !account.email_verified_at && this.confirmationRequired(s))
      throw new AccountFailure('unverified');
    // Owner, 6 November: a server hosted by one person on their own computer can turn two-step
    // sign-in off (TWO_STEP=off, docs/host-on-pc.md): no code is asked and the password counts.
    const twoStepOff = process.env.TWO_STEP === 'off';
    let mfa = twoStepOff;
    let trusted = false;
    let typed = false;
    if (!twoStepOff && account.totp_enabled_at && account.totp_secret) {
      if (!input.totp && (await this.trust.check(account.id, input.deviceId, input.trust))) {
        // A trusted device (B3.1e): the password is enough there.
        trusted = true;
      } else {
        if (!input.totp) {
          throw new AccountFailure('totp_required', undefined, {
            trustDays: s.trustedDeviceDays,
          });
        }
        const used = await this.useCode(account.id, account.totp_secret, input.totp);
        if (used === 'wrong') {
          await this.failed(keys, account.id, s, true);
          throw new AccountFailure('totp_invalid');
        }
        if (used === 'used') throw new AccountFailure('totp_used');
        typed = true;
      }
      mfa = true;
    }
    await this.clearFailures(keys);
    const from = {
      ip: input.ip,
      userAgent: input.userAgent,
      deviceId: input.deviceId,
      trust: input.trust,
      mfaTrusted: trusted,
    };
    const session = await this.startSession(account.id, mfa, from, account.purge_after);
    if (typed && input.trustDevice) {
      const trust = await this.trust.add(account.id, from);
      if (trust) return { ...session, trust };
    }
    return session;
  }

  /**
   * A failed sign-in step: it counts toward the delays. With `wrongCode` (the password was
   * right, the authenticator code was not) an account the delays lock loses its trusted
   * devices (B3.1e), so a lock on guessed codes is not got around by a trusted browser. A
   * lock from wrong passwords does not: trust only ever replaces the code, never the
   * password, and a stranger could otherwise sign the owner out by guessing.
   */
  async failed(
    keys: string[],
    accountId: number | undefined,
    s: AccountSettings,
    wrongCode = false,
  ): Promise<void> {
    await this.recordFailure(keys, s);
    if (wrongCode && accountId !== undefined && (await this.lockedFor([keys[0]!])) > 0) {
      await this.trust.endAll(accountId, 'locked');
    }
  }

  /**
   * A session for an account that proved who it is, with a password or a provider
   * (B3.1c): `account.signed-in` goes out with its address and device, and an account
   * being deleted learns when it goes (it signs in only to be kept or signed out again).
   */
  async startSession(
    accountId: number,
    mfa: boolean,
    from: { ip: string; userAgent?: string; deviceId?: string; mfaTrusted?: boolean },
    purgeAfter?: Date | null,
  ): Promise<SessionInfo> {
    const s = await this.settings();
    const session = await this.createSession(accountId, mfa, s, from);
    this.ctx.events.emit(standardEvents.accountSignedIn, {
      accountId,
      remoteAddress: from.ip,
      deviceId: from.deviceId ?? null,
    });
    if (purgeAfter === undefined) {
      const [row] = await this.ctx.db.query<{ purge_after: Date | null }>(
        `SELECT deletion_requested_at + make_interval(secs => $2) AS purge_after
         FROM accounts_accounts WHERE id = $1`,
        [accountId, s.deletionDays * 86_400],
      );
      purgeAfter = row?.purge_after ?? null;
    }
    return purgeAfter ? { ...session, purgeAfter } : session;
  }

  private async createSession(
    accountId: number,
    mfa: boolean,
    s: AccountSettings,
    from: {
      ip?: string | null;
      userAgent?: string | null;
      deviceId?: string | null;
      secondPasswordAt?: Date | null;
      mfaTrusted?: boolean;
    } = {},
  ): Promise<SessionInfo> {
    const token = newToken();
    const rows = await this.ctx.db.query<{ expires_at: Date }>(
      `INSERT INTO accounts_sessions
         (account_id, token_hash, mfa, expires_at, ip, user_agent, device_id, second_password_at,
          mfa_trusted)
       VALUES ($1, $2, $3, now() + make_interval(days => $4), $5, $6, $7, $8, $9)
       RETURNING expires_at`,
      [
        accountId,
        hashToken(token),
        mfa,
        s.sessionDays,
        from.ip ?? null,
        from.userAgent?.slice(0, 300) ?? null,
        from.deviceId ?? null,
        from.secondPasswordAt ?? null,
        from.mfaTrusted === true,
      ],
    );
    return { token, expiresAt: rows[0]!.expires_at, mfa };
  }

  private async session(token: string): Promise<SessionRow | undefined> {
    const rows = await this.ctx.db.query<SessionRow>(
      `UPDATE accounts_sessions s SET last_used_at = now()
       FROM accounts_accounts a
       WHERE a.id = s.account_id AND s.token_hash = $1 AND s.revoked_at IS NULL
         AND s.expires_at > now() AND a.deleted_at IS NULL
       RETURNING s.id, s.account_id, s.mfa, a.email, s.ip, s.user_agent, s.device_id,
         s.second_password_at, s.mfa_trusted, a.second_password_hash, a.deletion_requested_at,
         a.email_verified_at IS NOT NULL AS verified,
         extract(epoch FROM now() - s.created_at)::float AS age`,
      [hashToken(token)],
    );
    const row = rows[0];
    if (row) {
      const asked = this.confirmationRequired(await this.settings());
      runtimeOf(this.ctx).verified.set(row.account_id, row.verified || !asked);
    }
    return row;
  }

  /** The id of the session behind a token, for the one that asks to remove a trusted device. */
  async sessionId(token: string): Promise<number | undefined> {
    return (await this.session(token))?.id;
  }

  /** The account behind a session token, or undefined when it is not a live session (L17). */
  async accountIdOf(token: string): Promise<number | undefined> {
    return (await this.session(token))?.account_id;
  }

  async logout(token: string): Promise<void> {
    await this.ctx.db.query(
      'UPDATE accounts_sessions SET revoked_at = now() WHERE token_hash = $1',
      [hashToken(token)],
    );
  }

  /**
   * Session tokens rotate (design 2.26.7): a session older than the rotation age gets a
   * new token and the old one stops working. Returns null when no rotation is due.
   */
  async rotate(token: string): Promise<SessionInfo | null> {
    const s = await this.settings();
    const current = await this.session(token);
    if (!current) throw new AccountFailure('invalid_token');
    if (current.age < s.rotateAfterMinutes * 60) return null;
    // The new token is the same session: same device, and the second password still passed.
    const next = await this.createSession(current.account_id, current.mfa, s, {
      ip: current.ip,
      userAgent: current.user_agent,
      deviceId: current.device_id,
      secondPasswordAt: current.second_password_at,
      mfaTrusted: current.mfa_trusted,
    });
    await this.ctx.db.query('UPDATE accounts_sessions SET revoked_at = now() WHERE id = $1', [
      current.id,
    ]);
    return next;
  }

  /**
   * Roles that count for this session: staff roles need a confirmed email (B3.1c: a role
   * granted by email must not reach whoever registered that address first) and two-factor
   * when it is required.
   */
  async effectiveRoles(accountId: number, mfa: boolean, trusted = false): Promise<string[]> {
    return (await this.rolesOf(accountId, mfa, trusted)).roles;
  }

  /**
   * Which roles count for this session, and which staff roles are held back and for what
   * (B3.1f): the editor tells the person what a role waits for instead of saying they have
   * none. Staff roles count without a confirmed email where confirmation is not asked for.
   * On a trusted device (B3.1e) the roles in `trustCodeRoles` wait for the code too.
   */
  async rolesOf(accountId: number, mfa: boolean, trusted = false): Promise<RolesState> {
    const s = await this.settings();
    const rows = await this.ctx.db.query<{ role: string; verified: boolean }>(
      `SELECT r.role, a.email_verified_at IS NOT NULL AS verified
       FROM accounts_roles r JOIN accounts_accounts a ON a.id = r.account_id
       WHERE r.account_id = $1 ORDER BY r.role`,
      [accountId],
    );
    const staff: HeldBack['waitingFor'] = [];
    if (rows[0]?.verified !== true && this.staffConfirmationRequired(s)) staff.push('email');
    if (!mfa && s.totpRequired) staff.push('two-step');
    const roles: string[] = [];
    const heldBack: HeldBack[] = [];
    for (const { role } of rows) {
      const waitingFor = s.totpRoles.includes(role) ? [...staff] : [];
      if (trusted && s.trustCodeRoles.includes(role) && !waitingFor.includes('two-step')) {
        waitingFor.push('two-step');
      }
      if (waitingFor.length === 0) roles.push(role);
      else heldBack.push({ role, waitingFor });
    }
    return { roles, heldBack };
  }

  /**
   * The session behind an HTTP request. An account being deleted is signed in only for the
   * routes that keep it or show it (`KEEP_ROUTES`); elsewhere it is signed out, so it cannot
   * play, change anything or use staff powers inside the recovery window.
   */
  async httpSession(token: string, path?: string): Promise<HttpSession | null> {
    const session = await this.session(token);
    if (!session) return null;
    if (session.deletion_requested_at && !KEEP_ROUTES.has(path ?? '')) return null;
    return {
      accountId: session.account_id,
      roles: await this.effectiveRoles(session.account_id, session.mfa, session.mfa_trusted),
      name: session.email,
      mfa: session.mfa,
      trusted: session.mfa_trusted,
    };
  }

  /**
   * A single-use ticket for the WebSocket handshake, valid for a minute. The ticket is how
   * the game connects to play, so a session that still owes its second password gets none.
   */
  async issueTicket(sessionToken: string): Promise<string> {
    const s = await this.settings();
    const session = await this.session(sessionToken);
    if (!session) throw new AccountFailure('invalid_token');
    if (session.deletion_requested_at) throw new AccountFailure('deletion_pending');
    const consent = await this.consent(session.account_id);
    if (consent.needed) {
      throw new AccountFailure('consent_required', undefined, {
        terms: consent.terms,
        privacy: consent.privacy,
      });
    }
    const refusal = this.refusalFor(session, s);
    if (refusal) throw new AccountFailure(refusal);
    const ticket = newToken();
    await this.ctx.db.query(
      `INSERT INTO accounts_tickets (token_hash, session_id, expires_at)
       VALUES ($1, $2, now() + make_interval(secs => $3))`,
      [hashToken(ticket), session.id, s.ticketSeconds],
    );
    return ticket;
  }

  async authenticateTicket(ticket: string): Promise<AuthResult> {
    const rows = await this.ctx.db.query<{
      account_id: number;
      mfa: boolean;
      device_id: string | null;
      mfa_trusted: boolean;
      verified: boolean;
    }>(
      `DELETE FROM accounts_tickets t USING accounts_sessions s
       WHERE t.token_hash = $1 AND t.expires_at > now() AND s.id = t.session_id
         AND s.revoked_at IS NULL AND s.expires_at > now()
         AND NOT EXISTS (SELECT 1 FROM accounts_accounts a
           WHERE a.id = s.account_id AND a.deletion_requested_at IS NOT NULL)
       RETURNING s.account_id, s.mfa, s.device_id, s.mfa_trusted,
         (SELECT a.email_verified_at IS NOT NULL FROM accounts_accounts a
          WHERE a.id = s.account_id) AS verified`,
      [hashToken(ticket)],
    );
    const row = rows[0];
    if (!row) return { ok: false, messageKey: 'accounts.error.invalid_ticket' };
    // The game connection is where trading and mail happen: their check answers from memory.
    const asked = this.confirmationRequired(await this.settings());
    runtimeOf(this.ctx).verified.set(row.account_id, row.verified === true || !asked);
    return {
      ok: true,
      accountId: row.account_id,
      roles: await this.effectiveRoles(row.account_id, row.mfa, row.mfa_trusted),
      ...(row.device_id && { deviceId: row.device_id }),
    };
  }

  // ------------------------------------------------------------ second password (B3.1b)

  /** Null when the session may play or delete characters; else what it still owes. */
  private refusalFor(session: SessionRow, s: AccountSettings): SecondPasswordRefusal | null {
    if (s.secondPassword === 'off') return null;
    if (!session.second_password_hash) {
      return s.secondPassword === 'required' ? 'second_password_unset' : null;
    }
    return session.second_password_at ? null : 'second_password_required';
  }

  /** The check characters makes before a delete, and the game before it connects. */
  async secondPasswordRefusal(sessionToken: string): Promise<SecondPasswordRefusal | null> {
    const session = await this.session(sessionToken);
    if (!session) return 'second_password_required';
    return this.refusalFor(session, await this.settings());
  }

  async secondPasswordState(sessionToken: string): Promise<SecondPasswordState> {
    const s = await this.settings();
    const session = await this.session(sessionToken);
    return {
      mode: s.secondPassword,
      set: !!session?.second_password_hash,
      passed: !!session && this.refusalFor(session, s) === null,
    };
  }

  private async signedIn(sessionToken: string): Promise<SessionRow> {
    const session = await this.session(sessionToken);
    if (!session) throw new AccountFailure('invalid_token');
    return session;
  }

  /**
   * Checks a second password with the login's growing delays: failures count per account
   * and per address. Wrong and missing are the same answer.
   */
  private async checkSecondPassword(
    session: SessionRow,
    value: string | undefined,
    ip: string,
    s: AccountSettings,
  ): Promise<void> {
    if (!session.second_password_hash) throw new AccountFailure('second_password_unset');
    const keys = [`second-password:${session.account_id}`, `ip:${ip}`];
    const wait = await this.lockedFor(keys);
    if (wait > 0) throw new AccountFailure('locked', wait);
    if (!value || !(await verifyPassword(session.second_password_hash, value))) {
      await this.recordFailure(keys, s);
      throw new AccountFailure('second_password_invalid');
    }
    await this.clearFailures(keys);
  }

  /** The player typed the second password at character select: this session has passed. */
  async verifySecondPassword(sessionToken: string, value: string, ip: string): Promise<void> {
    const s = await this.settings();
    const session = await this.signedIn(sessionToken);
    await this.checkSecondPassword(session, value, ip, s);
    await this.ctx.db.query(
      'UPDATE accounts_sessions SET second_password_at = now() WHERE id = $1',
      [session.id],
    );
  }

  /**
   * Sets the second password, or changes it with the current one. It must differ from the
   * account password. Other sessions must type the new one; this one has just typed it.
   */
  async setSecondPassword(
    sessionToken: string,
    input: { secondPassword: string; current?: string },
    ip: string,
  ): Promise<void> {
    const s = await this.settings();
    const next = input.secondPassword;
    this.checkNewSecondPassword(next, s);
    const session = await this.signedIn(sessionToken);
    if (session.second_password_hash) {
      await this.checkSecondPassword(session, input.current, ip, s);
    }
    const rows = await this.ctx.db.query<{ password_hash: string | null }>(
      'SELECT password_hash FROM accounts_accounts WHERE id = $1',
      [session.account_id],
    );
    const passwordHash = rows[0]?.password_hash;
    if (passwordHash && (await verifyPassword(passwordHash, next)))
      throw new AccountFailure('second_password_same');
    await this.storeSecondPassword(session.account_id, await hashPassword(next), session.id);
  }

  /** A new second password must be allowed here and of the right length. */
  private checkNewSecondPassword(next: string, s: AccountSettings): void {
    if (s.secondPassword === 'off') throw new AccountFailure('second_password_off');
    if (next.length < s.secondPasswordMinLength || next.length > s.secondPasswordMaxLength) {
      throw new AccountFailure('second_password_weak', undefined, {
        min: s.secondPasswordMinLength,
        max: s.secondPasswordMaxLength,
      });
    }
  }

  /** Stores the hash; every session but `passed` (if any) must type the new one. */
  private async storeSecondPassword(
    accountId: number,
    secondPasswordHash: string,
    passed: number | null,
  ): Promise<void> {
    await this.ctx.db.transaction(async (tx) => {
      await tx.query(
        'UPDATE accounts_accounts SET second_password_hash = $2, second_password_set_at = now() WHERE id = $1',
        [accountId, secondPasswordHash],
      );
      await tx.query(
        `UPDATE accounts_sessions SET second_password_at = CASE WHEN id = $2 THEN now() END
         WHERE account_id = $1`,
        [accountId, passed],
      );
    });
  }

  /** Removes the second password with the current one, where the game does not require it. */
  async removeSecondPassword(sessionToken: string, current: string, ip: string): Promise<void> {
    const s = await this.settings();
    if (s.secondPassword === 'required') throw new AccountFailure('second_password_kept');
    const session = await this.signedIn(sessionToken);
    await this.checkSecondPassword(session, current, ip, s);
    await this.clearSecondPassword(session.account_id);
  }

  private async clearSecondPassword(accountId: number): Promise<void> {
    await this.ctx.db.transaction(async (tx) => {
      await tx.query(
        'UPDATE accounts_accounts SET second_password_hash = NULL, second_password_set_at = NULL WHERE id = $1',
        [accountId],
      );
      await tx.query(
        'UPDATE accounts_sessions SET second_password_at = NULL WHERE account_id = $1',
        [accountId],
      );
    });
    await this.clearFailures([`second-password:${accountId}`]);
  }

  /**
   * A forgotten second password: a single-use link to the account's email replaces it, once
   * the email is confirmed (B3.1c: like a password reset).
   */
  async forgotSecondPassword(sessionToken: string): Promise<void> {
    const s = await this.settings();
    const session = await this.signedIn(sessionToken);
    if (!session.second_password_hash) return;
    if (!session.verified && this.confirmationRequired(s)) {
      throw new AccountFailure('email_unconfirmed');
    }
    await this.sendToken(session.account_id, session.email, 'second-password', s.resetMinutes, s);
  }

  /**
   * The emailed link sets the new second password itself, so only the mailbox chooses it:
   * a session that knows just the account password (the case this protects against) gets
   * no gap to play in or to set its own. Every session must type the new one. A refused
   * value leaves the link usable.
   */
  async resetSecondPassword(token: string, next: string): Promise<void> {
    const s = await this.settings();
    this.checkNewSecondPassword(next, s);
    const rows = await this.ctx.db.query<{ password_hash: string | null }>(
      `SELECT a.password_hash FROM accounts_tokens t JOIN accounts_accounts a ON a.id = t.account_id
       WHERE t.token_hash = $1 AND t.kind = 'second-password' AND t.used_at IS NULL
         AND t.expires_at > now()`,
      [hashToken(token)],
    );
    if (!rows[0]) throw new AccountFailure('invalid_token');
    if (rows[0].password_hash && (await verifyPassword(rows[0].password_hash, next))) {
      throw new AccountFailure('second_password_same');
    }
    const id = await this.consumeToken(token, 'second-password');
    await this.storeSecondPassword(id, await hashPassword(next), null);
    await this.clearFailures([`second-password:${id}`]);
  }

  // ------------------------------------------------------------ two-factor and roles

  /**
   * An authenticator app locks the account to whoever set it up, so it waits for the
   * confirmed email (B3.1c, play first): the address's owner must not find it set by
   * someone who registered it first.
   */
  async totpSetup(accountId: number): Promise<{ secret: string; uri: string }> {
    if (!(await this.isVerified(accountId))) throw new AccountFailure('email_unconfirmed');
    const secret = newTotpSecret();
    // A new key is a new two-step: trusted devices ask for the code again (B3.1e), ended in
    // the same transaction as the key.
    const ended = await this.ctx.db.transaction(async (tx) => {
      await tx.query(
        'UPDATE accounts_accounts SET totp_secret = $2, totp_enabled_at = NULL WHERE id = $1',
        [accountId, secret],
      );
      return this.trust.endIn(tx, accountId);
    });
    await this.trust.ended(accountId, 'two-step-changed', ended);
    // Authenticator apps show the game's name (a setting, owner game-name).
    const game = this.mailName(await this.settings());
    const label = encodeURIComponent(`${game}:${(await this.emailOf(accountId)) ?? accountId}`);
    return {
      secret,
      uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(game)}`,
    };
  }

  async totpEnable(accountId: number, code: string): Promise<void> {
    if (!(await this.isVerified(accountId))) throw new AccountFailure('email_unconfirmed');
    const rows = await this.ctx.db.query<{ totp_secret: string | null }>(
      'SELECT totp_secret FROM accounts_accounts WHERE id = $1',
      [accountId],
    );
    const secret = rows[0]?.totp_secret;
    if (!secret) throw new AccountFailure('totp_invalid');
    // The code that turns it on is used (on the hub, KACC): not good again at a game's step-up or a
    // hub prompt in its window.
    const used = await this.useCode(accountId, secret, code);
    if (used === 'wrong') throw new AccountFailure('totp_invalid');
    if (used === 'used') throw new AccountFailure('totp_used');
    await this.ctx.db.query('UPDATE accounts_accounts SET totp_enabled_at = now() WHERE id = $1', [
      accountId,
    ]);
  }

  /**
   * A two-step code for an account: 'wrong' when it is not one of the three time steps it may be
   * in. With `once`, each time step used stays refused while it could still be good.
   */
  async useCode(
    accountId: number,
    secret: string,
    code: string,
    once = false,
  ): Promise<'ok' | 'wrong' | 'used'> {
    const step = totpStep(secret, code.trim());
    if (step === null) return 'wrong';
    if (!once) return 'ok';
    const fresh = await this.ctx.db.query(
      `UPDATE accounts_accounts SET totp_used_steps = array_append(
         ARRAY(SELECT x FROM unnest(totp_used_steps) x WHERE x >= $3), $2::bigint)
       WHERE id = $1 AND NOT ($2::bigint = ANY(totp_used_steps)) RETURNING id`,
      [accountId, step, Math.floor(Date.now() / 30_000) - 2],
    );
    return fresh.length > 0 ? 'ok' : 'used';
  }

  /**
   * The authenticator code typed in a session that is already signed in (B3.1e): the
   * editor's two-step prompt, for a publish that always asks for it or for a staff role
   * that always needs it on a trusted device. The session then counts as one that used the
   * code. With `trustDevice` the browser is trusted too. A wrong code counts toward the
   * login's growing delays. Returns the trust to set in a cookie, if any.
   */
  async verifyCode(
    sessionToken: string,
    input: { code: string; trustDevice?: boolean },
    from: { ip: string; userAgent?: string; deviceId?: string; trust?: string },
  ): Promise<Trusted | null> {
    const s = await this.settings();
    const session = await this.signedIn(sessionToken);
    const keys = [`email:${session.email.toLowerCase()}`, `ip:${from.ip}`];
    const wait = await this.lockedFor(keys);
    if (wait > 0) throw new AccountFailure('locked', wait);
    const [a] = await this.ctx.db.query<{
      totp_secret: string | null;
      totp_enabled_at: Date | null;
    }>('SELECT totp_secret, totp_enabled_at FROM accounts_accounts WHERE id = $1', [
      session.account_id,
    ]);
    const used =
      a?.totp_secret && a.totp_enabled_at
        ? await this.useCode(session.account_id, a.totp_secret, input.code)
        : 'wrong';
    if (used === 'wrong') {
      await this.failed(keys, session.account_id, s, true);
      throw new AccountFailure('totp_invalid');
    }
    if (used === 'used') throw new AccountFailure('totp_used');
    await this.clearFailures(keys);
    await this.ctx.db.query(
      'UPDATE accounts_sessions SET mfa = true, mfa_trusted = false WHERE id = $1',
      [session.id],
    );
    return input.trustDevice ? this.trust.add(session.account_id, from) : null;
  }

  async setRole(accountId: number, role: string, granted: boolean): Promise<void> {
    await this.ctx.db.query(
      granted
        ? 'INSERT INTO accounts_roles (account_id, role) VALUES ($1, $2) ON CONFLICT DO NOTHING'
        : 'DELETE FROM accounts_roles WHERE account_id = $1 AND role = $2',
      [accountId, role],
    );
  }

  async profile(accountId: number) {
    const s = await this.settings();
    const rows = await this.ctx.db.query<{
      email: string;
      email_verified_at: Date | null;
      totp_enabled_at: Date | null;
      has_password: boolean;
      purge_after: Date | null;
    }>(
      `SELECT email, email_verified_at, totp_enabled_at, password_hash IS NOT NULL AS has_password,
         deletion_requested_at + make_interval(secs => $2) AS purge_after
       FROM accounts_accounts WHERE id = $1`,
      [accountId, s.deletionDays * 86_400],
    );
    const a = rows[0];
    return (
      a && {
        email: a.email,
        /**
         * Counts as confirmed: trading, mail, the auction house, the cash shop and resets
         * are open. Always true where confirmation is not asked for (B3.1f), so no prompt
         * asks the player to confirm.
         */
        verified: a.email_verified_at !== null || !this.confirmationRequired(s),
        /** The link was really used. */
        confirmed: a.email_verified_at !== null,
        /** This server asks for a confirmed email now. */
        confirmationRequired: this.confirmationRequired(s),
        /** Mail is sent for real; else the confirmation mail is only in the server log. */
        mailSetUp: this.ctx.mailer.mode === 'smtp',
        totp: a.totp_enabled_at !== null,
        /** It has a password (an account made with a provider may not). */
        password: a.has_password,
        consent: await this.consent(accountId),
        /** When the account goes for good, while it is being deleted. */
        purgeAfter: a.purge_after?.toISOString() ?? null,
      }
    );
  }

  // ------------------------------------------------------------ consent (B3.2b)

  /** The versions to accept, and whether this account accepted them. */
  async consent(accountId: number): Promise<ConsentState> {
    const s = await this.settings();
    const [a] = await this.ctx.db.query<{ terms_version: string; privacy_version: string | null }>(
      'SELECT terms_version, privacy_version FROM accounts_accounts WHERE id = $1',
      [accountId],
    );
    return {
      terms: s.termsVersion,
      privacy: s.privacyVersion,
      needed: !a || a.terms_version !== s.termsVersion || a.privacy_version !== s.privacyVersion,
    };
  }

  /** The player accepts the current terms and privacy policy again (their versions changed). */
  async acceptConsent(accountId: number, terms: string, privacy: string): Promise<void> {
    const s = await this.settings();
    if (terms !== s.termsVersion) throw new AccountFailure('terms_required');
    if (privacy !== s.privacyVersion) throw new AccountFailure('privacy_required');
    await this.ctx.db.query(
      `UPDATE accounts_accounts SET terms_version = $2, terms_accepted_at = now(),
         privacy_version = $3, privacy_accepted_at = now() WHERE id = $1`,
      [accountId, terms, privacy],
    );
  }

  // ------------------------------------------------------------ deletion (B3.2b)

  /**
   * The player deletes the account in the game (Google Play asks for this): the password
   * (and the two-factor code, and the second password when the account has one) proves it
   * is them. Signed out everywhere at once; purged after the recovery window. An account
   * that signs in only with a provider has no password to type: the deletion link goes to
   * its email, as from the web page, or it signs in with a linked provider again
   * (`deletionByProvider`, B3.1c).
   */
  async requestDeletion(
    sessionToken: string,
    input: { password: string; totp?: string },
    ip: string,
  ): Promise<Date | 'mailed'> {
    const s = await this.settings();
    const { session, account, keys } = await this.deletionStart(sessionToken, ip);
    if (!account.password_hash) {
      await this.mailDeletionLink(session.account_id, session.email, s);
      return 'mailed';
    }
    if (!(await verifyPassword(account.password_hash, input.password))) {
      await this.recordFailure(keys, s);
      throw new AccountFailure('invalid_credentials');
    }
    await this.deletionCodes(session, account, input.totp, keys, s);
    return this.scheduleDeletion(session.account_id, s);
  }

  /**
   * Before a provider sign-in confirms a deletion (B3.1c): every check of `requestDeletion`
   * but the password, which the fresh sign-in stands in for. Returns the account.
   */
  async deletionByProvider(sessionToken: string, totp: string | undefined, ip: string) {
    const s = await this.settings();
    const { session, account, keys } = await this.deletionStart(sessionToken, ip);
    await this.deletionCodes(session, account, totp, keys, s);
    return session.account_id;
  }

  /** The linked provider signed the player in again: the account is deleted (B3.1c). */
  async deleteAfterSignIn(accountId: number): Promise<Date> {
    return this.scheduleDeletion(accountId, await this.settings());
  }

  private async deletionStart(sessionToken: string, ip: string) {
    const session = await this.signedIn(sessionToken);
    if (session.deletion_requested_at) throw new AccountFailure('deletion_pending');
    const keys = [`email:${session.email.toLowerCase()}`, `ip:${ip}`];
    const wait = await this.lockedFor(keys);
    if (wait > 0) throw new AccountFailure('locked', wait);
    const [account] = await this.ctx.db.query<{
      password_hash: string | null;
      totp_secret: string | null;
      totp_enabled_at: Date | null;
    }>('SELECT password_hash, totp_secret, totp_enabled_at FROM accounts_accounts WHERE id = $1', [
      session.account_id,
    ]);
    if (!account) throw new AccountFailure('invalid_token');
    return { session, account, keys };
  }

  /** The two-factor code when the account has one, and the second password once per session. */
  private async deletionCodes(
    session: SessionRow,
    a: { totp_secret: string | null; totp_enabled_at: Date | null },
    code: string | undefined,
    keys: string[],
    s: AccountSettings,
  ): Promise<void> {
    if (a.totp_enabled_at && a.totp_secret) {
      if (!code) throw new AccountFailure('totp_required');
      const used = await this.useCode(session.account_id, a.totp_secret, code);
      if (used === 'wrong') {
        await this.recordFailure(keys, s);
        throw new AccountFailure('totp_invalid');
      }
      if (used === 'used') throw new AccountFailure('totp_used');
    }
    // As before deleting a character: a session that has not typed it yet types it first.
    if (session.second_password_hash && !session.second_password_at && s.secondPassword !== 'off') {
      throw new AccountFailure('second_password_required');
    }
    await this.clearFailures(keys);
  }

  /**
   * Mails a deletion link, at most one per account every few minutes, however often it is
   * asked for (the address may not be the player's).
   */
  private async mailDeletionLink(accountId: number, to: string, s: AccountSettings) {
    const recent = await this.ctx.db.query(
      `SELECT 1 FROM accounts_tokens WHERE account_id = $1 AND kind = 'delete'
         AND created_at > now() - make_interval(mins => $2)`,
      [accountId, DELETION_MAIL_MINUTES],
    );
    if (recent.length === 0) {
      await this.sendToken(accountId, to, 'delete', s.deletionLinkMinutes, s);
    }
  }

  /**
   * The web page's request (B3.2b): always answers the same, so it does not reveal which
   * emails have accounts; an account gets a single-use link that deletes it.
   */
  async requestDeletionByEmail(address: string): Promise<void> {
    const s = await this.settings();
    const addr = email.safeParse(address);
    if (!addr.success) return;
    const rows = await this.ctx.db.query<{ id: number; email: string }>(
      `SELECT id, email FROM accounts_accounts
       WHERE game_id = $1 AND lower(email) = $2 AND deleted_at IS NULL
         AND deletion_requested_at IS NULL`,
      [this.ctx.gameId, addr.data],
    );
    if (rows[0]) await this.mailDeletionLink(rows[0].id, rows[0].email, s);
  }

  /** The emailed deletion link was opened: the account is deleted as from the game. */
  async confirmDeletion(token: string): Promise<Date> {
    const id = await this.consumeToken(token, 'delete');
    return this.scheduleDeletion(id, await this.settings());
  }

  /**
   * Starts the recovery window: every session and game connection of the account ends,
   * the player is mailed when it goes for good, and `account.deletion-requested` is emitted.
   * A second request keeps the first date.
   */
  private async scheduleDeletion(accountId: number, s: AccountSettings): Promise<Date> {
    let endedTrust: EndedTrust = { devices: [], signedOut: [] };
    const rows = await this.ctx.db.transaction(async (tx) => {
      const marked = await tx.query<{ email: string; purge_after: Date; fresh: boolean }>(
        `UPDATE accounts_accounts SET deletion_requested_at = coalesce(deletion_requested_at, now())
         WHERE id = $1
         RETURNING email, deletion_requested_at + make_interval(secs => $2) AS purge_after,
           deletion_requested_at = now() AS fresh`,
        [accountId, s.deletionDays * 86_400],
      );
      await tx.query(
        'UPDATE accounts_sessions SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL',
        [accountId],
      );
      await tx.query(
        'DELETE FROM accounts_tickets t USING accounts_sessions s WHERE s.id = t.session_id AND s.account_id = $1',
        [accountId],
      );
      endedTrust = await this.trust.endIn(tx, accountId);
      return marked;
    });
    await this.trust.ended(accountId, 'deleted', endedTrust);
    const row = rows[0];
    if (!row) throw new AccountFailure('invalid_token');
    disconnectAccount(this.ctx, accountId, 'account_deleted', 'accounts.disconnect.deleted');
    if (row.fresh) {
      await this.ctx.audit.write({
        actor: `account:${accountId}`,
        action: 'deletion-requested',
        target: `account:${accountId}`,
      });
      await this.mail(
        row.email,
        'deletion',
        { date: row.purge_after.toISOString().slice(0, 10) },
        s,
      );
      this.ctx.events.emit(standardEvents.accountDeletionRequested, {
        accountId,
        purgeAfter: row.purge_after.toISOString(),
      });
      this.ctx.log.info('account deletion requested', { accountId });
    }
    return row.purge_after;
  }

  /** The player signed in inside the recovery window and keeps the account. */
  async cancelDeletion(accountId: number): Promise<void> {
    const rows = await this.ctx.db.query(
      `UPDATE accounts_accounts SET deletion_requested_at = NULL
       WHERE id = $1 AND deletion_requested_at IS NOT NULL AND deleted_at IS NULL RETURNING id`,
      [accountId],
    );
    if (rows.length === 0) throw new AccountFailure('not_deleting');
    await this.ctx.audit.write({
      actor: `account:${accountId}`,
      action: 'deletion-cancelled',
      target: `account:${accountId}`,
    });
    this.ctx.events.emit(standardEvents.accountDeletionCancelled, { accountId });
  }

  /**
   * Accounts past the recovery window go for good (design 2.26.7). Each is marked first
   * (`deleted_at`): it can no longer sign in or be kept. `account.purged` then runs every
   * module's purge and waits for it (characters purges its characters, security its logins
   * and flags); then the email leaves the logs, and the row goes last with its sessions,
   * tickets, tokens, roles and failed sign-in counts. A purge that fails or is cut short
   * keeps the row marked and runs again on the next call. Returns how many went.
   */
  async purgeDeleted(): Promise<number> {
    const s = await this.settings();
    const due = await this.ctx.db.query<{ id: number; email: string }>(
      `UPDATE accounts_accounts SET deleted_at = coalesce(deleted_at, now())
       WHERE game_id = $1 AND (deleted_at IS NOT NULL
         OR deletion_requested_at <= now() - make_interval(secs => $2))
       RETURNING id, email`,
      [this.ctx.gameId, s.deletionDays * 86_400],
    );
    let purged = 0;
    for (const r of due) {
      const id = Number(r.id);
      try {
        await this.purgeOne(id, r.email);
        purged++;
      } catch (err) {
        this.ctx.log.error('purging an account failed; the next purge tries again', {
          accountId: id,
          err: String(err),
        });
      }
    }
    if (purged > 0) this.ctx.log.info('accounts purged', { count: purged });
    return purged;
  }

  private async purgeOne(id: number, email: string): Promise<void> {
    await this.ctx.db.query(
      'UPDATE accounts_sessions SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL',
      [id],
    );
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.accountId === id)
        conn.close('account_deleted', 'accounts.disconnect.deleted');
    }
    // The email first: once marked, it is free to sign up with again.
    await this.ctx.audit.anonymize([email]);
    // Emails the sign-in providers gave go from the account's own entries. A provider's
    // email is not checked, so one that another account uses stays: it is theirs too.
    const linked = await this.ctx.db.query<{ email: string }>(
      `SELECT DISTINCT lower(i.email) AS email FROM accounts_identities i
       WHERE i.account_id = $1 AND i.email IS NOT NULL AND lower(i.email) <> lower($2)
         AND NOT EXISTS (SELECT 1 FROM accounts_accounts a WHERE a.game_id = i.game_id
           AND a.id <> $1 AND a.deleted_at IS NULL AND lower(a.email) = lower(i.email))
         AND NOT EXISTS (SELECT 1 FROM accounts_identities o WHERE o.game_id = i.game_id
           AND o.account_id <> $1 AND lower(o.email) = lower(i.email))`,
      [id, email],
    );
    if (linked.length > 0) {
      await this.ctx.audit.anonymize(
        linked.map((r) => r.email),
        [`account:${id}`],
      );
    }
    await this.ctx.events.emitAndWait(standardEvents.accountPurged, { accountId: id });
    await this.ctx.db.query('DELETE FROM accounts_login_attempts WHERE key = ANY($1)', [
      [`email:${email.toLowerCase()}`, `second-password:${id}`],
    ]);
    // Its sessions, tokens, roles and linked sign-ins go with the row.
    await this.ctx.db.query('DELETE FROM accounts_accounts WHERE id = $1', [id]);
    runtimeOf(this.ctx).verified.delete(id);
    await this.ctx.audit.write({ actor: 'system', action: 'purged', target: `account:${id}` });
  }

  /** Removes expired tokens, tickets, sessions and provider sign-ins on their way (job). */
  async purgeExpired(): Promise<void> {
    await this.ctx.db.query('DELETE FROM accounts_tickets WHERE expires_at < now()');
    await this.ctx.db.query('DELETE FROM accounts_oauth_states WHERE expires_at < now()');
    await this.ctx.db.query(
      'DELETE FROM accounts_oauth_pending WHERE expires_at < now() OR used_at IS NOT NULL',
    );
    await this.ctx.db.query(
      "DELETE FROM accounts_tokens WHERE expires_at < now() - interval '1 day'",
    );
    await this.ctx.db.query(
      "DELETE FROM accounts_sessions WHERE expires_at < now() - interval '1 day' OR revoked_at < now() - interval '1 day'",
    );
    await this.ctx.db.query(
      "DELETE FROM accounts_login_attempts WHERE updated_at < now() - interval '1 day'",
    );
    await this.trust.purgeExpired();
  }
}

/** The time step (30 seconds) of the code among now and one step either side, or null. */
export function totpStep(secretBase32: string, code: string, timeMs = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const secret = base32Decode(secretBase32);
  const now = Math.floor(timeMs / 30_000);
  for (const step of [now - 1, now, now + 1]) {
    if (timingSafeEqual(Buffer.from(totp(secret, step * 30_000)), Buffer.from(code))) return step;
  }
  return null;
}

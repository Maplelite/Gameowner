import { disconnectAccount } from './disconnect.js';
import {
  authorizeUrl,
  exchangeCode,
  fetchProfile,
  hashToken,
  newToken,
  pkce,
  profileOf,
  ProviderUnavailable,
  verifyIdToken,
  z,
  type ModuleContext,
  type Profile,
} from '@mmorpg/sdk';
import {
  isProviderId,
  isReady,
  PROVIDERS,
  providerOf,
  redirectUri,
  type Provider,
  type ProviderId,
} from './providers.js';
import { runtimeOf } from './runtime.js';
import { AccountFailure, type AccountService, type SessionInfo } from './service.js';
import type { AccountSettings } from './settings.js';
import type { EndedTrust } from './trust.js';

/** How long a trip through the provider's page may take. */
const STATE_MINUTES = 10;
/** How long the last step of a provider sign-in waits. */
const PENDING_MINUTES = 15;

const email = z.string().trim().toLowerCase().email().max(254);

/**
 * The profile as sign-in uses it: an email the provider vouches for counts only when it is
 * a valid address (then in its stored form); otherwise the player types one.
 */
function vouched(profile: Profile): Profile {
  const addr = profile.emailVerified ? email.safeParse(profile.email) : undefined;
  return addr?.success
    ? { ...profile, email: addr.data, emailVerified: true }
    : { ...profile, emailVerified: false };
}

/** Where a sign-in comes from, for its session and `account.signed-in`. */
export interface From {
  ip: string;
  userAgent?: string;
  deviceId?: string;
  /** The browser's trust token (B3.1e). */
  trust?: string;
  mfaTrusted?: boolean;
}

/** Where a provider sign-in ended. */
export type Outcome =
  | { kind: 'session'; session: SessionInfo }
  /** The browser's own session already belongs to this player: nothing new is made (L17). */
  | { kind: 'kept' }
  /** One more step: the sign-up questions, or the authenticator code. */
  | { kind: 'pending'; step: PendingStep; token: string }
  | { kind: 'linked'; provider: ProviderId }
  /** The sign-in confirmed the account's deletion: it goes for good on `purgeAfter`. */
  | { kind: 'deleted'; purgeAfter: Date };

/** Why a trip through a provider's page was made. */
export type Purpose = 'sign-in' | 'link' | 'delete';

export type PendingStep = 'sign-up' | 'two-step';

/** What the last step's form shows. */
export interface PendingView {
  step: PendingStep;
  provider: string;
  label: string;
  email: string | null;
  emailVerified: boolean;
  /**
   * An account that never confirmed this email holds it: finishing makes it the player's,
   * and removes its password, codes and other sign-ins.
   */
  claims: boolean;
}

/** The answers of the last step: the sign-up questions, or the code. */
export interface FinishInput {
  acceptTerms?: string;
  acceptPrivacy?: string;
  birthDate?: string;
  country?: string;
  /** When the provider gave no confirmed email. */
  email?: string;
  totp?: string;
  /** The code was typed with "Trust this device" ticked (B3.1e). */
  trustDevice?: boolean;
  refusedBefore?: boolean;
}

type PendingRow = {
  step: PendingStep;
  provider: string;
  subject: string;
  email: string | null;
  email_verified: boolean;
  account_id: number | null;
};

/**
 * Sign-in with Google, Discord and other providers (B3.1c, owner: "Play first, plus
 * Google"). A provider's id for the person (never the email) is linked to one account; an
 * account links several providers and maybe a password. A first sign-in is a sign-up: it
 * passes the age check and accepts the terms and privacy policy before any account is
 * made. An account with an authenticator app types its code. Every sign-in ends in the
 * same session, cookies and `account.signed-in` as a password login.
 */
export class SignInService {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly accounts: AccountService,
  ) {}

  /** The providers the game shows buttons for: id and label, nothing else. */
  async providers(): Promise<{ id: ProviderId; label: string }[]> {
    const s = await this.accounts.settings();
    return PROVIDERS.filter((id) => isReady(s.signIn, id)).map((id) => ({
      id,
      label: providerOf(s.signIn, id).label,
    }));
  }

  /** A provider that is turned on; any other does not exist. */
  private async provider(id: string): Promise<{ p: Provider; s: AccountSettings }> {
    const s = await this.accounts.settings();
    if (!isProviderId(id) || !isReady(s.signIn, id)) {
      throw new AccountFailure('provider_unknown');
    }
    return { p: providerOf(s.signIn, id), s };
  }

  private label(s: AccountSettings, id: string): string {
    return isProviderId(id) ? providerOf(s.signIn, id).label : id;
  }

  /**
   * Starts a trip through the provider's page: to sign in, or with `accountId` to link the
   * provider to that account, or to confirm its deletion with the provider it has linked.
   * The state, nonce and PKCE verifier stay here, single use, for ten minutes, bound to the
   * browser by `binding`, a short cookie's value (so nobody can make a victim finish
   * someone else's sign-in). Returns where to send the browser.
   */
  async start(
    id: string,
    accountId: number | null,
    purpose: Purpose = accountId === null ? 'sign-in' : 'link',
  ): Promise<{ url: string; binding: string }> {
    const { p, s } = await this.provider(id);
    if (purpose === 'delete') {
      const [linked] = await this.ctx.db.query(
        'SELECT 1 FROM accounts_identities WHERE account_id = $1 AND provider = $2',
        [accountId, p.id],
      );
      if (!linked) throw new AccountFailure('not_linked');
    }
    const state = newToken();
    const nonce = newToken();
    const binding = newToken();
    const { verifier, challenge } = pkce();
    await this.ctx.db.query(
      `INSERT INTO accounts_oauth_states
         (state_hash, provider, purpose, account_id, browser_hash, nonce_hash, verifier, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(mins => $8))`,
      [
        hashToken(state),
        p.id,
        purpose,
        accountId,
        hashToken(binding),
        hashToken(nonce),
        verifier,
        STATE_MINUTES,
      ],
    );
    const redirect = redirectUri(s.publicUrl, p.id);
    return { url: authorizeUrl(p, { state, nonce, challenge, redirectUri: redirect }), binding };
  }

  /** A refused provider sign-in counts against the address, as a failed login does. */
  private async refuse(p: Provider, s: AccountSettings, from: From, why: string): Promise<never> {
    await this.accounts.recordFailure([`ip:${from.ip}`], s);
    this.ctx.log.warn('a sign-in with a provider was refused', { provider: p.id, why });
    throw new AccountFailure('sign_in_failed', undefined, { provider: p.label });
  }

  /**
   * A sign-in that failed on the provider's side or the game's own app settings (the
   * provider down or slow, a refused secret): the player did nothing wrong, so it does not
   * count toward the lockout. The operator sees why in the log.
   */
  private failed(p: Provider, s: AccountSettings, from: From, err: unknown): Promise<never> {
    if (!(err instanceof ProviderUnavailable)) {
      return this.refuse(p, s, from, String(err instanceof Error ? err.message : err));
    }
    this.ctx.log.error('a sign-in provider did not answer, or refused the game', {
      provider: p.id,
      why: err.message,
    });
    throw new AccountFailure('provider_unavailable', undefined, { provider: p.label });
  }

  /** A provider sign-in that ends in a session clears the address's failures, as a login does. */
  private async session(accountId: number, mfa: boolean, from: From): Promise<SessionInfo> {
    await this.accounts.clearFailures([`ip:${from.ip}`]);
    return this.accounts.startSession(accountId, mfa, from);
  }

  private async notLocked(from: From): Promise<void> {
    const wait = await this.accounts.lockedFor([`ip:${from.ip}`]);
    if (wait > 0) throw new AccountFailure('locked', wait);
  }

  /**
   * The provider sent the browser back with a code. The state must be one this server
   * made, unused, fresh, for this provider and this browser. The code is traded for tokens
   * here, with the verifier and the client secret, and the ID token checked (or the
   * provider's user page asked).
   */
  async callback(
    id: string,
    query: { code?: string; state?: string; error?: string },
    binding: string | undefined,
    from: From,
    held?: { token: string; accountId: number },
  ): Promise<Outcome> {
    // L17: a session the browser already holds (a shared one) goes on only when this trip ends in
    // that same player's account; any other end of a sign-in trip (another player, a last step,
    // a failure) signs it out, so the next player never lands in the first one's session.
    const trip: { purpose?: Purpose; bound?: boolean } = {};
    let outcome: Outcome;
    try {
      outcome = await this.callbackTrip(id, query, binding, from, held?.accountId, trip);
    } catch (err) {
      // Only a trip this browser made (its binding cookie matched, or the Play button's marker): a forged callback link
      // sent to a signed-in player signs nobody out.
      if (held && trip.purpose === 'sign-in' && trip.bound) {
        await this.accounts.logout(held.token);
      }
      throw err;
    }
    if (held && trip.purpose === 'sign-in' && outcome.kind !== 'kept') {
      await this.accounts.logout(held.token);
    }
    return outcome;
  }

  private async callbackTrip(
    id: string,
    query: { code?: string; state?: string; error?: string },
    binding: string | undefined,
    from: From,
    heldAccount: number | undefined,
    trip: { purpose?: Purpose; bound?: boolean },
  ): Promise<Outcome> {
    const { p, s } = await this.provider(id);
    await this.notLocked(from);
    const [row] = query.state
      ? await this.ctx.db.query<{
          purpose: Purpose;
          account_id: number | null;
          browser_hash: string;
          nonce_hash: string;
          verifier: string;
        }>(
          `DELETE FROM accounts_oauth_states
           WHERE state_hash = $1 AND provider = $2 AND purpose IN ('sign-in', 'link', 'delete')
             AND expires_at > now()
           RETURNING purpose, account_id, browser_hash, nonce_hash, verifier`,
          [hashToken(query.state), p.id],
        )
      : [];
    if (!row) return this.refuse(p, s, from, 'unknown, used or expired state');
    trip.purpose = row.purpose;
    if (!binding || hashToken(binding) !== row.browser_hash) {
      return this.refuse(p, s, from, 'state from another browser');
    }
    trip.bound = true;
    if (query.error) {
      throw new AccountFailure('sign_in_cancelled', undefined, { provider: p.label });
    }
    if (!query.code) return this.refuse(p, s, from, 'no code');
    let profile: Profile;
    try {
      const tokens = await exchangeCode(p, {
        code: query.code,
        verifier: row.verifier,
        redirectUri: redirectUri(s.publicUrl, p.id),
        clientSecret: await this.ctx.secrets.get(`signIn.${p.id}.clientSecret`),
      });
      profile = await this.profileFrom(p, tokens, (n) => hashToken(String(n)) === row.nonce_hash);
    } catch (err) {
      return this.failed(p, s, from, err);
    }
    if (row.purpose === 'link' && row.account_id !== null) {
      await this.addIdentity(row.account_id, p, profile, s);
      return { kind: 'linked', provider: p.id };
    }
    if (row.purpose === 'delete' && row.account_id !== null) {
      return this.confirmDeletion(row.account_id, p, profile);
    }
    const same =
      heldAccount === undefined
        ? undefined
        : (
            await this.ctx.db.query<{ account_id: number }>(
              'SELECT account_id FROM accounts_identities WHERE game_id = $1 AND provider = $2 AND subject = $3 AND account_id = $4',
              [this.ctx.gameId, p.id, profile.subject, heldAccount],
            )
          )[0];
    return same ? { kind: 'kept' } : this.resolve(p, profile, from, s);
  }

  /**
   * A deletion confirmed by signing in again with the provider the account has linked
   * (B3.1c): an account with no password has none to type. Another person at the
   * provider confirms nothing.
   */
  private async confirmDeletion(
    accountId: number,
    p: Provider,
    profile: Profile,
  ): Promise<Outcome> {
    const [linked] = await this.ctx.db.query(
      `SELECT 1 FROM accounts_identities i JOIN accounts_accounts a ON a.id = i.account_id
       WHERE i.account_id = $1 AND i.game_id = $2 AND i.provider = $3 AND i.subject = $4
         AND a.deleted_at IS NULL`,
      [accountId, this.ctx.gameId, p.id, profile.subject],
    );
    if (!linked) throw new AccountFailure('not_linked', undefined, { provider: p.label });
    return { kind: 'deleted', purgeAfter: await this.accounts.deleteAfterSignIn(accountId) };
  }

  private async profileFrom(
    p: Provider,
    tokens: { idToken?: string; accessToken?: string },
    nonce: (value: unknown) => boolean,
  ): Promise<Profile> {
    if (p.kind === 'oidc') {
      if (!tokens.idToken) throw new Error('no id token');
      const claims = await verifyIdToken(p, runtimeOf(this.ctx).keys, tokens.idToken, nonce);
      return profileOf(claims, p.fields);
    }
    if (!tokens.accessToken) throw new Error('no access token');
    return fetchProfile(p, tokens.accessToken);
  }

  /**
   * A nonce for an app's own sign-in (B11.1's native Google sign-in): the app passes it to
   * the provider, which puts it in the ID token, and the token comes back once with it.
   */
  async nonce(id: string): Promise<string> {
    const { p } = await this.provider(id);
    if (p.kind !== 'oidc') throw new AccountFailure('provider_unknown');
    const nonce = newToken();
    await this.ctx.db.query(
      `INSERT INTO accounts_oauth_states (state_hash, provider, purpose, nonce_hash, expires_at)
       VALUES ($1, $2, 'native', $1, now() + make_interval(mins => $3))`,
      [hashToken(nonce), p.id, STATE_MINUTES],
    );
    return nonce;
  }

  /**
   * An app signed in with the provider itself and hands over the ID token (B11.1): checked
   * as the web's is, for one of the game's client ids (`audiences` names the app's), with
   * a nonce from `nonce` that has not been used. Then as the web callback.
   */
  async native(id: string, idToken: string, from: From): Promise<Outcome> {
    const { p, s } = await this.provider(id);
    if (p.kind !== 'oidc') throw new AccountFailure('provider_unknown');
    await this.notLocked(from);
    let claims;
    try {
      claims = await verifyIdToken(
        p,
        runtimeOf(this.ctx).keys,
        idToken,
        (n) => typeof n === 'string',
      );
    } catch (err) {
      return this.failed(p, s, from, err);
    }
    const used = await this.ctx.db.query(
      `DELETE FROM accounts_oauth_states
       WHERE state_hash = $1 AND provider = $2 AND purpose = 'native' AND expires_at > now()
       RETURNING provider`,
      [hashToken(String(claims.nonce)), p.id],
    );
    if (used.length === 0) return this.refuse(p, s, from, 'unknown, used or expired nonce');
    return this.resolve(p, profileOf(claims, p.fields), from, s);
  }

  /**
   * Who the profile is here. A linked sign-in reaches its account. Otherwise a confirmed
   * email the provider vouches for reaches the account that confirmed the same email (and
   * links it); an account that never confirmed it can be taken over by finishing the
   * sign-up (whoever registered the address first may not be its owner). Anyone else signs
   * up. Never by an email the provider does not vouch for.
   */
  private async resolve(p: Provider, given: Profile, from: From, s: AccountSettings) {
    const profile = vouched(given);
    const [linked] = await this.ctx.db.query<{ account_id: number; deleted: boolean }>(
      `UPDATE accounts_identities i SET last_used_at = now() FROM accounts_accounts a
       WHERE a.id = i.account_id AND i.game_id = $1 AND i.provider = $2 AND i.subject = $3
       RETURNING i.account_id, a.deleted_at IS NOT NULL AS deleted`,
      [this.ctx.gameId, p.id, profile.subject],
    );
    if (linked) {
      if (linked.deleted) return this.refuse(p, s, from, 'account purged');
      return this.enter(linked.account_id, p, profile, from, s, false);
    }
    if (profile.emailVerified && profile.email !== null) {
      const [a] = await this.ctx.db.query<{ id: number; verified: boolean }>(
        `SELECT id, email_verified_at IS NOT NULL AS verified FROM accounts_accounts
         WHERE game_id = $1 AND lower(email) = $2 AND deleted_at IS NULL`,
        [this.ctx.gameId, profile.email],
      );
      if (a?.verified) return this.enter(a.id, p, profile, from, s, true);
      if (a) return this.pend('sign-up', p, profile, a.id);
    }
    return this.pend('sign-up', p, profile, null);
  }

  /** Signs in to a known account, linking the provider when asked; its code first if it has one. */
  private async enter(
    accountId: number,
    p: Provider,
    profile: Profile,
    from: From,
    s: AccountSettings,
    link: boolean,
  ): Promise<Outcome> {
    const [a] = await this.ctx.db.query<{ totp: boolean; verified: boolean }>(
      `SELECT totp_enabled_at IS NOT NULL AND totp_secret IS NOT NULL AS totp,
         email_verified_at IS NOT NULL AS verified
       FROM accounts_accounts WHERE id = $1`,
      [accountId],
    );
    if (!a) return this.refuse(p, s, from, 'no account');
    if (s.requireVerifiedEmail && !a.verified && this.accounts.confirmationRequired(s))
      throw new AccountFailure('unverified');
    // A provider does not stand in for the account's own second factor, but a trusted
    // device does (B3.1e), as at the password login.
    if (a.totp) {
      if (!(await this.accounts.trust.check(accountId, from.deviceId, from.trust))) {
        return this.pend('two-step', p, profile, accountId);
      }
      if (link) await this.addIdentity(accountId, p, profile, s);
      return {
        kind: 'session',
        session: await this.session(accountId, true, { ...from, mfaTrusted: true }),
      };
    }
    if (link) await this.addIdentity(accountId, p, profile, s);
    return { kind: 'session', session: await this.session(accountId, false, from) };
  }

  private async pend(
    step: PendingStep,
    p: Provider,
    profile: Profile,
    accountId: number | null,
  ): Promise<Outcome> {
    const token = newToken();
    await this.ctx.db.query(
      `INSERT INTO accounts_oauth_pending
         (token_hash, step, provider, subject, email, email_verified, account_id, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(mins => $8))`,
      [
        hashToken(token),
        step,
        p.id,
        profile.subject,
        profile.email,
        profile.emailVerified,
        accountId,
        PENDING_MINUTES,
      ],
    );
    return { kind: 'pending', step, token };
  }

  /**
   * Links a provider's id to the account; false when it already was. An id linked to
   * another account stays there, and an account links one sign-in per provider. The
   * account's email is told, in case it was not the player.
   */
  private async addIdentity(
    accountId: number,
    p: { id: string; label: string },
    profile: { subject: string; email: string | null },
    s: AccountSettings,
  ): Promise<boolean> {
    const added = await this.ctx.db.query(
      `INSERT INTO accounts_identities (game_id, provider, subject, account_id, email)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING account_id`,
      [this.ctx.gameId, p.id, profile.subject, accountId, profile.email],
    );
    if (added.length === 0) {
      const [owner] = await this.ctx.db.query<{ account_id: number }>(
        'SELECT account_id FROM accounts_identities WHERE game_id = $1 AND provider = $2 AND subject = $3',
        [this.ctx.gameId, p.id, profile.subject],
      );
      if (owner?.account_id === accountId) return false;
      throw new AccountFailure(owner ? 'identity_taken' : 'provider_linked', undefined, {
        provider: p.label,
      });
    }
    await this.ctx.audit.write({
      actor: `account:${accountId}`,
      action: 'sign-in.linked',
      target: `account:${accountId}`,
      data: { provider: p.id },
    });
    const [a] = await this.ctx.db.query<{ email: string }>(
      'SELECT email FROM accounts_accounts WHERE id = $1',
      [accountId],
    );
    if (a) await this.accounts.mail(a.email, 'linked', { provider: p.label }, s);
    this.ctx.log.info('a sign-in was linked', { accountId, provider: p.id });
    return true;
  }

  private async pendingRow(token: string): Promise<PendingRow | undefined> {
    const [row] = await this.ctx.db.query<PendingRow>(
      `SELECT step, provider, subject, email, email_verified, account_id
       FROM accounts_oauth_pending
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`,
      [hashToken(token)],
    );
    return row;
  }

  /** What the last step asks, for its form. */
  async pending(token: string | undefined): Promise<PendingView> {
    const row = token ? await this.pendingRow(token) : undefined;
    if (!row) throw new AccountFailure('sign_in_expired');
    const s = await this.accounts.settings();
    return {
      step: row.step,
      provider: row.provider,
      label: this.label(s, row.provider),
      email: row.email,
      // As the last step reads it: a vouched email that is not a valid one is typed.
      emailVerified: vouched({
        subject: row.subject,
        email: row.email,
        emailVerified: row.email_verified,
      }).emailVerified,
      claims: row.step === 'sign-up' && row.account_id !== null,
    };
  }

  /** Uses up a pending step; false when it was already used or expired. */
  private async consume(token: string): Promise<boolean> {
    const rows = await this.ctx.db.query(
      `UPDATE accounts_oauth_pending SET used_at = now()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING step`,
      [hashToken(token)],
    );
    return rows.length > 0;
  }

  /** The last step: the sign-up answers, or the authenticator code. Ends in a session. */
  async finish(token: string | undefined, input: FinishInput, from: From): Promise<SessionInfo> {
    const s = await this.accounts.settings();
    const row = token ? await this.pendingRow(token) : undefined;
    if (!token || !row) throw new AccountFailure('sign_in_expired');
    return row.step === 'two-step'
      ? this.finishTwoStep(token, row, input.totp, input.trustDevice === true, from, s)
      : this.finishSignUp(token, row, input, from, s);
  }

  private async finishTwoStep(
    token: string,
    row: PendingRow,
    code: string | undefined,
    trustDevice: boolean,
    from: From,
    s: AccountSettings,
  ): Promise<SessionInfo> {
    const accountId = row.account_id!;
    const [a] = await this.ctx.db.query<{
      email: string;
      totp_secret: string | null;
      totp_enabled_at: Date | null;
    }>(
      'SELECT email, totp_secret, totp_enabled_at FROM accounts_accounts WHERE id = $1 AND deleted_at IS NULL',
      [accountId],
    );
    if (!a) throw new AccountFailure('sign_in_expired');
    // The login's keys: guesses here and at the login share one growing delay.
    const keys = [`email:${a.email.toLowerCase()}`, `ip:${from.ip}`];
    const wait = await this.accounts.lockedFor(keys);
    if (wait > 0) throw new AccountFailure('locked', wait);
    const mfa = !!(a.totp_enabled_at && a.totp_secret);
    if (mfa) {
      if (!code) throw new AccountFailure('totp_required');
      const used = await this.accounts.useCode(accountId, a.totp_secret!, code);
      if (used === 'wrong') {
        await this.accounts.failed(keys, accountId, s, true);
        throw new AccountFailure('totp_invalid');
      }
      if (used === 'used') throw new AccountFailure('totp_used');
    }
    if (!(await this.consume(token))) throw new AccountFailure('sign_in_expired');
    await this.accounts.clearFailures(keys);
    await this.addIdentity(
      accountId,
      { id: row.provider, label: this.label(s, row.provider) },
      row,
      s,
    );
    const session = await this.session(accountId, mfa, from);
    if (mfa && trustDevice) {
      const trust = await this.accounts.trust.add(accountId, from);
      if (trust) return { ...session, trust };
    }
    return session;
  }

  /**
   * A first sign-in: the same questions as the sign-up form (B3.2b). No account is made
   * until the age check and both documents pass; a refused age uses the step up. The
   * account's email is the provider's when it vouches for it (confirmed at once), else the
   * one the player types (confirmed later by its link, play first). An unconfirmed account
   * that held the provider's confirmed email becomes the player's: its password, codes,
   * second password and other sign-ins go, and everyone signed in to it is signed out.
   */
  private async finishSignUp(
    token: string,
    row: PendingRow,
    input: FinishInput,
    from: From,
    s: AccountSettings,
  ): Promise<SessionInfo> {
    const useUp = async (err: AccountFailure): Promise<never> => {
      await this.consume(token);
      throw err;
    };
    if (input.refusedBefore) return useUp(new AccountFailure('age_refused'));
    if (input.acceptTerms !== s.termsVersion) throw new AccountFailure('terms_required');
    if (input.acceptPrivacy !== s.privacyVersion) throw new AccountFailure('privacy_required');
    try {
      this.accounts.checkAge(input.birthDate ?? '', input.country ?? '', s);
    } catch (err) {
      if (err instanceof AccountFailure && err.code === 'age_refused') return useUp(err);
      throw err;
    }
    const own = vouched({
      subject: row.subject,
      email: row.email,
      emailVerified: row.email_verified,
    });
    const verified = own.emailVerified;
    const addr = email.safeParse(verified ? own.email : (input.email ?? row.email ?? ''));
    if (!addr.success) throw new AccountFailure('invalid_email');
    const claim = row.account_id;
    let claimedTrust: EndedTrust = { devices: [], signedOut: [] };

    const accountId = await this.ctx.db.transaction(async (tx) => {
      const used = await tx.query(
        `UPDATE accounts_oauth_pending SET used_at = now()
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING step`,
        [hashToken(token)],
      );
      if (used.length === 0) throw new AccountFailure('sign_in_expired');
      let id: number;
      if (claim !== null) {
        const [taken] = await tx.query<{ id: number }>(
          `UPDATE accounts_accounts SET email_verified_at = now(), password_hash = NULL,
             totp_secret = NULL, totp_enabled_at = NULL, second_password_hash = NULL,
             second_password_set_at = NULL,
             terms_version = $3, terms_accepted_at = now(), privacy_version = $4,
             privacy_accepted_at = now(), age_checked_at = now()
           WHERE id = $1 AND lower(email) = $2 AND email_verified_at IS NULL
             AND deleted_at IS NULL
           RETURNING id`,
          [claim, addr.data, s.termsVersion, s.privacyVersion],
        );
        if (!taken) throw new AccountFailure('sign_in_expired');
        id = claim;
        await tx.query(
          'DELETE FROM accounts_tickets t USING accounts_sessions x WHERE x.id = t.session_id AND x.account_id = $1',
          [id],
        );
        await tx.query(
          'UPDATE accounts_sessions SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL',
          [id],
        );
        await tx.query('DELETE FROM accounts_tokens WHERE account_id = $1', [id]);
        await tx.query('DELETE FROM accounts_identities WHERE account_id = $1', [id]);
        await tx.query('DELETE FROM accounts_oauth_states WHERE account_id = $1', [id]);
        await tx.query('DELETE FROM accounts_oauth_pending WHERE account_id = $1', [id]);
        // The password went: no browser stays trusted on it (B3.1e).
        claimedTrust = await this.accounts.trust.endIn(tx, id);
      } else {
        const [made] = await tx.query<{ id: number }>(
          `INSERT INTO accounts_accounts (game_id, email, password_hash, email_verified_at,
             terms_version, terms_accepted_at, privacy_version, privacy_accepted_at, age_checked_at)
           VALUES ($1, $2, NULL, CASE WHEN $3 THEN now() END, $4, now(), $5, now(),
             now())
           ON CONFLICT DO NOTHING RETURNING id`,
          [this.ctx.gameId, addr.data, verified, s.termsVersion, s.privacyVersion],
        );
        if (!made) throw new AccountFailure('email_taken');
        id = made.id;
      }
      const linked = await tx.query(
        `INSERT INTO accounts_identities (game_id, provider, subject, account_id, email)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING account_id`,
        [this.ctx.gameId, row.provider, row.subject, id, row.email],
      );
      if (linked.length === 0) {
        throw new AccountFailure('identity_taken', undefined, {
          provider: this.label(s, row.provider),
        });
      }
      return id;
    });

    if (claim !== null) {
      disconnectAccount(this.ctx, accountId, 'account_claimed', 'accounts.disconnect.claimed');
    }
    if (claim !== null) await this.accounts.trust.ended(accountId, 'claimed', claimedTrust);
    if (verified) this.accounts.announceConfirmed(accountId);
    else await this.accounts.sendToken(accountId, addr.data, 'verify', s.verifyHours * 60, s);
    await this.ctx.audit.write({
      actor: `account:${accountId}`,
      action: claim !== null ? 'sign-in.claimed' : 'signed-up',
      target: `account:${accountId}`,
      data: { provider: row.provider },
    });
    this.ctx.log.info(claim !== null ? 'an unconfirmed account was claimed' : 'signed up', {
      accountId,
      provider: row.provider,
    });
    if (s.requireVerifiedEmail && !verified && this.accounts.confirmationRequired(s))
      throw new AccountFailure('unverified');
    return this.session(accountId, false, from);
  }

  /**
   * The account's linked sign-ins, for its settings; `available` is false for a provider
   * the owner turned off since (it is no way in until it is back on).
   */
  async identities(accountId: number): Promise<
    {
      provider: string;
      label: string;
      email: string | null;
      linkedAt: string;
      available: boolean;
    }[]
  > {
    const s = await this.accounts.settings();
    const rows = await this.ctx.db.query<{
      provider: string;
      email: string | null;
      created_at: Date;
    }>(
      'SELECT provider, email, created_at FROM accounts_identities WHERE account_id = $1 ORDER BY created_at',
      [accountId],
    );
    return rows.map((r) => ({
      provider: r.provider,
      label: this.label(s, r.provider),
      email: r.email,
      linkedAt: r.created_at.toISOString(),
      available: isProviderId(r.provider) && isReady(s.signIn, r.provider),
    }));
  }

  /**
   * Unlinks a provider, unless nothing that works would be left: a password, or another
   * sign-in whose provider is turned on (one the owner turned off is no way in).
   */
  async unlink(accountId: number, provider: string): Promise<void> {
    const s = await this.accounts.settings();
    const works = (id: string) => isProviderId(id) && isReady(s.signIn, id);
    await this.ctx.db.transaction(async (tx) => {
      const [a] = await tx.query<{ has_password: boolean }>(
        'SELECT password_hash IS NOT NULL AS has_password FROM accounts_accounts WHERE id = $1 FOR UPDATE',
        [accountId],
      );
      const list = await tx.query<{ provider: string }>(
        'SELECT provider FROM accounts_identities WHERE account_id = $1',
        [accountId],
      );
      if (!list.some((r) => r.provider === provider)) throw new AccountFailure('not_linked');
      const left = list.filter((r) => r.provider !== provider && works(r.provider));
      if (!a?.has_password && left.length === 0) throw new AccountFailure('last_sign_in');
      await tx.query('DELETE FROM accounts_identities WHERE account_id = $1 AND provider = $2', [
        accountId,
        provider,
      ]);
    });
    await this.ctx.audit.write({
      actor: `account:${accountId}`,
      action: 'sign-in.unlinked',
      target: `account:${accountId}`,
      data: { provider },
    });
  }
}

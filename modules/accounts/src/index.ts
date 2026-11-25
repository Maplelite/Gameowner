import { defineModule, z, type HttpRequest } from '@mmorpg/sdk';
import { COUNTRIES } from './countries.js';
import {
  AGE_COOKIE,
  ageRefused,
  cookie,
  cookieValue,
  deviceCookie,
  deviceId,
  deviceOf,
  fromOf,
  route,
  sessionBody,
  sessionCookies,
  trustCookie,
  SESSION_COOKIE,
} from './http.js';
import {
  LEGAL_PAGES,
  LEGAL_STRINGS,
  legalParams,
  renderLegal,
  type LegalLinks,
  type LegalPage,
} from './legal.js';
import { migrations, TABLES } from './migrations.js';
import { runtimeOf } from './runtime.js';
import { AccountFailure, AccountService, type SecondPasswordRefusal } from './service.js';
import { DEV_PUBLIC_URL, gameAddress, settingsInfo, settingsSchema } from './settings.js';
import { SignInService } from './sign-in.js';
import { signInRoutes } from './sign-in-routes.js';

export { AccountService, AccountFailure } from './service.js';
export type {
  ConsentState,
  SecondPasswordRefusal,
  SecondPasswordState,
  SignUpAnswers,
} from './service.js';
export { CONSENT_AGES, settingsSchema as accountSettingsSchema } from './settings.js';
export { COUNTRIES } from './countries.js';
export { LEGAL_PAGES, LEGAL_STRINGS, type LegalPage } from './legal.js';
export { totp, base32Decode } from './crypto.js';
export { SESSION_COOKIE, DEVICE_COOKIE, AGE_COOKIE, OAUTH_COOKIE, TRUST_COOKIE } from './http.js';
export type { TrustedDevice } from './trust.js';
export { PROVIDERS, redirectUri, type ProviderId } from './providers.js';

export interface AccountsApi {
  service: AccountService;
  /**
   * Whether a request's session may play or delete a character (B3.1b): null when it may,
   * else what it still owes: `second_password_required` or `second_password_unset`.
   */
  secondPasswordRefusal(request: {
    headers: HttpRequest['headers'];
  }): Promise<SecondPasswordRefusal | null>;
  /**
   * Whether the account confirmed its email (B3.1c, play first). Trading (B7.6), mail
   * (B6.4), the auction house (B7.10) and the cash shop (B7.11) ask it before an account
   * acts, and refuse with `accounts.error.email_unconfirmed`. Modules that do not depend
   * on accounts ask the `accounts.verified` condition instead.
   */
  isVerified(accountId: number): Promise<boolean>;
}

const STRINGS: Record<string, string> = {
  ...LEGAL_STRINGS,
  'accounts.mail.verify.subject': 'Confirm your email for {game}',
  'accounts.mail.verify.body':
    'Welcome to {game}! Confirm your email by opening this link: {link} If you did not make this account, you can make it yours: open the link, then choose Forgot your password on the login screen.',
  'accounts.mail.verify-forgot.subject':
    'Confirm your email for {game}, then choose a new password',
  'accounts.mail.verify-forgot.body':
    'A new password was asked for the {game} account of this email, which was never confirmed. Confirm the email by opening this link: {link} Then choose Forgot your password again on the sign-in page and a link for a new password follows. If it was not you, ignore this mail.',
  'accounts.mail.reset.subject': 'Reset your {game} password',
  'accounts.mail.reset.body':
    'Open this link to choose a new password. It works once, for 30 minutes: {link}',
  'accounts.mail.second-password.subject': 'Reset your {game} second password',
  'accounts.mail.second-password.body':
    'Open this link to choose a new second password. It works once, for 30 minutes: {link}',
  'accounts.mail.delete.subject': 'Delete your {game} account',
  'accounts.mail.delete.body':
    'Someone asked to delete the {game} account of this email. If it was you, open this link to delete it: {link} If it was not you, ignore this mail; nothing changes.',
  'accounts.mail.linked.subject': 'A sign-in was added to your {game} account',
  'accounts.mail.linked.body':
    'You can now sign in to {game} with {provider}. If it was not you, sign in, remove it in your account settings, and change your password.',
  'accounts.mail.deletion.subject': 'Your {game} account will be deleted',
  'accounts.mail.deletion.body':
    'Your {game} account and its characters will be deleted for good on {date}. To keep them, log in before then and choose Keep my account.',
  'accounts.disconnect.deleted': 'This account is being deleted.',
  'accounts.disconnect.reset': 'The password of this account was changed. Log in again.',
  'accounts.disconnect.claimed':
    'The owner of this account email signed in with it, so the account is theirs now.',
  'accounts.disconnect.untrusted':
    'This device is no longer trusted for this account. Log in again.',
  'accounts.sign-in.with': 'Continue with {provider}',
  'accounts.sign-in.unconfirmed':
    'Confirm your email to trade, send mail, use the auction house or the cash shop, and reset your password.',
  'accounts.error.invalid_email': 'Enter a valid email address.',
  'accounts.error.weak_password': 'Use a password of at least 10 characters.',
  'accounts.error.terms_required': 'Accept the terms of service to create an account.',
  'accounts.error.email_taken': 'An account with this email already exists.',
  'accounts.error.invalid_credentials': 'The email or password is not right.',
  'accounts.error.locked': 'Too many attempts. Try again in a moment.',
  'accounts.error.unverified': 'Confirm your email first. Check your inbox for the link.',
  'accounts.error.totp_required': 'Enter the code from your authenticator app.',
  'accounts.error.totp_invalid': 'That code is not right. Codes change every 30 seconds.',
  'accounts.error.invalid_token': 'This link has expired or was already used.',
  'accounts.error.invalid_ticket': 'Your login expired. Log in again.',
  'accounts.error.second_password_required': 'Enter your second password to continue.',
  'accounts.error.second_password_unset': 'Set a second password before you play.',
  'accounts.error.second_password_invalid': 'That second password is not right.',
  'accounts.error.second_password_weak': 'Use a second password of {min} to {max} characters.',
  'accounts.error.second_password_same':
    'Your second password must be different from your account password.',
  'accounts.error.second_password_kept':
    'This game needs a second password. You can change it but not remove it.',
  'accounts.error.second_password_off': 'This game does not use a second password.',
  'accounts.error.privacy_required': 'Accept the privacy policy to create an account.',
  'accounts.error.invalid_birth_date': 'Enter your date of birth.',
  'accounts.error.invalid_country': 'Choose the country you live in.',
  'accounts.error.age_refused': 'Sorry, you cannot create an account.',
  'accounts.error.consent_required':
    'The terms of service or the privacy policy changed. Read and accept them to play.',
  'accounts.error.deletion_pending':
    'This account is being deleted. Choose Keep my account to play again.',
  'accounts.error.not_deleting': 'This account is not being deleted.',
  'accounts.error.email_unconfirmed':
    'Confirm your email first. You can send the link again from your account.',
  'accounts.error.sign_in_failed': 'Signing in with {provider} did not work. Try again.',
  'accounts.error.sign_in_cancelled': 'You did not finish signing in with {provider}.',
  'accounts.error.provider_unavailable':
    '{provider} is not answering right now. Try again later, or log in another way.',
  'accounts.error.sign_in_expired': 'This sign-in took too long. Start again.',
  'accounts.error.provider_unknown': 'This way to sign in is not available.',
  'accounts.error.password_sign_in_off':
    'This game lets players in with the other sign-ins, not with an email and a password.',
  'accounts.error.identity_taken': 'That {provider} account is already linked to another account.',
  'accounts.error.provider_linked':
    'Your account already has a {provider} sign-in. Remove it first to link another.',
  'accounts.error.not_linked': 'That sign-in is not linked to your account.',
  'accounts.error.totp_used': 'That code was just used. Wait for the next one.',
  'accounts.error.last_sign_in':
    'This is the only way into your account. Set a password or link another sign-in first.',
};

/** The legal pages, where the store listing and the game link to them. */
function links(s: { publicUrl: string; legal: { siteUrl: string } }, website: boolean): LegalLinks {
  const base = s.legal.siteUrl.replace(/\/$/, '');
  return {
    privacyUrl: `${base}/api/accounts/legal/privacy`,
    termsUrl: `${base}/api/accounts/legal/terms`,
    deleteUrl: `${base}/api/accounts/legal/delete`,
    // On a server with the website the request page is the website's (L16), else the game client's.
    requestUrl: website
      ? `${s.publicUrl.replace(/\/+$/, '')}/#/account/delete`
      : `${gameAddress(s.publicUrl, false)}/account/delete`,
  };
}

const PAGES = new Set(Object.keys(LEGAL_PAGES));

export default defineModule<AccountsApi>({
  manifest: { id: 'accounts', version: '0.1.0', layer: 'foundation', tables: TABLES },

  register(ctx) {
    const service = new AccountService(ctx);
    const sessionOf = async (req: { headers: HttpRequest['headers'] }) =>
      cookieValue(req, SESSION_COOKIE);
    const signIns = new SignInService(ctx, service);
    ctx.db.registerMigrations(migrations);
    ctx.strings.register(STRINGS);
    // Edited in the editor's settings screen (B4.2c), legal details and sign-in providers
    // included. The settings are read on each use, so a change applies to the next request.
    ctx.settings.register(settingsSchema, settingsInfo);

    // Play first (B3.1c): until its email is confirmed an account cannot trade, send mail,
    // use the auction house or the cash shop. Those modules ask this without depending on
    // accounts; an account they have not seen, or a game without accounts, counts as not
    // confirmed.
    ctx.conditions.register({
      name: 'accounts.verified',
      description:
        'The account confirmed its email. Pass the account in context.data.accountId (a connection has it as session.accountId).',
      params: z.object({}),
      check: (_entity, _p, context) => {
        const id = context.data?.accountId;
        return typeof id === 'number' && runtimeOf(ctx).verified.get(id) === true;
      },
    });

    // Game connections present a single-use ticket; HTTP requests carry the session cookie.
    ctx.auth.setHook({
      authenticate: (token) =>
        token
          ? service.authenticateTicket(token)
          : Promise.resolve({ ok: false, messageKey: 'accounts.error.invalid_ticket' }),
      authenticateHttp: async (req) => {
        const token = await sessionOf(req);
        return token ? service.httpSession(token, req.path) : null;
      },
    });

    const r = ctx.http;
    r.route({
      method: 'GET',
      path: '/terms',
      handler: async () => {
        const s = await service.settings();
        return { status: 200, body: { version: s.termsVersion, privacy: s.privacyVersion } };
      },
    });
    // What the sign-up form asks (B3.2b): the versions to accept, links to read them, and
    // the countries to choose from. Neutral: it says nothing of the minimum ages.
    r.route({
      method: 'GET',
      path: '/sign-up',
      handler: async () => {
        const s = await service.settings();
        const l = links(s, ctx.website);
        return {
          status: 200,
          body: {
            game: s.legal.gameName,
            terms: { version: s.termsVersion, url: l.termsUrl },
            privacy: { version: s.privacyVersion, url: l.privacyUrl },
            countries: COUNTRIES,
            // Days a browser can be trusted after the code; 0: no "Trust this device" (B3.1e).
            trustDays: s.trustedDeviceDays,
            // Only for the website's sign-up (W0w), which has a birth year and no country: the
            // lowest and the strictest age any rule here asks.
            ...(ctx.website && {
              // Where the game is: its address with /play, empty while none is set (the development
              // address is the setting's default, not an address).
              gameUrl:
                s.publicUrl && s.publicUrl !== DEV_PUBLIC_URL ? gameAddress(s.publicUrl, true) : '',
              ages: {
                lowest: Math.min(s.minimumAge, ...Object.values(s.minimumAgeByCountry)),
                strictest: Math.max(s.minimumAge, ...Object.values(s.minimumAgeByCountry)),
              },
            }),
          },
        };
      },
    });
    // The privacy policy, terms and deletion page (B3.2b), public so the store listing and
    // the sign-up form can link to them.
    r.route({
      method: 'GET',
      path: '/legal/:page',
      handler: async (req) => {
        const page = req.params.page!;
        if (!PAGES.has(page)) return { status: 404, body: { error: 'not_found' } };
        const s = await service.settings();
        const html = renderLegal(
          page as LegalPage,
          s,
          legalParams(s, links(s, ctx.website), ctx.strings),
          ctx.strings,
        );
        return {
          status: 200,
          body: html,
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' },
        };
      },
    });
    // Rate limits (B3.1b) count per address before sign-in and per account after it; failed
    // logins and second passwords also lock with growing delays.
    r.route({
      method: 'POST',
      path: '/register',
      rateLimit: { perSecond: 0.2, burst: 10 },
      handler: route(
        z.object({
          email: z.string(),
          password: z.string(),
          acceptTerms: z.string(),
          acceptPrivacy: z.string(),
          birthDate: z.string().max(10),
          country: z.string().max(2),
        }),
        async (b, req) => {
          try {
            const refusedBefore = cookieValue(req, AGE_COOKIE) === 'refused';
            return {
              status: 201,
              body: { accountId: await service.register({ ...b, refusedBefore }) },
            };
          } catch (err) {
            // A browser turned away by the age check stays turned away for a while, so a
            // different date does not just get through (owner, minimum-age: a simple check).
            if (!(err instanceof AccountFailure && err.code === 'age_refused')) throw err;
            return ageRefused(ctx, err);
          }
        },
      ),
    });
    // Accepting the terms and privacy policy again after their versions changed.
    r.route({
      method: 'POST',
      path: '/consent',
      access: 'signed-in',
      rateLimit: { perSecond: 0.5, burst: 5 },
      handler: route(z.object({ terms: z.string(), privacy: z.string() }), async (b, req) => {
        await service.acceptConsent(req.session!.accountId, b.terms, b.privacy);
        return { status: 200, body: { accepted: true } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/verify',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(z.object({ token: z.string() }), async (b) => {
        await service.verifyEmail(b.token);
        return { status: 200, body: { verified: true } };
      }),
    });
    // Playing first, a player may lose the first link (B3.1c): a fresh one, now and then.
    r.route({
      method: 'POST',
      path: '/verify/resend',
      access: 'signed-in',
      rateLimit: { perSecond: 0.02, burst: 3 },
      handler: route(z.object({}), async (_b, req) => {
        const sent = await service.resendVerification(req.session!.accountId);
        return { status: 202, body: sent ? { ok: true } : { ok: true, alreadyConfirmed: true } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/login',
      rateLimit: { perSecond: 2, burst: 30 },
      handler: route(
        z.object({
          email: z.string(),
          password: z.string(),
          totp: z.string().optional(),
          // Trust this browser after the code (B3.1e).
          trustDevice: z.boolean().optional(),
        }),
        async (b, req) => {
          const device = deviceOf(req);
          const session = await service.login({ ...b, ...fromOf(req, device) });
          return {
            status: 200,
            body: sessionBody(session),
            headers: { 'set-cookie': await sessionCookies(ctx, session, device) },
          };
        },
      ),
    });
    r.route({
      method: 'POST',
      path: '/logout',
      rateLimit: { perSecond: 2, burst: 20 },
      handler: async (req) => {
        const token = await sessionOf(req);
        if (token) await service.logout(token);
        return {
          status: 200,
          body: { ok: true },
          headers: { 'set-cookie': await cookie(ctx, null) },
        };
      },
    });
    r.route({
      method: 'POST',
      path: '/rotate',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(z.object({}), async (_b, req) => {
        const next = await service.rotate((await sessionOf(req))!);
        return next
          ? {
              status: 200,
              body: { rotated: true },
              headers: { 'set-cookie': await cookie(ctx, next) },
            }
          : { status: 200, body: { rotated: false } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/password/forgot',
      rateLimit: { perSecond: 0.1, burst: 5 },
      handler: route(z.object({ email: z.string() }), async (b) => {
        await service.forgotPassword(b.email);
        return { status: 202, body: { ok: true } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/password/reset',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(z.object({ token: z.string(), password: z.string() }), async (b) => {
        // What went because it was set up before the email was confirmed (B3.1c).
        const removed = await service.resetPassword(b.token, b.password);
        return { status: 200, body: { ok: true, removed } };
      }),
    });
    r.route({
      method: 'GET',
      path: '/me',
      access: 'signed-in',
      // The website's pages ask this on every request they answer (who is this, which roles), so a
      // phone, a PC and a few tabs of one account use it fast: a cheap read, a roomy limit (K5).
      rateLimit: { perSecond: 50, burst: 200 },
      handler: async (req) => {
        return { status: 200, body: await me(req) };
      },
    });
    const me = async (req: HttpRequest) => {
      return {
        accountId: req.session!.accountId,
        roles: req.session!.roles,
        // Staff roles that wait for the email or the authenticator code, and for which (B3.1f).
        heldBack: (
          await service.rolesOf(
            req.session!.accountId,
            req.session!.mfa === true,
            req.session!.trusted === true,
          )
        ).heldBack,
        // Whether this sign-in used the authenticator code (the settings screen needs it).
        mfa: req.session!.mfa === true,
        // The two-step came from a trusted device, not a code in this session (B3.1e).
        trusted: req.session!.trusted === true,
        trustDays: (await service.settings()).trustedDeviceDays,
        ...(await service.profile(req.session!.accountId)),
        // Linked sign-ins with other services (B3.1c).
        identities: await signIns.identities(req.session!.accountId),
        secondPassword: await service.secondPasswordState((await sessionOf(req))!),
      };
    };
    r.route({
      method: 'POST',
      path: '/ticket',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(z.object({}), async (_b, req) => ({
        status: 200,
        body: { ticket: await service.issueTicket((await sessionOf(req))!) },
      })),
    });
    r.route({
      method: 'POST',
      path: '/totp/setup',
      access: 'signed-in',
      rateLimit: { perSecond: 0.5, burst: 5 },
      handler: route(z.object({}), async (_b, req) => ({
        status: 200,
        body: await service.totpSetup(req.session!.accountId),
      })),
    });
    r.route({
      method: 'POST',
      path: '/totp/enable',
      access: 'signed-in',
      rateLimit: { perSecond: 0.5, burst: 5 },
      handler: route(z.object({ code: z.string() }), async (b, req) => {
        await service.totpEnable(req.session!.accountId, b.code);
        return { status: 200, body: { enabled: true } };
      }),
    });

    // The authenticator code typed in a session already signed in (B3.1e): the editor's
    // two-step prompt, and the way to tick "Trust this device" there.
    r.route({
      method: 'POST',
      path: '/totp/verify',
      access: 'signed-in',
      rateLimit: { perSecond: 0.5, burst: 5 },
      handler: route(
        z.object({ code: z.string().max(16), trustDevice: z.boolean().optional() }),
        async (b, req) => {
          const device = deviceOf(req);
          const trust = await service.verifyCode((await sessionOf(req))!, b, fromOf(req, device));
          const cookies = [
            ...(device.fresh ? [await deviceCookie(ctx, device.raw)] : []),
            ...(trust ? [await trustCookie(ctx, trust)] : []),
          ];
          return {
            status: 200,
            body: { verified: true, trusted: trust !== null },
            ...(cookies.length > 0 && { headers: { 'set-cookie': cookies } }),
          };
        },
      ),
    });
    // Trusted devices (B3.1e): the list, and removing one or all of them.
    r.route({
      method: 'GET',
      path: '/trusted-devices',
      access: 'signed-in',
      rateLimit: { perSecond: 2, burst: 20 },
      handler: async (req) => ({
        status: 200,
        body: {
          days: (await service.settings()).trustedDeviceDays,
          devices: await service.trust.list(req.session!.accountId, deviceId(deviceOf(req).raw)),
        },
        headers: { 'cache-control': 'no-store' },
      }),
    });
    r.route({
      method: 'POST',
      path: '/trusted-devices/remove',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(z.object({ id: z.number().int().positive() }), async (b, req) => {
        const mine = deviceId(deviceOf(req).raw);
        const keep = { session: await service.sessionId((await sessionOf(req))!), device: mine };
        const gone = await service.trust.remove(req.session!.accountId, b.id, keep);
        if (gone === null) return { status: 404, body: { error: 'not_found' } };
        // The browser that was removed forgets its token, unless another account of this
        // browser is still trusted on it (they share the one cookie).
        const here = gone === mine && !(await service.trust.deviceStillTrusted(mine));
        return {
          status: 200,
          body: { removed: true },
          ...(here && { headers: { 'set-cookie': await trustCookie(ctx, null) } }),
        };
      }),
    });
    r.route({
      method: 'POST',
      path: '/trusted-devices/remove-all',
      access: 'signed-in',
      rateLimit: { perSecond: 0.5, burst: 5 },
      handler: route(z.object({}), async (_b, req) => {
        const mine = deviceId(deviceOf(req).raw);
        const keep = { session: await service.sessionId((await sessionOf(req))!), device: mine };
        const removed = await service.trust.removeAll(req.session!.accountId, keep);
        return {
          status: 200,
          body: { removed },
          ...((await service.trust.deviceStillTrusted(mine))
            ? {}
            : { headers: { 'set-cookie': await trustCookie(ctx, null) } }),
        };
      }),
    });

    // The second password at character select (B3.1b): set, typed once per session,
    // changed or removed with the current one, and replaced through an emailed link.
    const secret = z.string().max(256);
    r.route({
      method: 'POST',
      path: '/second-password/verify',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(z.object({ secondPassword: secret }), async (b, req) => {
        await service.verifySecondPassword((await sessionOf(req))!, b.secondPassword, req.ip);
        return { status: 200, body: { passed: true } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/second-password',
      access: 'signed-in',
      rateLimit: { perSecond: 0.5, burst: 5 },
      handler: route(
        z.object({ secondPassword: secret, current: secret.optional() }),
        async (b, req) => {
          await service.setSecondPassword((await sessionOf(req))!, b, req.ip);
          return { status: 200, body: { set: true } };
        },
      ),
    });
    r.route({
      method: 'POST',
      path: '/second-password/remove',
      access: 'signed-in',
      rateLimit: { perSecond: 0.5, burst: 5 },
      handler: route(z.object({ current: secret }), async (b, req) => {
        await service.removeSecondPassword((await sessionOf(req))!, b.current, req.ip);
        return { status: 200, body: { set: false } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/second-password/forgot',
      access: 'signed-in',
      rateLimit: { perSecond: 0.05, burst: 3 },
      handler: route(z.object({}), async (_b, req) => {
        await service.forgotSecondPassword((await sessionOf(req))!);
        return { status: 202, body: { ok: true } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/second-password/reset',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(z.object({ token: z.string(), secondPassword: secret }), async (b) => {
        await service.resetSecondPassword(b.token, b.secondPassword);
        return { status: 200, body: { set: true } };
      }),
    });

    // Deleting the account (B3.2b, design 2.26.7, Google Play): in the game with the
    // password, or from the web page with an emailed link; kept by signing in and choosing
    // to keep it before the recovery window ends; purged after it.
    r.route({
      method: 'POST',
      path: '/delete',
      access: 'signed-in',
      rateLimit: { perSecond: 0.2, burst: 5 },
      handler: route(
        z.object({
          password: z.string().max(1024).default(''),
          totp: z.string().max(16).optional(),
        }),
        async (b, req) => {
          const until = await service.requestDeletion((await sessionOf(req))!, b, req.ip);
          // No password to type (the account signs in with a provider): a link was mailed.
          if (until === 'mailed') return { status: 202, body: { mailed: true } };
          return {
            status: 200,
            body: { purgeAfter: until.toISOString() },
            headers: { 'set-cookie': await cookie(ctx, null) },
          };
        },
      ),
    });
    r.route({
      method: 'POST',
      path: '/delete/cancel',
      access: 'signed-in',
      rateLimit: { perSecond: 0.5, burst: 5 },
      handler: route(z.object({}), async (_b, req) => {
        await service.cancelDeletion(req.session!.accountId);
        return { status: 200, body: { kept: true } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/delete/request',
      rateLimit: { perSecond: 0.05, burst: 3 },
      handler: route(z.object({ email: z.string() }), async (b) => {
        await service.requestDeletionByEmail(b.email);
        return { status: 202, body: { ok: true } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/delete/confirm',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(z.object({ token: z.string() }), async (b) => {
        const until = await service.confirmDeletion(b.token);
        return { status: 200, body: { purgeAfter: until.toISOString() } };
      }),
    });

    // Sign-in with Google, Discord and other providers (B3.1c).
    signInRoutes(ctx, signIns, service);

    ctx.commands.register({
      name: 'accounts.purge',
      description: 'Purge accounts past the deletion recovery window now (the job runs every hour)',
      contexts: ['console'],
      params: z.object({}),
      run: async () => {
        return `purged ${await service.purgeDeleted()}`;
      },
    });
    ctx.commands.register({
      name: 'accounts.role',
      description: 'Grant or remove a role on an account',
      contexts: ['console'],
      params: z.object({
        email: z.string(),
        role: z.string().min(1),
        grant: z.boolean().default(true),
        // Grant only once the account's email counts for a staff role (STAFF_EMAIL uses it).
        whenConfirmed: z.boolean().default(false),
      }),
      run: async ({ email, role, grant, whenConfirmed }) => {
        const rows = await ctx.db.query<{ id: number }>(
          'SELECT id FROM accounts_accounts WHERE game_id = $1 AND lower(email) = lower($2) AND deleted_at IS NULL',
          [ctx.gameId, email],
        );
        if (!rows[0]) throw new Error(`no account for ${email}`);
        if (whenConfirmed && grant !== false && !(await service.staffEmailOk(rows[0].id))) {
          throw new Error(`email not confirmed yet for ${email}`);
        }
        await service.setRole(rows[0].id, role, grant !== false);
        return `${grant !== false ? 'granted' : 'removed'} ${role} for ${email}`;
      },
    });
    ctx.commands.register({
      name: 'accounts.create-admin',
      description:
        'Make a confirmed account with the admin role and the given password: the owner of a game the hub made (K2)',
      contexts: ['console'],
      params: z.object({
        email: z.string(),
        password: z.string().min(10).max(200),
        // The game's name as its creator gave it on the hub (its sign-up, mails and legal pages say it).
        gameName: z.string().trim().min(1).max(60).optional(),
      }),
      run: async ({ email, password, gameName }) => {
        if (gameName) {
          const now = await ctx.settings.get(settingsSchema);
          if (now.legal.gameName !== gameName) {
            await ctx.settings.set({ ...now, legal: { ...now.legal, gameName } });
          }
        }
        const s = await service.settings();
        const id = await service.register({
          email,
          password,
          acceptTerms: s.termsVersion,
          acceptPrivacy: s.privacyVersion,
          // The owner accepted the hub's terms on the hub; here the account only has to exist.
          birthDate: '1990-01-01',
          country: 'US',
        });
        await service.confirmed(id);
        await service.setRole(id, 'admin', true);
        return `made ${email}`;
      },
    });
    ctx.commands.register({
      name: 'accounts.verify',
      description: 'Mark an account email as verified (development and support)',
      contexts: ['console'],
      params: z.object({ email: z.string() }),
      run: async ({ email }) => {
        const rows = await ctx.db.query<{ id: number }>(
          'SELECT id FROM accounts_accounts WHERE game_id = $1 AND lower(email) = lower($2) AND deleted_at IS NULL',
          [ctx.gameId, email],
        );
        if (rows.length === 0) throw new Error(`no account for ${email}`);
        await service.confirmed(rows[0]!.id);
        return `verified ${email}`;
      },
    });
  },

  api: (ctx) => {
    const service = new AccountService(ctx);
    return {
      service,
      secondPasswordRefusal: async (req) => {
        const token = cookieValue(req, SESSION_COOKIE);
        return token ? service.secondPasswordRefusal(token) : 'second_password_required';
      },
      isVerified: (accountId) => service.isVerified(accountId),
    };
  },

  async start(ctx) {
    const service = new AccountService(ctx);
    ctx.jobs.every('purge-expired', 3_600_000, () => service.purgeExpired());
    // Turning trusted devices off (0 days) ends all trust at once, so it cannot come back.
    ctx.settings.watch(() => service.trust.dropAllIfOff());
    // After a reload, players still connected keep their answer to `accounts.verified`; a
    // confirmation from another process (the console) reaches them within a minute.
    await service.loadVerified([
      ...new Set(
        ctx.connections
          .list()
          .map((c) => c.session.accountId)
          .filter((id): id is number => typeof id === 'number'),
      ),
    ]);
    ctx.jobs.every('refresh-verified', 60_000, () => service.refreshVerified());
    // The purge asks every module to drop the account's data (account.purged): only the game has
    // them all, so a hub (W0s2) leaves it to the game and never removes the row on its own.
    if (ctx.serverMode !== 'hub') {
      ctx.jobs.every('purge-deleted', 3_600_000, async () => {
        await service.purgeDeleted();
      });
    }
    // The policies name the operator: a live game should not run with them blank.
    const s = await service.settings();
    if (process.env.NODE_ENV === 'production' && (!s.legal.operatorName || !s.legal.contactEmail)) {
      ctx.log.warn('accounts: legal.operatorName and legal.contactEmail are not set', {});
    }
  },
});

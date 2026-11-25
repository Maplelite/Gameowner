import {
  hashToken,
  newToken,
  type HttpReply,
  type HttpRequest,
  type ModuleContext,
  type z,
} from '@mmorpg/sdk';
import { AccountFailure, type SessionInfo } from './service.js';
import { settingsSchema } from './settings.js';
import { TRUST_COOKIE, trustTokenOf, type Trusted } from './trust.js';

export const SESSION_COOKIE = 'mmorpg_session';
/** A long-lived random id per browser (B3.1b): one character in play per device. */
export const DEVICE_COOKIE = 'mmorpg_device';
/** Set on a browser the age check turned away, so it cannot just try another date (B3.2b). */
export const AGE_COOKIE = 'mmorpg_signup';
/**
 * A sign-in with a provider on its way (B3.1c): ties the provider's answer to the browser
 * that asked, then holds the sign-in's last step. Only for the sign-in routes, minutes long.
 */
export const OAUTH_COOKIE = 'mmorpg_oauth';
export const OAUTH_PATH = '/api/accounts/oauth';

export const STATUS: Record<AccountFailure['code'], number> = {
  invalid_email: 400,
  weak_password: 400,
  terms_required: 400,
  email_taken: 409,
  invalid_credentials: 401,
  locked: 429,
  unverified: 403,
  totp_required: 401,
  totp_invalid: 401,
  invalid_token: 400,
  second_password_required: 403,
  second_password_unset: 403,
  second_password_invalid: 401,
  second_password_weak: 400,
  second_password_same: 400,
  second_password_kept: 409,
  second_password_off: 409,
  privacy_required: 400,
  invalid_birth_date: 400,
  invalid_country: 400,
  age_refused: 403,
  consent_required: 403,
  deletion_pending: 409,
  not_deleting: 409,
  email_unconfirmed: 403,
  sign_in_failed: 401,
  sign_in_cancelled: 401,
  provider_unavailable: 503,
  sign_in_expired: 400,
  provider_unknown: 404,
  password_sign_in_off: 403,
  identity_taken: 409,
  provider_linked: 409,
  not_linked: 404,
  last_sign_in: 409,
  totp_used: 401,
};
export { TRUST_COOKIE };

export function cookieValue(
  req: { headers: HttpRequest['headers'] },
  name = SESSION_COOKIE,
): string | undefined {
  const raw = req.headers.cookie;
  const header = Array.isArray(raw) ? raw.join(';') : raw;
  for (const part of header?.split(';') ?? []) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

const DEVICE_VALUE = /^[\w-]{20,64}$/;

/**
 * The browser's device cookie, or a new one when it has none. Sessions store a hash of it,
 * so the raw value never leaves this module.
 */
export function deviceOf(req: { headers: HttpRequest['headers'] }): {
  raw: string;
  fresh: boolean;
} {
  const raw = cookieValue(req, DEVICE_COOKIE);
  return raw && DEVICE_VALUE.test(raw) ? { raw, fresh: false } : { raw: newToken(), fresh: true };
}

export const deviceId = (raw: string) => hashToken(`device:${raw}`).slice(0, 32);

export async function deviceCookie(ctx: ModuleContext, raw: string): Promise<string> {
  const s = await ctx.settings.get(settingsSchema);
  const secure = s.secureCookies ? '; Secure' : '';
  // About 400 days, the longest a browser keeps a cookie.
  return `${DEVICE_COOKIE}=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000${secure}`;
}

/** The session cookie, set or cleared. */
export async function cookie(ctx: ModuleContext, session: SessionInfo | null): Promise<string[]> {
  const s = await ctx.settings.get(settingsSchema);
  const secure = s.secureCookies ? '; Secure' : '';
  if (!session) return [`${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`];
  const maxAge = Math.max(0, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000));
  return [
    `${SESSION_COOKIE}=${session.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`,
  ];
}

/**
 * The sign-in cookie with `value` for `seconds`, or cleared. Lax, so it comes back with the
 * provider's redirect (a top-level navigation).
 */
export async function oauthCookie(
  ctx: ModuleContext,
  value: string | null,
  seconds = 0,
): Promise<string> {
  const s = await ctx.settings.get(settingsSchema);
  const secure = s.secureCookies ? '; Secure' : '';
  const age = value === null ? 0 : seconds;
  return `${OAUTH_COOKIE}=${value ?? ''}; Path=${OAUTH_PATH}; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
}

/**
 * The trust cookie (B3.1e): the random token that makes this browser a trusted device, apart
 * from the device cookie. HttpOnly, SameSite=Lax (so it comes back with a provider's
 * redirect), and Secure where the other sign-in cookies are. Cleared with no `trust`.
 */
export async function trustCookie(ctx: ModuleContext, trust: Trusted | null): Promise<string> {
  const s = await ctx.settings.get(settingsSchema);
  const secure = s.secureCookies ? '; Secure' : '';
  const age = trust ? Math.round(trust.days * 86_400) : 0;
  return `${TRUST_COOKIE}=${trust?.token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
}

/**
 * The cookies of a new session: the session, the device when the browser had none, and the
 * trust token when the person just trusted this browser.
 */
export async function sessionCookies(
  ctx: ModuleContext,
  session: SessionInfo,
  device: { raw: string; fresh: boolean },
): Promise<string[]> {
  const out = await cookie(ctx, session);
  if (device.fresh) out.push(await deviceCookie(ctx, device.raw));
  if (session.trust) out.push(await trustCookie(ctx, session.trust));
  return out;
}

/** What a sign-in answers in JSON, as `POST /login` does. */
export const sessionBody = (session: SessionInfo) => ({
  expiresAt: session.expiresAt.toISOString(),
  mfa: session.mfa,
  // An account being deleted: the player may keep it or sign out again.
  ...(session.purgeAfter && { purgeAfter: session.purgeAfter.toISOString() }),
});

/** Where a sign-in comes from: its address, browser and device. */
export function fromOf(req: HttpRequest, device: { raw: string }) {
  const ua = req.headers['user-agent'];
  return {
    ip: req.ip,
    userAgent: typeof ua === 'string' ? ua : undefined,
    deviceId: deviceId(device.raw),
    trust: trustTokenOf(cookieValue(req, TRUST_COOKIE)),
  };
}

export function failure(err: unknown): HttpReply {
  if (err instanceof AccountFailure) {
    return {
      status: STATUS[err.code],
      body: {
        error: err.code,
        messageKey: `accounts.error.${err.code}`,
        ...(err.params && { params: err.params }),
      },
      headers: err.retryAfterSeconds ? { 'retry-after': String(err.retryAfterSeconds) } : undefined,
    };
  }
  throw err;
}

/** Parses a JSON body against a schema; a mismatch is a 400 the handler never sees. */
export function route<S extends z.ZodTypeAny>(
  schema: S,
  handler: (body: z.output<S>, req: HttpRequest) => Promise<HttpReply>,
): (req: HttpRequest) => Promise<HttpReply> {
  return async (req) => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) return { status: 400, body: { error: 'bad_request' } };
    try {
      return await handler(parsed.data, req);
    } catch (err) {
      return failure(err);
    }
  };
}

/** The age check's refusal (B3.2b): the browser stays turned away for a while. The cookie is for
 * all of /api, not only /api/accounts, so the website's own sign-up (W0w) sees it as well. */
export async function ageRefused(ctx: ModuleContext, err: AccountFailure): Promise<HttpReply> {
  const s = await ctx.settings.get(settingsSchema);
  const reply = failure(err);
  if (s.ageRetryHours <= 0) return reply;
  const secure = s.secureCookies ? '; Secure' : '';
  return {
    ...reply,
    headers: {
      'set-cookie': `${AGE_COOKIE}=refused; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${Math.round(s.ageRetryHours * 3600)}${secure}`,
    },
  };
}

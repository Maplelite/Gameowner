import { z, type HttpReply, type HttpRequest, type ModuleContext } from '@mmorpg/sdk';
import {
  AGE_COOKIE,
  ageRefused,
  cookie,
  cookieValue,
  deviceOf,
  failure,
  fromOf,
  OAUTH_COOKIE,
  oauthCookie,
  route,
  sessionBody,
  SESSION_COOKIE,
  sessionCookies,
} from './http.js';
import { AccountFailure, type AccountService } from './service.js';
import { gameAddress, settingsSchema } from './settings.js';
import type { Outcome, SignInService } from './sign-in.js';

/** Nothing about a sign-in is kept by the browser or passed on to the next page. */
const PRIVATE = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
const STATE_SECONDS = 600;
const PENDING_SECONDS = 900;

/**
 * The sign-in routes (B3.1c), under /api/accounts/oauth. The browser goes to `start`, the
 * provider's page, then `callback` (the redirect address entered in the provider's
 * console), which sends it on to the client's `/account/sign-in` page with what happened;
 * no code or token is ever in that page's address. An app's own sign-in (B11.1) posts an
 * ID token to `token` instead. Every route has its own rate limit, and failures count
 * toward the login's lockout of the address.
 */
export function signInRoutes(
  ctx: ModuleContext,
  signIns: SignInService,
  accounts: AccountService,
): void {
  const r = ctx.http;
  const sessionOf = (req: { headers: HttpRequest['headers'] }) => cookieValue(req, SESSION_COOKIE);

  /** Back to the client's sign-in page, with what happened in its query. */
  const back = async (params: Record<string, string>, cookies: string[]): Promise<HttpReply> => {
    const s = await ctx.settings.get(settingsSchema);
    const url = new URL(`${gameAddress(s.publicUrl, ctx.website)}/account/sign-in`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return {
      status: 302,
      headers: { ...PRIVATE, location: url.toString(), 'set-cookie': cookies },
    };
  };

  /** Where a sign-in begun on the editor or the website asked to come back to (a cookie, ten minutes). */
  const NEXT_COOKIE = 'kichi_next';
  const nextCookie = async (value: string | null): Promise<string> => {
    const s = await ctx.settings.get(settingsSchema);
    return `${NEXT_COOKIE}=${value ?? ''}; Path=/api/accounts/oauth; HttpOnly; SameSite=Lax; Max-Age=${value ? STATE_SECONDS : 0}${s.publicUrl.startsWith('https:') ? '; Secure' : ''}`;
  };

  /** Where a finished sign-in goes when it began on the editor or the website, else null. */
  const destinationOf = async (req: { headers: HttpRequest['headers'] }) => {
    const next = cookieValue(req, NEXT_COOKIE);
    if (next !== 'editor' && next !== 'site') return null;
    const base = (await ctx.settings.get(settingsSchema)).publicUrl.replace(/\/+$/, '');
    return next === 'editor' ? `${base}/editor/` : `${base}/#/account`;
  };

  const landed = async (
    outcome: Outcome,
    provider: string,
    device: { raw: string; fresh: boolean },
  ): Promise<HttpReply> => {
    if (outcome.kind === 'session') {
      const cookies = await sessionCookies(ctx, outcome.session, device);
      return back({ provider }, [...cookies, await oauthCookie(ctx, null)]);
    }
    if (outcome.kind === 'kept') {
      // The browser's own session is this player's: it stays as it is (and its second password).
      return back({ provider }, [await oauthCookie(ctx, null)]);
    }
    if (outcome.kind === 'pending') {
      const pending = await oauthCookie(ctx, outcome.token, PENDING_SECONDS);
      return back({ step: outcome.step, provider }, [pending]);
    }
    if (outcome.kind === 'deleted') {
      // Signed out, as `POST /delete` signs out: the account only waits to go.
      return back({ deleted: outcome.purgeAfter.toISOString(), provider }, [
        ...(await cookie(ctx, null)),
        await oauthCookie(ctx, null),
      ]);
    }
    return back({ linked: provider }, [await oauthCookie(ctx, null)]);
  };

  // The buttons: which providers the game offers, by id and label only.
  r.route({
    method: 'GET',
    path: '/oauth/providers',
    rateLimit: { perSecond: 5, burst: 30 },
    handler: async () => {
      return {
        status: 200,
        body: {
          providers: await signIns.providers(),
          // Said only when the creator turned the game's own email and password off (K6).
          ...((await accounts.settings()).emailSignIn ? {} : { passwordSignIn: false }),
        },
      };
    },
  });

  r.route({
    method: 'GET',
    path: '/oauth/:provider/start',
    rateLimit: { perSecond: 1, burst: 20 },
    handler: async (req) => {
      try {
        const { url, binding } = await signIns.start(req.params.provider!, null);
        const cookies = [await oauthCookie(ctx, binding, STATE_SECONDS)];
        // The editor's and the website's buttons: after the sign-in, back there (K6).
        if (req.query.next === 'editor' || req.query.next === 'site') {
          cookies.push(await nextCookie(req.query.next));
        }
        return {
          status: 302,
          headers: { ...PRIVATE, location: url, 'set-cookie': cookies },
        };
      } catch (err) {
        return failure(err);
      }
    },
  });

  // A signed-in player links another provider: the same trip, for their account. A post,
  // so another site cannot start it; the client then sends the browser to `url`.
  r.route({
    method: 'POST',
    path: '/oauth/:provider/link',
    access: 'signed-in',
    rateLimit: { perSecond: 0.2, burst: 5 },
    handler: route(z.object({}), async (_b, req) => {
      const { url, binding } = await signIns.start(req.params.provider!, req.session!.accountId);
      return {
        status: 200,
        body: { url },
        headers: { ...PRIVATE, 'set-cookie': await oauthCookie(ctx, binding, STATE_SECONDS) },
      };
    }),
  });

  // An account with no password confirms its deletion by signing in again with a provider
  // it has linked (B3.1c): the code and second password first, as `POST /delete` asks.
  r.route({
    method: 'POST',
    path: '/oauth/:provider/delete',
    access: 'signed-in',
    rateLimit: { perSecond: 0.2, burst: 5 },
    handler: route(z.object({ totp: z.string().max(16).optional() }), async (b, req) => {
      const accountId = await accounts.deletionByProvider(sessionOf(req)!, b.totp, req.ip);
      const { url, binding } = await signIns.start(req.params.provider!, accountId, 'delete');
      return {
        status: 200,
        body: { url },
        headers: { ...PRIVATE, 'set-cookie': await oauthCookie(ctx, binding, STATE_SECONDS) },
      };
    }),
  });

  r.route({
    method: 'GET',
    path: '/oauth/:provider/callback',
    rateLimit: { perSecond: 2, burst: 30 },
    handler: async (req) => {
      const provider = req.params.provider!;
      const q = (k: string) => {
        const v = req.query[k];
        return typeof v === 'string' ? v : undefined;
      };
      const device = deviceOf(req);
      let held: string | undefined;
      try {
        held = sessionOf(req);
        const heldAccount = held ? await accounts.accountIdOf(held) : undefined;
        const outcome = await signIns.callback(
          provider,
          { code: q('code'), state: q('state'), error: q('error') },
          cookieValue(req, OAUTH_COOKIE),
          fromOf(req, device),
          held && heldAccount !== undefined ? { token: held, accountId: heldAccount } : undefined,
        );
        const reply = await landed(outcome, provider, device);
        if (
          held &&
          outcome.kind === 'pending' &&
          (await accounts.accountIdOf(held)) === undefined
        ) {
          // The trip needs one more step and signed the browser's other player out.
          reply.headers = {
            ...reply.headers,
            'set-cookie': [
              reply.headers?.['set-cookie'] ?? [],
              await cookie(ctx, null),
            ].flat() as string[],
          };
        }
        const dest = await destinationOf(req);
        if (dest) {
          // Only a finished sign-in goes there; a last step (sign-up, code) is the client's, and
          // the cookie waits for it: `finish` then says where to go.
          const done = outcome.kind === 'session' || outcome.kind === 'kept';
          const cookies = [
            reply.headers?.['set-cookie'] ?? [],
            ...(done ? [await nextCookie(null)] : []),
          ].flat();
          return {
            ...reply,
            headers: {
              ...reply.headers,
              ...(done && { location: dest }),
              'set-cookie': cookies as string[],
            },
          };
        }
        return reply;
      } catch (err) {
        if (!(err instanceof AccountFailure) || err.code === 'provider_unknown') {
          return failure(err);
        }
        // A session of another player that the failed trip signed out: its cookie goes too.
        const gone = held && (await accounts.accountIdOf(held)) === undefined;
        return back({ error: err.code, provider }, [
          await oauthCookie(ctx, null),
          await nextCookie(null),
          ...(gone ? await cookie(ctx, null) : []),
        ]);
      }
    },
  });

  // An app's own sign-in (B11.1): a nonce for the provider, then the ID token it gave.
  r.route({
    method: 'POST',
    path: '/oauth/:provider/nonce',
    rateLimit: { perSecond: 2, burst: 30 },
    handler: route(z.object({}), async (_b, req) => ({
      status: 200,
      body: { nonce: await signIns.nonce(req.params.provider!) },
      headers: PRIVATE,
    })),
  });
  r.route({
    method: 'POST',
    path: '/oauth/:provider/token',
    rateLimit: { perSecond: 2, burst: 30 },
    handler: route(z.object({ idToken: z.string().max(16_384) }), async (b, req) => {
      const device = deviceOf(req);
      const outcome = await signIns.native(req.params.provider!, b.idToken, fromOf(req, device));
      if (outcome.kind === 'session') {
        return {
          status: 200,
          body: sessionBody(outcome.session),
          headers: { ...PRIVATE, 'set-cookie': await sessionCookies(ctx, outcome.session, device) },
        };
      }
      if (outcome.kind !== 'pending') throw new Error('an app sign-in never links');
      // The last step: the app shows the questions and posts them to `finish` with `pending`.
      return {
        status: 202,
        body: { pending: outcome.token, ...(await signIns.pending(outcome.token)) },
        headers: {
          ...PRIVATE,
          'set-cookie': await oauthCookie(ctx, outcome.token, PENDING_SECONDS),
        },
      };
    }),
  });

  // The last step's form: what it asks (the sign-up questions, or the code).
  r.route({
    method: 'GET',
    path: '/oauth/pending',
    rateLimit: { perSecond: 1, burst: 20 },
    handler: async (req) => {
      try {
        const view = await signIns.pending(cookieValue(req, OAUTH_COOKIE));
        return { status: 200, body: view, headers: PRIVATE };
      } catch (err) {
        return failure(err);
      }
    },
  });

  r.route({
    method: 'POST',
    path: '/oauth/finish',
    rateLimit: { perSecond: 1, burst: 20 },
    handler: route(
      z.object({
        pending: z.string().max(64).optional(),
        password: z.string().max(200).optional(),
        totp: z.string().max(16).optional(),
        trustDevice: z.boolean().optional(),
        acceptTerms: z.string().max(64).optional(),
        acceptPrivacy: z.string().max(64).optional(),
        birthDate: z.string().max(10).optional(),
        country: z.string().max(2).optional(),
        email: z.string().max(254).optional(),
      }),
      async (b, req) => {
        const device = deviceOf(req);
        const token = b.pending ?? cookieValue(req, OAUTH_COOKIE);
        try {
          const session = await signIns.finish(
            token,
            { ...b, refusedBefore: cookieValue(req, AGE_COOKIE) === 'refused' },
            fromOf(req, device),
          );
          const cookies = await sessionCookies(ctx, session, device);
          const next = await destinationOf(req);
          return {
            status: 200,
            body: { ...sessionBody(session), ...(next && { next }) },
            headers: {
              ...PRIVATE,
              'set-cookie': [
                ...cookies,
                await oauthCookie(ctx, null),
                ...(next ? [await nextCookie(null)] : []),
              ],
            },
          };
        } catch (err) {
          if (!(err instanceof AccountFailure && err.code === 'age_refused')) throw err;
          // As at the sign-up form: this browser stays turned away for a while.
          const reply = await ageRefused(ctx, err);
          const age = reply.headers?.['set-cookie'];
          return {
            ...reply,
            headers: {
              ...PRIVATE,
              'set-cookie': [...(age ? [String(age)] : []), await oauthCookie(ctx, null)],
            },
          };
        }
      },
    ),
  });

  r.route({
    method: 'POST',
    path: '/oauth/:provider/unlink',
    access: 'signed-in',
    rateLimit: { perSecond: 0.5, burst: 5 },
    handler: route(z.object({}), async (_b, req) => {
      await signIns.unlink(req.session!.accountId, req.params.provider!);
      return { status: 200, body: { unlinked: true } };
    }),
  });
}

/**
 * A return path on this game's own address (a website page such as `/#/app/admin`), or null: it
 * starts with one `/`, has no `\\`, no spaces or control characters, and is at most 500 long.
 */
export function sameOriginPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  // eslint-disable-next-line no-control-regex
  if (!/^\/(?![/\\])[^\s\\<>"`\x00-\x1f\x7f]*$/.test(raw)) return null;
  // What a browser would make of it, from any address, stays at that address.
  const at = new URL(raw, 'http://game.invalid');
  return at.origin === 'http://game.invalid' ? `${at.pathname}${at.search}${at.hash}` : null;
}

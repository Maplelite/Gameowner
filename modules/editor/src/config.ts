import {
  sameOrigin,
  z,
  type ConfigGroup,
  type HttpReply,
  type HttpRequest,
  type ModuleContext,
} from '@mmorpg/sdk';
import { describeSchema, type FieldSpec } from './schema.js';
import { EditorFailure, editorOf, type Editor } from './service.js';

/** A change must come from the editor's own page (the SDK's check, shared with sessions). */
export { sameOrigin };

/** The permission of the settings screen (B4.2c); admin has it through '*'. */
export const SETTINGS = 'settings.edit';

/** One form of the settings screen as the web app gets it: plain JSON, no secret values. */
export interface ConfigGroupView {
  id: string;
  schema: FieldSpec;
  value: Record<string, unknown>;
  defaults: Record<string, unknown>;
  saved: Record<string, unknown>;
  revision: number;
  updatedAt: string | null;
  restart: string[];
  pending: string[];
  boundSecrets: Record<string, string[]>;
  notes: Record<string, { text: string; value?: string }>;
  secrets: { path: string; set: boolean; updatedAt: string | null; readable: boolean }[];
  issues: { path: string; message: string }[];
}

const viewSecret = (s: ConfigGroup['secrets'][number]) => ({
  ...s,
  updatedAt: s.updatedAt?.toISOString() ?? null,
});

export function viewOf(g: ConfigGroup): ConfigGroupView {
  return {
    id: g.id,
    schema: describeSchema(g.schema),
    value: g.value,
    defaults: g.defaults,
    saved: g.saved,
    revision: g.revision,
    updatedAt: g.updatedAt?.toISOString() ?? null,
    restart: g.restart,
    pending: g.pending,
    boundSecrets: g.boundSecrets,
    notes: g.notes,
    secrets: g.secrets.map(viewSecret),
    issues: g.issues,
  };
}

/**
 * The settings screen's routes (B4.2c): every module's settings, the server's editable
 * config and the secrets, through the kernel's `ctx.config`. In a save, null clears an
 * optional field (JSON has no undefined). Each needs `settings.edit`
 * and a session that passed two-step sign-in, both checked by the kernel; changes also
 * need the editor's own origin. Nothing here returns a secret's value, and every answer
 * says not to keep it (`cache-control: no-store`).
 */
export function registerConfigRoutes(
  ctx: ModuleContext,
  codeNeeded: (req: HttpRequest) => Promise<void>,
): void {
  const route = (
    method: 'GET' | 'PUT' | 'DELETE',
    path: string,
    fn: (req: HttpRequest, who: Editor) => Promise<unknown>,
  ) =>
    ctx.http.route({
      method,
      path,
      access: 'signed-in',
      permission: SETTINGS,
      mfa: true,
      rateLimit: { perSecond: 2, burst: 30 },
      handler: async (req): Promise<HttpReply> => {
        const headers = { 'cache-control': 'no-store' };
        if (method !== 'GET' && !sameOrigin(req)) {
          return { status: 403, body: { error: 'bad_origin' }, headers };
        }
        try {
          return { status: 200, body: await fn(req, editorOf(req.session!)), headers };
        } catch (err) {
          if (!(err instanceof EditorFailure)) throw err;
          return { status: err.status, body: { error: err.code, ...err.body }, headers };
        }
      },
    });
  const by = (who: Editor) => `account:${who.id}`;
  const parse = <S extends z.ZodTypeAny>(schema: S, req: HttpRequest): z.output<S> => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) throw new EditorFailure(400, 'bad_request');
    return parsed.data;
  };

  route('GET', '/settings', async () => ({
    secretsAvailable: ctx.config.secretsAvailable,
    groups: (await ctx.config.groups()).map(viewOf),
  }));

  route('PUT', '/settings/:group', async (req, who) => {
    // These groups hold the rules for the code on trusted devices (editor: codeOnPublish;
    // accounts: trustedDeviceDays, trustCodeRoles): a trusted device cannot loosen them
    // without typing the code when it is asked for.
    if (req.params.group === 'editor' || req.params.group === 'accounts') await codeNeeded(req);
    const b = parse(
      z.object({
        values: z.record(z.string(), z.unknown()),
        revision: z.number().int().nonnegative(),
      }),
      req,
    );
    const result = await ctx.config.save(req.params.group!, b.values, {
      by: by(who),
      revision: b.revision,
    });
    if (result.ok) {
      return {
        group: viewOf(result.group),
        changed: result.changed,
        clearedSecrets: result.clearedSecrets,
      };
    }
    if (result.error === 'not_found') throw new EditorFailure(404, 'not_found');
    if (result.error === 'invalid') {
      throw new EditorFailure(400, 'invalid', { issues: result.issues });
    }
    throw new EditorFailure(409, 'conflict', { theirs: viewOf(result.group) });
  });

  const secretFailure = (error: 'not_found' | 'secrets_unavailable' | 'invalid') =>
    new EditorFailure(error === 'not_found' ? 404 : error === 'invalid' ? 400 : 409, error);

  // A secret goes in and never comes back: the answer only says whether it is set.
  route('PUT', '/settings/:group/secrets/:path', async (req, who) => {
    const { value } = parse(z.object({ value: z.string() }), req);
    const result = await ctx.config.setSecret(req.params.group!, req.params.path!, value, by(who));
    if (!result.ok) throw secretFailure(result.error);
    return { action: result.action, secret: viewSecret(result.secret) };
  });
  route('DELETE', '/settings/:group/secrets/:path', async (req, who) => {
    const result = await ctx.config.clearSecret(req.params.group!, req.params.path!, by(who));
    if (!result.ok) throw secretFailure(result.error);
    return { action: result.action, secret: viewSecret(result.secret) };
  });
}

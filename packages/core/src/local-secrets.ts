import { describeSchema, type ConfigGroup, type FieldSpec, type SecretResult } from '@mmorpg/sdk';
import type { CoreConfigAdmin } from './platform/config-admin.js';
import type { CoreSecrets } from './platform/secrets.js';
import { testSecret, type SecretTestResult } from './platform/secret-tests.js';

/**
 * The secrets the server app lists and writes through the local admin door (H2c): every
 * `secret()` field of every group the settings registry knows, so a later module's secret
 * shows up by itself. Same store and same audit log as the editor's Settings screen; the
 * author of a change is "server app". Nothing here returns a value.
 */

export const SERVER_APP_AUTHOR = 'server app';

export interface LocalSecretField {
  group: string;
  path: string;
  /** The field's description from its schema, for the panel. */
  description: string;
  set: boolean;
  updatedAt: string | null;
  readable: boolean;
}

/** One sign-in provider as the server app's OAuth cards show it (plain settings, no secret). */
export interface LocalProvider {
  id: string;
  label: string;
  enabled: boolean;
  clientId: string;
  /** Apple only. */
  teamId?: string;
  keyId?: string;
  /** The address to enter in the provider's console, from the same note the editor shows. */
  redirectUri: string;
  secret: { path: string; set: boolean; updatedAt: string | null; readable: boolean };
}

export interface LocalSignIn {
  /** False when the game has no sign-in providers (the accounts module is off). */
  available: boolean;
  publicUrl: string;
  providers: LocalProvider[];
}

/** What the server app may change of a provider: only these plain fields. */
export interface LocalSignInPatch {
  publicUrl?: string;
  provider?: string;
  enabled?: boolean;
  clientId?: string;
  teamId?: string;
  keyId?: string;
}

export type LocalSignInResult =
  | {
      ok: true;
      signIn: LocalSignIn;
      /** Secrets the change removed because they are bound to what changed (paths). */
      clearedSecrets: string[];
    }
  | {
      ok: false;
      error: 'not_found' | 'invalid' | 'conflict';
      issues?: { path: string; message: string }[];
    };

export interface LocalSecrets {
  available: boolean;
  signIn(): Promise<LocalSignIn>;
  saveSignIn(patch: LocalSignInPatch): Promise<LocalSignInResult>;
  list(): Promise<LocalSecretField[]>;
  set(group: string, path: string, value: string | null): Promise<SecretResult>;
  test(group: string, path: string): Promise<SecretTestResult>;
}

function specAt(spec: FieldSpec, path: string): FieldSpec | undefined {
  let at: FieldSpec | undefined = spec;
  for (const key of path.split('.')) {
    at = at?.kind === 'object' ? at.fields[key] : undefined;
  }
  return at;
}

const describe = (g: ConfigGroup, path: string): string =>
  specAt(describeSchema(g.schema), path)?.description ?? '';

/** The group that holds the sign-in providers (modules/accounts); its settings are the one source. */
const SIGN_IN_GROUP = 'accounts';

export function localSecrets(config: CoreConfigAdmin, store: CoreSecrets): LocalSecrets {
  const view = async (): Promise<LocalSignIn> => {
    const g = await config.group(SIGN_IN_GROUP);
    const signIn = (g?.value.signIn ?? undefined) as
      Record<string, Record<string, unknown>> | undefined;
    if (!g || !signIn) return { available: false, publicUrl: '', providers: [] };
    return {
      available: true,
      publicUrl: String(g.value.publicUrl ?? ''),
      providers: Object.entries(signIn).map(([id, p]) => {
        const path = `signIn.${id}.clientSecret`;
        const state = g.secrets.find((x) => x.path === path);
        return {
          id,
          label: String(p.label ?? id),
          enabled: p.enabled === true,
          clientId: String(p.clientId ?? ''),
          ...(id === 'apple'
            ? { teamId: String(p.teamId ?? ''), keyId: String(p.keyId ?? '') }
            : {}),
          redirectUri: g.notes[`signIn.${id}`]?.value ?? '',
          secret: {
            path,
            set: state?.set ?? false,
            updatedAt: state?.updatedAt?.toISOString() ?? null,
            readable: state?.readable ?? true,
          },
        };
      }),
    };
  };
  return {
    get available() {
      return config.secretsAvailable;
    },
    signIn: view,
    async saveSignIn(patch) {
      const g = await config.group(SIGN_IN_GROUP);
      if (!g) return { ok: false, error: 'not_found' };
      const values: Record<string, unknown> = {};
      // An empty address means "back to the default" (the address the app started the game
      // with), never an empty address: redirect and email links would become relative.
      if (patch.publicUrl !== undefined) {
        values.publicUrl =
          patch.publicUrl === '' ? (g.defaults.publicUrl ?? g.value.publicUrl) : patch.publicUrl;
      }
      if (patch.provider !== undefined) {
        const known = (await view()).providers.find((p) => p.id === patch.provider);
        if (!known) return { ok: false, error: 'not_found' };
        const fields: Record<string, unknown> = {};
        for (const k of [
          'enabled',
          'clientId',
          ...(known.id === 'apple' ? ['teamId', 'keyId'] : []),
        ] as const) {
          if (patch[k as keyof LocalSignInPatch] !== undefined)
            fields[k] = patch[k as keyof LocalSignInPatch];
        }
        values.signIn = { [known.id]: fields };
      }
      const saved = await config.save(SIGN_IN_GROUP, values, {
        by: SERVER_APP_AUTHOR,
        revision: g.revision,
      });
      if (saved.ok) {
        return { ok: true, signIn: await view(), clearedSecrets: saved.clearedSecrets };
      }
      if (saved.ok === false && saved.error === 'invalid') {
        return { ok: false, error: 'invalid', issues: saved.issues };
      }
      return {
        ok: false,
        error: saved.ok === false && saved.error === 'conflict' ? 'conflict' : 'not_found',
      };
    },
    async list() {
      const out: LocalSecretField[] = [];
      for (const g of await config.groups()) {
        for (const s of g.secrets) {
          out.push({
            group: g.id,
            path: s.path,
            description: describe(g, s.path),
            set: s.set,
            updatedAt: s.updatedAt?.toISOString() ?? null,
            readable: s.readable,
          });
        }
      }
      return out;
    },
    async set(group, path, value) {
      return value === null
        ? config.clearSecret(group, path, SERVER_APP_AUTHOR)
        : config.setSecret(group, path, value, SERVER_APP_AUTHOR);
    },
    async test(group, path) {
      const g = await config.group(group);
      if (!g?.secrets.some((s) => s.path === path)) {
        return { ok: false, message: 'That key is not one of the game’s.' };
      }
      const secret = await store.get(group === 'server' ? 'core' : group, path);
      // A module with its own Test for the secret (the Save to GitHub token) answers first.
      const own = config.secretTester(group);
      if (own && secret !== undefined) {
        const answered = await own(path, g.value, secret).catch(() => ({
          ok: false,
          message: 'The test could not be run.',
        }));
        if (answered) return answered;
      }
      return testSecret({
        path,
        value: g.value,
        secret,
        redirectUri: g.notes[path.replace(/clientSecret$/, '').replace(/\.$/, '')]?.value,
      });
    },
  };
}

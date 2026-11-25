import { checkReleaseToken, type AppSettings } from './settings.js';
import { DEFAULT_API, scrub } from './releases.js';

/**
 * Keys and tokens in one place (H2c). The panel's page lists every key the app and the game
 * use, in plain words, and sets, replaces, removes and tests them. The rules, for every key:
 *  - a value is only ever written. It is never sent back, never logged, never part of an
 *    error or of the page: the page learns "set or not" and "when it was last changed";
 *  - the app's own keys stay in data/app.json (a file only the app's user can read), never
 *    copied into the game;
 *  - the game's keys are not kept here at all. They go through the local admin door of the
 *    running game (packages/core/src/local-admin.ts) into its encrypted secrets store, the
 *    same one the editor's Settings screen uses, so both show the same state. Which keys
 *    exist is whatever the game's settings registry marks as secret, so a later module's key
 *    shows up by itself.
 */

export interface KeyView {
  /** `app:<name>` for the app's own, `game:<group>:<path>` for the game's. */
  id: string;
  owner: 'app' | 'game';
  name: string;
  purpose: string;
  /** Where to get it, as short steps. */
  steps: string[];
  set: boolean;
  /** When it was last set, replaced or removed, or null if never or not known. */
  changedAt: string | null;
  /** False when the game stored it with a key it no longer has: enter it again. */
  readable: boolean;
  canTest: boolean;
  /** Not used yet (mail): shown, but cannot be set. */
  forLater: boolean;
  /** `signin`: shown on the sign-in cards instead of the general list. */
  section?: 'signin';
}

/** A sign-in provider's card: plain settings, and the id of its secret key row. */
export interface ProviderView {
  id: string;
  label: string;
  enabled: boolean;
  clientId: string;
  teamId?: string;
  keyId?: string;
  redirectUri: string;
  steps: string[];
  /** The key row of its client secret (Apple: its key), for set, remove and test. */
  secret: KeyView;
}

export interface SignInView {
  available: boolean;
  /** Keys the last save removed because they are tied to what changed (their key row ids). */
  cleared?: string[];
  /** Why the cards are not there, or null. */
  note: string | null;
  publicUrl: string;
  providers: ProviderView[];
}

export interface SignInPatch {
  publicUrl?: string;
  provider?: string;
  enabled?: boolean;
  clientId?: string;
  teamId?: string;
  keyId?: string;
}

export interface KeysView {
  keys: KeyView[];
  /** Why the game's keys are not listed, in a sentence; null when they are. */
  gameNote: string | null;
}

export interface TestResult {
  ok: boolean;
  message: string;
}

/** What the keys page needs from the manager. */
export interface KeysDeps {
  settings(): AppSettings;
  /** Saves new settings to data/app.json. */
  save(next: AppSettings): Promise<void>;
  /** The running game's door, or null when it is not running. */
  door(): { port: number; token: string } | null;
  /** The GitHub API for the Test (tests point it at a local one). */
  api?: string;
  log(text: string): void;
}

const GITHUB_STEPS = (access: string) => [
  'Open github.com, click your picture, then Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token.',
  'Give it a name and the shortest expiry you can live with. Under Repository access choose Only select repositories and pick the one repository.',
  `Under Permissions, Repository permissions, set Contents to ${access}. Leave everything else at No access.`,
  'Click Generate token and paste it here. GitHub shows it only once.',
];

/** The app's own keys. The tunnel switch holds no token (Cloudflare Tunnel runs on its own). */
const APP_KEYS = {
  releaseToken: {
    name: 'Release token (read-only)',
    purpose:
      'Lets this app read the versions of a private releases repository for Check for updates and Update. Not needed for the public releases repository.',
    steps: GITHUB_STEPS('Read-only'),
  },
} as const;

type AppKey = keyof typeof APP_KEYS;
const isAppKey = (name: string): name is AppKey => Object.hasOwn(APP_KEYS, name);

interface Described {
  name: string;
  purpose: string;
  steps: string[];
  canTest: boolean;
  forLater: boolean;
}

const CONSOLES: Record<string, { name: string; steps: string[] }> = {
  google: {
    name: 'Google',
    steps: [
      'Open console.cloud.google.com, make or pick a project, then APIs and Services, Credentials.',
      'Create credentials, OAuth client ID, and choose the type Web application.',
      'Under Authorized redirect URIs add the redirect address shown on this card, exactly as it is.',
      'Copy the Client ID into the field here, and paste the Client secret into the key box.',
    ],
  },
  discord: {
    name: 'Discord',
    steps: [
      'Open discord.com/developers/applications and make or pick an application.',
      'Open OAuth2 and, under Redirects, add the redirect address shown on this card, exactly as it is.',
      'Copy the Client ID into the field here. Click Reset Secret to see the Client Secret and paste it into the key box.',
    ],
  },
  apple: {
    name: 'Apple',
    steps: [
      'Open developer.apple.com, Certificates, Identifiers and Profiles. Make an App ID with Sign in with Apple, then a Services ID: that Services ID is the client id.',
      'On the Services ID turn on Sign in with Apple and add your domain and the redirect address shown on this card, exactly as it is.',
      'Under Keys make a key with Sign in with Apple and download the .p8 file once. Open it as text and paste all of it into the key box.',
      'Type your Team ID (top right of the Apple developer page) and the key’s Key ID in the fields here.',
    ],
  },
  twitch: {
    name: 'Twitch',
    steps: [
      'Open dev.twitch.tv/console, Applications, Register Your Application.',
      'Add the redirect address shown on this card, exactly as it is, as an OAuth Redirect URL.',
      'Manage the application, copy the Client ID into the field here, click New Secret and paste it into the key box.',
    ],
  },
  facebook: {
    name: 'Facebook',
    steps: [
      'Open developers.facebook.com, My Apps, make an app and add the Facebook Login product.',
      'Under Facebook Login, Settings, add the redirect address shown on this card, exactly as it is, to Valid OAuth Redirect URIs.',
      'Under App settings, Basic, copy the App ID into the field here and the App secret into the key box.',
    ],
  },
  other: {
    name: 'Other',
    steps: [
      'Use any service that speaks OpenID Connect (or OAuth 2). Register an app there and add the redirect address shown on this card, exactly as it is.',
      'Copy its client id into the field here and its client secret into the key box.',
      'The addresses of the service (issuer, token address and so on) are set in the editor’s Settings, Sign-in.',
    ],
  },
};

/** The page's words for one of the game's secret fields. */
export function describeGameKey(group: string, path: string, fieldText: string): Described {
  const provider = /(?:^|\.)(\w+)\.clientSecret$/.exec(path)?.[1];
  const known = provider ? CONSOLES[provider] : undefined;
  if (known) {
    return {
      name: `${known.name} sign-in: client secret`,
      purpose: `Lets players sign in to the game with ${known.name}. Needs the client id set on this card first; changing the client id removes this secret.`,
      steps: known.steps,
      canTest: true,
      forLater: false,
    };
  }
  if (provider === 'other' || /clientSecret$/.test(path)) {
    return {
      name: 'Other sign-in: client secret',
      purpose:
        fieldText || 'The client secret of a sign-in service you set up in the editor’s Settings.',
      steps: [
        'Find the client secret in that service’s console, next to the client id, and paste it here.',
      ],
      canTest: true,
      forLater: false,
    };
  }
  if (path === 'mail.password') {
    return {
      name: 'Mail password',
      purpose: 'For later: the game does not send email yet, so there is nothing to set here.',
      steps: [],
      canTest: false,
      forLater: true,
    };
  }
  if (/github/i.test(`${group}.${path}`)) {
    return {
      name: 'Save to GitHub token',
      purpose:
        'Lets the Save to GitHub button write the game’s files to your GitHub repository. It needs write access to that one repository. The repository and the branch are set in the editor’s Settings, Editor, Save to GitHub; changing the repository removes this token. The Test checks that GitHub accepts the token, that it can see the repository and that it may write to it.',
      steps: GITHUB_STEPS('Read and write'),
      canTest: true,
      forLater: false,
    };
  }
  const words = path
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split('.')
    .join(': ')
    .toLowerCase();
  return {
    name: `${group}: ${words}`,
    purpose: fieldText || 'A key the game uses. See that part of the editor’s Settings.',
    steps: ['Get it from the service this setting belongs to, then paste it here.'],
    canTest: false,
    forLater: false,
  };
}

interface DoorField {
  group: string;
  path: string;
  description: string;
  set: boolean;
  updatedAt: string | null;
  readable: boolean;
}

const DOOR_ERRORS: Record<number, string> = {
  404: 'The game does not know that key, or it is an older version without this door. Update the game and try again.',
  409: 'The game has no encryption key (SECRETS_KEY), so it cannot store keys.',
  413: 'That value is too long.',
  429: 'Too many requests in a short time. Wait a minute and try again.',
  400: 'The game refused that value.',
};

const MAX_VALUE = 16_384;
const SIGN_IN_GROUP = 'accounts';

export class KeysService {
  constructor(private readonly d: KeysDeps) {}

  private appView(name: AppKey): KeyView {
    const s = this.d.settings();
    const k = APP_KEYS[name];
    return {
      id: `app:${name}`,
      owner: 'app',
      name: k.name,
      purpose: k.purpose,
      steps: [...k.steps],
      set: s[name] !== '',
      changedAt: s.keyChangedAt[name] ?? null,
      readable: true,
      canTest: true,
      forLater: false,
    };
  }

  /** Every key and token, with its state. Never a value. */
  async list(): Promise<KeysView> {
    const keys: KeyView[] = (Object.keys(APP_KEYS) as AppKey[]).map((n) => this.appView(n));
    const door = this.d.door();
    if (!door) {
      return { keys, gameNote: 'Launch the server to see and change the game’s keys.' };
    }
    try {
      const res = await this.callDoor<{ available: boolean; fields: DoorField[] }>(
        'GET',
        '/secrets',
      );
      for (const f of res.fields) {
        keys.push({
          id: `game:${f.group}:${f.path}`,
          owner: 'game',
          ...describeGameKey(f.group, f.path, f.description),
          set: f.set,
          changedAt: f.updatedAt,
          readable: f.readable,
          ...(f.group === SIGN_IN_GROUP && /^signIn\.\w+\.clientSecret$/.test(f.path)
            ? { section: 'signin' as const }
            : {}),
        });
      }
      return {
        keys,
        gameNote: res.available
          ? null
          : 'The game has no encryption key (SECRETS_KEY), so it cannot store keys.',
      };
    } catch (err) {
      return { keys, gameNote: (err as Error).message };
    }
  }

  /** Sets or replaces a key. */
  async set(id: string, value: unknown): Promise<void> {
    if (typeof value !== 'string' || value.trim() === '')
      throw new Error('Type or paste the key first.');
    await this.change(id, value);
  }

  /** Removes a key. */
  async clear(id: string): Promise<void> {
    await this.change(id, null);
  }

  private async change(id: string, value: string | null): Promise<void> {
    const app = /^app:(\w+)$/.exec(id)?.[1];
    if (app !== undefined) {
      if (!isAppKey(app)) throw new Error('That key is not one of the app’s.');
      const s = this.d.settings();
      const typed = value === null ? '' : checkReleaseToken(value);
      await this.d.save({
        ...s,
        [app]: typed ?? '',
        keyChangedAt: { ...s.keyChangedAt, [app]: new Date().toISOString() },
      });
      this.d.log(`${APP_KEYS[app].name} ${value === null ? 'removed' : 'saved'}.`);
      return;
    }
    const game = /^game:([^:]{1,100}):(.{1,200})$/.exec(id);
    if (!game) throw new Error('That key is not known.');
    if (value !== null && value.length > MAX_VALUE) throw new Error(DOOR_ERRORS[413]);
    const [, group, path] = game;
    const field = (await this.gameFields()).find((f) => f.group === group && f.path === path);
    if (!field) throw new Error(DOOR_ERRORS[404]);
    if (describeGameKey(group!, path!, '').forLater) {
      throw new Error('This key is for later: nothing uses it yet.');
    }
    await this.callDoor('POST', '/secrets/set', {
      group,
      path,
      value: value === null ? null : value.trim(),
    });
    this.d.log(`Game key ${group}.${path} ${value === null ? 'removed' : 'saved'}.`);
  }

  private async gameFields(): Promise<DoorField[]> {
    return (await this.callDoor<{ fields: DoorField[] }>('GET', '/secrets')).fields;
  }

  /** Tries a key where a check is possible, and says what worked and what did not. */
  async test(id: string): Promise<TestResult> {
    const app = /^app:(\w+)$/.exec(id)?.[1];
    if (app !== undefined) {
      if (!isAppKey(app)) throw new Error('That key is not one of the app’s.');
      return this.testRelease();
    }
    const game = /^game:([^:]{1,100}):(.{1,200})$/.exec(id);
    if (!game) throw new Error('That key is not known.');
    const field = (await this.gameFields()).find((f) => f.group === game[1] && f.path === game[2]);
    if (!field) throw new Error(DOOR_ERRORS[404]);
    if (!describeGameKey(field.group, field.path, '').canTest) {
      return { ok: false, message: 'A test is not possible for this key.' };
    }
    return this.callDoor<TestResult>('POST', '/secrets/test', { group: game[1], path: game[2] });
  }

  /** The sign-in cards: the game's plain settings, with the steps and each secret's state. */
  async signIn(): Promise<SignInView> {
    const none = { available: false, publicUrl: '', providers: [] };
    if (!this.d.door()) {
      return { ...none, note: 'Launch the server to set up sign-in with other services.' };
    }
    try {
      const r = await this.callDoor<{
        available: boolean;
        publicUrl: string;
        providers: (Omit<ProviderView, 'steps' | 'secret'> & {
          secret: { path: string; set: boolean; updatedAt: string | null; readable: boolean };
        })[];
      }>('GET', '/sign-in');
      if (!r.available) {
        return { ...none, note: 'This game has no sign-in with other services.' };
      }
      return {
        available: true,
        note: null,
        publicUrl: r.publicUrl,
        providers: r.providers.map(({ secret, ...p }) => {
          const words = describeGameKey(SIGN_IN_GROUP, secret.path, '');
          const site = CONSOLES[p.id];
          return {
            ...p,
            steps: site?.steps ?? CONSOLES.other!.steps,
            secret: {
              id: `game:${SIGN_IN_GROUP}:${secret.path}`,
              owner: 'game' as const,
              ...words,
              name: p.id === 'apple' ? 'Sign in with Apple key (.p8 text)' : 'Client secret',
              set: secret.set,
              changedAt: secret.updatedAt,
              readable: secret.readable,
              section: 'signin' as const,
            },
          };
        }),
      };
    } catch (err) {
      return { ...none, note: (err as Error).message };
    }
  }

  /** Changes a provider's plain settings (on or off, client id, Apple's ids) or the public address. */
  async saveSignIn(patch: unknown): Promise<SignInView> {
    const o = (patch ?? {}) as Record<string, unknown>;
    const out: SignInPatch = {};
    for (const k of ['publicUrl', 'provider', 'clientId', 'teamId', 'keyId'] as const) {
      if (o[k] === undefined) continue;
      if (typeof o[k] !== 'string' || (o[k] as string).length > 300) {
        throw new Error('That does not look right. Check what you typed.');
      }
      out[k] = (o[k] as string).trim();
    }
    if (o.enabled !== undefined) out.enabled = o.enabled === true;
    if (out.publicUrl !== undefined && out.publicUrl !== '') {
      if (!URL.canParse(out.publicUrl) || !/^https?:$/.test(new URL(out.publicUrl).protocol)) {
        throw new Error('The public address must look like https://play.example.com');
      }
      out.publicUrl = out.publicUrl.replace(/\/+$/, '');
    }
    // Emptying the card goes back to the default, which is Settings' address (the game's own
    // default is only the address it was launched with, which Settings may have left since).
    if (out.publicUrl === '' && this.d.settings().publicUrl)
      out.publicUrl = this.d.settings().publicUrl;
    const saved = await this.callDoor<{ clearedSecrets?: string[] }>(
      'POST',
      '/sign-in/settings',
      out,
    );
    // One public address: the sign-in links and Settings' public address must not disagree.
    const s = this.d.settings();
    if (out.publicUrl && s.publicUrl !== out.publicUrl) {
      await this.d.save({ ...s, publicUrl: out.publicUrl });
    }
    this.d.log(`Sign-in settings saved${out.provider ? ` for ${out.provider}` : ''}.`);
    const cleared = (saved.clearedSecrets ?? []).map((p) => `game:${SIGN_IN_GROUP}:${p}`);
    return { ...(await this.signIn()), cleared };
  }

  /** The release token must read the release source: the same call Check for updates makes. */
  private async testRelease(): Promise<TestResult> {
    const s = this.d.settings();
    if (s.releaseToken === '') return { ok: false, message: 'There is no token saved to test.' };
    const api = (this.d.api ?? DEFAULT_API).replace(/\/+$/, '');
    let res: Response;
    try {
      res = await fetch(`${api}/repos/${s.releaseRepo}/releases?per_page=1`, {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${s.releaseToken}`,
          'user-agent': 'KichiCreator-Server-App',
          'x-github-api-version': '2022-11-28',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return { ok: false, message: 'Could not reach GitHub. Check the internet connection.' };
    }
    const repo = scrub(s.releaseRepo, s.releaseToken);
    if (res.status === 401) {
      return {
        ok: false,
        message:
          'GitHub refused this token: it is wrong, has expired or was removed. Make a new one and paste it here.',
      };
    }
    if (res.status === 404) {
      return {
        ok: false,
        message: `GitHub could not find ${repo} for this token: the name is wrong, or the token was not given access to that repository. Choose that repository when you make the token, and allow Contents: Read-only.`,
      };
    }
    if (res.status === 403 || res.status === 429) {
      return {
        ok: false,
        message: 'GitHub is limiting requests or refusing them. Try again in a few minutes.',
      };
    }
    if (!res.ok) return { ok: false, message: `GitHub answered ${res.status}.` };
    return { ok: true, message: `Works: the token can read the releases of ${repo}.` };
  }

  /** One call through the game's local door. Errors are fixed sentences. */
  private async callDoor<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const door = this.d.door();
    if (!door) throw new Error('The server is not running. Launch it first.');
    let res: Response;
    try {
      res = await fetch(`http://127.0.0.1:${door.port}/local-admin${path}`, {
        method,
        headers: { authorization: `Bearer ${door.token}`, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new Error('Could not reach the game. Is it still starting?');
    }
    if (!res.ok) {
      // The game names what is wrong with a setting in its own words (never a value).
      const issues = ((await res.json().catch(() => ({}))) as { issues?: unknown }).issues;
      if (Array.isArray(issues) && issues.length > 0) {
        const said = issues
          .slice(0, 3)
          .map(
            (i: { path?: unknown; message?: unknown }) => `${String(i.path)}: ${String(i.message)}`,
          );
        throw new Error(`The game refused that setting. ${said.join(' ')}`.slice(0, 400));
      }
      throw new Error(DOOR_ERRORS[res.status] ?? `The game answered ${res.status}.`);
    }
    return (await res.json()) as T;
  }
}

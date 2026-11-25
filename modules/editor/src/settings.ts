import { secret, serverLocal, z, type SettingsInfo } from '@mmorpg/sdk';
import { checkApi, checkBranch, checkRepo, GitHubError, testGitHubToken } from './github.js';

/** A folder name for the game's files: the opening's seed names its world this way. */
const WORLD = /^[a-z0-9][a-z0-9-]{0,39}$/;
const worldDefault = () =>
  WORLD.test(process.env.GAME_WORLD ?? '') ? process.env.GAME_WORLD! : 'opening';

/**
 * Save to GitHub (H4b): where the owner's saves go. Each server's own (a test server and a
 * live one may save to different branches), so none of it moves with a game file. The token
 * is a secret: entered or replaced here, never shown back.
 */
const githubSchema = z
  .object({
    repo: z
      .string()
      // Never the release source: that is a public repository of built zips. Saving is off until
      // the owner names the game's own repository.
      .default('')
      .describe(
        'The GitHub repository the saved game goes to, as owner/name. Empty: saving is not set up yet.',
      ),
    branch: z
      .string()
      .default('content/game-edits')
      .describe('The branch the saves are committed to. It must start with content/.'),
    token: secret(
      'The Save token: a fine-grained GitHub token with Contents: read and write on that one repository. Entered here, never shown again.',
    ).optional(),
    api: z
      .string()
      .default('https://api.github.com')
      .describe('The GitHub API address. Only a GitHub Enterprise server needs another.'),
  })
  .describe('Save to GitHub: where the saved game is committed. The Save token is kept secret.');

/** editor settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /** How long a map lease lasts; the editor renews it while the map is open (2.26.8: 5 minutes). */
  leaseSeconds: z
    .number()
    .int()
    .min(30)
    .max(3600)
    .default(300)
    .describe('How long a map edit lock lasts, in seconds; it renews while the map is open.'),
  /** Locales the game is translated into besides the default one (design 2.26.6). */
  locales: z
    .array(z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/))
    .default([])
    .describe('Languages the game is translated into besides the default one, for example fr.'),
  /**
   * The languages players may pick in the game's Settings (B2.19c), besides the default one.
   * Empty: the game is in the default language and the settings show no language choice.
   */
  playerLocales: z
    .array(z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/))
    .default([])
    .describe(
      'Languages players may pick in the game settings, besides the default one, for example fr. The language choice shows only when this is not empty and the language has text.',
    ),
  /** Whether publish warns about or blocks content text with no default-locale text. */
  missingStrings: z
    .enum(['off', 'warn', 'block'])
    .default('warn')
    .describe('Whether publish warns about or blocks text with no default-language text.'),
  /** The most rows one spreadsheet import or template run may hold (B4.2b). */
  bulkMaxRows: z
    .number()
    .int()
    .min(10)
    .max(20_000)
    .default(5000)
    .describe('The most rows one spreadsheet import or template run may hold.'),
  /**
   * Where the game client is, so Play from here (B4.8b) opens it there. Each server's own:
   * it stays when the game moves to another server. PUBLIC_URL in the environment when no
   * value is saved (B9.0b: a deployed server serves the client on its own address).
   */
  playUrl: serverLocal(
    z
      .string()
      .url()
      .default((process.env.PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, ''))
      .describe('The address of the game client that Play from here opens.'),
  ),
  /**
   * Whether publishing asks for the authenticator code again on a trusted device (accounts,
   * B3.1e). Off by default: a trusted device does not need the code. On, the editor asks
   * for it before a publish or rollback; a session that typed it at sign-in is not asked.
   */
  codeOnPublish: serverLocal(
    z
      .boolean()
      .default(false)
      .describe(
        'Ask for the authenticator code when publishing from a trusted device (off: a trusted device is not asked).',
      ),
  ),
  /** The folder the saved game goes in: game/<worldName> (H4b). It travels with the game. */
  worldName: z
    .string()
    .regex(WORLD, 'Use lowercase letters, digits and dashes, starting with a letter or digit.')
    .default(worldDefault())
    .describe('The name of the game in the saved files: they go in game/<this name>.'),
  /** Where Save to GitHub commits (H4b). */
  github: serverLocal(githubSchema.prefault({})),
  /**
   * The game and the editor as apps a phone installs (B9.3). The names fall back to the
   * game's name (accounts' legal settings); the icon is a square picture of at least 512
   * pixels from the asset library, and the colours follow the UI theme until set.
   */
  appName: z
    .string()
    .max(45)
    .default('')
    .describe('The name under the app icon and in the install window; empty uses the game name.'),
  appShortName: z
    .string()
    .max(12)
    .default('')
    .describe('The name that fits under a phone icon (12 letters); empty shortens the name.'),
  appIcon: z
    .string()
    .regex(/^([0-9a-f]{64})?$/, 'the hash of an uploaded image, or empty')
    .default('')
    .describe('The app icon: a square picture from the asset library, at least 512 pixels wide.'),
  appThemeColour: z
    .string()
    .regex(/^(#[0-9a-fA-F]{6})?$/, 'a colour like #1b1f2a, or empty')
    .default('')
    .describe('The colour of the phone bar around the app; empty follows the UI theme.'),
  appBackgroundColour: z
    .string()
    .regex(/^(#[0-9a-fA-F]{6})?$/, 'a colour like #0e1016, or empty')
    .default('')
    .describe('The colour behind the icon while the app opens; empty follows the UI theme.'),
  /** The largest game file an import takes, in megabytes (B4.8b). */
  transferMaxMb: z
    .number()
    .int()
    .min(1)
    .max(4096)
    .default(512)
    .describe('The largest game file an import takes, in megabytes.'),
});

export type EditorSettings = z.output<typeof settingsSchema>;

/** The Save to GitHub fields that cannot be checked by the schema alone. */
export const settingsInfo: SettingsInfo<EditorSettings> = {
  // Pointing the saves at another repository or address needs the token entered again, so
  // it cannot be sent somewhere the owner did not give it to.
  boundSecrets: { 'github.token': ['github.repo', 'github.api'] },
  // The Keys page's Test (H2c): the token against its repository and branch.
  testSecret: async (path, s, secret) => {
    if (path !== 'github.token') return undefined;
    return testGitHubToken({
      api: s.github.api,
      repo: s.github.repo,
      branch: s.github.branch,
      token: secret,
      root: '',
    });
  },
  check: (s) => {
    const issues: { path: string; message: string }[] = [];
    if (!WORLD.test(s.worldName)) {
      issues.push({
        path: 'worldName',
        message: 'Use lowercase letters, digits and dashes, starting with a letter or digit.',
      });
    }
    const checks: [string, string, (v: string) => unknown][] = [
      ['github.repo', s.github.repo, checkRepo],
      ['github.branch', s.github.branch, checkBranch],
      ['github.api', s.github.api, checkApi],
    ];
    for (const [path, value, check] of checks) {
      // An empty repository is allowed: it just means saving is not set up yet.
      if (path === 'github.repo' && value.trim() === '') continue;
      try {
        check(value);
      } catch (err) {
        if (!(err instanceof GitHubError)) throw err;
        issues.push({ path, message: err.message });
      }
    }
    return issues;
  },
};

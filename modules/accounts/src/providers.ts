import { secret, z, type OidcProvider, type SettingsIssue, type SettingsNote } from '@mmorpg/sdk';

/**
 * The sign-in providers a game can turn on (B3.1c, owner: "Google, discord and popular
 * options"). Each has a fixed place in the settings, so its client secret can be a secret
 * field; `other` is any OpenID Connect or OAuth 2 service the owner fills in.
 */
export const PROVIDERS = ['google', 'discord', 'apple', 'twitch', 'facebook', 'other'] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export const isProviderId = (id: string): id is ProviderId =>
  (PROVIDERS as readonly string[]).includes(id);

interface Preset {
  label: string;
  /** `oidc`: the provider signs an ID token; `oauth2`: the server asks its user endpoint. */
  kind: 'oidc' | 'oauth2';
  scopes: string;
  issuer: string;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  jwksUrl: string;
  /** Where the user endpoint's answer keeps the id, email and whether it is confirmed. */
  subject: string;
  email: string;
  emailVerified: string;
}

const NONE: Preset = {
  label: 'Other',
  kind: 'oidc',
  scopes: 'openid email',
  issuer: '',
  authorizeUrl: '',
  tokenUrl: '',
  userinfoUrl: '',
  jwksUrl: '',
  subject: 'id',
  email: 'email',
  emailVerified: 'email_verified',
};

/**
 * Each provider's public endpoints, from its own documentation. Apple gives no email this
 * way (it would need a form post back), and Twitch none unless asked for in a claims
 * parameter: those players type one when they first sign in.
 */
const PRESETS: Record<ProviderId, Preset> = {
  google: {
    ...NONE,
    label: 'Google',
    issuer: 'https://accounts.google.com',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
  },
  discord: {
    ...NONE,
    label: 'Discord',
    kind: 'oauth2',
    scopes: 'identify email',
    authorizeUrl: 'https://discord.com/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    userinfoUrl: 'https://discord.com/api/users/@me',
    emailVerified: 'verified',
  },
  apple: {
    ...NONE,
    label: 'Apple',
    scopes: 'openid',
    issuer: 'https://appleid.apple.com',
    authorizeUrl: 'https://appleid.apple.com/auth/authorize',
    tokenUrl: 'https://appleid.apple.com/auth/token',
    jwksUrl: 'https://appleid.apple.com/auth/keys',
  },
  twitch: {
    ...NONE,
    label: 'Twitch',
    scopes: 'openid user:read:email',
    issuer: 'https://id.twitch.tv/oauth2',
    authorizeUrl: 'https://id.twitch.tv/oauth2/authorize',
    tokenUrl: 'https://id.twitch.tv/oauth2/token',
    jwksUrl: 'https://id.twitch.tv/oauth2/keys',
  },
  facebook: {
    ...NONE,
    label: 'Facebook',
    kind: 'oauth2',
    scopes: 'email',
    authorizeUrl: 'https://www.facebook.com/v19.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v19.0/oauth/access_token',
    userinfoUrl: 'https://graph.facebook.com/me?fields=id,email',
    // Facebook does not say whether the email was confirmed: it never counts as confirmed.
    emailVerified: '',
  },
  other: NONE,
};

function providerFields(id: ProviderId) {
  const p = PRESETS[id];
  return z.object({
    enabled: z.boolean().default(false).describe('Show this sign-in in the game.'),
    label: z.string().default(p.label).describe('The name on the button.'),
    clientId: z
      .string()
      .default('')
      .describe("The client id of your app, from the provider's console."),
    clientSecret: secret(
      id === 'apple'
        ? 'The private key (.p8 file) of your Sign in with Apple key, as text.'
        : "The client secret of your app, from the provider's console.",
    ).optional(),
    audiences: z
      .array(z.string())
      .default([])
      .describe(
        "More client ids whose ID tokens are accepted, such as your Android app's (its own sign-in hands the server a token).",
      ),
    endpoints: z
      .object({
        kind: z
          .enum(['oidc', 'oauth2'])
          .default(p.kind)
          .describe('oidc: the provider signs an ID token. oauth2: the server asks its user page.'),
        scopes: z.string().default(p.scopes).describe('What the game asks for, space separated.'),
        issuer: z.string().default(p.issuer).describe('Who signs the ID tokens (oidc).'),
        authorizeUrl: z.string().default(p.authorizeUrl).describe('Where the player signs in.'),
        tokenUrl: z
          .string()
          .default(p.tokenUrl)
          .describe('Where the server trades the code for tokens. Changing it clears the secret.'),
        jwksUrl: z.string().default(p.jwksUrl).describe('The keys that sign ID tokens (oidc).'),
        userinfoUrl: z.string().default(p.userinfoUrl).describe('The user page (oauth2).'),
        subject: z
          .string()
          .default(p.subject)
          .describe(
            "The user page's field with the person's id (oauth2), such as id or data.0.id.",
          ),
        email: z
          .string()
          .default(p.email)
          .describe('The field with the email, in the user page or the ID token.'),
        emailVerified: z
          .string()
          .default(p.emailVerified)
          .describe(
            'The field that says the provider confirmed the email, in the user page or the ID token. Empty: its emails are never trusted, so they never reach an account by themselves.',
          ),
      })
      .prefault({})
      .describe('Set for you for the known providers.'),
  });
}

const providerSchema = (id: ProviderId) =>
  providerFields(id).prefault({}).describe(`Sign-in with ${PRESETS[id].label}.`);

/** Apple's client secret is a token signed with the developer's key, so it names the key. */
const appleSchema = providerFields('apple')
  .extend({
    teamId: z.string().default('').describe('Your Apple developer team id.'),
    keyId: z.string().default('').describe('The id of your Sign in with Apple key.'),
  })
  .prefault({})
  .describe('Sign-in with Apple. Apple gives no email this way: players type one.');

export const signInSchema = z
  .object({
    google: providerSchema('google'),
    discord: providerSchema('discord'),
    apple: appleSchema,
    twitch: providerSchema('twitch'),
    facebook: providerSchema('facebook'),
    other: providerSchema('other'),
  })
  .prefault({})
  .describe(
    "Sign-in with other services (B3.1c). Create an app in each provider's console, enter its redirect address there, and its client id and secret here.",
  );

type SignInSettings = z.output<typeof signInSchema>;

/** A provider as the sign-in code uses it. */
export interface Provider extends OidcProvider {
  id: ProviderId;
  label: string;
}

export function providerOf(signIn: SignInSettings, id: ProviderId): Provider {
  const p = signIn[id];
  const e = p.endpoints;
  const apple =
    id === 'apple' ? { teamId: signIn.apple.teamId, keyId: signIn.apple.keyId } : undefined;
  return {
    id,
    label: p.label || PRESETS[id].label,
    clientId: p.clientId,
    audiences: [p.clientId, ...p.audiences.filter((a) => a && a !== p.clientId)],
    kind: e.kind,
    scopes: e.scopes,
    issuer: e.issuer,
    authorizeUrl: e.authorizeUrl,
    tokenUrl: e.tokenUrl,
    jwksUrl: e.jwksUrl,
    userinfoUrl: e.userinfoUrl,
    fields: { subject: e.subject, email: e.email, emailVerified: e.emailVerified },
    ...(apple && { apple }),
  };
}

/** Turned on, with a client id: the game shows its button. */
export const isReady = (signIn: SignInSettings, id: ProviderId): boolean =>
  signIn[id].enabled && signIn[id].clientId.trim() !== '';

/** Where the provider sends the player back: entered in the provider's console. */
export const redirectUri = (publicUrl: string, id: ProviderId): string =>
  `${publicUrl.replace(/\/$/, '')}/api/accounts/oauth/${id}/callback`;

const isUrl = (v: string): boolean => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
};

/** A provider that is turned on needs what its kind of sign-in uses. */
export function signInIssues(signIn: SignInSettings, emailSignIn = true): SettingsIssue[] {
  const issues: SettingsIssue[] = [];
  // Turning the password off must leave a way in.
  const anyWay = PROVIDERS.some((id) => signIn[id].enabled);
  if (!emailSignIn && !anyWay) {
    issues.push({
      path: 'emailSignIn',
      message: 'Turn on another sign-in first: nobody could get in.',
    });
  }
  for (const id of PROVIDERS) {
    const p = signIn[id];
    if (!p.enabled) continue;
    const at = (field: string, message: string) =>
      issues.push({ path: `signIn.${id}.${field}`, message });
    if (!p.clientId.trim()) at('clientId', 'Needed to turn it on.');
    const e = p.endpoints;
    const urls: [string, string][] = [
      ['authorizeUrl', e.authorizeUrl],
      ['tokenUrl', e.tokenUrl],
      ...(e.kind === 'oidc'
        ? ([['jwksUrl', e.jwksUrl]] as [string, string][])
        : ([['userinfoUrl', e.userinfoUrl]] as [string, string][])),
    ];
    for (const [field, value] of urls) {
      if (!isUrl(value)) at(`endpoints.${field}`, 'Needs an http or https address.');
    }
    if (e.kind === 'oidc' && !e.issuer.trim()) at('endpoints.issuer', 'Needed for oidc.');
    if (e.kind === 'oauth2' && !e.subject.trim()) at('endpoints.subject', 'Needed for oauth2.');
  }
  // Apple's secret is made from the key under these ids; without them it cannot sign in.
  if (signIn.apple.enabled) {
    if (!signIn.apple.teamId.trim()) {
      issues.push({ path: 'signIn.apple.teamId', message: 'Needed to turn it on.' });
    }
    if (!signIn.apple.keyId.trim()) {
      issues.push({ path: 'signIn.apple.keyId', message: 'Needed to turn it on.' });
    }
  }
  return issues;
}

/** Each provider's redirect address, under its settings, for the owner to copy. */
export function signInNotes(publicUrl: string): Record<string, SettingsNote> {
  return Object.fromEntries(
    PROVIDERS.map((id) => [
      `signIn.${id}`,
      {
        text: "Redirect address to enter in the provider's console:",
        value: redirectUri(publicUrl, id),
      },
    ]),
  );
}

/**
 * The client secret goes to the token address: whoever changes that address, or the app it
 * belongs to, enters the secret again, so it cannot be sent to a server of theirs.
 */
export const signInBoundSecrets: Record<string, string[]> = Object.fromEntries(
  PROVIDERS.map((id) => [
    `signIn.${id}.clientSecret`,
    [
      `signIn.${id}.clientId`,
      `signIn.${id}.endpoints.tokenUrl`,
      ...(id === 'apple' ? [`signIn.${id}.teamId`, `signIn.${id}.keyId`] : []),
    ],
  ]),
);

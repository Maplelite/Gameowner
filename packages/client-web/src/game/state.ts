import { create } from 'zustand';

export type Screen =
  | 'loading'
  | 'offline'
  | 'login'
  | 'verify'
  | 'second-password-reset'
  /** The account is being deleted (B3.2b): keep it, or log out. */
  | 'deleting'
  /** The web page's deletion request (Google Play), and its emailed link. */
  | 'delete-request'
  | 'delete-confirm'
  /** Back from a sign-in provider (B3.1c): the sign-up questions, or the code. */
  | 'finish-sign-in'
  /** The emailed link that sets a new password (or a first one, B3.1c). */
  | 'password-reset'
  | 'characters'
  | 'entering'
  | 'world'
  /** The server needs a newer client (B3.10b): refresh the page. */
  | 'update';

export interface CharacterSummary {
  id: number;
  slot: number;
  name: string;
  level: number;
  jobId: number;
  mapId: number;
  lastLogin: string | null;
  /** The option key per category it was created with (the select screen draws it). */
  appearance?: Record<string, string>;
}

/** A deleted character the player can still restore (B3.3b). */
export interface DeletedCharacter {
  id: number;
  slot: number;
  name: string;
  level: number;
  restorableUntil: string;
}

/** One stat the dice rolled for the next character (B3.3b). */
export interface RolledStat {
  key: string;
  label: string;
  abbreviation: string;
  value: number;
}

/** What the sign-up form asks (B3.2b): the versions to accept, where to read them, countries. */
export interface SignUpForm {
  game: string;
  terms: { version: string; url: string };
  privacy: { version: string; url: string };
  countries: string[];
  /** Days a browser can be trusted after the authenticator code; 0: not offered (B3.1e). */
  trustDays?: number;
}

/** A browser the player trusted, in the account settings (B3.1e). */
export interface TrustedDeviceView {
  id: number;
  browser: string;
  place: string;
  firstUsed: string;
  lastUsed: string;
  current: boolean;
}

/** A sign-in provider the game offers (B3.1c): a plain text button, no logo. */
export interface SignInProvider {
  id: string;
  label: string;
}

/** A provider sign-in waiting for its last step (B3.1c). */
export interface PendingSignIn {
  step: 'sign-up' | 'two-step';
  provider: string;
  label: string;
  email: string | null;
  emailVerified: boolean;
  /** An account that never confirmed this email holds it: finishing makes it the player's. */
  claims: boolean;
}

/** The signed-in account, for its settings (B3.1c). */
export interface AccountView {
  email: string;
  /** The email is confirmed: trading, mail, the auction house and resets are open. */
  verified: boolean;
  /** The confirmation link was really used (else the server does not ask for it). */
  confirmed?: boolean;
  /** It has a password (an account made with a provider may not). */
  password: boolean;
  /** It has an authenticator app. */
  totp: boolean;
  /** Linked sign-ins; `available` is false for a provider the game turned off since. */
  identities: { provider: string; label: string; email: string | null; available: boolean }[];
}

/** One appearance choice on the creation screen (characters' creation options). */
export interface CreationChoice {
  key: string;
  category: string;
  /** String key of the name shown; empty shows the key. */
  label: string;
  /** Body types it is offered for; empty means all. */
  body_types: string[];
  sort_order: number;
  /** What the option puts on the character: a part and a palette, on these layers. */
  part: string;
  palette: string;
  layers: string[];
}

/** The player's place in the world, for the overlay. */
export interface WorldSummary {
  characterId: number;
  name: string;
  mapId: number;
  /** Other characters in view. */
  others: number;
  /** The portal the player stands by, with its text (empty for a plain portal). */
  portal: { id: number; label: string } | null;
  /** A short message, such as a portal that cannot be used yet. */
  notice: string | null;
  /**
   * The connection dropped and the client is coming back (B3.10b): `rejoining` while it
   * tries, `waiting` while the network or the app is away. Null while connected.
   */
  link: { state: 'rejoining' | 'waiting'; text: string; tries: number } | null;
}

/** A loading screen (B3.10b): the region being loaded, how far along, and a tip. */
export interface LoadingState {
  /** The map's name, once known. */
  region: string | null;
  /** 0 to 1. */
  progress: number;
  tip: string | null;
}

/** What the title and loading screens show: the game's logo image, and the tips. */
export interface ScreensView {
  logo: string | null;
  tips: { text: string; map: number | null }[];
}

/** The account's second password (accounts, B3.1b): asked once per session before play. */
export interface SecondPasswordState {
  mode: 'required' | 'optional' | 'off';
  /** The account has one. */
  set: boolean;
  /** This session typed it, or needs none. */
  passed: boolean;
}

/**
 * What the character select screen is asking: the second password before playing,
 * deleting or restoring a character or deleting the account (or to set one), or the name
 * of a character being deleted.
 */
export type SelectStep =
  | {
      kind: 'second-password';
      then: 'play' | 'delete' | 'restore' | 'delete-account' | 'none';
      character: CharacterSummary | null;
    }
  | { kind: 'delete'; character: CharacterSummary }
  /** Deleting the whole account (B3.2b): the password typed again. */
  | { kind: 'delete-account' }
  /** The terms or the privacy policy changed: accept them again before playing (B3.2b). */
  | { kind: 'consent'; terms: string; privacy: string };

/** Overlay state for the game screens; the world itself lives in the scene. */
export interface GameState {
  screen: Screen;
  email: string | null;
  message: { kind: 'error' | 'info'; text: string } | null;
  characters: CharacterSummary[];
  slots: number;
  /** Slots that can still be bought or earned. */
  moreSlots: number;
  /** Deleted characters that can still be restored. */
  restorable: DeletedCharacter[];
  /** The dice the next character starts with; empty when the game rolls none. */
  rolled: RolledStat[];
  signUp: SignUpForm | null;
  /** The sign-in providers the game offers (B3.1c). */
  providers: SignInProvider[];
  /** False when the creator turned the game's own email and password off (K6). */
  passwordSignIn: boolean;
  /** A provider sign-in's last step. */
  pending: PendingSignIn | null;
  /** The password was right and the login asks for the authenticator code (B3.1e). */
  loginCode: boolean;
  /** The trusted devices of the account, in its settings. */
  trustedDevices: TrustedDeviceView[] | null;
  account: AccountView | null;
  /** When the account goes for good, while it is being deleted. */
  purgeAfter: string | null;
  /** The token of an emailed account deletion link. */
  deleteToken: string | null;
  /** Appearance choices for new characters, in display order. */
  creation: CreationChoice[];
  world: WorldSummary | null;
  /** Something loads behind a loading screen; null when nothing does. */
  loading: LoadingState | null;
  screens: ScreensView;
  /** A newer client is out (B3.10b): this one may play on until the player refreshes. */
  updateAvailable: boolean;
  secondPassword: SecondPasswordState | null;
  /** A question the character select screen shows instead of the list. */
  step: SelectStep | null;
  /** The token of an emailed link that sets a new second password (B3.1b). */
  resetToken: string | null;
  /** The token of an emailed link that sets a new password. */
  passwordToken: string | null;
  /** A request is running: buttons wait. */
  busy: boolean;
  /**
   * A test play joined from the editor's link (B4.8b): the world shows a banner while it
   * runs. Null in the live game.
   */
  testPlay: { id: string; name: string } | null;
  /** A test or a live server (B4.8b, from /healthz): a test server says so on every screen. */
  serverRole: 'test' | 'live' | null;
  set(change: Partial<Omit<GameState, 'set'>>): void;
}

export const useGame = create<GameState>((set) => ({
  screen: 'loading',
  email: null,
  message: null,
  characters: [],
  slots: 0,
  moreSlots: 0,
  restorable: [],
  rolled: [],
  signUp: null,
  providers: [],
  passwordSignIn: true,
  pending: null,
  loginCode: false,
  trustedDevices: null,
  account: null,
  purgeAfter: null,
  deleteToken: null,
  creation: [],
  world: null,
  loading: null,
  screens: { logo: null, tips: [] },
  updateAvailable: false,
  secondPassword: null,
  step: null,
  resetToken: null,
  passwordToken: null,
  busy: false,
  testPlay: null,
  serverRole: null,
  set: (change) => set(change),
}));

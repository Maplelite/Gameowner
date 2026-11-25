import { api, ApiError, formatDate, loadStrings, t } from './api.js';
import type { Screens } from './content.js';
import { loadTheme } from './theme.js';
import { appPage, appRoot } from './app-base.js';
import { useUi } from '../store.js';
import {
  useGame,
  type AccountView,
  type CharacterSummary,
  type CreationChoice,
  type DeletedCharacter,
  type PendingSignIn,
  type RolledStat,
  type SecondPasswordState,
  type SignInProvider,
  type SignUpForm,
  type TrustedDeviceView,
} from './state.js';

/** Puts a character in the world and takes it out; main.tsx provides it (it owns the scene). */
export interface WorldRunner {
  /** With a token, comes back to where a dropped connection left the character (B3.10b). */
  enter(characterId: number, name: string, token?: string): Promise<void>;
  leave(): void;
  /** Uses the portal the player stands by. */
  usePortal(): void;
  /** The HUD (B5.9): the death box's button, and the skill bar's slots changed by dragging. */
  respawn(): void;
  swapSlots(a: number, b: number): void;
  clearSlot(slot: number): void;
  /** An item from the bag put on a skill bar slot (B6.3: a potion at hand). */
  putItem(slot: number, item: number): void;
  putSkill(slot: number, skill: number): void;
  /** The map behind the login and character screens. */
  showTitle(title: Screens['title']): Promise<void>;
  /** A dropped connection of this tab that may still come back (a reload), if any. */
  note(): { characterId: number; name: string; token: string } | undefined;
}

/** Thrown by `enter` when the server wants a newer client. */
export class UpdateNeededError extends Error {}

let runner: WorldRunner | undefined;

export function setWorldRunner(r: WorldRunner): void {
  runner = r;
}

const game = () => useGame.getState();

function fail(err: unknown): void {
  game().set({
    busy: false,
    message: { kind: 'error', text: err instanceof Error ? err.message : String(err) },
  });
}

/** Runs one request at a time; its error shows on the current screen. */
async function step(fn: () => Promise<void>): Promise<void> {
  if (game().busy) return;
  game().set({ busy: true, message: null });
  try {
    await fn();
    game().set({ busy: false });
  } catch (err) {
    fail(err);
  }
}

/**
 * The page takes the game's name from the server's settings (owner, game-name: the site
 * reads it, as the legal pages and mails do), and keeps the sign-up form for later.
 */
async function nameThePage(): Promise<void> {
  try {
    const form = await api<SignUpForm>('/accounts/sign-up');
    game().set({ signUp: form });
    document.title = form.game;
  } catch {
    // Unnamed until the server answers; the sign-up screen asks again.
  }
}

/**
 * The editor's Play from here opens the game with `#test-play=<id>.<code>` (B4.8b). It is
 * read once and taken out of the address, so a reload or a shared screenshot does not keep
 * the invite code in sight.
 */
let testPlayLink: { id: string; code: string } | null = null;

function readTestPlayLink(): void {
  const m = /(?:^#|&)test-play=([\w-]+)\.([\w-]+)/.exec(location.hash);
  if (!m) return;
  testPlayLink = { id: m[1]!, code: m[2]! };
  history.replaceState(null, '', `${location.pathname}${location.search}`);
}

/** Whether this is a test or a live server (B4.8b): a test server says so on every screen. */
async function loadServerRole(): Promise<void> {
  try {
    const health = (await (await fetch('/healthz')).json()) as { role?: string };
    game().set({
      serverRole: health.role === 'live' || health.role === 'test' ? health.role : null,
    });
  } catch {
    // Unknown until the server answers.
  }
}

/**
 * Joins the test play the link named and plays its test character (B4.8b), once signed
 * in. Staff only: the server refuses anyone without the editor's play permission.
 */
async function joinTestPlay(): Promise<void> {
  const link = testPlayLink;
  if (!link) return;
  testPlayLink = null;
  let joined: { id: string; characterId: number; name: string; start: { mapId: number } };
  try {
    joined = (
      await api<{ testPlay: typeof joined }>(
        `/sessions/test-plays/${encodeURIComponent(link.id)}/join`,
        { code: link.code },
      )
    ).testPlay;
  } catch (err) {
    fail(err);
    return;
  }
  game().set({ testPlay: { id: joined.id, name: joined.name } });
  await play({
    id: joined.characterId,
    slot: 0,
    name: joined.name,
    level: 1,
    jobId: 0,
    mapId: joined.start.mapId,
    lastLogin: null,
  });
}

/** The sign-in providers the game offers (B3.1c), for the login screen's buttons. */
async function loadProviders(): Promise<void> {
  try {
    const { providers, passwordSignIn } = await api<{
      providers: SignInProvider[];
      passwordSignIn?: boolean;
    }>('/accounts/oauth/providers');
    game().set({ providers, passwordSignIn: passwordSignIn !== false });
  } catch {
    // No buttons; email and password still work.
  }
}

const providerLabel = (id: string | null) =>
  game().providers.find((p) => p.id === id)?.label ?? id ?? '';

/**
 * Back from a provider (B3.1c): the server sent the browser to /account/sign-in with what
 * happened in the address (never a code or a token). The address is cleaned at once.
 * Returns true when it showed a screen of its own.
 */
async function backFromProvider(): Promise<boolean> {
  if (location.pathname !== appPage(location.pathname, '/account/sign-in')) return false;
  const q = new URLSearchParams(location.search);
  history.replaceState(null, '', appRoot(location.pathname));
  const provider = q.get('provider') ?? q.get('linked');
  const error = q.get('error');
  const deleted = q.get('deleted');
  if (deleted) {
    // The provider confirmed the deletion: signed out, the account waits to go.
    signedOut(
      `Your account will be deleted on ${formatDate(deleted)}. Log in before then to keep it.`,
    );
    return true;
  }
  if (q.get('step')) {
    try {
      const pending = await api<PendingSignIn>('/accounts/oauth/pending');
      game().set({ screen: 'finish-sign-in', pending });
      return true;
    } catch (err) {
      fail(err);
      game().set({ screen: 'login' });
      return true;
    }
  }
  const message = error
    ? {
        kind: 'error' as const,
        text: t(`accounts.error.${error}`, { provider: providerLabel(provider) }),
      }
    : q.get('linked')
      ? { kind: 'info' as const, text: `${providerLabel(provider)} is linked to your account.` }
      : null;
  try {
    const me = await api<{ email: string }>('/accounts/me');
    game().set({ email: me.email });
    await showCharacters();
    // A link started from the account settings comes back to them.
    if (q.get('linked') || error) openAccount();
  } catch (err) {
    game().set({ screen: 'login' });
    if (!(err instanceof ApiError && err.status === 401)) fail(err);
  }
  if (message) game().set({ message });
  return true;
}

/**
 * What the title and loading screens show (B3.10b): a real map of the game behind the
 * menus, an uploaded logo if there is one, and the loading tips. Without core-world's
 * route, the menus keep the starter field and loading screens show no tip. The title map
 * is scenery: the menus do not wait for it to download (a phone on a slow link would sit
 * on "Connecting…"), it takes the starter field's place once it is in.
 */
export async function loadScreens(): Promise<void> {
  try {
    const screens = await api<Screens>('/core-world/screens');
    game().set({ screens: { logo: screens.logo, tips: screens.tips } });
    void runner?.showTitle(screens.title);
  } catch {
    // The starter field stays behind the menus.
  }
}

/** New content was published (design 2.26.4): its strings and tips apply at once. */
export async function contentChanged(): Promise<void> {
  await loadStrings();
  await loadScreens();
  await loadTheme();
}

/** The first screen: an email link, the character list when signed in, else the login. */
export async function boot(): Promise<void> {
  readTestPlayLink();
  game().set({ screen: 'loading', message: null });
  if (!(await loadStrings())) {
    game().set({ screen: 'offline' });
    return;
  }
  await Promise.all([nameThePage(), loadProviders(), loadScreens(), loadServerRole(), loadTheme()]);
  if (await backFromProvider()) return;
  const token =
    location.pathname === appPage(location.pathname, '/account/verify')
      ? new URLSearchParams(location.search).get('token')
      : null;
  // The emailed link for a forgotten second password (B3.1b): its page asks for the new one.
  const reset =
    location.pathname === appPage(location.pathname, '/account/second-password')
      ? new URLSearchParams(location.search).get('token')
      : null;
  if (reset) {
    history.replaceState(null, '', appRoot(location.pathname));
    game().set({ screen: 'second-password-reset', resetToken: reset });
    return;
  }
  // The emailed link for a forgotten password, or a first one (B3.1c): a new one, twice.
  if (location.pathname === appPage(location.pathname, '/account/reset')) {
    const passwordToken = new URLSearchParams(location.search).get('token');
    history.replaceState(null, '', appRoot(location.pathname));
    if (passwordToken) {
      game().set({ screen: 'password-reset', passwordToken });
      return;
    }
  }
  // The deletion request page (B3.2b, the web path Google Play asks for), and its link.
  if (location.pathname === appPage(location.pathname, '/account/delete')) {
    const deleteToken = new URLSearchParams(location.search).get('token');
    history.replaceState(null, '', appRoot(location.pathname));
    game().set(
      deleteToken ? { screen: 'delete-confirm', deleteToken } : { screen: 'delete-request' },
    );
    return;
  }
  if (token) {
    history.replaceState(null, '', appRoot(location.pathname));
    game().set({ screen: 'verify' });
    await step(async () => {
      await api('/accounts/verify', { token });
      // Playing first, the player is often signed in already: back to the characters.
      try {
        await showCharacters();
        game().set({ message: { kind: 'info', text: 'Your email is confirmed.' } });
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 401)) throw err;
        game().set({
          screen: 'login',
          message: { kind: 'info', text: 'Your email is confirmed. Log in to play.' },
        });
      }
    });
    if (game().screen === 'verify') game().set({ screen: 'login' });
    return;
  }
  try {
    const me = await api<{ email: string }>('/accounts/me');
    game().set({ email: me.email });
    await showCharacters();
  } catch (err) {
    const message = game().message;
    game().set({ screen: 'login' });
    if (!(err instanceof ApiError && err.status === 401)) fail(err);
    else if (message) game().set({ message });
    return;
  }
  // Opened from the editor's Play from here (B4.8b): into the test play.
  if (testPlayLink) {
    await joinTestPlay();
    return;
  }
  // The phone reloaded this tab while it was in the background (B3.10b): back in place.
  const note = runner?.note();
  if (note && game().step === null) await comeBack(note);
}

/** Comes back with the token a dropped connection left; refused, the list stays. */
function comeBack(note: { characterId: number; name: string; token: string }): Promise<void> {
  return step(async () => {
    game().set({ screen: 'entering' });
    try {
      await runner!.enter(note.characterId, note.name, note.token);
      game().set({ screen: 'world' });
    } catch (err) {
      if (err instanceof UpdateNeededError) {
        game().set({ screen: 'update', message: { kind: 'error', text: err.message } });
        return;
      }
      game().set({ screen: 'characters' });
      throw err;
    }
  });
}

/** Signed in: the character list, or the account being deleted. */
async function signedIn(session: { purgeAfter?: string; next?: string }): Promise<void> {
  // A Kichi sign-in begun on the editor or the game's website ends there, after the last step (K6).
  if (session.next && !session.purgeAfter) {
    window.location.assign(session.next);
    return;
  }
  if (session.purgeAfter) game().set({ screen: 'deleting', purgeAfter: session.purgeAfter });
  else await showCharacters();
}

/**
 * Logs in. An account with an authenticator app answers with the code asked for (B3.1e):
 * the screen then shows the code field and "Trust this device", and calls this again with them.
 * A browser trusted before is not asked.
 */
export async function login(
  email: string,
  password: string,
  code = '',
  trustDevice = false,
): Promise<void> {
  await step(async () => {
    try {
      const session = await api<{ purgeAfter?: string }>('/accounts/login', {
        email,
        password,
        ...(code && { totp: code, trustDevice }),
      });
      game().set({ email, loginCode: false });
      await signedIn(session);
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'totp_required')) throw err;
      // Asked for the first time: the code field, not an error.
      game().set({ loginCode: true, message: { kind: 'info', text: err.message } });
    }
  });
  // Signed in from a test play link (B4.8b): into it now.
  if (game().screen === 'characters' && game().step === null) await joinTestPlay();
}

/** Back to the login screen, signed out, with a message. */
function signedOut(text: string): void {
  game().set({
    screen: 'login',
    email: null,
    characters: [],
    secondPassword: null,
    step: null,
    purgeAfter: null,
    account: null,
    loginCode: false,
    trustedDevices: null,
    message: { kind: 'info', text },
  });
}

/**
 * A forgotten password: a link to the email, when it is a confirmed one (the answer is the
 * same either way, so it reveals no accounts).
 */
export function forgotPassword(email: string): Promise<void> {
  return step(async () => {
    if (!email) {
      game().set({ message: { kind: 'error', text: 'Enter your email first.' } });
      return;
    }
    await api('/accounts/password/forgot', { email });
    game().set({
      message: {
        kind: 'info',
        text: 'If that email has a confirmed account, we sent it a link to choose a new password.',
      },
    });
  });
}

/**
 * The emailed link's page: the new password, typed twice. Every session is signed out,
 * and what was set up before the email was confirmed is gone: the player is told what.
 */
export function resetPassword(password: string, repeat: string): Promise<void> {
  if (password !== repeat) {
    game().set({ message: { kind: 'error', text: 'The two passwords are not the same.' } });
    return Promise.resolve();
  }
  return step(async () => {
    const { removed } = await api<{
      removed?: { signIns: string[]; secondPassword: boolean; authenticator: boolean };
    }>('/accounts/password/reset', { token: game().passwordToken, password });
    const gone = [
      ...(removed?.signIns.map((label) => `the ${label} sign-in`) ?? []),
      ...(removed?.secondPassword ? ['the second password'] : []),
      ...(removed?.authenticator ? ['the authenticator app'] : []),
    ];
    game().set({ passwordToken: null });
    signedOut(
      gone.length > 0
        ? `Your password is set. These were added before your email was confirmed, so they were removed: ${gone.join(', ')}. Log in to play.`
        : 'Your password is set. Log in to play.',
    );
  });
}

/** Signs in with a provider (B3.1c): the browser goes to its page and comes back. */
export function signInWith(provider: string): void {
  game().set({ busy: true, message: null });
  location.assign(`/api/accounts/oauth/${encodeURIComponent(provider)}/start`);
}

/**
 * A first sign-in with a provider: the same questions as the sign-up form (B3.2b), and an
 * email when the provider did not vouch for one.
 */
export function finishSignUp(answers: {
  email: string;
  birthDate: string;
  country: string;
}): Promise<void> {
  return step(async () => {
    const form = game().signUp ?? (await api<SignUpForm>('/accounts/sign-up'));
    const pending = game().pending;
    const session = await api<{ purgeAfter?: string; next?: string }>('/accounts/oauth/finish', {
      acceptTerms: form.terms.version,
      acceptPrivacy: form.privacy.version,
      birthDate: answers.birthDate,
      country: answers.country,
      ...(!pending?.emailVerified && { email: answers.email }),
    });
    game().set({ pending: null });
    await signedIn(session);
    const account = game().account;
    if (account && !account.verified) {
      game().set({
        message: {
          kind: 'info',
          text: `We sent a link to ${account.email} to confirm it.`,
        },
      });
    }
  });
}

/** A provider sign-in to an account with an authenticator app: its code. */
export function finishTwoStep(code: string, trustDevice = false): Promise<void> {
  return step(async () => {
    const session = await api<{ purgeAfter?: string; next?: string }>('/accounts/oauth/finish', {
      totp: code,
      trustDevice,
    });
    game().set({ pending: null });
    await signedIn(session);
  });
}

export function cancelSignIn(): void {
  game().set({ screen: 'login', pending: null, message: null });
}

/** What the sign-up form asks (B3.2b): versions, links to read them, and the countries. */
export async function loadSignUp(): Promise<void> {
  if (game().signUp) return;
  try {
    game().set({ signUp: await api<SignUpForm>('/accounts/sign-up') });
  } catch (err) {
    fail(err);
  }
}

/**
 * Creates an account, accepting the shown terms and privacy policy, with the neutral age
 * question (a birth date and a country, B3.2b). Signs straight in when the game does not
 * ask for a confirmed email.
 */
export function register(
  email: string,
  password: string,
  birthDate: string,
  country: string,
): Promise<void> {
  return step(async () => {
    const form = game().signUp ?? (await api<SignUpForm>('/accounts/sign-up'));
    await api('/accounts/register', {
      email,
      password,
      acceptTerms: form.terms.version,
      acceptPrivacy: form.privacy.version,
      birthDate,
      country,
    });
    try {
      await api('/accounts/login', { email, password });
    } catch (err) {
      // Where the game asks for a confirmed email before the first login.
      if (err instanceof ApiError && err.code === 'unverified') {
        game().set({
          message: {
            kind: 'info',
            text: `We sent a link to ${email}. Open it to confirm your email, then log in.`,
          },
        });
        return;
      }
      throw err;
    }
    // Play first (B3.1c): straight to the characters; the email is confirmed later, where
    // the game asks for that (not while mail is not set up, B3.1f).
    game().set({ email });
    await showCharacters();
    // Only where this server asks for a confirmed email (B3.1f): not while mail is not set up.
    if (game().account?.verified === false) {
      game().set({
        message: {
          kind: 'info',
          text: `We sent a link to ${email} to confirm it.`,
        },
      });
    }
  });
}

/**
 * Signs out. While playing (the settings window's Account tab, B2.19c) the character leaves
 * the world first, as Switch character does: the world connection closes, so the other
 * players stop seeing it, and the world's scene goes. The character list stands in until
 * the server has signed the account out, so a refused request leaves the player there.
 */
export function logout(): Promise<void> {
  if (game().world !== null || game().screen === 'world') {
    runner?.leave();
    game().set({ world: null, screen: 'characters', step: null, testPlay: null });
  }
  return step(async () => {
    await api('/accounts/logout', {});
    game().set({
      screen: 'login',
      email: null,
      characters: [],
      secondPassword: null,
      step: null,
      purgeAfter: null,
      account: null,
      loginCode: false,
      trustedDevices: null,
    });
  });
}

async function showCharacters(): Promise<void> {
  const me = await api<
    AccountView & {
      secondPassword?: SecondPasswordState;
      purgeAfter?: string | null;
      consent?: { terms: string; privacy: string; needed: boolean };
    }
  >('/accounts/me');
  game().set({
    email: me.email,
    account: {
      email: me.email,
      verified: me.verified,
      confirmed: me.confirmed,
      password: me.password,
      totp: me.totp,
      identities: me.identities ?? [],
    },
  });
  if (me.purgeAfter) {
    game().set({ screen: 'deleting', purgeAfter: me.purgeAfter, step: null });
    return;
  }
  const [list, creation, deleted, roll] = await Promise.all([
    api<{ slots: number; moreSlots: number; characters: CharacterSummary[] }>('/characters'),
    api<{ options: CreationChoice[] }>('/characters/creation'),
    api<{ characters: DeletedCharacter[] }>('/characters/deleted'),
    api<{ stats: RolledStat[] | null }>('/characters/roll'),
  ]);
  // The next character's dice: the last roll, or a first one (B3.3b).
  const rolled = roll.stats ?? (await api<{ stats: RolledStat[] }>('/characters/roll', {})).stats;
  game().set({
    screen: 'characters',
    characters: list.characters,
    slots: list.slots,
    moreSlots: list.moreSlots,
    restorable: deleted.characters,
    rolled,
    creation: creation.options,
    secondPassword: me.secondPassword ?? null,
    purgeAfter: null,
    step: me.consent?.needed
      ? { kind: 'consent', terms: me.consent.terms, privacy: me.consent.privacy }
      : null,
  });
}

/** Creates a character with one choice per appearance category (body, skin, hair…). */
export function createCharacter(name: string, appearance: Record<string, string>): Promise<void> {
  return step(async () => {
    await api('/characters', { name, appearance });
    await showCharacters();
  });
}

/** Rolls the dice again for the next character's starting stats, as often as the player likes. */
export function reroll(): Promise<void> {
  return step(async () => {
    game().set({ rolled: (await api<{ stats: RolledStat[] }>('/characters/roll', {})).stats });
  });
}

/** Refusals that mean the second password must come first (accounts, B3.1b). */
const SECOND_PASSWORD = new Set(['second_password_required', 'second_password_unset']);

/** Asks for the second password before `then`; true when it is needed. */
function askSecondPassword(
  then: 'play' | 'delete' | 'restore' | 'delete-account',
  character: CharacterSummary | null,
): boolean {
  const sp = game().secondPassword;
  if (!sp || sp.passed) return false;
  game().set({ step: { kind: 'second-password', then, character }, message: null });
  return true;
}

export function play(character: CharacterSummary): Promise<void> {
  if (askSecondPassword('play', character)) return Promise.resolve();
  return step(async () => {
    game().set({ screen: 'entering' });
    try {
      await runner!.enter(character.id, character.name);
      game().set({ screen: 'world' });
    } catch (err) {
      // A newer client is out: the page asks to be refreshed (B3.10b).
      if (err instanceof UpdateNeededError) {
        game().set({ screen: 'update', message: { kind: 'error', text: err.message } });
        return;
      }
      game().set({ screen: 'characters' });
      // The terms or the privacy policy changed since the list was shown (B3.2b).
      if (err instanceof ApiError && err.code === 'consent_required') {
        await showCharacters();
        return;
      }
      // The server asks for it even when this page thought it was passed (another tab).
      if (err instanceof ApiError && SECOND_PASSWORD.has(err.code)) {
        const sp = game().secondPassword;
        game().set({
          secondPassword: {
            mode: sp?.mode ?? 'required',
            set: err.code === 'second_password_required',
            passed: false,
          },
          step: { kind: 'second-password', then: 'play', character },
        });
      }
      throw err;
    }
  });
}

/** Delete on the character list: the second password first, then the name typed. */
export function askDelete(character: CharacterSummary): void {
  if (askSecondPassword('delete', character)) return;
  game().set({ step: { kind: 'delete', character }, message: null });
}

export function deleteCharacter(character: CharacterSummary, confirmName: string): Promise<void> {
  return step(async () => {
    const done = await api<{ restorableUntil: string }>(`/characters/${character.id}/delete`, {
      confirmName,
    });
    await showCharacters();
    const until = formatDate(done.restorableUntil);
    game().set({
      message: {
        kind: 'info',
        text: `${character.name} was deleted. It can be restored until ${until}.`,
      },
    });
  });
}

/** A deleted character as the list shows it, for the second password step. */
const asSummary = (c: DeletedCharacter): CharacterSummary => ({
  id: c.id,
  slot: c.slot,
  name: c.name,
  level: c.level,
  jobId: 0,
  mapId: 0,
  lastLogin: null,
});

/** Brings back one of the player's own deleted characters (B3.3b), after the second password. */
export function restoreCharacter(character: DeletedCharacter): Promise<void> {
  if (askSecondPassword('restore', asSummary(character))) return Promise.resolve();
  return step(async () => {
    await api(`/characters/${character.id}/restore`, {});
    await showCharacters();
    game().set({ message: { kind: 'info', text: `${character.name} is back.` } });
  });
}

/**
 * Delete account on the character list (B3.2b): the second password first, as before
 * deleting a character, then the password typed again.
 */
export function askDeleteAccount(): void {
  if (askSecondPassword('delete-account', null)) return;
  game().set({ step: { kind: 'delete-account' }, message: null });
}

/**
 * Deletes the account: signed out at once, removed after the recovery window. An account
 * with no password (it signs in with a provider) gets a deletion link by email instead.
 */
export function deleteAccount(password: string, totp: string): Promise<void> {
  return step(async () => {
    let done: { purgeAfter?: string; mailed?: boolean };
    try {
      done = await api<{ purgeAfter?: string; mailed?: boolean }>('/accounts/delete', {
        password,
        ...(totp && { totp }),
      });
    } catch (err) {
      // The server asks for it even when this page thought it was passed (another tab).
      if (err instanceof ApiError && err.code === 'second_password_required') {
        const sp = game().secondPassword;
        game().set({
          secondPassword: { mode: sp?.mode ?? 'optional', set: true, passed: false },
          step: { kind: 'second-password', then: 'delete-account', character: null },
        });
      }
      throw err;
    }
    if (done.mailed || !done.purgeAfter) {
      game().set({
        step: null,
        message: {
          kind: 'info',
          text: 'We sent a link to your email. Open it to delete your account.',
        },
      });
      return;
    }
    const until = formatDate(done.purgeAfter);
    game().set({
      screen: 'login',
      email: null,
      characters: [],
      secondPassword: null,
      step: null,
      account: null,
      message: {
        kind: 'info',
        text: `Your account will be deleted on ${until}. Log in before then to keep it.`,
      },
    });
  });
}

/**
 * The account's settings (B3.1c, B3.1e): the settings window's Account tab, the one place
 * for them (B2.19c), opened from the character list's Account button too.
 */
export function openAccount(): void {
  game().set({ message: null });
  useUi.getState().setSettingsTab('account');
  useUi.getState().setSettingsOpen(true);
}

/** The account's email, password and sign-ins again, without leaving the screen it is on. */
async function refreshAccount(): Promise<void> {
  const me = await api<AccountView>('/accounts/me');
  game().set({
    account: {
      email: me.email,
      verified: me.verified,
      confirmed: me.confirmed,
      password: me.password,
      totp: me.totp,
      identities: me.identities ?? [],
    },
  });
}

/** The browsers the player trusted (B3.1e), for the account settings. */
export async function loadTrustedDevices(): Promise<void> {
  try {
    const { devices } = await api<{ devices: TrustedDeviceView[] }>('/accounts/trusted-devices');
    game().set({ trustedDevices: devices });
  } catch (err) {
    fail(err);
  }
}

/** Removes one trusted browser: it asks for the code again (B3.1e). */
export function removeTrustedDevice(id: number): Promise<void> {
  return step(async () => {
    await api('/accounts/trusted-devices/remove', { id });
    await loadTrustedDevices();
  });
}

/** Removes every trusted browser (B3.1e). */
export function removeAllTrustedDevices(): Promise<void> {
  return step(async () => {
    await api('/accounts/trusted-devices/remove-all', {});
    await loadTrustedDevices();
  });
}

/**
 * Deletes an account with no password (B3.1c): the player signs in again with a provider
 * it has linked, after the code and second password the account asks for.
 */
export function deleteWithProvider(provider: string, totp: string): Promise<void> {
  return step(async () => {
    try {
      const { url } = await api<{ url: string }>(
        `/accounts/oauth/${encodeURIComponent(provider)}/delete`,
        totp ? { totp } : {},
      );
      location.assign(url);
    } catch (err) {
      // As for `deleteAccount`: the second password first.
      if (err instanceof ApiError && err.code === 'second_password_required') {
        const sp = game().secondPassword;
        game().set({
          secondPassword: { mode: sp?.mode ?? 'optional', set: true, passed: false },
          step: { kind: 'second-password', then: 'delete-account', character: null },
        });
      }
      throw err;
    }
  });
}

/** Links another provider: the browser goes to its page and comes back to the account. */
export function linkProvider(provider: string): Promise<void> {
  return step(async () => {
    const { url } = await api<{ url: string }>(
      `/accounts/oauth/${encodeURIComponent(provider)}/link`,
      {},
    );
    location.assign(url);
  });
}

/** Removes a linked sign-in; the Account tab stays open, in the world or on the list. */
export function unlinkProvider(provider: string): Promise<void> {
  return step(async () => {
    await api(`/accounts/oauth/${encodeURIComponent(provider)}/unlink`, {});
    await refreshAccount();
    game().set({
      message: { kind: 'info', text: `${providerLabel(provider)} is no longer linked.` },
    });
  });
}

/** Another confirmation link, for a player who lost the first. */
export function resendConfirmation(): Promise<void> {
  return step(async () => {
    await api('/accounts/verify/resend', {});
    game().set({
      message: { kind: 'info', text: 'We sent the link again. Open it to confirm your email.' },
    });
  });
}

/** A password for an account that has none, or a new one: a link to the confirmed email. */
export function passwordByMail(): Promise<void> {
  return step(async () => {
    const email = game().account?.email;
    if (!email) return;
    await api('/accounts/password/forgot', { email });
    game().set({
      message: {
        kind: 'info',
        text: 'We sent a link to your email. Open it to choose a password.',
      },
    });
  });
}

/** Keeps an account that was being deleted. */
export function keepAccount(): Promise<void> {
  return step(async () => {
    await api('/accounts/delete/cancel', {});
    await showCharacters();
    game().set({ message: { kind: 'info', text: 'Your account is kept.' } });
  });
}

/** Accepts the changed terms and privacy policy again. */
export function acceptConsent(terms: string, privacy: string): Promise<void> {
  return step(async () => {
    await api('/accounts/consent', { terms, privacy });
    await showCharacters();
  });
}

/** The web page's deletion request: a link goes to the account's email, if there is one. */
export function requestDeletion(email: string): Promise<void> {
  return step(async () => {
    await api('/accounts/delete/request', { email });
    game().set({
      message: {
        kind: 'info',
        text: 'If that email has an account, we sent it a link. Open it to delete the account.',
      },
    });
  });
}

/** The emailed deletion link: deletes the account, as from the game. */
export function confirmDeletion(): Promise<void> {
  return step(async () => {
    const done = await api<{ purgeAfter: string }>('/accounts/delete/confirm', {
      token: game().deleteToken,
    });
    const until = formatDate(done.purgeAfter);
    game().set({
      deleteToken: null,
      screen: 'login',
      message: {
        kind: 'info',
        text: `Your account will be deleted on ${until}. Log in before then to keep it.`,
      },
    });
  });
}

/** Asks to set a second password (optional where the game does not require one). */
export function askSetSecondPassword(): void {
  game().set({ step: { kind: 'second-password', then: 'none', character: null }, message: null });
}

export function closeStep(): void {
  game().set({ step: null, message: null });
}

/** Goes on with what the second password was asked for. */
async function afterSecondPassword(): Promise<void> {
  const s = game().step;
  game().set({
    secondPassword: { ...(game().secondPassword ?? { mode: 'optional' }), set: true, passed: true },
    step: null,
    busy: false,
  });
  if (s?.kind === 'second-password' && s.then === 'delete-account') {
    askDeleteAccount();
    return;
  }
  if (s?.kind !== 'second-password' || !s.character) return;
  if (s.then === 'play') await play(s.character);
  else if (s.then === 'delete') askDelete(s.character);
  else if (s.then === 'restore') {
    const c = game().restorable.find((r) => r.id === s.character!.id);
    if (c) await restoreCharacter(c);
  }
}

/** The player typed the second password: this session has passed it. */
export async function enterSecondPassword(secondPassword: string): Promise<void> {
  await step(async () => {
    await api('/accounts/second-password/verify', { secondPassword });
    await afterSecondPassword();
  });
}

/** Sets the account's second password, typed twice. */
export async function setSecondPassword(secondPassword: string, repeat: string): Promise<void> {
  if (secondPassword !== repeat) {
    game().set({ message: { kind: 'error', text: 'The two second passwords are not the same.' } });
    return;
  }
  await step(async () => {
    await api('/accounts/second-password', { secondPassword });
    await afterSecondPassword();
  });
}

/** A forgotten second password: the server mails a link to choose a new one. */
export function forgotSecondPassword(): Promise<void> {
  return step(async () => {
    await api('/accounts/second-password/forgot', {});
    game().set({
      message: {
        kind: 'info',
        text: 'We sent a link to your email. Open it to choose a new second password.',
      },
    });
  });
}

/**
 * The emailed link's page: the new second password, typed twice, goes with the link's
 * token. Then the character list (it asks for the new one) or the login.
 */
export async function resetSecondPassword(secondPassword: string, repeat: string): Promise<void> {
  if (secondPassword !== repeat) {
    game().set({ message: { kind: 'error', text: 'The two second passwords are not the same.' } });
    return;
  }
  await step(async () => {
    await api('/accounts/second-password/reset', { token: game().resetToken, secondPassword });
    game().set({ resetToken: null, secondPassword: null });
    try {
      const me = await api<{ email: string }>('/accounts/me');
      game().set({ email: me.email });
      await showCharacters();
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) throw err;
      game().set({ screen: 'login' });
    }
    game().set({
      message: {
        kind: 'info',
        text: 'Your new second password is set. Type it when you choose a character.',
      },
    });
  });
}

/** Back to the character list, by choice or because the server closed the connection. */
export function leave(reason?: string): Promise<void> {
  runner?.leave();
  // The list as it was, at once; it is fetched again below. A test play is over too.
  game().set({ world: null, screen: 'characters', step: null, testPlay: null });
  return step(async () => {
    try {
      await showCharacters();
    } catch (err) {
      // Not even the list loads (the network is gone): the page says so and offers a retry.
      if (err instanceof ApiError && err.status === 0) {
        game().set({ screen: 'offline' });
        return;
      }
      if (err instanceof ApiError && err.status === 401) {
        signedOut(t('accounts.error.invalid_ticket'));
        return;
      }
      throw err;
    }
    if (reason) game().set({ message: { kind: 'error', text: reason } });
  });
}

/** Play ended without the player asking (B3.10b): where the world sends them. */
export function worldEnded(end: { to: 'characters' | 'login' | 'update'; text: string }): void {
  if (end.to === 'update') {
    game().set({ world: null, screen: 'update', message: { kind: 'error', text: end.text } });
  } else if (end.to === 'login') {
    game().set({ world: null });
    signedOut(end.text);
  } else void leave(end.text);
}

/** The HUD's portal button: go through the portal the player stands by. */
export function enterPortal(): void {
  runner?.usePortal();
}

/** The death box's button: wake up where the server says (B5.9). */
export function respawn(): void {
  runner?.respawn();
}

/** Two skill bar slots change places, dragged one onto the other (B5.9). */
export function swapSlots(a: number, b: number): void {
  runner?.swapSlots(a, b);
}

/** A skill bar slot dragged off the bar is emptied (B5.9). */
export function clearSlot(slot: number): void {
  runner?.clearSlot(slot);
}

/** An item dragged from the bag onto a skill bar slot goes there (B6.3). */
export function putItem(slot: number, item: number): void {
  runner?.putItem(slot, item);
}

/** A skill from the skill window goes on a skill bar slot (B6.12). */
export function putSkill(slot: number, skill: number): void {
  runner?.putSkill(slot, skill);
}

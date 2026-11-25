import { memo, useEffect, useMemo, useState } from 'react';
import { HotTimePill, useHotTimeShown } from './HotTimePill.js';
import { ChatBox } from './ChatBox.js';
import { CharacterPortrait, CreatorSettings, CreatorStage } from './CreationPreview.js';
import { BossBar } from './BossBar.js';
import { DungeonHud } from './DungeonHud.js';
import { HintBox } from './HintBox.js';
import { LootHint } from './LootHint.js';
import { DialogueBox } from './Dialogue.js';
import { Weather } from './Weather.js';
import { ScreenEffect } from './ScreenEffect.js';
import { TalkHint } from './TalkHint.js';
import {
  acceptConsent,
  askDelete,
  boot,
  askDeleteAccount,
  cancelSignIn,
  closeStep,
  confirmDeletion,
  createCharacter,
  deleteAccount,
  deleteCharacter,
  deleteWithProvider,
  enterPortal,
  enterSecondPassword,
  finishSignUp,
  finishTwoStep,
  forgotPassword,
  forgotSecondPassword,
  keepAccount,
  loadSignUp,
  login,
  logout,
  openAccount,
  play,
  register,
  requestDeletion,
  reroll,
  resetPassword,
  resetSecondPassword,
  restoreCharacter,
  setSecondPassword,
  signInWith,
} from '../game/actions.js';
import { currentLocale, formatDate, intlLocale, t, useStrings } from '../game/api.js';
import {
  useGame,
  type CharacterSummary,
  type CreationChoice,
  type WorldSummary,
} from '../game/state.js';
import { BottomBar, DeathBox, TargetPanel } from './Hud.js';
import { useSlotProps } from './layout.js';
import { PhoneHud } from './PhoneHud.js';
import { TouchControls } from './TouchControls.js';
import { useToastUp } from './QuestWindow.js';
import { useTouchLayout } from './touch-layout.js';
import { actionKey, useKeys } from './keys.js';
import { mix, theme } from './theme.js';
import { hasWorker, refreshApp, useUpdateReady } from '../pwa/index.js';
import { InstallOffer } from './InstallOffer.js';
import { useUi } from '../store.js';

const card: React.CSSProperties = {
  position: 'absolute',
  left: '50%',
  top: '50%',
  transform: 'translate(-50%, -50%)',
  width: 'min(360px, calc(100% - 32px))',
  // Sign-up with several sign-in buttons can be taller than a phone held sideways.
  maxHeight: 'calc(100% - 32px)',
  overflowY: 'auto',
  boxSizing: 'border-box',
  padding: 20,
  display: 'grid',
  gap: 12,
  font: '14px system-ui, sans-serif',
  color: theme.text,
  background: mix(theme.panel, 88),
  border: `1px solid ${theme.line}`,
  borderRadius: 8,
};

const title: React.CSSProperties = { margin: 0, font: '600 18px system-ui, sans-serif' };

const field: React.CSSProperties = {
  display: 'grid',
  gap: 4,
  font: '12px system-ui, sans-serif',
  color: theme.muted,
};

const inputStyle: React.CSSProperties = {
  font: '14px system-ui, sans-serif',
  padding: '8px 10px',
  color: theme.text,
  background: theme.field,
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
};

const primary: React.CSSProperties = {
  padding: '9px 14px',
  font: '600 14px system-ui, sans-serif',
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const secondary: React.CSSProperties = {
  ...primary,
  color: theme.text,
  background: 'transparent',
  border: `1px solid ${theme.edge}`,
};

/**
 * The title, the loading screen and the banners (B3.10b). The title is the game's name set
 * in a credited font (owner, title-loading-logo: "font logo for now"), or an uploaded logo
 * that replaces it; on a short screen (a phone held sideways) it moves to the top left.
 */
const SCREENS_CSS = `
#title {
  position: absolute;
  top: max(16px, var(--safe-top));
  left: 0;
  right: 0;
  margin: 0 auto;
  text-align: center;
  font: 700 clamp(32px, 8vh, 64px) 'Pixelify Sans', system-ui, sans-serif;
  letter-spacing: 0.02em;
  color: #f4e2a8;
  text-shadow: 0 3px 0 #3a2a10, 0 0 18px rgba(0, 0, 0, 0.55);
}
img#title {
  max-height: min(20%, 140px);
  max-width: min(80%, 520px);
  object-fit: contain;
}
@media (max-height: 560px) {
  #title {
    left: max(16px, var(--safe-left));
    right: auto;
    text-align: left;
    font-size: 28px;
    max-width: calc(50% - 200px);
  }
  img#title {
    max-height: 72px;
  }
}
@keyframes mmorpg-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
`;

/** The game's name over the live map behind the menus, or the uploaded logo. */
function GameTitle() {
  const name = useGame((s) => s.signUp?.game);
  const logo = useGame((s) => s.screens.logo);
  if (logo) {
    return <img id="title" src={logo} alt={name ?? ''} style={{ pointerEvents: 'none' }} />;
  }
  if (!name) return null;
  return (
    <h1 id="title" style={{ pointerEvents: 'none' }}>
      {name}
    </h1>
  );
}

/**
 * A loading screen over the live scene (owner, title-loading-logo: "Loading screens show
 * the region being loaded, with tips"): the map's name, a progress bar and a tip. A quick
 * load from the device is over before it fades in.
 */
function LoadingScreen() {
  const loading = useGame((s) => s.loading);
  if (!loading) return null;
  const percent = Math.round(loading.progress * 100);
  return (
    <div
      id="loading"
      role="status"
      data-region={loading.region ?? ''}
      data-progress={percent}
      style={{
        position: 'absolute',
        left: '50%',
        bottom: 'max(24px, var(--safe-bottom))',
        transform: 'translateX(-50%)',
        width: 'min(480px, calc(100% - 32px))',
        boxSizing: 'border-box',
        padding: '14px 18px',
        display: 'grid',
        gap: 10,
        font: '14px system-ui, sans-serif',
        color: theme.text,
        background: mix(theme.panel, 88),
        border: `1px solid ${theme.line}`,
        borderRadius: 8,
        animation: 'mmorpg-fade-in 0.2s ease-out 0.25s both',
      }}
    >
      <p style={{ margin: 0, font: '600 16px system-ui, sans-serif' }}>
        {loading.region
          ? t('core-world.loading.region', { region: loading.region })
          : t('core-world.loading')}
      </p>
      <div
        aria-label={`${percent}%`}
        style={{
          height: 8,
          background: theme.field,
          border: `1px solid ${theme.line}`,
          borderRadius: 4,
        }}
      >
        <div
          style={{
            width: `${percent}%`,
            height: '100%',
            background: theme.accent,
            borderRadius: 3,
            transition: 'width 0.15s linear',
          }}
        />
      </div>
      {loading.tip && (
        <p id="tip" style={{ margin: 0, fontSize: 13, color: theme.muted }}>
          {loading.tip}
        </p>
      )}
    </div>
  );
}

/**
 * A test server says so on every screen, and a test play from the editor says what it is
 * (B4.8b). Plain text on a plain shape; the live game shows neither.
 */
function ServerRole() {
  const role = useGame((s) => s.serverRole);
  const testPlay = useGame((s) => s.testPlay);
  const screen = useGame((s) => s.screen);
  const playing = testPlay !== null && (screen === 'world' || screen === 'entering');
  const slot = useSlotProps('banner');
  // On a phone the quest toast takes this row while it shows.
  const toastUp = useToastUp();
  const touch = useTouchLayout();
  const toast = toastUp && touch;
  // On a phone the map coordinates stand where the test server pill would (B5.9h).
  const pill = role === 'test' && !(touch && screen === 'world');
  // Hot time's pill (owner, 18 November) stands in the same row, in the world only.
  const hot = useHotTimeShown() && screen === 'world';
  if ((!pill && !playing && !hot) || !slot || toast) return null;
  return (
    <div
      {...slot}
      style={{
        ...slot.style,
        display: 'grid',
        // On a computer at its place's right end, next to the Settings button; a phone centres it.
        justifyItems: touch ? 'center' : 'end',
        alignContent: 'start',
        gap: 6,
        pointerEvents: 'none',
        font: '13px system-ui, sans-serif',
        textAlign: 'center',
      }}
    >
      {pill && (
        <span
          id="server-role"
          data-role={role}
          style={{
            padding: '2px 10px',
            fontWeight: 600,
            color: theme.onAccent,
            background: theme.accent,
            borderRadius: 999,
          }}
        >
          {t('core.server.test')}
        </span>
      )}
      {hot && <HotTimePill />}
      {playing && (
        <span
          id="test-play"
          role="status"
          data-test-play={testPlay.id}
          style={{
            padding: '6px 10px',
            color: theme.text,
            background: mix(theme.panel, 88),
            border: `1px solid ${theme.accentEdge}`,
            borderRadius: 4,
          }}
        >
          {t('sessions.test_play.banner')}
        </span>
      )}
    </div>
  );
}

/** A newer client is out: this one plays on until the player refreshes (B3.10b). */
function UpdateBanner() {
  // A newer client is out (the server's build number, or a worker waiting, B9.3): a page in
  // the world asks, a page on any other screen loads it by itself (B3.10c), so the prompt is
  // only for the world. With no service worker (the dev server) the server's word shows it.
  const serverSays = useGame((s) => s.updateAvailable) && !hasWorker();
  const waiting = useUpdateReady();
  const screen = useGame((s) => s.screen);
  // With no worker the server's word is all there is: off the world screen the page loads
  // the new client by itself, once per tab session (never a loop), and the prompt stays for
  // the world only.
  const idle = screen !== 'world' && screen !== 'update';
  useEffect(() => {
    if (!serverSays || !idle) return;
    try {
      if (window.sessionStorage.getItem('kc.updated.server')) return;
      window.sessionStorage.setItem('kc.updated.server', '1');
    } catch {
      return;
    }
    window.location.reload();
  }, [serverSays, idle]);
  if (!(serverSays || waiting) || screen === 'update') return null;
  if (serverSays && !waiting && idle) return null;
  return (
    <div
      id="update-banner"
      role="status"
      style={{
        position: 'absolute',
        top: 'max(12px, var(--safe-top))',
        right: 'max(12px, var(--safe-right))',
        display: 'flex',
        gap: 10,
        alignItems: 'center',
        maxWidth: 'calc(100% - 24px)',
        padding: '6px 10px',
        font: '13px system-ui, sans-serif',
        color: theme.text,
        background: mix(theme.panel, 88),
        border: `1px solid ${theme.accentEdge}`,
        borderRadius: 4,
      }}
    >
      <span>{t('core.update.banner')}</span>
      <button style={{ ...primary, padding: '4px 10px' }} type="button" onClick={refreshApp}>
        {t('core.update.refresh')}
      </button>
    </div>
  );
}

function Message() {
  const message = useGame((s) => s.message);
  if (!message) return null;
  return (
    <p
      id="message"
      role={message.kind === 'error' ? 'alert' : 'status'}
      data-kind={message.kind}
      style={{ margin: 0, color: message.kind === 'error' ? theme.danger : theme.good }}
    >
      {message.text}
    </p>
  );
}

/**
 * Country names in the player's language (the one the strings came in, B2.19b), in its
 * order; the server sends ISO codes only.
 */
function countryNames(codes: string[]): { code: string; name: string }[] {
  const locale = intlLocale();
  let names: Intl.DisplayNames | undefined;
  try {
    names = new Intl.DisplayNames(locale ? [locale, 'en'] : ['en'], { type: 'region' });
  } catch {
    names = undefined;
  }
  return codes
    .map((code) => ({ code, name: names?.of(code) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

const link: React.CSSProperties = { color: theme.accent };

const muted: React.CSSProperties = { margin: 0, fontSize: 12, color: theme.muted };

/**
 * One plain text button per sign-in provider the game offers (B3.1c). No logos: the owner's
 * rule is no art drawn in code, and brand marks would be artist-made files.
 */
function ProviderButtons() {
  const providers = useGame((s) => s.providers);
  const busy = useGame((s) => s.busy);
  const passwordOn = useGame((s) => s.passwordSignIn);
  if (providers.length === 0) return null;
  return (
    <div id="providers" style={{ display: 'grid', gap: 8 }}>
      {passwordOn && <p style={{ ...muted, textAlign: 'center' }}>or</p>}
      {providers.map((p) => (
        <button
          key={p.id}
          style={secondary}
          type="button"
          data-provider={p.id}
          disabled={busy}
          onClick={() => signInWith(p.id)}
        >
          {t('accounts.sign-in.with', { provider: p.label })}
        </button>
      ))}
    </div>
  );
}

/** The neutral age question and the consent step, as at sign-up (B3.2b). */
function SignUpQuestions({
  birthDate,
  country,
  onBirthDate,
  onCountry,
}: {
  birthDate: string;
  country: string;
  onBirthDate(v: string): void;
  onCountry(v: string): void;
}) {
  const signUp = useGame((s) => s.signUp);
  // Named again in another language when the player picks one.
  const locale = currentLocale();
  const countries = useMemo(() => countryNames(signUp?.countries ?? []), [signUp, locale]);
  return (
    <>
      {/* A neutral age question (owner, minimum-age): no age is named here. */}
      <label style={field}>
        Date of birth
        <input
          style={inputStyle}
          type="date"
          required
          value={birthDate}
          onChange={(e) => onBirthDate(e.target.value)}
        />
      </label>
      <label style={field}>
        Country
        <select
          style={inputStyle}
          required
          value={country}
          onChange={(e) => onCountry(e.target.value)}
        >
          <option value="">Choose…</option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label style={{ ...field, display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" required />I accept the terms of service and the privacy policy
      </label>
      <p style={{ margin: 0, fontSize: 12 }}>
        <a style={link} href={signUp?.terms.url} target="_blank" rel="noreferrer">
          Terms of service
        </a>{' '}
        ·{' '}
        <a style={link} href={signUp?.privacy.url} target="_blank" rel="noreferrer">
          Privacy policy
        </a>
      </p>
    </>
  );
}

function Login() {
  const busy = useGame((s) => s.busy);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [country, setCountry] = useState('');
  const [creating, setCreating] = useState(false);
  // The creator can turn the game's own email and password off (K6): only the providers remain.
  const passwordOn = useGame((s) => s.passwordSignIn);
  // The account has an authenticator app: its code, and "Trust this device" (B3.1e).
  const loginCode = useGame((s) => s.loginCode);
  const trustDays = useGame((s) => s.signUp?.trustDays ?? 0);
  const [code, setCode] = useState('');
  const [trust, setTrust] = useState(false);
  useEffect(() => {
    if (creating) void loadSignUp();
  }, [creating]);
  return (
    <>
      <form
        style={card}
        onSubmit={(e) => {
          e.preventDefault();
          void (creating
            ? register(email, password, birthDate, country)
            : login(email, password, loginCode ? code.trim() : '', trust));
        }}
      >
        <h1 style={title}>{creating ? 'Create an account' : 'Log in'}</h1>
        {passwordOn && (
          <>
            <label style={field}>
              Email
              <input
                style={inputStyle}
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label style={field}>
              Password
              <input
                style={inputStyle}
                type="password"
                autoComplete={creating ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {!creating && loginCode && (
              <>
                <label style={field}>
                  Authenticator code
                  <input
                    id="login-code"
                    style={inputStyle}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                {trustDays > 0 && (
                  <TrustThisDevice checked={trust} onChange={setTrust} days={trustDays} />
                )}
              </>
            )}
            {creating && (
              <SignUpQuestions
                birthDate={birthDate}
                country={country}
                onBirthDate={setBirthDate}
                onCountry={setCountry}
              />
            )}
            <Message />
            <button style={primary} type="submit" disabled={busy}>
              {creating ? 'Create account' : 'Log in'}
            </button>
            <button
              style={secondary}
              type="button"
              onClick={() => {
                setCreating(!creating);
                useGame.getState().set({ message: null });
              }}
            >
              {creating ? 'I have an account' : 'New here? Create an account'}
            </button>
            {!creating && (
              <button
                style={secondary}
                type="button"
                disabled={busy}
                onClick={() => void forgotPassword(email)}
              >
                Forgot your password?
              </button>
            )}
          </>
        )}
        {!passwordOn && <Message />}
        <ProviderButtons />
      </form>
      {!creating && <InstallOffer />}
    </>
  );
}

/**
 * The emailed link for a forgotten password (or a first one, for an account that signs in
 * with a provider): the new one, typed twice.
 */
function ResetPassword() {
  const busy = useGame((s) => s.busy);
  const [value, setValue] = useState('');
  const [repeat, setRepeat] = useState('');
  return (
    <form
      id="password-reset"
      style={card}
      onSubmit={(e) => {
        e.preventDefault();
        void resetPassword(value, repeat);
      }}
    >
      <h1 style={title}>Choose a new password</h1>
      <p style={muted}>Every device is signed out, and logs in with the new one.</p>
      <label style={field}>
        New password
        <input
          style={inputStyle}
          type="password"
          autoComplete="new-password"
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <label style={field}>
        Repeat new password
        <input
          style={inputStyle}
          type="password"
          autoComplete="new-password"
          required
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
      </label>
      <Message />
      <button style={primary} type="submit" disabled={busy}>
        Save
      </button>
    </form>
  );
}

/**
 * Back from a provider (B3.1c): a first sign-in answers the sign-up questions (and gives
 * an email when the provider vouched for none); an account with an authenticator app
 * types its code.
 */
function FinishSignIn() {
  const busy = useGame((s) => s.busy);
  const pending = useGame((s) => s.pending);
  const [email, setEmail] = useState(pending?.email ?? '');
  const [birthDate, setBirthDate] = useState('');
  const [country, setCountry] = useState('');
  const [code, setCode] = useState('');
  const [trust, setTrust] = useState(false);
  const trustDays = useGame((s) => s.signUp?.trustDays ?? 0);
  useEffect(() => {
    void loadSignUp();
  }, []);
  if (!pending) return null;
  if (pending.step === 'two-step') {
    return (
      <form
        id="finish-sign-in"
        data-step="two-step"
        style={card}
        onSubmit={(e) => {
          e.preventDefault();
          void finishTwoStep(code, trust);
        }}
      >
        <h1 style={title}>Authenticator code</h1>
        <p style={muted}>
          You signed in with {pending.label}. Your account also asks for its code.
        </p>
        <label style={field}>
          Code
          <input
            style={inputStyle}
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        {trustDays > 0 && <TrustThisDevice checked={trust} onChange={setTrust} days={trustDays} />}
        <Message />
        <button style={primary} type="submit" disabled={busy}>
          Continue
        </button>
        <button style={secondary} type="button" onClick={cancelSignIn}>
          Back
        </button>
      </form>
    );
  }
  return (
    <form
      id="finish-sign-in"
      data-step="sign-up"
      style={card}
      onSubmit={(e) => {
        e.preventDefault();
        void finishSignUp({ email, birthDate, country });
      }}
    >
      <h1 style={title}>Create your account</h1>
      <p style={muted}>You signed in with {pending.label}. A few questions, and you can play.</p>
      {pending.claims && (
        <p style={{ ...muted, color: theme.notice }}>
          An account with this email exists, but its email was never confirmed. Going on makes it
          yours: its password and codes are removed, and anyone signed in to it is signed out.
        </p>
      )}
      {pending.emailVerified ? (
        <p style={muted}>Email: {pending.email}</p>
      ) : (
        <label style={field}>
          Email
          <input
            style={inputStyle}
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
      )}
      <SignUpQuestions
        birthDate={birthDate}
        country={country}
        onBirthDate={setBirthDate}
        onCountry={setCountry}
      />
      <Message />
      <button style={primary} type="submit" disabled={busy}>
        Create account
      </button>
      <button style={secondary} type="button" onClick={cancelSignIn}>
        Back
      </button>
    </form>
  );
}

/** The "Trust this device" tick under an authenticator code field (B3.1e). */
function TrustThisDevice({
  checked,
  onChange,
  days,
}: {
  checked: boolean;
  onChange(on: boolean): void;
  days: number;
}) {
  return (
    <label style={{ ...field, display: 'flex', gap: 8, alignItems: 'center' }}>
      <input
        id="trust-device"
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      Trust this device for {days} {days === 1 ? 'day' : 'days'}
    </label>
  );
}

/**
 * One choice per category, each offered for the chosen body type: what the player picked,
 * else the first offered. Categories with a single offer are chosen without asking.
 */
function resolveChoices(options: CreationChoice[], picked: Record<string, string>) {
  // Categories show in their options' order; the body type decides what the other
  // categories offer, so it goes first.
  const first = new Map<string, number>();
  for (const o of options) {
    first.set(o.category, Math.min(first.get(o.category) ?? Infinity, o.sort_order));
  }
  const categories = [...first.keys()].sort(
    (a, b) =>
      Number(b === 'body') - Number(a === 'body') ||
      first.get(a)! - first.get(b)! ||
      a.localeCompare(b, intlLocale()),
  );
  const choices: Record<string, string> = {};
  const offers: Record<string, CreationChoice[]> = {};
  for (const category of categories) {
    const body = choices.body;
    offers[category] = options.filter(
      (o) =>
        o.category === category &&
        (body === undefined || o.body_types.length === 0 || o.body_types.includes(body)),
    );
    const list = offers[category];
    const chosen = list.find((o) => o.key === picked[category]) ?? list[0];
    if (chosen) choices[category] = chosen.key;
  }
  return { categories, choices, offers };
}

/**
 * The second password (B3.1b, like MapleStory's PIC): typed once per session before
 * playing or deleting a character, or set the first time.
 */
function SecondPassword({
  then,
}: {
  then: 'play' | 'delete' | 'restore' | 'delete-account' | 'none';
}) {
  const { busy, secondPassword } = useGame();
  const [value, setValue] = useState('');
  const [repeat, setRepeat] = useState('');
  const setting = !secondPassword?.set;
  return (
    <form
      id="second-password"
      data-mode={setting ? 'set' : 'enter'}
      style={card}
      onSubmit={(e) => {
        e.preventDefault();
        void (setting ? setSecondPassword(value, repeat) : enterSecondPassword(value));
      }}
    >
      <h1 style={title}>{setting ? 'Set a second password' : 'Second password'}</h1>
      <p style={{ margin: 0, fontSize: 12, color: theme.muted }}>
        {setting
          ? 'You type it once each time you log in, before you play or delete a character. It must not be your account password.'
          : then === 'delete'
            ? 'Type your second password to delete a character.'
            : then === 'restore'
              ? 'Type your second password to restore a character.'
              : then === 'delete-account'
                ? 'Type your second password to delete your account.'
                : 'Type your second password to play.'}
      </p>
      <label style={field}>
        Second password
        <input
          style={inputStyle}
          type="password"
          autoComplete={setting ? 'new-password' : 'off'}
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      {setting && (
        <label style={field}>
          Repeat second password
          <input
            style={inputStyle}
            type="password"
            autoComplete="new-password"
            required
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
          />
        </label>
      )}
      <Message />
      <button style={primary} type="submit" disabled={busy}>
        {setting ? 'Save' : 'Continue'}
      </button>
      {!setting && (
        <button style={secondary} type="button" onClick={() => void forgotSecondPassword()}>
          I forgot it
        </button>
      )}
      <button style={secondary} type="button" onClick={closeStep}>
        Back
      </button>
    </form>
  );
}

/** The emailed link for a forgotten second password: the new one, typed twice (B3.1b). */
function ResetSecondPassword() {
  const busy = useGame((s) => s.busy);
  const [value, setValue] = useState('');
  const [repeat, setRepeat] = useState('');
  return (
    <form
      id="second-password-reset"
      style={card}
      onSubmit={(e) => {
        e.preventDefault();
        void resetSecondPassword(value, repeat);
      }}
    >
      <h1 style={title}>Choose a new second password</h1>
      <p style={{ margin: 0, fontSize: 12, color: theme.muted }}>
        It must not be your account password. Every device asks for the new one.
      </p>
      <label style={field}>
        New second password
        <input
          style={inputStyle}
          type="password"
          autoComplete="new-password"
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <label style={field}>
        Repeat new second password
        <input
          style={inputStyle}
          type="password"
          autoComplete="new-password"
          required
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
      </label>
      <Message />
      <button style={primary} type="submit" disabled={busy}>
        Save
      </button>
    </form>
  );
}

/** Deleting asks the player to type the character's name. */
function DeleteCharacter({ character }: { character: CharacterSummary }) {
  const busy = useGame((s) => s.busy);
  const [name, setName] = useState('');
  return (
    <form
      id="delete-character"
      style={card}
      onSubmit={(e) => {
        e.preventDefault();
        void deleteCharacter(character, name);
      }}
    >
      <h1 style={title}>Delete {character.name}?</h1>
      <label style={field}>
        Type the name to confirm
        <input
          style={inputStyle}
          aria-label="Character name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <Message />
      <button style={primary} type="submit" disabled={busy}>
        Delete
      </button>
      <button style={secondary} type="button" onClick={closeStep}>
        Back
      </button>
    </form>
  );
}

/** Deleting the account (B3.2b): the password again, and the code when two-factor is on. */
function DeleteAccount() {
  const busy = useGame((s) => s.busy);
  const account = useGame((s) => s.account);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  if (account && !account.password) {
    // No password to type (B3.1c): signing in again with a linked provider confirms it, or
    // the link in the email.
    const ways = account.identities.filter((i) => i.available);
    return (
      <div id="delete-account" style={card}>
        <h1 style={title}>Delete your account?</h1>
        <p style={muted}>
          Your account has no password. Sign in again with a service below to delete it, or we email
          you a link that deletes it. Until the date we then email you, you can log in and keep the
          account.
        </p>
        {account.totp && (
          <label style={field}>
            Authenticator code
            <input
              style={inputStyle}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        )}
        <Message />
        {ways.map((i) => (
          <button
            key={i.provider}
            style={primary}
            type="button"
            data-provider={i.provider}
            disabled={busy}
            onClick={() => void deleteWithProvider(i.provider, code)}
          >
            Delete with {i.label}
          </button>
        ))}
        <button
          style={secondary}
          type="button"
          disabled={busy}
          onClick={() => void deleteAccount('', '')}
        >
          Email me the link
        </button>
        <button style={secondary} type="button" onClick={closeStep}>
          Back
        </button>
      </div>
    );
  }
  return (
    <form
      id="delete-account"
      style={card}
      onSubmit={(e) => {
        e.preventDefault();
        void deleteAccount(password, code);
      }}
    >
      <h1 style={title}>Delete your account?</h1>
      <p style={{ margin: 0, fontSize: 12, color: theme.muted }}>
        Your account and all its characters are deleted. You are logged out everywhere now, and
        until the date we email you, you can log in and keep the account.
      </p>
      <label style={field}>
        Password
        <input
          style={inputStyle}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <label style={field}>
        Authenticator code, if you use one
        <input
          style={inputStyle}
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      <Message />
      <button style={primary} type="submit" disabled={busy}>
        Delete account
      </button>
      <button style={secondary} type="button" onClick={closeStep}>
        Back
      </button>
    </form>
  );
}

/** The terms or the privacy policy changed (B3.2b): read and accept them to play. */
function Consent({ terms, privacy }: { terms: string; privacy: string }) {
  const busy = useGame((s) => s.busy);
  return (
    <form
      id="consent"
      style={card}
      onSubmit={(e) => {
        e.preventDefault();
        void acceptConsent(terms, privacy);
      }}
    >
      <h1 style={title}>Our terms have changed</h1>
      <p style={{ margin: 0 }}>
        Read the new{' '}
        <a style={link} href="/api/accounts/legal/terms" target="_blank" rel="noreferrer">
          terms of service
        </a>{' '}
        and{' '}
        <a style={link} href="/api/accounts/legal/privacy" target="_blank" rel="noreferrer">
          privacy policy
        </a>
        .
      </p>
      <label style={{ ...field, display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" required />I accept the terms of service and the privacy policy
      </label>
      <Message />
      <button style={primary} type="submit" disabled={busy}>
        Continue
      </button>
      <button style={secondary} type="button" onClick={() => void logout()}>
        Log out
      </button>
    </form>
  );
}

/** An account being deleted signs in only to keep it or log out again (B3.2b). */
function Deleting() {
  const { busy, purgeAfter } = useGame();
  return (
    <div id="deleting" style={card}>
      <h1 style={title}>This account is being deleted</h1>
      <p style={{ margin: 0 }}>
        It and its characters go for good on{' '}
        {purgeAfter ? formatDate(purgeAfter) : 'the date we emailed you'}.
      </p>
      <Message />
      <button style={primary} type="button" disabled={busy} onClick={() => void keepAccount()}>
        Keep my account
      </button>
      <button style={secondary} type="button" onClick={() => void logout()}>
        Log out
      </button>
    </div>
  );
}

/** The web page for deleting an account without the game (B3.2b, Google Play). */
function DeleteRequest() {
  const busy = useGame((s) => s.busy);
  const [email, setEmail] = useState('');
  return (
    <form
      id="delete-request"
      style={card}
      onSubmit={(e) => {
        e.preventDefault();
        void requestDeletion(email);
      }}
    >
      <h1 style={title}>Delete an account</h1>
      <p style={{ margin: 0, fontSize: 12, color: theme.muted }}>
        Type the email of the account. We send it a link that deletes the account.
      </p>
      <label style={field}>
        Email
        <input
          style={inputStyle}
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <Message />
      <button style={primary} type="submit" disabled={busy}>
        Send the link
      </button>
      <a style={link} href="/api/accounts/legal/delete">
        What is deleted
      </a>
    </form>
  );
}

function DeleteConfirm() {
  const busy = useGame((s) => s.busy);
  return (
    <div id="delete-confirm" style={card}>
      <h1 style={title}>Delete your account?</h1>
      <p style={{ margin: 0 }}>
        Your account and all its characters are deleted. Until the date we email you, you can log in
        and keep the account.
      </p>
      <Message />
      <button style={primary} type="button" disabled={busy} onClick={() => void confirmDeletion()}>
        Delete my account
      </button>
    </div>
  );
}

let openingWorld: Promise<boolean> | undefined;
/** Whether the server runs the opening, the real game with its five weapon paths. */
function useOpening(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    openingWorld ??= fetch('/healthz')
      .then((r) => r.json() as Promise<{ modules?: string[] }>)
      .then((h) => h.modules?.includes('opening') ?? false)
      .catch(() => false);
    void openingWorld.then(setOn);
  }, []);
  return on;
}

/**
 * The character select screen (owner, 7 November): a slot for each character the account
 * may have, the characters standing in theirs with Play and Delete, and the empty ones
 * leading to the creator, which shows only after one is picked and goes back to the slots.
 */
function Characters() {
  const { characters, slots, moreSlots, email, busy, creation, step } = useGame();
  const { restorable, account } = useGame();
  const accountOpen = useUi((s) => s.settingsOpen && s.settingsTab === 'account');
  const [creating, setCreating] = useState(false);
  if (step?.kind === 'second-password') return <SecondPassword then={step.then} />;
  if (step?.kind === 'delete') return <DeleteCharacter character={step.character} />;
  if (step?.kind === 'delete-account') return <DeleteAccount />;
  if (step?.kind === 'consent') return <Consent terms={step.terms} privacy={step.privacy} />;
  if (creating && characters.length < slots) {
    return <CreateCharacter back={() => setCreating(false)} />;
  }
  const empty = Math.max(0, slots - characters.length);
  return (
    <div id="characters" style={{ ...card, width: 'min(860px, calc(100% - 32px))' }}>
      <h1 style={title}>Select a character</h1>
      {email && <p style={{ margin: 0, fontSize: 12, color: theme.muted }}>{email}</p>}
      {account && !account.verified && (
        <p id="unconfirmed" style={{ ...muted, color: theme.notice }}>
          {t('accounts.sign-in.unconfirmed')}
        </p>
      )}
      <p id="slots" style={{ margin: 0, fontSize: 12, color: theme.muted }}>
        {characters.length} of {slots} slots used
        {moreSlots > 0 ? ` · ${moreSlots} more can be bought` : ''}
      </p>
      <ul id="character-slots" style={slotGrid}>
        {characters.map((c) => (
          <li
            key={c.id}
            className="character"
            data-name={c.name}
            style={slotCard}
            onDoubleClick={() => {
              if (!busy) void play(c);
            }}
          >
            <div style={slotPicture}>
              <CharacterPortrait
                options={creation}
                choices={resolveChoices(creation, c.appearance ?? {}).choices}
              />
            </div>
            <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {c.name}
            </b>
            <span style={{ fontSize: 12, color: theme.muted }}>Level {c.level}</span>
            <button
              style={{ ...primary, width: '100%' }}
              type="button"
              disabled={busy}
              onClick={() => void play(c)}
            >
              Play
            </button>
            <button
              style={{ ...secondary, width: '100%', padding: '5px 10px', fontSize: 12 }}
              type="button"
              aria-label={`Delete ${c.name}`}
              disabled={busy}
              onClick={() => askDelete(c)}
            >
              Delete
            </button>
          </li>
        ))}
        {Array.from({ length: empty }, (_, i) => (
          <li key={`empty-${i}`} style={{ display: 'grid' }}>
            <button
              type="button"
              className="slot-empty"
              style={emptySlot}
              disabled={busy}
              onClick={() => setCreating(true)}
            >
              <span aria-hidden="true" style={{ fontSize: 34, lineHeight: 1, color: theme.accent }}>
                +
              </span>
              <b>Empty slot</b>
              <span style={{ fontSize: 12, color: theme.muted }}>Create a character</span>
            </button>
          </li>
        ))}
      </ul>
      {restorable.length > 0 && (
        <ul
          id="restorable"
          style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}
        >
          {restorable.map((c) => (
            <li
              key={c.id}
              className="restorable"
              data-name={c.name}
              style={{ display: 'flex', alignItems: 'center', gap: 10, color: theme.muted }}
            >
              <span style={{ flex: 1 }}>
                {c.name} (deleted, until {formatDate(c.restorableUntil)})
              </span>
              <button
                style={{ ...secondary, padding: '4px 10px' }}
                type="button"
                aria-label={`Restore ${c.name}`}
                disabled={busy}
                onClick={() => void restoreCharacter(c)}
              >
                Restore
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* The Account tab shows the account's messages while it is open: not twice. */}
      {!accountOpen && <Message />}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {/* The account's settings, Log out and the second password are in the settings
            window's Account tab (B2.19c): this opens it there. */}
        <button id="open-account" style={secondary} type="button" onClick={openAccount}>
          {t('core.settings.tab.account')}
        </button>
        <button
          style={{ ...secondary, border: 'none', fontWeight: 400, fontSize: 12 }}
          type="button"
          onClick={askDeleteAccount}
        >
          Delete account
        </button>
      </div>
    </div>
  );
}

/** The creator, opened from an empty slot: the look, the name and the dice; Back returns. */
function CreateCharacter({ back }: { back(): void }) {
  const { busy, creation, rolled } = useGame();
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});
  const opening = useOpening();
  const locale = currentLocale();
  const appearance = useMemo(
    () => resolveChoices(creation, picked),
    // Sorted again in another language.
    [creation, picked, locale],
  );
  return (
    <div id="create-character" style={{ ...card, width: 'min(760px, calc(100% - 32px))' }}>
      <h1 style={title}>Create a character</h1>
      <form
        style={{ display: 'grid', gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          const before = useGame.getState().characters.length;
          void createCharacter(name, appearance.choices).then(() => {
            // Made: back to the slots, the new character in its slot.
            if (useGame.getState().characters.length > before) back();
          });
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
            gap: 16,
            alignItems: 'start',
          }}
        >
          <CreatorStage options={creation} choices={appearance.choices} />
          <CreatorSettings
            options={creation}
            {...appearance}
            onPick={(category, key) => setPicked({ ...picked, [category]: key })}
          />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            style={{ ...inputStyle, flex: 1, minWidth: 0 }}
            aria-label="New character name"
            placeholder="New character name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button style={primary} type="submit" disabled={busy}>
            Create
          </button>
          <button style={secondary} type="button" onClick={back}>
            Back
          </button>
        </div>
        {rolled.length > 0 && (
          <div
            id="rolled"
            style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}
          >
            {rolled.map((r) => (
              <span key={r.key} data-stat={r.key}>
                {r.abbreviation ? t(r.abbreviation) : r.key.toUpperCase()} <b>{r.value}</b>
              </span>
            ))}
            <button
              style={{ ...secondary, padding: '4px 10px' }}
              type="button"
              disabled={busy}
              onClick={() => void reroll()}
            >
              Roll again
            </button>
          </div>
        )}
        {opening && (
          <div
            id="creation-tips"
            style={{
              display: 'grid',
              gap: 4,
              padding: 10,
              fontSize: 12,
              color: theme.muted,
              background: mix(theme.field, 80),
              border: `1px solid ${theme.line}`,
              borderRadius: 6,
            }}
          >
            <b style={{ color: theme.text }}>Tips</b>
            <span id="weapon-paths">
              At level 10 you choose one of five weapon paths: blade, heavy, reach, ranged or
              arcane. Your bag holds a practice weapon of each, so try them all first.
            </span>
            <span>
              The dice give your starting stats. Roll again until they suit you, then spend your
              points as you level.
            </span>
          </div>
        )}
      </form>
      <Message />
    </div>
  );
}

/** The slots: as many across as fit, two on a phone held sideways at least. */
const slotGrid: React.CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 180px))',
  justifyContent: 'center',
  gap: 10,
};

const slotCard: React.CSSProperties = {
  display: 'grid',
  gap: 6,
  justifyItems: 'center',
  alignContent: 'start',
  minWidth: 0,
  padding: 10,
  background: mix(theme.field, 90),
  border: `1px solid ${theme.line}`,
  borderRadius: 8,
};

const slotPicture: React.CSSProperties = {
  display: 'grid',
  placeItems: 'center',
  width: '100%',
  height: 104,
  background: 'linear-gradient(#2c3a2a 0 70%, #24301f 70%)',
  borderRadius: 6,
};

const emptySlot: React.CSSProperties = {
  display: 'grid',
  gap: 6,
  justifyItems: 'center',
  alignContent: 'center',
  minHeight: 210,
  padding: 10,
  font: '14px system-ui, sans-serif',
  color: theme.text,
  background: 'transparent',
  border: `2px dashed ${theme.edge}`,
  borderRadius: 8,
  cursor: 'pointer',
};

/** The connection dropped: the scene stays, the character stands still, and it comes back. */
function Rejoining({ link }: { link: NonNullable<WorldSummary['link']> }) {
  return (
    <div
      id="rejoin"
      role="status"
      data-state={link.state}
      data-tries={link.tries}
      style={{
        position: 'absolute',
        left: '50%',
        top: 'max(12px, var(--safe-top))',
        transform: 'translateX(-50%)',
        maxWidth: 'calc(100% - 24px)',
        padding: '8px 14px',
        font: '600 14px system-ui, sans-serif',
        color: theme.notice,
        background: mix(theme.panel, 88),
        border: `1px solid ${theme.accentEdge}`,
        borderRadius: 4,
      }}
    >
      {link.text}
      {link.tries > 1 ? ` (try ${link.tries})` : ''}
    </div>
  );
}

function WorldHud() {
  const world = useGame((s) => s.world);
  if (!world) return null;
  return (
    <>
      {world.link && <Rejoining link={world.link} />}
      <BottomBar />
      <TargetPanel />
      <TouchControls />
      <PhoneHud />
      <DeathBox />
      <HintBox />
      <BossBar />
      <DungeonHud />
      <WorldBar world={world} />
      <ChatBox />
      <Weather />
      <ScreenEffect />
      <DialogueBox />
    </>
  );
}

function WorldBar({ world }: { world: WorldSummary }) {
  // The portal's key is the player's `interact` key (B2.19b).
  useKeys();
  const touch = useTouchLayout();
  const slot = useSlotProps('world');
  if (!slot) return null;
  return (
    <div
      id="world"
      data-character={world.name}
      data-others={world.others}
      data-map={world.mapId}
      data-link={world.link?.state ?? 'up'}
      {...slot}
      style={{
        ...slot.style,
        display: 'flex',
        gap: 10,
        alignItems: 'center',
        padding: '6px 10px',
        font: '13px system-ui, sans-serif',
        color: theme.text,
        background: mix(theme.panel, 72),
        border: `1px solid ${theme.line}`,
        borderRadius: 4,
        // Above the chat lines on a phone (B5.9d): notices and the portal and talk buttons,
        // by the Action button's side, in no box until they have something to say.
        ...(touch
          ? {
              // Wraps upward from the layout's place, onto more lines when it has to.
              flexWrap: 'wrap-reverse',
              // (wrap-reverse starts at the bottom: lines stack upward from there)
              alignContent: 'flex-start',
              alignItems: 'flex-end',
              justifyContent: 'flex-start',
              rowGap: 4,
              gap: 3,
              padding: 0,
              font: `12px ${theme.readFont}`,
              background: 'none',
              border: 'none',
              pointerEvents: 'none',
            }
          : {}),
      }}
    >
      {world.notice && (
        <span
          role="status"
          style={{
            color: theme.notice,
            ...(touch ? { textShadow: '0 0 3px #000, 0 1px 2px #000', pointerEvents: 'none' } : {}),
          }}
        >
          {world.notice}
        </span>
      )}
      {/* On a touch screen the round context button in the controls does this (B5.9h). */}
      {world.portal && !touch && (
        <button
          style={{ ...primary, padding: '4px 10px', pointerEvents: 'auto' }}
          type="button"
          aria-label="Use portal"
          onClick={enterPortal}
        >
          {world.portal.label || 'Enter the portal'} ({actionKey('interact')})
        </button>
      )}
      <TalkHint />
      <LootHint />
      {/* A phone has no room for it beside the touch controls (B5.9c). */}
      {!touch && (
        <span>
          <b>{world.name}</b> ·{' '}
          {world.others === 1 ? '1 other player' : `${world.others} other players`} nearby
        </span>
      )}
      {/* Exit is in the settings window (owner, 7 November): not on the main screen. */}
    </div>
  );
}

/** Login, character select and creation, and the in-world HUD (B3.12). */
/** Its own stores' changes redraw it; the HUD's numbers (twice a second) do not. */
export const GameScreens = memo(function GameScreens() {
  const screen = useGame((s) => s.screen);
  const loading = useGame((s) => s.loading !== null);
  // A new string table (another language, a publish) draws every screen again.
  useStrings();
  return (
    <div id="game" data-screen={screen}>
      <style>{SCREENS_CSS}</style>
      {(screen === 'login' || screen === 'characters') && !loading && <GameTitle />}
      {screen === 'loading' && <div style={card}>Connecting…</div>}
      {screen === 'offline' && (
        <div style={card}>
          <h1 style={title}>The server cannot be reached</h1>
          <p style={{ margin: 0 }}>Check your connection, then try again.</p>
          <button style={primary} type="button" onClick={() => void boot()}>
            Try again
          </button>
        </div>
      )}
      {screen === 'update' && (
        <div id="update" style={card}>
          <h1 style={title}>{t('core.update.title')}</h1>
          <Message />
          <p style={{ margin: 0 }}>{t('core.update.body')}</p>
          <button style={primary} type="button" onClick={refreshApp}>
            {t('core.update.refresh')}
          </button>
        </div>
      )}
      {screen === 'verify' && <div style={card}>Confirming your email…</div>}
      {screen === 'second-password-reset' && <ResetSecondPassword />}
      {screen === 'deleting' && <Deleting />}
      {screen === 'delete-request' && <DeleteRequest />}
      {screen === 'delete-confirm' && <DeleteConfirm />}
      {screen === 'login' && <Login />}
      {screen === 'finish-sign-in' && <FinishSignIn />}
      {screen === 'password-reset' && <ResetPassword />}
      {screen === 'characters' && <Characters />}
      {screen === 'world' && <WorldHud />}
      <LoadingScreen />
      <UpdateBanner />
      <ServerRole />
    </div>
  );
});

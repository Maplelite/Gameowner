// The game's own website (packages/site/README.md). Hash routes, so the account mails' links
// (`/#/account/<kind>?token=...`) open the right page. It talks only to this server: the accounts
// module's routes (`/api/accounts/...`, the same sign-in cookie as the game at /play) and the site's
// own two (`/api/site/info`, `/api/site/tools`). Every text the owner or a player wrote is set as
// text (textContent), never as HTML; there is no inline script, so a strict policy holds.

const main = document.getElementById('main');
const navList = document.querySelector('[data-nav]');
const menuButton = document.querySelector('[data-menu]');

/** What the page knows: the site's info, who is signed in (null: nobody), the team's tools. */
const state = {
  info: null,
  me: undefined,
  tools: null,
  signUp: null,
  rendered: 0,
  down: false,
  retry: 0,
};

/** Where to go after signing in, when a page asked for it. */
const AFTER_KEY = 'site.after';

// ---------------------------------------------------------------- small helpers

/** An element with attributes and children; strings become text, never HTML. */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2), value);
    } else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

/** An https address the server checked; anything else is never used as a link. */
const safeUrl = (url) => (typeof url === 'string' && /^https:\/\/[^\s]+$/i.test(url) ? url : null);

/** A link that opens outside the site. */
const outLink = (url, text, cls) =>
  h('a', { href: url, class: cls, target: '_blank', rel: 'noopener noreferrer' }, text);

class ApiError extends Error {
  constructor(status, body, retryAfter) {
    super((body && body.error) || `status ${status}`);
    this.status = status;
    this.code = (body && body.error) || (status === 0 ? 'network' : 'error');
    this.params = (body && body.params) || {};
    /** The whole answer, for replies that carry more than a code (a settings save's issues). */
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

/** How long a request may take before the page treats the server as not answering. */
const REQUEST_MS = 8000;
/** How often the page tries again while the server is restarting. */
const RETRY_MS = 10_000;
/** No answer, or the proxy's answer that the server behind it is down. */
const serverDown = (err) => err instanceof ApiError && [0, 502, 503, 504].includes(err.status);

/** A JSON request to this server; a refusal throws an ApiError with the server's code. */
async function api(path, options = {}) {
  const init = {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    headers: { ...options.headers },
  };
  init.headers.accept = 'application/json';
  if (options.body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  // A server that is restarting may hold a request open: give up after a while, so the page
  // can say so and try again instead of staying blank.
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  if (ctl) init.signal = ctl.signal;
  const timer = ctl ? setTimeout(() => ctl.abort(), REQUEST_MS) : 0;
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, null, 0);
  } finally {
    clearTimeout(timer);
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) throw new ApiError(res.status, body, Number(res.headers.get('retry-after')) || 0);
  return body;
}
const post = (path, body = {}) => api(path, { method: 'POST', body });

/** The server's codes in plain words. */
const WORDS = {
  network: 'The server did not answer. Check your connection and try again.',
  rate_limited: 'That was a lot of tries. Wait a moment, then try again.',
  bad_request: 'Something in the form is missing. Fill in every field and try again.',
  unauthenticated: 'You are signed out. Sign in again.',
  invalid_email: 'That e-mail address does not look right.',
  weak_password: 'That password is too short. Choose a longer one.',
  terms_required: 'Accept the terms of service to make an account.',
  privacy_required: 'Accept the privacy policy to make an account.',
  email_taken: 'An account with this e-mail exists already. Sign in, or reset its password.',
  invalid_credentials: 'The e-mail or the password is not right.',
  locked: 'Too many tries. Wait a little, then try again.',
  unverified: 'Confirm your e-mail first: open the link we sent you, then sign in.',
  totp_required: 'Enter the code from your authenticator app.',
  totp_invalid: 'That code is not right. Codes change every 30 seconds: try the newest one.',
  totp_used: 'That code was just used. Wait for the next one.',
  invalid_token: 'This link was used already or has expired.',
  invalid_birth_date: 'Enter your date of birth.',
  invalid_country: 'Choose the country you live in.',
  age_refused: 'Sorry, you cannot make an account for this game.',
  consent_required: 'The terms or the privacy policy changed. Read and accept them to go on.',
  deletion_pending: 'This account is being deleted. Sign in and choose Keep my account to stay.',
  not_deleting: 'This account is not being deleted.',
  email_unconfirmed: 'Confirm your e-mail first. You can send the link again from your account.',
  password_sign_in_off: 'This game signs players in with the buttons above, not with a password.',
  second_password_weak: 'That second password is too short or too long.',
  second_password_same: 'Your second password must be different from your account password.',
  second_password_off: 'This game does not use a second password.',
  sign_in_expired: 'The sign-in took too long. Start again.',
  provider_unavailable: 'That sign-in service is not answering. Try again later.',
  provider_unknown: 'That way of signing in is not available.',
};

/** What went wrong, in words a person reads. */
function say(err) {
  if (!(err instanceof ApiError)) return 'Something went wrong. Try again.';
  if (err.code === 'locked' && err.retryAfter > 0) {
    const minutes = Math.ceil(err.retryAfter / 60);
    return `Too many tries. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`;
  }
  if (err.code === 'second_password_weak' && err.params.min && err.params.max) {
    return `Use a second password of ${err.params.min} to ${err.params.max} characters.`;
  }
  return WORDS[err.code] ?? 'Something went wrong. Try again in a moment.';
}

const day = (iso) => {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    ...(iso.length === 10 && { timeZone: 'UTC' }),
  });
};

const players = (n) => `${n} ${n === 1 ? 'player' : 'players'} online`;

/** The query of the hash route (`#/account/reset?token=...`). */
const hashParams = () => new URLSearchParams(location.hash.split('?')[1] ?? '');

/** Takes a used token off the address, so a reload shows the finished page, not "link used". */
function forgetToken(kind) {
  try {
    history.replaceState(
      null,
      '',
      `${location.pathname}${location.search}#/account/${kind}?done=1`,
    );
  } catch {
    // An old browser keeps the address.
  }
}

function setAfter(hash) {
  try {
    sessionStorage.setItem(AFTER_KEY, hash);
  } catch {
    // No storage: the account page after sign-in.
  }
}
function takeAfter() {
  try {
    const hash = sessionStorage.getItem(AFTER_KEY);
    sessionStorage.removeItem(AFTER_KEY);
    return hash && /^#\/[\w/-]*(\?[\w=&-]*)?$/.test(hash) ? hash : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- what the server says

async function loadInfo() {
  try {
    state.info = await api('/api/site/info');
    state.down = false;
  } catch (err) {
    state.info ??= null;
    state.down = serverDown(err);
  }
  return state.info;
}

/** Who is signed in (null: nobody), asked again when `fresh`. */
async function loadMe(fresh = false) {
  if (state.me !== undefined && !fresh) return state.me;
  try {
    state.me = await api('/api/accounts/me');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) state.me = null;
    else state.me ??= null;
  }
  state.tools = null;
  if (state.me) {
    try {
      state.tools = await api('/api/site/tools');
    } catch {
      state.tools = null;
    }
  }
  return state.me;
}

/** The sign-up form's facts: the versions to accept, the countries, the trust days. */
async function loadSignUp() {
  if (!state.signUp) state.signUp = await api('/api/accounts/sign-up');
  return state.signUp;
}

/** The sign-in providers this game offers (Google and the others), and whether passwords work. */
async function loadProviders() {
  try {
    return await api('/api/accounts/oauth/providers');
  } catch {
    return { providers: [] };
  }
}

const gameName = () => state.info?.name || 'The game';

// ---------------------------------------------------------------- the frame

const NAV = [
  { href: '#/', text: 'Home', match: (p) => p === '/' },
  { href: '#/news', text: 'News', match: (p) => p === '/news' },
  { href: '#/events', text: 'Events', match: (p) => p === '/events' },
  { href: '#/rankings', text: 'Rankings', match: (p) => p === '/rankings' },
  { href: '#/guide', text: 'Guide', match: (p) => p === '/guide' },
  { href: '#/discord', text: 'Discord', match: (p) => p === '/discord' || p === '/forums' },
  { href: '#/shop', text: 'Shop', match: (p) => p === '/shop' },
  { href: '#/creators', text: 'Creators', match: (p) => p === '/creators' },
];

/**
 * The parts of the site still being built (owner, 16 November: "Add pages for stuff not
 * available yet like rankings and wiki ... just have a maintenance message"): each has its
 * page, with what it will hold and that it is coming soon.
 */
const COMING = {
  '/guide': {
    title: 'Guide',
    about:
      'The game guide: classes, skills, maps, monsters, items and quests, for new and old players alike.',
  },
};

const HOT_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HOT_BOOSTS = [
  ['exp', 'EXP'],
  ['drops', 'drops'],
  ['craft', 'crafting EXP'],
  ['gold', 'gold'],
];
const hotBoosts = (s) =>
  HOT_BOOSTS.filter(([k]) => s[k] > 0)
    .map(([k, name]) => `+${s[k]}% ${name}`)
    .join(', ');
const utcTime = (minute) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')} UTC`;
const localTime = (ms) =>
  new Date(ms).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/**
 * Events (owner, 18 November): hot time's week, from the game server. What is on now, what is
 * next, and each day's hot times in UTC with the reader's own time beside them. Festivals and
 * boss hunts come later.
 */
async function viewEvents() {
  let week = null;
  try {
    week = await api('/api/hot-time/schedule');
  } catch {
    week = null;
  }
  const head = h('h1', { tabindex: '-1' }, 'Events');
  if (!week || !week.enabled || week.slots.length === 0) {
    return page(
      'mid',
      card(
        head,
        h(
          'div',
          { class: 'notice', 'data-hot-time-none': '' },
          h('p', { class: 'coming-title' }, 'No hot times scheduled'),
          h('p', {}, 'Hot times and other events will be listed here when they are scheduled.'),
        ),
      ),
    );
  }
  const offset = week.now - Date.now();
  const nowBox = week.active.length
    ? h(
        'div',
        { class: 'notice', 'data-hot-time-on': '' },
        h('p', { class: 'coming-title' }, 'Hot time is on now'),
        h(
          'p',
          {},
          `${hotBoosts(
            Object.fromEntries(
              HOT_BOOSTS.map(([k]) => [k, week.active.reduce((n, a) => n + a[k], 0)]),
            ),
          )}, until ${localTime(Math.max(...week.active.map((a) => a.endsAt)) - offset)} your time.`,
        ),
      )
    : null;
  const next = week.next[0];
  const nextBox = next
    ? h(
        'p',
        { 'data-hot-time-next': '' },
        `Next hot time: ${localTime(next.startsAt - offset)} your time, ${hotBoosts(
          Object.fromEntries(HOT_BOOSTS.map(([k]) => [k, week.next.reduce((n, a) => n + a[k], 0)])),
        )}.`,
      )
    : null;
  const days = HOT_DAYS.map((name, day) => {
    const slots = week.slots.filter((s) => s.day === day);
    if (!slots.length) return null;
    return h(
      'div',
      { class: 'hot-day', 'data-hot-day': String(day) },
      h('h3', {}, name),
      h(
        'ul',
        {},
        ...slots.map((s) =>
          h(
            'li',
            { 'data-hot-slot': String(s.id) },
            h('b', {}, utcTime(s.start)),
            ` for ${s.minutes} min: ${hotBoosts(s)}`,
          ),
        ),
      ),
    );
  }).filter(Boolean);
  return page(
    'mid',
    card(
      head,
      h('h2', {}, 'Hot time'),
      h(
        'p',
        {},
        'During a hot time everyone in the game gets the boosts below. Times are in UTC, the same moment everywhere; the times above are in your own time.',
      ),
      nowBox,
      nextBox,
      h('div', { class: 'hot-week', 'data-hot-week': '' }, ...days),
    ),
  );
}

/**
 * The Discord page (owner, 16 November, option A; 20 November: "the forum is changed to
 * discord"): a Join button to the server's invite and its live widget, both from the Website
 * settings (the Discord social link and the server ID).
 */
function viewDiscord() {
  const d = state.info?.discord ?? {};
  const invite = safeUrl(d.invite);
  const id = /^\d{15,22}$/.test(d.serverId ?? '') ? d.serverId : null;
  return page(
    'mid',
    card(
      h('h1', { tabindex: '-1' }, 'Discord'),
      h(
        'p',
        {},
        'Talk with other players: questions, guides, trades, bug reports and news from the team.',
      ),
      invite
        ? h(
            'div',
            { class: 'actions' },
            h(
              'a',
              {
                class: 'btn btn-discord',
                href: invite,
                target: '_blank',
                rel: 'noopener',
                'data-discord-join': '',
              },
              h('img', { src: '/site/web/assets/art/discord.png', alt: '' }),
              'Join our Discord',
            ),
          )
        : h('div', { class: 'notice' }, h('p', {}, 'The Discord server is not set up yet.')),
      id
        ? h('iframe', {
            class: 'discord-widget',
            src: `https://discord.com/widget?id=${id}&theme=dark`,
            title: 'Discord server',
            sandbox: 'allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts',
            loading: 'lazy',
            'data-discord-widget': '',
          })
        : null,
    ),
  );
}

function viewComing(path) {
  const c = COMING[path];
  return page(
    'mid',
    card(
      h('h1', { tabindex: '-1' }, c.title),
      h(
        'div',
        { class: 'notice', 'data-coming-soon': path.slice(1) },
        h('p', { class: 'coming-title' }, 'Coming soon'),
        h('p', {}, `This part of the site is still being built. ${c.about}`),
      ),
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: '#/' }, 'Back to the home page')),
    ),
  );
}

function renderFrame(path) {
  const name = gameName();
  for (const el of document.querySelectorAll('[data-game-name]')) el.textContent = name;
  // The drawer (docs/site-redesign.md, "The menu"): plank links, SOON on the parts still being
  // built, the owner's Admin panel, then Sign in and Sign up (or Account) side by side.
  const link = (href, text, key, current, tag, cls) =>
    h(
      'li',
      {},
      h(
        'a',
        {
          href,
          class: cls,
          'aria-current': current ? 'page' : null,
          'data-nav-link': key,
        },
        text,
        tag ? h('span', { class: 'nav-tag' }, tag) : null,
      ),
    );
  const items = NAV.filter((n) => !n.when || n.when()).map((n) =>
    link(
      n.href,
      n.text,
      n.text.toLowerCase(),
      n.match && n.match(path),
      COMING[n.href.slice(1)] ? 'Soon' : null,
    ),
  );
  // The owner's Admin page in the menu (owner, 16 November: "where is the admin menu for
  // website?"), not only behind the account page.
  if (state.tools?.server) {
    items.push(
      link(
        '#/admin',
        'Admin panel',
        'admin',
        path === '/admin' || path === '/server',
        'Owner',
        'nav-admin',
      ),
    );
  }
  const signedIn = Boolean(state.me);
  const accountRow = signedIn
    ? [link('#/account', 'Account', 'account', path === '/account', null, 'nav-account')]
    : [
        link('#/sign-in', 'Sign in', 'sign-in', path === '/sign-in', null, 'nav-account'),
        link('#/sign-up', 'Sign up', 'sign-up', path === '/sign-up', null, 'nav-account'),
      ];
  items.push(h('li', { class: 'nav-pair' }, h('ul', {}, ...accountRow)));
  navList.replaceChildren(...items);
  // The footer: hanging cloth banners for the community links and the newsletter.
  const social = document.querySelector('[data-foot-social]');
  const banner = (url, label, kind) =>
    h(
      'li',
      {},
      h(
        'a',
        { class: `foot-banner foot-${kind}`, href: url, target: '_blank', rel: 'noopener' },
        h('img', { src: `/site/web/assets/art/${ICONS[kind]}`, alt: '' }),
        label,
      ),
    );
  const kindOf = (label) => {
    const l = String(label).toLowerCase();
    return l.includes('discord') ? 'discord' : l.includes('reddit') ? 'reddit' : 'other';
  };
  const newsletter = safeUrl(state.info?.newsletter);
  social.replaceChildren(
    ...(state.info?.social ?? [])
      .filter((s) => safeUrl(s.url))
      .map((s) => banner(safeUrl(s.url), s.label, kindOf(s.label))),
    ...(newsletter ? [banner(newsletter, 'Newsletter', 'newsletter')] : []),
  );
  document.querySelector('[data-foot-note]').textContent =
    `© ${new Date().getFullYear()} ${name}. All rights reserved. ${name}™ and KichiCreator™ are trademarks of KichiCreator. Game art from credited open-licence packs, used under their licences.`;
}
const ICONS = {
  discord: 'discord.png',
  reddit: 'reddit.png',
  newsletter: 'news-scroll.png',
  other: 'news-scroll.png',
};
const shade = document.querySelector('[data-shade]');
function setMenu(open) {
  document.body.classList.toggle('menu-open', open);
  shade.hidden = !open;
  menuButton.setAttribute('aria-expanded', String(open));
}
function closeMenu() {
  setMenu(false);
}
menuButton.addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
document.querySelector('[data-menu-close]').addEventListener('click', () => {
  closeMenu();
  menuButton.focus();
});
shade.addEventListener('click', closeMenu);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('menu-open')) {
    closeMenu();
    menuButton.focus();
  }
});
navList.addEventListener('click', (e) => {
  if (e.target instanceof Element && e.target.closest('a')) closeMenu();
});

// ---------------------------------------------------------------- shared pieces

const card = (...children) => h('div', { class: 'card' }, ...children);
const page = (cls, ...children) => h('div', { class: `page ${cls}` }, ...children);
const errorLine = () => h('p', { class: 'form-error', role: 'alert', 'data-error': '' });

function field(name, label, input, hint) {
  const id = `f-${name}`;
  input.id = id;
  input.name = name;
  if (hint) input.setAttribute('aria-describedby', `${id}-hint`);
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id }, label),
    input,
    hint ? h('p', { class: 'hint', id: `${id}-hint` }, hint) : null,
  );
}

const textInput = (type, autocomplete, extra = {}) =>
  h('input', { type, autocomplete, required: true, spellcheck: 'false', ...extra });

/**
 * A second password is not the site's password: a masked text field where the browser can mask
 * one, so a password manager does not offer to save it over the sign-in.
 */
function maskedInput() {
  const masks = typeof CSS !== 'undefined' && CSS.supports?.('-webkit-text-security', 'disc');
  const ignore = {
    autocapitalize: 'off',
    spellcheck: 'false',
    required: true,
    'data-lpignore': 'true',
    'data-1p-ignore': 'true',
    'data-bwignore': 'true',
  };
  return masks
    ? h('input', { type: 'text', class: 'masked', autocomplete: 'off', ...ignore })
    : h('input', { type: 'password', autocomplete: 'new-password', ...ignore });
}

/** Runs a form's submit once at a time, with its button off and its error line cleared. */
function onSubmit(form, error, run) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('button[type=submit]');
    if (button?.disabled) return;
    error.textContent = '';
    if (button) button.disabled = true;
    try {
      await run();
    } catch (err) {
      error.textContent = say(err);
    } finally {
      if (button && button.isConnected) button.disabled = false;
    }
  });
}

// ---------------------------------------------------------------- home and news

function newsItem(n) {
  const link = safeUrl(n.link);
  return h(
    'li',
    {},
    h(
      'article',
      { class: 'card news-item', 'data-news': '' },
      h('time', { datetime: n.date }, day(n.date)),
      h('h3', {}, n.title),
      n.text ? h('p', { class: 'pre' }, n.text) : null,
      link ? outLink(link, 'Read more', 'read-more') : null,
    ),
  );
}

/** A pinned paper note on the notice board: news in cream with a red pin, events in green. */
function boardNote(kind, label, title, text, link) {
  return h(
    'article',
    { class: `note note-${kind}`, 'data-news': kind === 'news' ? '' : null },
    h('span', { class: 'pin', 'aria-hidden': 'true' }),
    h('p', { class: 'note-label' }, label),
    h('h3', {}, title),
    text ? h('p', { class: 'pre' }, text) : null,
    link ? outLink(link, 'Read more', 'read-more') : null,
  );
}

const newsNote = (n) =>
  boardNote('news', `News · ${day(n.date)}`, n.title, n.text, safeUrl(n.link));

/** The glowing Play now: black pixel letters with a pulsing gold glow, no box. */
const playGlow = (big) =>
  h(
    'a',
    {
      class: big ? 'play-glow play-glow-big' : 'play-glow',
      href: state.info?.play || '/play/',
      'data-play': '',
    },
    'Play now',
  );

const SHOTS = [
  ['shot-town.jpg', 'The town square with other players'],
  ['shot-combat.jpg', 'Fighting monsters'],
  ['shot-atmosphere.jpg', 'A foggy map with light shafts'],
  ['shot-bag.jpg', 'The inventory bag'],
];

const SIGNS = [
  ['sign-sword.png', 'Fight', 'Real-time combat'],
  ['sign-helmet.png', 'Gear up', 'Rolled-stat gear'],
  ['sign-bag.png', 'Loot', 'Drops and shops'],
  ['sign-pick.png', 'Craft', 'Make your own'],
  ['sign-potion.png', 'Quest', 'Stories and dungeons'],
  ['sign-inn.png', 'Party up', 'Friends and chat'],
];

/**
 * Petals and leaves drifting down over the page (owner, 17 November: "more particle effects and
 * glows"): single leaves cut from the LPC pack (assets/art/fx), never drawn. A few dozen at
 * most, none when the player asks for less motion, and they never take a click.
 */
function startDrift() {
  if (document.querySelector('.drift')) return;
  const less = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (less) return;
  const layer = h('div', { class: 'drift', 'aria-hidden': 'true' });
  const files = [
    'petal-1',
    'petal-2',
    'petal-3',
    'petal-4',
    'petal-5',
    'leaf-1',
    'leaf-2',
    'leaf-3',
  ];
  const count = globalThis.innerWidth < 600 ? 14 : 28;
  for (let i = 0; i < count; i++) {
    const img = h('img', {
      src: `/site/web/assets/art/fx/${files[i % files.length]}.png`,
      alt: '',
      class: 'drift-bit',
    });
    // Each bit's place, size, speed and sway come from site.css (by its position among the
    // bits), so the page sets no style from script and the policy holds.
    layer.append(img);
  }
  document.body.append(layer);
}

async function viewHome() {
  const info = await loadInfo();
  if (!info)
    return page(
      'narrow',
      card(h('h1', {}, 'The server did not answer'), h('p', {}, WORDS.network)),
    );
  const me = state.me;
  const status = info.status ?? {};
  // 1. The hero over the village (docs/site-redesign.md, "The page, top to bottom").
  const hero = h(
    'section',
    { class: 'hero', 'aria-labelledby': 'game-title' },
    h(
      'h1',
      { id: 'game-title', class: 'hero-title', tabindex: '-1', 'data-title': '' },
      h('span', { class: 'hero-name' }, info.name),
      info.tagline ? h('span', { class: 'hero-sub', 'data-tagline': '' }, info.tagline) : null,
    ),
    playGlow(true),
    h('p', { class: 'hero-free' }, 'Free · in your browser · PC & phone'),
    me
      ? h('a', { class: 'hero-link', href: '#/account' }, 'Your account')
      : h(
          'a',
          { class: 'hero-link', href: '#/sign-up', 'data-make-account': '' },
          'Make an account',
        ),
    h(
      'ul',
      { class: 'status', 'aria-label': 'Server status', 'data-status': '' },
      h(
        'li',
        {
          class: status.online ? 'chip' : 'chip off',
          'data-online': status.online ? 'yes' : 'no',
        },
        h('span', { class: 'dot', 'aria-hidden': 'true' }),
        status.online ? 'Online' : 'Maintenance',
      ),
      h('li', { class: 'chip', 'data-players': '' }, players(status.playersOnline ?? 0)),
      status.version
        ? h('li', { class: 'chip', 'data-version': '' }, `Version ${status.version}`)
        : null,
    ),
  );
  // 2. "See the world": swipeable screenshots on a dark band, with page dots.
  const strip = h(
    'div',
    { class: 'strip', tabindex: '0', 'aria-label': 'Screenshots' },
    SHOTS.map(([f, alt]) => h('img', { src: `/site/web/assets/art/${f}`, alt, loading: 'lazy' })),
  );
  const dots = h(
    'div',
    { class: 'dots', 'aria-hidden': 'true' },
    SHOTS.map((_, i) => h('span', { class: i === 0 ? 'on' : '' })),
  );
  strip.addEventListener('scroll', () => {
    const i = Math.round(strip.scrollLeft / Math.max(1, strip.scrollWidth / SHOTS.length));
    [...dots.children].forEach((d, j) => d.classList.toggle('on', j === i));
  });
  const shots = h(
    'section',
    { class: 'band', 'aria-labelledby': 'see-title' },
    h('h2', { id: 'see-title', class: 'band-title' }, 'See the world'),
    strip,
    dots,
  );
  // 3. The notice board: news and events share it.
  const news = info.news ?? [];
  const board = h(
    'section',
    { class: 'board', 'aria-labelledby': 'news-title' },
    h(
      'div',
      { class: 'board-head' },
      h('h2', { id: 'news-title' }, 'Notice board'),
      h('a', { href: '#/news' }, 'All news'),
    ),
    h(
      'div',
      { class: 'notes' },
      news.length
        ? newsNote(news[0])
        : h(
            'p',
            { class: 'note note-news', 'data-news-empty': '' },
            h('span', { class: 'pin', 'aria-hidden': 'true' }),
            'No news yet.',
          ),
      h(
        'div',
        { 'data-events-soon': '' },
        boardNote(
          'event',
          'Event · soon',
          'Events are coming',
          'Festivals and boss hunts will be posted here.',
        ),
      ),
      ...news.slice(1, 3).map(newsNote),
    ),
  );
  // 4. About the game: the heading and one line in small dark boxes, then six hanging signs.
  const about = h(
    'section',
    { class: 'about-street', 'aria-labelledby': 'about-title' },
    h('h2', { id: 'about-title', class: 'tag' }, 'About the game'),
    info.description
      ? h('p', { class: 'tag about pre', 'data-description': '' }, info.description)
      : h(
          'p',
          { class: 'tag', 'data-description-soon': '' },
          'The story of this world is being written. Check back soon.',
        ),
    h('div', { class: 'sign-rail', 'aria-hidden': 'true' }),
    h(
      'ul',
      { class: 'signs' },
      SIGNS.map(([f, name, text]) =>
        h(
          'li',
          {},
          h('img', { src: `/site/web/assets/art/${f}`, alt: '' }),
          h('p', { class: 'tag sign-name' }, name),
          h('p', { class: 'tag sign-text' }, text),
        ),
      ),
    ),
  );
  // 5. "Ready to play?": the one scroll.
  const ready = h(
    'section',
    { class: 'scroll ready', 'aria-labelledby': 'ready-title' },
    h('h2', { id: 'ready-title' }, 'Ready to play?'),
    playGlow(false),
  );
  const built = h(
    'p',
    { class: 'built-with', 'data-built-with': '' },
    h('a', { class: 'tag', href: '#/creators' }, 'Built with KichiCreator™'),
  );
  startDrift();
  return h('div', { class: 'home' }, hero, shots, board, about, ready, built);
}

// ---------------------------------------------------------------- rankings

/** The boards (docs/site-redesign.md, "Rankings"; issues item 16). */
const RANK_BOARDS = [
  ['level', 'Level'],
  ['class', 'Class'],
  ['fame', 'Fame'],
  ['honor', 'Honor'],
  ['pk', 'PK'],
  ['quests', 'Quests'],
  ['professions', 'Professions'],
  ['guilds', 'Guilds'],
  ['dungeons', 'Dungeons', 'soon'],
  ['citizens', 'Citizens', 'soon'],
];

async function viewRankings() {
  const q = hashParams();
  let board = q.get('board') ?? 'level';
  if (!RANK_BOARDS.some(([k]) => k === board)) board = 'level';
  const page = Math.max(1, Number.parseInt(q.get('page') ?? '1', 10) || 1);
  const search = (q.get('q') ?? '').slice(0, 30);
  const job = q.get('job') ?? '';
  const go = (change) => {
    const next = new URLSearchParams({
      board,
      page: '1',
      ...(search && { q: search }),
      ...(job && { job }),
    });
    for (const [k, v] of Object.entries(change)) {
      if (v === '') next.delete(k);
      else next.set(k, v);
    }
    location.hash = `#/rankings?${next}`;
  };
  const tabs = h(
    'div',
    { class: 'filters rank-tabs', role: 'group', 'aria-label': 'Boards' },
    ...RANK_BOARDS.map(([key, text, soon]) => {
      const b = h(
        'button',
        {
          type: 'button',
          class: 'btn',
          'aria-pressed': String(key === board),
          'data-board': key,
          disabled: soon ? '' : null,
        },
        text,
        soon ? h('span', { class: 'nav-tag' }, 'Soon') : null,
      );
      if (!soon)
        b.addEventListener('click', () =>
          go({ board: key, page: '1', job: key === 'class' ? job : '' }),
        );
      return b;
    }),
  );
  let data;
  try {
    const params = new URLSearchParams({
      board: board === 'class' ? 'level' : board,
      page: String(page),
    });
    if (search) params.set('q', search);
    if (board === 'class' && job) params.set('job', job);
    data = await api(`/api/site/rankings?${params}`);
  } catch (err) {
    data = { rows: [], mine: [], total: 0, jobs: [], error: say(err) };
  }
  const isGuild = board === 'guilds';
  const searchBox = h('input', {
    type: 'search',
    value: search,
    placeholder: isGuild ? 'Guild name' : 'Character name',
    'aria-label': 'Search by name',
    maxlength: '30',
  });
  const searchForm = h(
    'form',
    { class: 'rank-search', role: 'search' },
    searchBox,
    board === 'class'
      ? (() => {
          const sel = h(
            'select',
            { 'aria-label': 'Class' },
            h('option', { value: '' }, 'Every class'),
            ...(data.jobs ?? []).map((j) =>
              h(
                'option',
                { value: String(j.id), selected: String(j.id) === job ? '' : null },
                j.name,
              ),
            ),
          );
          sel.addEventListener('change', () => go({ job: sel.value }));
          return sel;
        })()
      : null,
    h('button', { class: 'btn', type: 'submit' }, 'Search'),
  );
  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    go({ q: searchBox.value.trim() });
  });
  const line = (r, own) =>
    h(
      'li',
      {
        class: `rank-row${r.place <= 3 ? ` rank-top rank-${r.place}` : ''}${own ? ' rank-mine' : ''}`,
        'data-rank-row': '',
      },
      h('span', { class: 'rank-place' }, String(r.place)),
      h(
        'span',
        { class: 'rank-who' },
        h('strong', {}, r.name),
        h(
          'span',
          { class: 'muted small' },
          isGuild ? `${r.members} members` : [r.job, r.guild].filter(Boolean).join(' · '),
        ),
      ),
      h(
        'span',
        { class: 'rank-value' },
        isGuild
          ? `${r.value} pts`
          : board === 'level' || board === 'class'
            ? `Lv ${r.level}`
            : `${r.value}`,
      ),
    );
  const pages = Math.max(1, Math.ceil((data.total ?? 0) / 10));
  const nav = h(
    'div',
    { class: 'actions rank-pages' },
    (() => {
      const b = h(
        'button',
        { class: 'btn', type: 'button', disabled: page <= 1 ? '' : null },
        'Previous',
      );
      b.addEventListener('click', () => go({ page: String(page - 1) }));
      return b;
    })(),
    h('span', { class: 'rank-page' }, `Page ${page} of ${pages}`),
    (() => {
      const b = h(
        'button',
        { class: 'btn', type: 'button', disabled: page >= pages ? '' : null },
        'Next',
      );
      b.addEventListener('click', () => go({ page: String(page + 1) }));
      return b;
    })(),
  );
  return h(
    'div',
    { class: 'page' },
    h(
      'section',
      { class: 'board', 'aria-labelledby': 'rank-title' },
      h('div', { class: 'board-head' }, h('h1', { id: 'rank-title', tabindex: '-1' }, 'Rankings')),
      tabs,
      h(
        'div',
        { class: 'note note-news rank-sheet', 'data-rank-board': board },
        h('span', { class: 'pin', 'aria-hidden': 'true' }),
        h('p', { class: 'note-label' }, data.label ?? ''),
        searchForm,
        data.error ? h('p', { class: 'form-error' }, data.error) : null,
        data.rows.length
          ? h(
              'ol',
              { class: 'rank-list' },
              data.rows.map((r) => line(r)),
            )
          : h(
              'p',
              { class: 'muted', 'data-rank-empty': '' },
              search ? 'No one by that name.' : 'No one on this board yet.',
            ),
        nav,
      ),
      data.mine?.length
        ? h(
            'div',
            { class: 'note note-event rank-sheet', 'data-rank-mine': '' },
            h('span', { class: 'pin', 'aria-hidden': 'true' }),
            h('p', { class: 'note-label' }, 'Your characters'),
            h(
              'ol',
              { class: 'rank-list' },
              data.mine.map((r) => line(r, true)),
            ),
          )
        : null,
    ),
  );
}

// ---------------------------------------------------------------- the shop

/**
 * What can be bought and its price (docs/design/cash-shop.md, version 4, approved by the owner on
 * 8 November): Lumens packs, then the catalogue in Lumens. Shown before purchases open, so
 * players and the payment partner can see the prices; nothing is sold here yet.
 */
const LUMEN_PACKS = [
  [1000, '$1', '€1', '£0.90'],
  [5000, '$5', '€5', '£4.50'],
  [10000, '$10', '€10', '£9'],
  [25000, '$25', '€25', '£22.50'],
  [50000, '$50', '€50', '£45'],
  [100000, '$100', '€100', '£90'],
];
const SHOP = [
  [
    'Costume boxes',
    'Each box holds about 50 costume pieces of its own. Every piece in a box, and its chance, is shown before you buy.',
    [
      [
        'A costume box',
        'One of its own ~50 costume pieces and rings, at random',
        '2,000 · 11 for 20,000',
      ],
    ],
  ],
  [
    'Stylers',
    'Change how your character looks.',
    [
      ['Hair Styler', 'One of its 5 hair styles, at random', '2,100'],
      ['Hair Color', 'One of its 5 hair colours, at random', '2,100'],
      ['Face Styler', 'One of its 5 faces, at random', '2,100'],
      ['Eye Color', 'One of its 5 eye colours, at random', '1,800'],
      ['Royal Hair Styler', 'The hair style you choose from its own 10', '5,700'],
      ['Royal Hair Color', 'The hair colour you choose from its own 10', '4,500'],
      ['Royal Face', 'The face you choose from its own 10', '5,100'],
      ['Royal Eye Color', 'The eye colour you choose from its own 10', '4,900'],
      ['Skin Color', 'The skin colour you choose', '1,800'],
      ['Gender Change', 'The other body', '6,900'],
      ['Race Change', 'The race you choose, from those the game offers', '9,900'],
    ],
  ],
  [
    'Use',
    'Handy items for your character.',
    [
      ['AP Reset Scroll', 'All your stat points back, to spend again', '3,100'],
      ['SP Reset Scroll', 'All your skill points back', '4,900'],
      ['Megaphone', 'Your line in big letters to everyone on your map', '300 · 11 for 3,000'],
      ['Super Megaphone', 'A banner line to the whole world', '1,300 · 5 for 5,200'],
      ['Item Megaphone', 'A Super Megaphone with an item anyone can look at', '1,300'],
      [
        'Avatar Megaphone',
        'Your character and 3 lines at the top of every screen',
        '1,700 · 5 for 7,500',
      ],
    ],
  ],
  [
    'Etc',
    'More room and second chances.',
    [
      ['Safety Charm', 'Used up when you fall: no EXP is lost', '700 · 5 for 3,200'],
      ['Wheel of Destiny', 'Get up where you fell', '500'],
      ['Bag Expansion', '+4 places in one bag tab', '4,000'],
      ['Storage Expansion', '+4 storage places', '4,000'],
      ['Friend List Expansion', '+5 friends', '2,000'],
      ['Character Slot Coupon', '+1 character slot', '6,900'],
      ['Name Change Coupon', 'A new name, from level 10', '10,000'],
    ],
  ],
];

function viewShop() {
  const fmt = (n) => n.toLocaleString('en-US');
  const packs = h(
    'table',
    { class: 'price-table', 'data-shop-packs': '' },
    h(
      'thead',
      {},
      h('tr', {}, ...['Lumens', 'USD', 'EUR', 'GBP'].map((t) => h('th', { scope: 'col' }, t))),
    ),
    h(
      'tbody',
      {},
      ...LUMEN_PACKS.map(([l, ...p]) =>
        h('tr', {}, h('th', { scope: 'row' }, fmt(l)), ...p.map((x) => h('td', {}, x))),
      ),
    ),
  );
  const tabs = SHOP.map(([title, about, rows]) =>
    h(
      'section',
      { class: 'card', 'data-shop-tab': title },
      h('h2', {}, title),
      h('p', { class: 'muted' }, about),
      h(
        'table',
        { class: 'price-table' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            ...['Item', 'What it does', 'Lumens'].map((t) => h('th', { scope: 'col' }, t)),
          ),
        ),
        h(
          'tbody',
          {},
          ...rows.map(([n, w, p]) =>
            h(
              'tr',
              {},
              h('th', { scope: 'row' }, n),
              h('td', {}, w),
              h('td', { class: 'price' }, p),
            ),
          ),
        ),
      ),
    ),
  );
  return page(
    'mid',
    h(
      'section',
      { class: 'card' },
      h('h1', { tabindex: '-1' }, 'Shop'),
      h(
        'div',
        { class: 'notice', 'data-shop-soon': '' },
        h('p', { class: 'coming-title' }, 'Purchases open soon'),
        h(
          'p',
          {},
          'Nothing can be bought yet. These are the planned prices; they may change before the shop opens.',
        ),
      ),
      h(
        'p',
        {},
        `${gameName()} is free to play. The shop sells Lumens, the game's currency, spent only on the items below: costumes, looks and conveniences. Lumens and items are virtual: they cannot be cashed out, sold for money or exchanged for real money.`,
      ),
      h('h2', {}, 'Lumens'),
      packs,
      h(
        'p',
        { class: 'muted small' },
        'Prices in euros and pounds include VAT. US sales tax is added at checkout where a state charges it. Payments are handled by our payment partner, who sends the receipt.',
      ),
    ),
    ...tabs,
    h(
      'section',
      { class: 'card', 'data-shop-rules': '' },
      h('h2', {}, 'Chances and rules'),
      h(
        'ul',
        {},
        h(
          'li',
          {},
          'Every random item shows each prize and its chance before you buy. Each open stands alone, so the same prize can come again.',
        ),
        h(
          'li',
          {},
          'In a costume box, the 5 best-looking pieces have half the chance of the others (with 50 pieces: 1.05% each, the rest 2.11% each).',
        ),
        h(
          'li',
          {},
          'In a random styler, the best-looking look has a 10% chance and the four others 22.5% each; you never get the look you already have.',
        ),
        h(
          'li',
          {},
          'Lumens arrive as soon as a payment is confirmed. Refunds follow the law of your country and our terms.',
        ),
        h('li', {}, 'Players under 18 need a parent or guardian to buy.'),
      ),
      h(
        'p',
        { class: 'small' },
        'See our ',
        h('a', { href: '/api/accounts/legal/terms', target: '_blank', rel: 'noopener' }, 'terms'),
        ' and ',
        h(
          'a',
          { href: '/api/accounts/legal/privacy', target: '_blank', rel: 'noopener' },
          'privacy policy',
        ),
        '.',
      ),
    ),
  );
}

// ---------------------------------------------------------------- creators

/** The engine behind the game: the Editor, Painter, and applying to make a game with it. */
async function viewCreators() {
  const me = state.me;
  const error = errorLine();
  let form;
  if (me) {
    let mine = null;
    try {
      mine = (await api('/api/site/apply')).application;
    } catch {
      mine = null;
    }
    form = h(
      'form',
      { class: 'form', 'data-apply': '', novalidate: '' },
      field(
        'name',
        'Your name or studio',
        h('input', { name: 'name', maxlength: '60', required: '', value: mine?.name ?? '' }),
      ),
      field(
        'about',
        'What would you make?',
        h(
          'textarea',
          { name: 'about', maxlength: '2000', rows: '5', required: '' },
          mine?.about ?? '',
        ),
        'A few lines about your game idea and what you have made before.',
      ),
      field(
        'links',
        'Links (optional)',
        h('input', { name: 'links', maxlength: '500', value: mine?.links ?? '' }),
        'Your portfolio, art or past games.',
      ),
      error,
      h(
        'p',
        { class: 'ok', role: 'status', 'data-apply-ok': '' },
        mine ? 'We have your application. Sending again replaces it.' : '',
      ),
      h(
        'button',
        { class: 'btn btn-primary btn-block', type: 'submit' },
        mine ? 'Update my application' : 'Apply to be a creator',
      ),
    );
    onSubmit(form, error, async () => {
      const data = new FormData(form);
      await api('/api/site/apply', {
        method: 'POST',
        body: { name: data.get('name'), about: data.get('about'), links: data.get('links') },
      });
      form.querySelector('[data-apply-ok]').textContent = 'Thank you! We have your application.';
    });
  } else {
    setAfter('#/creators');
    form = h(
      'div',
      { class: 'actions' },
      h('a', { class: 'btn btn-primary', href: '#/sign-in' }, 'Sign in to apply'),
      h('a', { class: 'btn', href: '#/sign-up' }, 'Make an account'),
    );
  }
  return page(
    'mid',
    h(
      'section',
      { class: 'card' },
      h('h1', { tabindex: '-1' }, 'Built with KichiCreator'),
      h(
        'p',
        {},
        `${gameName()} is made with KichiCreator, an engine and editor for making online role-playing games that play in the browser on computers and phones.`,
      ),
    ),
    h(
      'section',
      { class: 'card', 'data-creators-editor': '' },
      h('h2', {}, 'The Editor'),
      h(
        'p',
        {},
        'Build a whole world without writing code: paint maps, place monsters and people, write quests and dialogue, make items, skills and classes, and publish changes to the live game in one step.',
      ),
    ),
    h(
      'section',
      { class: 'card', 'data-creators-painter': '' },
      h('h2', {}, 'Painter'),
      h(
        'p',
        {},
        'A pixel art studio made for game art: tiles, sprites and their animations, drawn and tried out right where the game uses them.',
      ),
    ),
    h(
      'section',
      { class: 'card', 'data-creators-apply': '' },
      h('h2', {}, 'Apply to be a creator'),
      h(
        'p',
        {},
        'Want to make your own game with KichiCreator? Tell us about it. We read every application and get in touch when places open.',
      ),
      form,
    ),
  );
}

async function viewNews() {
  const info = await loadInfo();
  const news = info?.news ?? [];
  // The notice board as a page (docs/site-redesign.md, "News"): All, News and Events filters.
  const notes = h(
    'div',
    { class: 'notes notes-page' },
    news.length
      ? news.map(newsNote)
      : h(
          'p',
          { class: 'note note-news', 'data-news-empty': '' },
          h('span', { class: 'pin', 'aria-hidden': 'true' }),
          'No news yet.',
        ),
    boardNote(
      'event',
      'Event · soon',
      'Events are coming',
      'Festivals and boss hunts will be posted here.',
    ),
  );
  const filters = h(
    'div',
    { class: 'filters', role: 'group', 'aria-label': 'Show' },
    ...[
      ['all', 'All'],
      ['news', 'News'],
      ['event', 'Events'],
    ].map(([key, text], i) => {
      const b = h(
        'button',
        {
          type: 'button',
          class: 'btn',
          'aria-pressed': i === 0 ? 'true' : 'false',
          'data-filter': key,
        },
        text,
      );
      b.addEventListener('click', () => {
        for (const o of filters.children) o.setAttribute('aria-pressed', String(o === b));
        for (const n of notes.children) {
          n.hidden = key !== 'all' && !n.classList.contains(`note-${key}`);
        }
      });
      return b;
    }),
  );
  return h(
    'div',
    { class: 'page' },
    h(
      'section',
      { class: 'board', 'aria-labelledby': 'news-page-title' },
      h('div', { class: 'board-head' }, h('h1', { id: 'news-page-title', tabindex: '-1' }, 'News')),
      filters,
      notes,
    ),
  );
}

// ---------------------------------------------------------------- sign in, sign up, forgot

/** The provider buttons (Google and the others); after the sign-in the server comes back here. */
async function providerBlock(form) {
  const slot = h('div', { class: 'providers', 'data-providers': '' });
  const p = await loadProviders();
  const list = Array.isArray(p.providers) ? p.providers : [];
  for (const provider of list) {
    if (!/^[a-z0-9-]+$/.test(provider.id)) continue;
    slot.append(
      h(
        'a',
        {
          class: 'btn btn-block',
          href: `/api/accounts/oauth/${provider.id}/start?next=site`,
          'data-provider': provider.id,
        },
        `Continue with ${provider.label}`,
      ),
    );
  }
  const passwords = p.passwordSignIn !== false;
  if (!passwords) form.hidden = true;
  return {
    providers: list.length ? slot : null,
    or: list.length && passwords ? h('p', { class: 'or' }, 'or with your e-mail') : null,
    passwords,
  };
}

async function signedInDone() {
  await loadMe(true);
  location.hash = takeAfter() ?? '#/account';
}

async function viewSignIn() {
  if (await loadMe()) {
    location.replace('#/account');
    return null;
  }
  const error = errorLine();
  const email = textInput('email', 'email', { inputmode: 'email' });
  const password = textInput('password', 'current-password');
  const code = textInput('text', 'one-time-code', {
    inputmode: 'numeric',
    maxlength: '9',
    required: false,
  });
  const trust = h('input', { type: 'checkbox', id: 'f-trust', name: 'trust' });
  const codeBlock = h(
    'div',
    { class: 'form', hidden: true, 'data-code-step': '' },
    field('code', 'Code from your authenticator app', code, 'Or one of your recovery codes.'),
    h('label', { class: 'check', 'data-trust': '' }, trust, h('span', { 'data-trust-text': '' })),
  );
  const form = h(
    'form',
    { class: 'form', novalidate: true, 'data-sign-in': '' },
    field('email', 'E-mail', email),
    field('password', 'Password', password),
    codeBlock,
    error,
    h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Sign in'),
  );
  const { providers, or } = await providerBlock(form);
  onSubmit(form, error, async () => {
    const asking = !codeBlock.hidden;
    const body = { email: email.value.trim(), password: password.value };
    if (asking) {
      body.totp = code.value.replace(/\s+/g, '');
      body.trustDevice = trust.checked;
    }
    try {
      await post('/api/accounts/login', body);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'totp_required' && !asking) {
        let days = 0;
        try {
          days = Number((await loadSignUp()).trustDays) || 0;
        } catch {
          days = 0;
        }
        const label = codeBlock.querySelector('[data-trust]');
        label.hidden = days <= 0;
        codeBlock.querySelector('[data-trust-text]').textContent =
          `Trust this device for ${days} ${days === 1 ? 'day' : 'days'}`;
        codeBlock.hidden = false;
        code.required = true;
        code.focus();
        return;
      }
      throw err;
    }
    await signedInDone();
  });
  return page(
    'narrow',
    card(
      h('h1', { tabindex: '-1' }, 'Sign in'),
      h('p', { class: 'muted' }, `One account for ${gameName()} and this website.`),
      providers,
      or,
      form,
      h(
        'div',
        { class: 'after' },
        h('a', { href: '#/forgot', 'data-forgot-link': '' }, 'Forgot your password?'),
        h('span', {}, 'New here? ', h('a', { href: '#/sign-up' }, 'Make an account')),
      ),
    ),
  );
}

/** The countries by name in the reader's language, with theirs first chosen when the browser says it. */
function countryOptions(codes) {
  let names = null;
  try {
    names = new Intl.DisplayNames([navigator.language || 'en', 'en'], { type: 'region' });
  } catch {
    names = null;
  }
  const nameOf = (c) => {
    try {
      return names?.of(c) || c;
    } catch {
      return c;
    }
  };
  return codes
    .filter((c) => /^[A-Z]{2}$/.test(c))
    .map((c) => ({ code: c, name: nameOf(c) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function viewSignUp() {
  if (await loadMe()) {
    location.replace('#/account');
    return null;
  }
  let facts;
  try {
    facts = await loadSignUp();
  } catch (err) {
    return page(
      'narrow',
      card(h('h1', {}, 'Make an account'), h('p', { role: 'alert' }, say(err))),
    );
  }
  const error = errorLine();
  const email = textInput('email', 'email', { inputmode: 'email' });
  const password = textInput('password', 'new-password');
  const today = new Date().toISOString().slice(0, 10);
  const birth = textInput('date', 'bday', { min: '1900-01-01', max: today });
  const country = h('select', { required: true, autocomplete: 'country' });
  country.append(h('option', { value: '' }, 'Choose your country'));
  const region = (navigator.language || '').split('-')[1]?.toUpperCase();
  for (const c of countryOptions(facts.countries ?? [])) {
    country.append(h('option', { value: c.code, selected: c.code === region }, c.name));
  }
  const termsUrl = facts.terms?.url || '/api/accounts/legal/terms';
  const privacyUrl = facts.privacy?.url || '/api/accounts/legal/privacy';
  const terms = h('input', { type: 'checkbox', id: 'f-terms', name: 'terms', required: true });
  const privacy = h('input', {
    type: 'checkbox',
    id: 'f-privacy',
    name: 'privacy',
    required: true,
  });
  const form = h(
    'form',
    { class: 'form', novalidate: true, 'data-sign-up': '' },
    field('email', 'E-mail', email),
    field('password', 'Password', password, 'Choose a long one that you use nowhere else.'),
    field('birth', 'Date of birth', birth),
    field('country', 'Country', country),
    h(
      'label',
      { class: 'check', for: 'f-terms' },
      terms,
      h(
        'span',
        {},
        'I accept the ',
        h(
          'a',
          { href: termsUrl, target: '_blank', rel: 'noopener', 'data-terms': '' },
          'terms of service',
        ),
      ),
    ),
    h(
      'label',
      { class: 'check', for: 'f-privacy' },
      privacy,
      h(
        'span',
        {},
        'I accept the ',
        h(
          'a',
          { href: privacyUrl, target: '_blank', rel: 'noopener', 'data-privacy': '' },
          'privacy policy',
        ),
      ),
    ),
    error,
    h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Make my account'),
  );
  const { providers, or, passwords } = await providerBlock(form);
  const holder = card(
    h('h1', { tabindex: '-1' }, 'Make an account'),
    h('p', { class: 'muted' }, `Free, and the same account signs you in to ${gameName()}.`),
    providers,
    or,
    passwords ? form : null,
    h(
      'div',
      { class: 'after' },
      h('span', {}, 'Have an account? ', h('a', { href: '#/sign-in' }, 'Sign in')),
    ),
  );
  onSubmit(form, error, async () => {
    const address = email.value.trim();
    if (!birth.value) throw new ApiError(400, { error: 'invalid_birth_date' }, 0);
    if (!country.value) throw new ApiError(400, { error: 'invalid_country' }, 0);
    await post('/api/accounts/register', {
      email: address,
      password: password.value,
      acceptTerms: terms.checked ? String(facts.terms?.version ?? '') : '',
      acceptPrivacy: privacy.checked ? String(facts.privacy?.version ?? '') : '',
      birthDate: birth.value,
      country: country.value,
    });
    // Play first: the account signs in at once where the game lets an unconfirmed e-mail in.
    try {
      await post('/api/accounts/login', { email: address, password: password.value });
    } catch (err) {
      holder.replaceChildren(
        h('h1', { tabindex: '-1' }, 'Check your e-mail'),
        h(
          'p',
          { 'data-signed-up': 'confirm' },
          `Your account is made. We sent a link to ${address}: open it to confirm your e-mail, then sign in.`,
        ),
        err instanceof ApiError && err.code !== 'unverified'
          ? h('p', { class: 'muted' }, say(err))
          : null,
        h('a', { class: 'btn btn-primary btn-block', href: '#/sign-in' }, 'Sign in'),
      );
      holder.querySelector('h1').focus();
      return;
    }
    setAfter('#/account?welcome=1');
    await signedInDone();
  });
  return page('narrow', holder);
}

function viewForgot() {
  const error = errorLine();
  const email = textInput('email', 'email', { inputmode: 'email' });
  const form = h(
    'form',
    { class: 'form', novalidate: true, 'data-forgot': '' },
    h('p', {}, 'Enter the e-mail of your account and we send you a link to choose a new password.'),
    field('email', 'E-mail', email),
    error,
    h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Send me the link'),
  );
  const holder = card(h('h1', { tabindex: '-1' }, 'Forgot your password?'), form);
  holder.append(h('div', { class: 'after' }, h('a', { href: '#/sign-in' }, 'Back to sign in')));
  onSubmit(form, error, async () => {
    await post('/api/accounts/password/forgot', { email: email.value.trim() });
    holder.replaceChildren(
      h('h1', { tabindex: '-1' }, 'Check your e-mail'),
      h(
        'p',
        { role: 'status', 'data-forgot-sent': '' },
        'If an account uses that e-mail, a link to choose a new password is on its way.',
      ),
      h('a', { class: 'btn btn-block', href: '#/sign-in' }, 'Back to sign in'),
    );
    holder.querySelector('h1').focus();
  });
  return page('narrow', holder);
}

// ---------------------------------------------------------------- the account

function resendButton() {
  const out = h('p', { class: 'small muted', role: 'status', 'data-resend-result': '' });
  const button = h(
    'button',
    { class: 'btn', type: 'button', 'data-resend': '' },
    'Send the link again',
  );
  button.addEventListener('click', async () => {
    button.disabled = true;
    out.textContent = '';
    try {
      const r = await post('/api/accounts/verify/resend');
      out.textContent =
        r && r.alreadyConfirmed
          ? 'Your e-mail is confirmed already.'
          : 'Sent. Open the new link in the e-mail.';
    } catch (err) {
      out.textContent = say(err);
    } finally {
      button.disabled = false;
    }
  });
  return h('div', {}, button, out);
}

async function viewAccount() {
  const me = await loadMe(true);
  if (!me) {
    setAfter('#/account');
    location.replace('#/sign-in');
    return null;
  }
  const blocks = [];
  if (hashParams().get('welcome') === '1') {
    blocks.push(
      h(
        'div',
        { class: 'notice good', role: 'status', 'data-welcome': '' },
        h('p', {}, `Welcome! Your account is ready. Press Play to start ${gameName()}.`),
        me.confirmed
          ? null
          : h('p', {}, `We sent a link to ${me.email}: open it to confirm your e-mail.`),
      ),
    );
  }
  if (me.purgeAfter) {
    const keep = h(
      'button',
      { class: 'btn btn-primary', type: 'button', 'data-keep': '' },
      'Keep my account',
    );
    const out = errorLine();
    keep.addEventListener('click', async () => {
      keep.disabled = true;
      try {
        await post('/api/accounts/delete/cancel');
        await render();
      } catch (err) {
        out.textContent = say(err);
        keep.disabled = false;
      }
    });
    blocks.push(
      h(
        'div',
        { class: 'notice warn', 'data-deleting': '' },
        h('p', {}, `This account is set to be deleted on ${day(me.purgeAfter)}.`),
        h('div', { class: 'actions' }, keep),
        out,
      ),
    );
  }
  if (me.consent && me.consent.needed) {
    const accept = h(
      'button',
      { class: 'btn btn-primary', type: 'button', 'data-consent': '' },
      'I accept',
    );
    const out = errorLine();
    accept.addEventListener('click', async () => {
      accept.disabled = true;
      try {
        await post('/api/accounts/consent', {
          terms: me.consent.terms,
          privacy: me.consent.privacy,
        });
        await render();
      } catch (err) {
        out.textContent = say(err);
        accept.disabled = false;
      }
    });
    blocks.push(
      h(
        'div',
        { class: 'notice warn' },
        h(
          'p',
          {},
          'The ',
          h('a', { href: '/api/accounts/legal/terms', target: '_blank', rel: 'noopener' }, 'terms'),
          ' or the ',
          h(
            'a',
            { href: '/api/accounts/legal/privacy', target: '_blank', rel: 'noopener' },
            'privacy policy',
          ),
          ' changed. Read them and accept them to keep playing.',
        ),
        h('div', { class: 'actions' }, accept),
        out,
      ),
    );
  }
  const confirmed = me.confirmed === true;
  const signOut = h('button', { class: 'btn', type: 'button', 'data-sign-out': '' }, 'Sign out');
  const signOutError = errorLine();
  signOut.addEventListener('click', async () => {
    signOut.disabled = true;
    try {
      await post('/api/accounts/logout');
      state.me = null;
      state.tools = null;
      location.hash = '#/';
    } catch (err) {
      signOutError.textContent = say(err);
      signOut.disabled = false;
    }
  });
  const details = card(
    h('h1', { tabindex: '-1' }, 'Your account'),
    ...blocks,
    h(
      'dl',
      { class: 'facts' },
      h('dt', {}, 'E-mail'),
      h('dd', { 'data-email': '' }, me.email ?? ''),
      h('dt', {}, 'Confirmed'),
      h(
        'dd',
        { 'data-confirmed': confirmed ? 'yes' : 'no' },
        confirmed
          ? h('span', { class: 'badge good' }, 'Confirmed')
          : h('span', { class: 'badge warn' }, 'Not confirmed yet'),
      ),
    ),
    confirmed
      ? null
      : h(
          'div',
          { class: 'notice' },
          h(
            'p',
            {},
            'Open the link we sent to your e-mail to confirm it. No e-mail? Send it again.',
          ),
          resendButton(),
        ),
    h('p', { class: 'center account-play' }, playGlow(false)),
    h('div', { class: 'actions' }, signOut),
    signOutError,
  );
  const cards = [details];
  // Deleting is here, with the account (owner, 16 November: not in the footer). It sends the
  // confirming e-mail; nothing goes until its link is opened.
  if (!me.purgeAfter) {
    cards.push(
      card(
        h('h2', {}, 'Delete your account'),
        h(
          'p',
          { class: 'muted' },
          'Your account and every character on it are deleted for good. We send an e-mail with a link that confirms it; nothing is deleted until you open it.',
        ),
        h(
          'div',
          { class: 'actions' },
          h(
            'a',
            { class: 'btn btn-danger', href: '#/account/delete', 'data-delete-account': '' },
            'Delete account',
          ),
        ),
      ),
    );
  }
  const tools = state.tools ?? {};
  if (tools.editor || tools.painter || tools.server) {
    cards.push(
      h(
        'section',
        { class: 'card', 'aria-labelledby': 'team-title', 'data-team': '' },
        h('h2', { id: 'team-title' }, 'Team'),
        h('p', { class: 'muted' }, `The tools you use to make ${gameName()}.`),
        h(
          'div',
          { class: 'actions' },
          tools.editor
            ? h(
                'a',
                { class: 'btn btn-teal', href: '/editor/', 'data-tool': 'editor' },
                'Open the editor',
              )
            : null,
          tools.painter
            ? h('a', { class: 'btn', href: '/painter/', 'data-tool': 'painter' }, 'Open Painter')
            : null,
          tools.server
            ? h('a', { class: 'btn', href: '#/server', 'data-tool': 'server' }, 'Admin')
            : null,
        ),
      ),
    );
  }
  const held = Array.isArray(me.heldBack) ? me.heldBack : [];
  if (held.length) {
    const waits = new Set(held.flatMap((r) => r.waitingFor ?? []));
    const what = [
      waits.has('email') ? 'a confirmed e-mail' : null,
      waits.has('two-step') ? 'two-step sign-in (set it up in the editor)' : null,
    ].filter(Boolean);
    cards.push(
      card(
        h('h2', {}, 'Your team role'),
        h(
          'p',
          { 'data-held-back': '' },
          `Your role on the team starts to count once your account has ${what.join(' and ') || 'what it waits for'}.`,
        ),
      ),
    );
  }
  return page('mid', ...cards);
}

// ---------------------------------------------------------------- the owner's Server page

/** The Server page's timers: stopped whenever another page opens. */
const serverTimers = new Set();
function stopServerTimers() {
  for (const t of serverTimers) clearInterval(t);
  serverTimers.clear();
}
function every(ms, fn) {
  const t = setInterval(fn, ms);
  serverTimers.add(t);
  return t;
}

/** The Server section's answers are already in words: show them as they are. */
const said = (err) =>
  err instanceof ApiError && err.status !== 0 && err.message && !WORDS[err.code]
    ? err.message
    : say(err);

const STATE_WORDS = {
  running: ['Running', 'good'],
  starting: ['Starting', 'warn'],
  stopping: ['Stopping', 'warn'],
  stopped: ['Stopped', 'warn'],
  crashed: ['Stopped by a problem', 'warn'],
  updating: ['Updating', 'warn'],
};

const since = (sec) => {
  if (!Number.isFinite(sec)) return '';
  const d = Math.floor(sec / 86400);
  const hr = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d} d ${hr} h` : hr > 0 ? `${hr} h ${m} min` : `${m} min`;
};
const when = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/** Sends one of the Server section's commands; `code` is the two-step code when it needs one. */
const command = (cmd, args = {}, code) =>
  api('/api/site/server/command', {
    method: 'POST',
    body: { cmd, args },
    ...(code && { headers: { 'x-two-step-code': code } }),
  });

/** A two-step code field, for what needs a fresh code. */
function codeField(name) {
  const input = h('input', {
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'one-time-code',
    maxlength: '8',
    'data-code': name,
  });
  return {
    input,
    el: field(`${name}-code`, 'Two-step code', input, 'From your authenticator app.'),
  };
}

async function viewServer() {
  const me = await loadMe(true);
  if (!me) {
    setAfter('#/server');
    location.replace('#/sign-in');
    return null;
  }
  if (!state.tools?.server) {
    return page(
      'mid',
      card(
        h('h1', { tabindex: '-1' }, 'Admin'),
        h('p', { 'data-not-owner': '' }, 'Only the owner of the game runs its server.'),
        h('a', { class: 'btn', href: '#/account' }, 'Back to your account'),
      ),
    );
  }

  // --- status and the big buttons
  const facts = h('dl', { class: 'facts', 'data-server-facts': '' });
  const statusNote = h('p', { class: 'muted small', 'data-server-note': '' });
  const statusError = errorLine();
  const launch = h(
    'button',
    { class: 'btn btn-primary', type: 'button', 'data-cmd': 'launch' },
    'Launch',
  );
  const stop = h('button', { class: 'btn btn-danger', type: 'button', 'data-cmd': 'stop' }, 'Stop');
  const restart = h('button', { class: 'btn', type: 'button', 'data-cmd': 'restart' }, 'Restart');
  const busyButtons = [launch, stop, restart];
  let last = null;

  const fact = (dt, dd, attr) => [h('dt', {}, dt), h('dd', { [attr]: '' }, dd)];
  async function refresh() {
    try {
      last = await api('/api/site/server');
    } catch (err) {
      statusError.textContent = said(err);
      // While an update restarts the app, the website itself may not answer: say so.
      if (updating) updateOut.textContent = 'The server is restarting with the new version...';
      return;
    }
    statusError.textContent = '';
    const [word, tone] = STATE_WORDS[last.state] ?? STATE_WORDS.running;
    facts.replaceChildren(
      h('dt', {}, 'State'),
      h('dd', { 'data-state': last.state }, h('span', { class: `badge ${tone}` }, word)),
      ...fact('Players online', String(last.playersOnline ?? 0), 'data-players-online'),
      ...fact('Version', last.release || '', 'data-release'),
      ...fact('Running for', last.state === 'running' ? since(last.uptimeSec) : '-', 'data-uptime'),
      ...fact(
        'Last backup',
        last.lastBackupAt ? when(last.lastBackupAt) : 'None yet',
        'data-last-backup',
      ),
    );
    const c = last.control ?? {};
    showUpdate();
    statusNote.textContent = [last.busy, last.error, c.reason, c.stopReason]
      .filter(Boolean)
      .join(' ');
    const stopped = last.state === 'stopped' || last.state === 'crashed';
    launch.hidden = !c.launch;
    stop.hidden = !c.stop;
    launch.disabled = !c.available || !stopped || Boolean(last.busy);
    stop.disabled = !c.available || stopped || Boolean(last.busy);
    restart.disabled = !c.available || stopped || Boolean(last.busy);
  }

  /** Runs a command from a button, says the outcome, and looks again. */
  /**
   * The update's progress where the button is (owner, 15 November: "it says downloading and
   * does nothing"): what the app is doing now, then how it ended, also after the restart.
   */
  let updating = null;
  function showUpdate() {
    if (!updating || !last) return;
    if (last.busy && /updat|going back/i.test(last.busy)) {
      updateOut.removeAttribute('data-ok');
      updateOut.textContent = `${last.busy}... (the log below shows each step)`;
      return;
    }
    const end = last.lastUpdate;
    if (end && Date.parse(end.at) >= updating) {
      updateOut.textContent = end.message;
      if (end.ok) updateOut.setAttribute('data-ok', '');
      else updateOut.removeAttribute('data-ok');
      updating = null;
      void loadReleases();
      return;
    }
    if (last.error) {
      updateOut.removeAttribute('data-ok');
      updateOut.textContent = last.error;
      updating = null;
    }
  }

  async function run(button, out, cmd, args, code) {
    button.disabled = true;
    out.textContent = '';
    if (cmd === 'install.update' || cmd === 'install.rollback') updating = Date.now() - 5000;
    try {
      await command(cmd, args, code);
      out.textContent =
        updating !== null
          ? 'Started: downloading and checking it...'
          : 'Done. It may take a moment.';
      out.setAttribute('data-ok', '');
    } catch (err) {
      out.removeAttribute('data-ok');
      out.textContent = said(err);
    } finally {
      button.disabled = false;
      await refresh();
    }
  }
  launch.addEventListener('click', () => void run(launch, statusError, 'install.start'));
  restart.addEventListener('click', () => {
    if (!window.confirm('Restart the server? Players are saved and come back in a moment.')) return;
    void run(restart, statusError, 'install.restart');
  });
  stop.addEventListener('click', () => {
    if (!window.confirm('Stop the game? Players are told, saved and signed out.')) return;
    void run(stop, statusError, 'install.stop', { confirm: true });
  });

  const statusCard = fold(
    'status',
    'Status',
    { 'data-server-status': '' },
    facts,
    statusNote,
    h('div', { class: 'actions' }, ...busyButtons),
    statusError,
  );

  // --- announce
  const message = h('input', { type: 'text', maxlength: '500', 'data-announce-text': '' });
  const announce = h('button', { class: 'btn', type: 'button', 'data-cmd': 'announce' }, 'Send');
  const announceOut = errorLine();
  announce.addEventListener('click', () => {
    void run(announce, announceOut, 'game.announce', { message: message.value }).then(() => {
      if (announceOut.hasAttribute('data-ok')) message.value = '';
    });
  });
  const announceCard = fold(
    'announce',
    'Tell the players',
    {},
    field('announce', 'Message', message, 'Everyone in the game sees it at once.'),
    h('div', { class: 'actions' }, announce),
    announceOut,
  );

  // --- updates
  const releases = h('ul', { class: 'rows', 'data-releases': '' });
  const updateOut = errorLine();
  const backCode = codeField('rollback');
  const check = h(
    'button',
    { class: 'btn', type: 'button', 'data-cmd': 'check' },
    'Check for updates',
  );
  const goBack = h(
    'button',
    { class: 'btn', type: 'button', 'data-cmd': 'rollback' },
    'Go back one version',
  );
  async function loadReleases(refresh = false) {
    try {
      const r = await api(`/api/site/server/releases${refresh ? '?refresh=1' : ''}`);
      const items = (r.releases ?? []).slice(0, 10).map((rel) => {
        const button =
          rel.relation === 'newer'
            ? h(
                'button',
                { class: 'btn btn-primary', type: 'button', 'data-update': rel.version },
                'Update',
              )
            : null;
        button?.addEventListener('click', () => {
          if (
            !window.confirm(
              `Update to ${rel.version}? A backup is saved, then the server restarts.`,
            )
          )
            return;
          void run(button, updateOut, 'install.update', { release: rel.version });
        });
        return h(
          'li',
          { class: 'row' },
          h(
            'div',
            { class: 'row-main' },
            h('strong', {}, rel.version),
            rel.relation === 'running' ? h('span', { class: 'badge good' }, 'Running') : null,
            h('span', { class: 'muted small' }, rel.published ? day(rel.published) : ''),
            rel.problem ? h('span', { class: 'small form-error' }, rel.problem) : null,
          ),
          button,
        );
      });
      releases.replaceChildren(
        ...(items.length
          ? items
          : [h('li', { class: 'muted' }, r.checkError || 'No releases found.')]),
      );
    } catch (err) {
      releases.replaceChildren(h('li', { class: 'muted' }, said(err)));
    }
  }
  check.addEventListener('click', () => void loadReleases(true));
  goBack.addEventListener('click', () => {
    if (!window.confirm('Go back to the version before this one? A backup is saved first.')) return;
    void run(goBack, updateOut, 'install.rollback', {}, backCode.input.value.trim());
  });
  const updatesCard = fold(
    'updates',
    'Updates',
    {},
    releases,
    h('div', { class: 'actions' }, check),
    h('h3', {}, 'Go back'),
    h('p', { class: 'muted small' }, 'Needs a fresh code from your authenticator app.'),
    backCode.el,
    h('div', { class: 'actions' }, goBack),
    updateOut,
  );

  // --- backups
  const backups = h('ul', { class: 'rows', 'data-backups': '' });
  const backupOut = errorLine();
  const restoreCode = codeField('restore');
  const backupNow = h(
    'button',
    { class: 'btn', type: 'button', 'data-cmd': 'backup' },
    'Back up now',
  );
  async function loadBackups() {
    try {
      const list = await api('/api/site/server/backups');
      backups.replaceChildren(
        ...(list.length
          ? list.slice(0, 20).map((b) => {
              const restore = h(
                'button',
                { class: 'btn', type: 'button', 'data-restore': b.id },
                'Restore',
              );
              restore.addEventListener('click', () => {
                if (
                  !window.confirm(
                    `Restore the backup of ${when(b.at)}? The game goes back to that moment.`,
                  )
                )
                  return;
                void run(
                  restore,
                  backupOut,
                  'backup.restore',
                  { backup: b.id },
                  restoreCode.input.value.trim(),
                );
              });
              return h(
                'li',
                { class: 'row' },
                h(
                  'div',
                  { class: 'row-main' },
                  h('strong', {}, when(b.at)),
                  h('span', { class: 'muted small' }, `${b.kind} · ${b.sizeMb} MB`),
                ),
                restore,
              );
            })
          : [h('li', { class: 'muted' }, 'No backups yet.')]),
      );
    } catch (err) {
      backups.replaceChildren(h('li', { class: 'muted' }, said(err)));
    }
  }
  backupNow.addEventListener('click', () => {
    void run(backupNow, backupOut, 'backup.now').then(() => loadBackups());
  });
  const backupsCard = fold(
    'backups',
    'Backups',
    {},
    h('div', { class: 'actions' }, backupNow),
    h('p', { class: 'muted small' }, 'Restoring needs a fresh code from your authenticator app.'),
    restoreCode.el,
    backups,
    backupOut,
  );

  // --- players
  const playerList = h('ul', { class: 'rows', 'data-player-list': '' });
  async function loadPlayers() {
    try {
      const list = await api('/api/site/server/players');
      playerList.replaceChildren(
        ...(list.length
          ? list.map((p) =>
              h(
                'li',
                { class: 'row' },
                h(
                  'div',
                  { class: 'row-main' },
                  h('strong', {}, p.name),
                  h('span', { class: 'muted small' }, `Level ${p.level} · ${p.map}`),
                ),
              ),
            )
          : [h('li', { class: 'muted' }, 'Nobody is playing right now.')]),
      );
    } catch (err) {
      playerList.replaceChildren(h('li', { class: 'muted' }, said(err)));
    }
  }
  const playersCard = fold('players', 'Players online', {}, playerList);

  // --- log
  const log = h('pre', { class: 'log', 'data-log': '', tabindex: '0', 'aria-label': 'Server log' });
  let lastLine = 0;
  async function loadLog() {
    try {
      const lines = await api(`/api/site/server/log${lastLine ? `?after=${lastLine}` : ''}`);
      if (!lines.length) return;
      const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
      for (const l of lines) {
        lastLine = Math.max(lastLine, l.id);
        log.append(h('span', { class: `log-${l.level}` }, `${l.text}\n`));
      }
      while (log.childNodes.length > 500) log.firstChild.remove();
      if (atEnd) log.scrollTop = log.scrollHeight;
    } catch (err) {
      if (!lastLine) log.textContent = said(err);
    }
  }
  const logCard = fold('log', 'Log', {}, log);

  await refresh();
  void loadReleases();
  void loadBackups();
  void loadPlayers();
  void loadLog();
  every(5000, () => void refresh());
  every(15000, () => void loadPlayers());
  every(3000, () => void loadLog());
  const serverGroup = h(
    'section',
    { class: 'admin-group', 'aria-labelledby': 'admin-server', 'data-admin-group': 'server' },
    h('h2', { id: 'admin-server', class: 'admin-group-title' }, 'Game'),
    statusCard,
    announceCard,
    updatesCard,
    backupsCard,
    playersCard,
    logCard,
  );
  const siteGroup = await websiteGroup();
  return page(
    'mid',
    h('h1', { id: 'srv-title', tabindex: '-1', class: 'admin-title' }, 'Admin'),
    // The tools, a tap away from the Admin page too (owner, 19 November).
    state.tools?.editor || state.tools?.painter
      ? h(
          'div',
          { class: 'actions admin-tools', 'data-admin-tools': '' },
          state.tools.editor
            ? h(
                'a',
                { class: 'btn btn-teal', href: '/editor/', 'data-tool': 'editor' },
                'Open the editor',
              )
            : null,
          state.tools.painter
            ? h('a', { class: 'btn', href: '/painter/', 'data-tool': 'painter' }, 'Open Painter')
            : null,
        )
      : null,
    adminTabs([serverGroup, siteGroup]),
    serverGroup,
    siteGroup,
    h('p', { class: 'center' }, h('a', { href: '#/account' }, 'Back to your account')),
  );
}

/**
 * The Admin page's two sections as buttons at the top (owner, 16 November: the Website section
 * sat below every Server part, with nothing at the top to reach it). One section shows at a
 * time; the page remembers which on this browser.
 */
function adminSection() {
  try {
    return localStorage.getItem('admin-section') === 'website' ? 'website' : 'server';
  } catch {
    return 'server';
  }
}

function adminTabs(groups) {
  const row = h('div', { class: 'section-row admin-tabs', role: 'tablist', 'data-admin-tabs': '' });
  const show = (which) => {
    for (const g of groups) g.hidden = g.getAttribute('data-admin-group') !== which;
    for (const b of row.children)
      b.setAttribute('aria-selected', String(b.dataset.adminTab === which));
    try {
      localStorage.setItem('admin-section', which);
    } catch {
      // Storage blocked: the choice lasts this visit only.
    }
  };
  for (const [key, label] of [
    ['server', 'Game'],
    ['website', 'Website'],
  ]) {
    const b = h(
      'button',
      { class: 'btn', type: 'button', role: 'tab', 'data-admin-tab': key },
      label,
    );
    b.addEventListener('click', () => show(key));
    row.append(b);
  }
  show(adminSection());
  return row;
}

/**
 * One part of the Admin page that opens and closes (owner, 15 November: the admin menu in
 * two sections, "each part of them opening and closing"). Open until the owner closes it; the
 * page remembers each part's choice on this browser.
 */
function fold(key, title, attrs, ...children) {
  const stored = (() => {
    try {
      return localStorage.getItem(`admin-fold-${key}`);
    } catch {
      return null;
    }
  })();
  const el = h(
    'details',
    { class: 'card fold', 'data-fold': key, ...attrs },
    h('summary', {}, h('h3', {}, title)),
    ...children,
  );
  el.open = stored !== 'closed';
  el.addEventListener('toggle', () => {
    try {
      localStorage.setItem(`admin-fold-${key}`, el.open ? 'open' : 'closed');
    } catch {
      // Storage blocked: the choice lasts this visit only.
    }
  });
  return el;
}

/** The community networks the website settings hold, in the order the editor lists them. */
const SOCIAL_SITES = [
  ['discord', 'Discord'],
  ['youtube', 'YouTube'],
  ['x', 'X'],
  ['tiktok', 'TikTok'],
  ['instagram', 'Instagram'],
  ['reddit', 'Reddit'],
  ['facebook', 'Facebook'],
  ['twitch', 'Twitch'],
];

/** The website's settings as the editor keeps them, with the revision a save must name. */
async function loadSiteSettings() {
  const all = await api('/api/editor/settings');
  return (all.groups ?? []).find((g) => g.id === 'website') ?? null;
}

/** Saves a change to the website's settings; answers the group as saved. */
async function saveSiteSettings(group, change) {
  const values = { ...group.value, ...change };
  const res = await api('/api/editor/settings/website', {
    method: 'PUT',
    body: { values, revision: group.revision },
  });
  // The front page reads the new values at once.
  state.info = null;
  return res.group;
}

/** The plain words of a failed website save. */
function siteSaveWords(err) {
  if (err?.body?.error === 'conflict') {
    return 'These settings were changed somewhere else meanwhile. Load the page again to see them, then make your change.';
  }
  if (err?.body?.error === 'invalid') {
    const first = err.body.issues?.[0];
    return `Not saved: ${first?.message ?? 'a value is not right'}${first?.path ? ` (${String(first.path)})` : ''}.`;
  }
  return say(err);
}

/**
 * The website's own version (owner, 16 November: the website and the game update apart): the
 * version served, its released versions with Update, and Go back. The game is not touched.
 */
function siteVersionFold() {
  const facts = h('dl', { class: 'facts', 'data-site-version-facts': '' });
  const list = h('ul', { class: 'releases', 'data-site-releases': '' });
  const out = h('p', {
    class: 'error',
    role: 'status',
    'aria-live': 'polite',
    'data-site-update-out': '',
  });
  const check = h(
    'button',
    { class: 'btn', type: 'button', 'data-cmd': 'site-check' },
    'Check for website updates',
  );
  const back = h('button', { class: 'btn', type: 'button', 'data-cmd': 'site-back' }, 'Go back');
  const run = async (button, cmd, args) => {
    button.disabled = true;
    out.className = 'error';
    out.textContent = '';
    try {
      await command(cmd, args);
      out.className = 'ok';
      out.textContent = 'Done: the website shows it now. The game was not touched.';
    } catch (err) {
      out.textContent = said(err);
    } finally {
      button.disabled = false;
      await load();
    }
  };
  const load = async (refresh = false) => {
    let st = null;
    try {
      st = await api('/api/site/server');
    } catch {
      st = null;
    }
    const version = st?.site?.version ?? null;
    const previous = st?.site?.previous ?? null;
    facts.replaceChildren(
      h('dt', {}, 'Website version'),
      h('dd', { 'data-site-version': '' }, version ?? 'The one that came with the game'),
      h('dt', {}, 'Before it'),
      h('dd', { 'data-site-previous': '' }, previous ?? 'None'),
    );
    back.disabled = !previous;
    list.replaceChildren();
    try {
      const r = await api(`/api/site/server/site-releases${refresh ? '?refresh=1' : ''}`);
      if (r.checkError) list.append(h('li', { class: 'muted' }, r.checkError));
      else if (!r.releases.length)
        list.append(h('li', { class: 'muted' }, 'No website releases yet.'));
      for (const rel of r.releases) {
        const use = h(
          'button',
          {
            class: 'btn btn-primary',
            type: 'button',
            'data-site-update': rel.version,
            disabled: rel.relation === 'running',
          },
          rel.relation === 'running' ? 'In use' : 'Use this version',
        );
        use.addEventListener('click', () => {
          if (!confirm(`Change the website to ${rel.version}? The game is not touched.`)) return;
          void run(use, 'site.update', { release: rel.version });
        });
        list.append(
          h(
            'li',
            {},
            h('strong', {}, rel.version),
            rel.notes ? h('p', { class: 'muted small' }, rel.notes.split('\n')[0]) : null,
            use,
          ),
        );
      }
    } catch (err) {
      list.append(h('li', { class: 'muted' }, said(err)));
    }
  };
  check.addEventListener('click', () => void load(true));
  back.addEventListener('click', () => {
    if (!confirm('Go back to the website version before? The game is not touched.')) return;
    void run(back, 'site.rollback');
  });
  void load();
  return fold(
    'site-version',
    'Website version',
    {},
    h(
      'p',
      { class: 'muted small' },
      'The website updates on its own: the game keeps running and its players see nothing.',
    ),
    facts,
    list,
    h('div', { class: 'actions' }, check, back),
    out,
  );
}

/**
 * The Admin page's Website section (owner, 15 November: "A website back end for the admin:
 * edit pages, post news easily, change links"): the front page's words, the news and the
 * community links, each edited and saved here. An account without the settings right sees
 * them only.
 */
/** The creator applications sent from the creators page, newest first (owner only). */
function applicationsFold() {
  const list = h(
    'div',
    { class: 'rows', 'data-applications': '' },
    h('p', { class: 'muted' }, 'Loading...'),
  );
  api('/api/site/applications')
    .then(({ applications }) => {
      list.replaceChildren(
        ...(applications.length
          ? applications.map((a) =>
              h(
                'div',
                { class: 'row', 'data-application': '' },
                h(
                  'div',
                  { class: 'row-main' },
                  h('strong', {}, a.name),
                  h('span', { class: 'muted small' }, ` · account ${a.accountId} · ${day(a.at)}`),
                  h('p', { class: 'pre' }, a.about),
                  a.links ? h('p', { class: 'small pre' }, a.links) : null,
                ),
              ),
            )
          : [h('p', { class: 'muted' }, 'No applications yet.')]),
      );
    })
    .catch((err) => list.replaceChildren(h('p', { class: 'form-error' }, say(err))));
  return fold('applications', 'Creator applications', {}, list);
}

async function websiteGroup() {
  let group = null;
  let why = '';
  try {
    group = await loadSiteSettings();
  } catch (err) {
    group = null;
    const code = err?.body?.error;
    why =
      code === 'mfa_required' || code === 'mfa_enroll_required'
        ? 'Changing the website needs two-step sign-in: sign in again with your authenticator code.'
        : err?.status === 403
          ? 'Your account can see these, but not change them.'
          : say(err);
  }
  const section = h(
    'section',
    { class: 'admin-group', 'aria-labelledby': 'admin-website', 'data-admin-group': 'website' },
    h('h2', { id: 'admin-website', class: 'admin-group-title' }, 'Website'),
    siteVersionFold(),
    applicationsFold(),
  );
  if (!group) {
    // What the site shows, to read, and why it cannot be changed here now.
    const info = (await loadInfo()) ?? {};
    const note = () => h('p', { class: 'muted small', 'data-site-readonly': '' }, why);
    const value = (text) =>
      text ? h('p', { class: 'pre' }, text) : h('p', { class: 'muted' }, 'Not set yet.');
    const news = info.news ?? [];
    const social = (info.social ?? []).filter((x) => safeUrl(x.url));
    section.append(
      fold(
        'site-front',
        'Front page',
        {},
        h('h4', {}, 'Line under the name'),
        value(info.tagline),
        h('h4', {}, 'About the game'),
        value(info.description),
        note(),
      ),
      fold(
        'site-news',
        'News',
        {},
        news.length
          ? h('ul', { class: 'news-list' }, news.map(newsItem))
          : h('p', { class: 'muted' }, 'No news yet.'),
        note(),
      ),
      fold(
        'site-links',
        'Community links',
        {},
        social.length
          ? h(
              'ul',
              { class: 'links' },
              social.map((x) => h('li', {}, outLink(x.url, x.label, 'btn'))),
            )
          : h('p', { class: 'muted' }, 'No links yet.'),
        note(),
      ),
      fold(
        'site-pages',
        'Pages',
        {},
        h('p', {}, 'Events, Rankings and Guide show “coming soon” until each is built.'),
      ),
    );
    return section;
  }
  const saver = (button, out, change) => async () => {
    button.disabled = true;
    out.textContent = '';
    out.className = 'error';
    try {
      group = await saveSiteSettings(group, change());
      out.className = 'ok';
      out.textContent = 'Saved. The website shows it now.';
      return true;
    } catch (err) {
      out.textContent = siteSaveWords(err);
      return false;
    } finally {
      button.disabled = false;
    }
  };
  const outLine = () => h('p', { class: 'error', role: 'status', 'aria-live': 'polite' });

  // --- the front page's words
  const tagline = h('input', { type: 'text', maxlength: '140', 'data-site-tagline': '' });
  tagline.value = group.value.tagline ?? '';
  const description = h('textarea', { rows: '5', maxlength: '2000', 'data-site-description': '' });
  description.value = group.value.description ?? '';
  const saveFront = h(
    'button',
    { class: 'btn btn-primary', type: 'button', 'data-save': 'front' },
    'Save',
  );
  const frontOut = outLine();
  saveFront.addEventListener(
    'click',
    saver(saveFront, frontOut, () => ({ tagline: tagline.value, description: description.value })),
  );

  // --- the news
  const newsList = h('ul', { class: 'news-list admin-news', 'data-site-news': '' });
  const drawNews = () => {
    newsList.replaceChildren();
    const news = group.value.news ?? [];
    if (!news.length) newsList.append(h('li', { class: 'muted' }, 'No news yet.'));
    news.forEach((n, i) => {
      const del = h(
        'button',
        { class: 'btn btn-danger', type: 'button', 'data-delete-news': String(i) },
        'Delete',
      );
      del.addEventListener('click', async () => {
        if (!confirm(`Delete the news "${n.title}"?`)) return;
        const next = news.filter((_, j) => j !== i);
        if (await saver(del, newsOut, () => ({ news: next }))()) drawNews();
      });
      const li = newsItem(n);
      li.append(h('div', { class: 'actions' }, del));
      newsList.append(li);
    });
  };
  const title = h('input', { type: 'text', maxlength: '120', 'data-news-title': '' });
  const date = h('input', { type: 'date', 'data-news-date': '' });
  date.value = new Date().toISOString().slice(0, 10);
  const text = h('textarea', { rows: '4', maxlength: '2000', 'data-news-text': '' });
  const link = h('input', { type: 'url', placeholder: 'https://', 'data-news-link': '' });
  const postNews = h(
    'button',
    { class: 'btn btn-primary', type: 'button', 'data-save': 'news' },
    'Post the news',
  );
  const newsOut = outLine();
  postNews.addEventListener('click', async () => {
    if (!title.value.trim()) {
      newsOut.className = 'error';
      newsOut.textContent = 'Give the news a headline.';
      return;
    }
    const item = { title: title.value, date: date.value, text: text.value, link: link.value };
    // Newest first, as the front page shows them.
    const next = [item, ...(group.value.news ?? [])].sort((x, y) =>
      x.date < y.date ? 1 : x.date > y.date ? -1 : 0,
    );
    if (await saver(postNews, newsOut, () => ({ news: next }))()) {
      title.value = '';
      text.value = '';
      link.value = '';
      drawNews();
    }
  });
  drawNews();

  // --- the community links
  const linkInputs = SOCIAL_SITES.map(([id, label]) => {
    const input = h('input', { type: 'url', placeholder: 'https://', 'data-social-input': id });
    input.value = group.value.social?.[id] ?? '';
    return { id, label, input };
  });
  const newsletter = h('input', {
    type: 'url',
    placeholder: 'https://',
    'data-newsletter-input': '',
  });
  newsletter.value = group.value.newsletter ?? '';
  const saveLinks = h(
    'button',
    { class: 'btn btn-primary', type: 'button', 'data-save': 'links' },
    'Save',
  );
  const linksOut = outLine();
  saveLinks.addEventListener(
    'click',
    saver(saveLinks, linksOut, () => ({
      social: Object.fromEntries(linkInputs.map((l) => [l.id, l.input.value.trim()])),
      newsletter: newsletter.value.trim(),
    })),
  );

  section.append(
    fold(
      'site-front',
      'Front page',
      {},
      field('site-tagline', 'Line under the name', tagline, 'One short line. Empty: none.'),
      field(
        'site-description',
        'About the game',
        description,
        'A few sentences; line breaks are kept.',
      ),
      h('div', { class: 'actions' }, saveFront),
      frontOut,
    ),
    fold(
      'site-news',
      'News',
      {},
      newsList,
      newsOut,
      h('h4', {}, 'Post news'),
      field('news-title', 'Headline', title),
      field('news-date', 'Date', date),
      field('news-text', 'Text', text),
      field('news-link', 'Read more link', link, 'Optional: an https:// address.'),
      h('div', { class: 'actions' }, postNews),
    ),
    fold(
      'site-links',
      'Community links',
      {},
      ...linkInputs.map((l) => field(`social-${l.id}`, l.label, l.input)),
      field('newsletter', 'Newsletter sign-up', newsletter),
      h(
        'p',
        { class: 'muted small' },
        'Each starts with https://. An empty one is hidden on the website.',
      ),
      h('div', { class: 'actions' }, saveLinks),
      linksOut,
    ),
    fold(
      'site-pages',
      'Pages',
      {},
      h('p', {}, 'Events, Rankings and Guide show “coming soon” until each is built.'),
    ),
  );
  return section;
}

// ---------------------------------------------------------------- the pages the mails open

const linkPages = {
  verify: 'Confirm your e-mail',
  reset: 'Choose a new password',
  delete: 'Delete your account',
  'second-password': 'Choose a new second password',
};

/** The way on from a link that cannot be used. */
function newLink(kind) {
  if (kind === 'verify') {
    return state.me
      ? resendButton()
      : h(
          'a',
          {
            class: 'btn btn-primary btn-block',
            href: '#/sign-in',
            onclick: () => setAfter('#/account'),
          },
          'Sign in to get a new link',
        );
  }
  if (kind === 'reset') {
    return h('a', { class: 'btn btn-primary btn-block', href: '#/forgot' }, 'Send me a new link');
  }
  if (kind === 'delete') {
    return h('a', { class: 'btn btn-block', href: '#/account/delete' }, 'Ask for a new link');
  }
  return h('a', { class: 'btn btn-block', href: '#/account' }, 'Go to your account');
}

function finished(holder, kind, extra = {}) {
  const goOn = state.me
    ? h('a', { class: 'btn btn-primary btn-block', href: '#/account' }, 'Go to your account')
    : h('a', { class: 'btn btn-primary btn-block', href: '#/sign-in' }, 'Sign in');
  const done = {
    verify: [
      'Your e-mail is confirmed',
      'Thank you. Everything in the game is open to you now.',
      goOn,
    ],
    reset: [
      'Password changed',
      'Your other sessions were signed out. Sign in with the new password.',
      h('a', { class: 'btn btn-primary btn-block', href: '#/sign-in' }, 'Sign in'),
    ],
    'second-password': ['Second password set', 'Use it the next time the game asks for it.', goOn],
    delete: [
      'Your account is being deleted',
      extra.until
        ? `It goes for good on ${day(extra.until)}. Changed your mind? Sign in before then and choose Keep my account.`
        : 'Changed your mind? Sign in before the waiting time ends and choose Keep my account.',
      h('a', { class: 'btn btn-block', href: '#/' }, 'Back to the front page'),
    ],
  }[kind];
  holder.replaceChildren(
    h('h1', { tabindex: '-1' }, done[0]),
    h(
      'p',
      {
        role: 'status',
        'data-account-result':
          kind === 'delete' ? 'deleted' : kind === 'verify' ? 'verified' : 'done',
      },
      done[1],
    ),
    done[2],
  );
}

function failed(holder, kind, err) {
  if (err instanceof ApiError && err.code === 'invalid_token') {
    holder.replaceChildren(
      h('h1', { tabindex: '-1' }, 'This link cannot be used'),
      h('p', { role: 'alert', 'data-account-result': 'link' }, WORDS.invalid_token),
      newLink(kind),
    );
    return;
  }
  holder.replaceChildren(
    h('h1', { tabindex: '-1' }, 'That did not work'),
    h('p', { class: 'form-error', role: 'alert', 'data-account-result': 'error' }, say(err)),
    newLink(kind),
  );
}

/** The deletion page without a link: asks for one by e-mail (the privacy policy sends people here). */
function askForDeletion(holder) {
  const error = errorLine();
  const email = textInput('email', 'email', { inputmode: 'email' });
  const form = h(
    'form',
    { class: 'form', novalidate: true, 'data-delete-request': '' },
    h(
      'p',
      {},
      'Enter the e-mail of the account to delete and we send a link that confirms it. Nothing is deleted until you open that link.',
    ),
    field('email', 'E-mail', email),
    error,
    h('button', { class: 'btn btn-danger btn-block', type: 'submit' }, 'Send me the link'),
  );
  holder.replaceChildren(h('h1', { tabindex: '-1' }, 'Delete your account'), form);
  onSubmit(form, error, async () => {
    await post('/api/accounts/delete/request', { email: email.value.trim() });
    holder.replaceChildren(
      h('h1', { tabindex: '-1' }, 'Check your e-mail'),
      h(
        'p',
        { role: 'status', 'data-delete-sent': '' },
        'If an account uses that e-mail, a link to confirm the deletion is on its way.',
      ),
      h('a', { class: 'btn btn-block', href: '#/' }, 'Back to the front page'),
    );
    holder.querySelector('h1').focus();
  });
}

async function viewLink(kind) {
  await loadMe();
  const holder = h('div', { class: 'card', 'data-account-page': kind });
  const token = hashParams().get('token') || '';
  if (!linkPages[kind]) return null;
  if (kind === 'delete' && !token) {
    askForDeletion(holder);
    return page('narrow', holder);
  }
  if (!token) {
    if (hashParams().get('done') === '1' && kind !== 'delete') finished(holder, kind);
    else {
      holder.replaceChildren(
        h('h1', { tabindex: '-1' }, 'This link cannot be used'),
        h(
          'p',
          { 'data-account-result': 'link' },
          'The link is not complete. Open it again from the e-mail, or ask for a new one.',
        ),
        newLink(kind),
      );
    }
    return page('narrow', holder);
  }
  if (kind === 'verify') {
    holder.replaceChildren(
      h('h1', { tabindex: '-1' }, 'Confirming your e-mail'),
      h('p', { class: 'muted', role: 'status' }, 'One moment…'),
    );
    post('/api/accounts/verify', { token })
      .then(async () => {
        forgetToken(kind);
        if (state.me) await loadMe(true);
        finished(holder, kind);
      })
      .catch(async (err) => {
        // A used link opened where the e-mail is confirmed already: nothing to ask for.
        if (
          err instanceof ApiError &&
          err.code === 'invalid_token' &&
          (await loadMe(true))?.confirmed
        ) {
          holder.replaceChildren(
            h('h1', { tabindex: '-1' }, 'Your e-mail is confirmed already'),
            h('p', { 'data-account-result': 'already' }, 'Nothing more to do here.'),
            h('a', { class: 'btn btn-primary btn-block', href: '#/account' }, 'Go to your account'),
          );
          return;
        }
        failed(holder, kind, err);
      });
    return page('narrow', holder);
  }
  if (kind === 'delete') {
    const button = h(
      'button',
      { class: 'btn btn-danger btn-block', type: 'button', 'data-delete-account': '' },
      'Delete my account',
    );
    holder.replaceChildren(
      h('h1', { tabindex: '-1' }, 'Delete your account'),
      h(
        'p',
        {},
        'This deletes your account and your characters after a waiting time. If you did not ask for this, close this page: nothing changes.',
      ),
      button,
    );
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const r = await post('/api/accounts/delete/confirm', { token });
        forgetToken(kind);
        state.me = undefined;
        finished(holder, kind, { until: r?.purgeAfter });
      } catch (err) {
        failed(holder, kind, err);
      }
    });
    return page('narrow', holder);
  }
  // reset (the password) and second-password: a form for the new one, typed twice.
  const second = kind === 'second-password';
  const error = errorLine();
  const first = second ? maskedInput() : textInput('password', 'new-password');
  const again = second ? maskedInput() : textInput('password', 'new-password');
  const form = h(
    'form',
    { class: 'form', novalidate: true, 'data-new-password': kind },
    field('password', second ? 'New second password' : 'New password', first),
    field('again', 'Type it again', again),
    error,
    h(
      'button',
      { class: 'btn btn-primary btn-block', type: 'submit' },
      second ? 'Set the second password' : 'Set the new password',
    ),
  );
  holder.replaceChildren(h('h1', { tabindex: '-1' }, linkPages[kind]), form);
  onSubmit(form, error, async () => {
    if (first.value !== again.value) {
      error.textContent = 'The two do not match.';
      return;
    }
    try {
      if (second) {
        await post('/api/accounts/second-password/reset', { token, secondPassword: first.value });
      } else {
        await post('/api/accounts/password/reset', { token, password: first.value });
        state.me = undefined;
        await loadMe(true);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_token') {
        failed(holder, kind, err);
        return;
      }
      throw err;
    }
    forgetToken(kind);
    finished(holder, kind);
  });
  return page('narrow', holder);
}

function viewNotFound() {
  return page(
    'narrow',
    card(
      h('h1', { tabindex: '-1' }, 'Nothing here'),
      h('p', {}, 'This page does not exist.'),
      h('a', { class: 'btn btn-primary btn-block', href: '#/' }, 'Go to the front page'),
    ),
  );
}

// ---------------------------------------------------------------- the router

/** The route of the address: `#/account/reset?token=x` is `/account/reset`. */
function route() {
  const raw = location.hash.replace(/^#/, '').split('?')[0] || '/';
  return raw.length > 1 ? raw.replace(/\/+$/, '') : '/';
}

const TITLES = {
  '/': null,
  '/news': 'News',
  '/events': 'Events',
  '/shop': 'Shop',
  '/discord': 'Discord',
  '/forums': 'Discord',
  '/rankings': 'Rankings',
  '/creators': 'Make your own game',
  '/sign-in': 'Sign in',
  '/sign-up': 'Make an account',
  '/forgot': 'Forgot your password',
  '/account': 'Your account',
  '/server': 'Admin',
  '/admin': 'Admin',
};

async function view(path) {
  if (path === '/') return viewHome();
  if (path === '/news') return viewNews();
  if (path === '/shop') return viewShop();
  if (path === '/rankings') return viewRankings();
  if (path === '/creators') return viewCreators();
  if (path === '/events') return viewEvents();
  if (path === '/discord' || path === '/forums') return viewDiscord();
  if (COMING[path]) return viewComing(path);
  if (path === '/sign-in') return viewSignIn();
  if (path === '/sign-up') return viewSignUp();
  if (path === '/forgot') return viewForgot();
  if (path === '/account') return viewAccount();
  if (path === '/server' || path === '/admin') return viewServer();
  const link = /^\/account\/([a-z-]+)$/.exec(path);
  if (link && linkPages[link[1]]) return viewLink(link[1]);
  return viewNotFound();
}

async function render() {
  const path = route();
  // Earlier addresses: the account page of the old website (`#/app/...`, `#/me`), where a
  // provider's sign-in begun here comes back to.
  if (path === '/app' || path.startsWith('/app/') || path === '/me' || path.startsWith('/me/')) {
    location.replace('#/account');
    return;
  }
  stopServerTimers();
  const turn = ++state.rendered;
  main.setAttribute('aria-busy', 'true');
  if (!state.info) await loadInfo();
  if (state.down) {
    // The server is restarting (an update): say so, and try again until it answers.
    if (turn !== state.rendered) return;
    main.replaceChildren(
      page(
        'narrow',
        card(
          h('h1', { tabindex: '-1' }, 'The server is restarting'),
          h('p', {}, 'This usually takes a minute. This page tries again by itself.'),
        ),
      ),
    );
    main.setAttribute('aria-busy', 'false');
    clearTimeout(state.retry);
    state.retry = setTimeout(() => {
      state.info = null;
      void render();
    }, RETRY_MS);
    return;
  }
  if (state.me === undefined) await loadMe();
  let content;
  try {
    content = await view(path);
  } catch (err) {
    content = page(
      'narrow',
      card(h('h1', { tabindex: '-1' }, 'Something went wrong'), h('p', {}, say(err))),
    );
  }
  // A newer route started meanwhile, or the view moved the address on.
  if (turn !== state.rendered || content === null) return;
  renderFrame(path);
  const title = TITLES[path] ?? (linkPages[path.split('/')[2]] || null);
  document.title = title ? `${title} · ${gameName()}` : gameName();
  main.replaceChildren(content);
  main.setAttribute('aria-busy', 'false');
  closeMenu();
  if (turn > 1) {
    window.scrollTo(0, 0);
    const heading = main.querySelector('h1');
    if (heading) heading.focus({ preventScroll: true });
  }
}

window.addEventListener('hashchange', () => void render());

// An earlier version of the game registered its worker for `/`, which would go on controlling these
// pages: it is retired here (the game's own worker is at /play/, the editor's at /editor/).
try {
  navigator.serviceWorker
    ?.getRegistrations()
    .then((all) => {
      for (const r of all) if (new URL(r.scope).pathname === '/') void r.unregister();
    })
    .catch(() => undefined);
} catch {
  // No service workers here.
}

void render();

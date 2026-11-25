import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Boxes,
  Crown,
  Gift,
  SlidersHorizontal,
  ChartColumn,
  CalendarClock,
  Coins,
  Database as DatabaseIcon,
  GraduationCap,
  Images,
  Languages,
  Map as MapIcon,
  Music,
  Palette,
  PersonStanding,
  Play,
  Rocket,
  ScrollText,
  Settings as SettingsIcon,
  Sheet,
  Gamepad2,
  Shirt,
  Hammer,
  ShieldCheck,
  Skull,
  Sparkles,
  Store,
  Sword,
  Swords,
  Table,
  TriangleAlert,
  Users,
  Zap,
  Ellipsis,
  type LucideIcon,
} from 'lucide-react';
import { ApiError, call, errorText } from './api.js';
import { AssetsTab } from './assets/AssetsTab.js';
import { TopPublish } from './TopPublish.js';
import { splitGroups, useBand } from './toolbar.js';
import { InstallApp, UpdateBar } from './pwa/index.js';
import { ObjectCreator } from './objects/ObjectCreator.js';
import { AudioTab } from './audio/AudioTab.js';
import { ClassesTab } from './classes/ClassesTab.js';
import { ContentBrowser, type Kind, type OpenRow } from './ContentBrowser.js';
import { WarningsTab } from './warnings/WarningsTab.js';
import { MonstersTab } from './monsters/MonstersTab.js';
import { CraftingTab } from './crafting/CraftingTab.js';
import { NpcsTab, ShopsTab } from './people/NpcsShopsTab.js';
import { QuestsTab } from './quests/QuestsTab.js';
import { ItemsTab } from './items/ItemsTab.js';
import { LooksTab } from './looks/LooksTab.js';
import { ThemesTab } from './themes/ThemesTab.js';
import { SkillsTab } from './skills/SkillsTab.js';
import { EnhancementTab } from './enhancement/EnhancementTab.js';
import { TokensTab } from './tokens/TokensTab.js';
import { PvpTab } from './pvp/PvpTab.js';
import { HotTimeTab } from './hot-time/HotTimeTab.js';
import { EventsTab } from './events/EventsTab.js';
import { Studio } from './map/Studio.js';
import { PublishPanel } from './PublishPanel.js';
import { CodePrompt, TrustBox } from './settings/CodePrompt.js';
import { TrustedDevices } from './settings/TrustedDevices.js';
import { HeldBack, heldBackText, type HeldBackRole } from './settings/HeldBack.js';
import { SettingsTab } from './settings/SettingsTab.js';
import { SheetTab } from './sheet/SheetTab.js';
import { TwoStep } from './settings/TwoStep.js';
import { SpritesTab } from './sprites/SpritesTab.js';
import { StatsTab } from './stats/StatsTab.js';
import { TextTab } from './text/TextTab.js';
import { TransferTab } from './transfer/TransferTab.js';
import { Split } from './ui/Split.js';
import { PAINTER_URL, showPainterButton } from './painter.js';
import { NAV_SIZE } from './ui/sizes.js';
import { setSizeUser } from './ui/splitSizes.js';

interface Me {
  email: string;
  roles: string[];
  /** Staff roles that wait for the email or the authenticator code (B3.1f). */
  heldBack?: HeldBackRole[];
  /** Mail is sent for real on this server. */
  mailSetUp?: boolean;
  /** Days a device can be trusted for; 0: the feature is off (B3.1e). */
  trustDays?: number;
  /** Two-step sign-in is set up for the account. */
  totp?: boolean;
  /** This session used it. */
  mfa?: boolean;
}

/** What the signed-in person may open (GET /api/editor/access). */
interface Access {
  settings: boolean;
  edit?: boolean;
  publish?: boolean;
  /** Play from here (B4.8b), and where the game client is. */
  play?: boolean;
  playUrl?: string;
  /** Moving the whole game between servers (B4.8b). */
  transfer?: boolean;
  /** Painter, the art tool at /painter/, is open to this account (W0x). */
  painter?: boolean;
  /** A test or a live server (B4.8b). */
  role?: 'test' | 'live';
}

function Login({ onIn }: { onIn(): void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [askTotp, setAskTotp] = useState(false);
  // "Trust this device" is offered with the code when the server has it on (B3.1e).
  const [trustDays, setTrustDays] = useState(0);
  const [trust, setTrust] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passwordOn, setPasswordOn] = useState(true);
  useEffect(() => {
    call<{ providers: { id: string }[]; passwordSignIn?: boolean }>(
      'GET',
      '/accounts/oauth/providers',
    )
      .then((r) => {
        setPasswordOn(r.passwordSignIn !== false);
      })
      .catch(() => undefined);
  }, []);
  return (
    <form
      className="login"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        call('POST', '/accounts/login', {
          email,
          password,
          ...(askTotp ? { totp, trustDevice: trust } : {}),
        })
          .then(onIn)
          .catch((err: unknown) => {
            if (err instanceof ApiError && err.code === 'totp_required') {
              setAskTotp(true);
              const params = err.body.params as { trustDays?: number } | undefined;
              setTrustDays(params?.trustDays ?? 0);
            }
            setError(errorText(err));
          })
          .finally(() => setBusy(false));
      }}
    >
      <h1>KichiCreator</h1>
      {passwordOn && (
        <>
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {askTotp && (
            <label>
              Authenticator code
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                value={totp}
                onChange={(e) => setTotp(e.target.value)}
              />
            </label>
          )}
          {askTotp && trustDays > 0 && (
            <TrustBox checked={trust} onChange={setTrust} days={trustDays} />
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="primary" disabled={busy}>
            Log in
          </button>
        </>
      )}
      <p className="muted">Editing needs the designer or publisher role on your account.</p>
    </form>
  );
}

type Tab =
  | 'maps'
  | 'events'
  | 'assets'
  | 'objects'
  | 'sprites'
  | 'warnings'
  | 'publish'
  | 'settings'
  | 'transfer'
  | 'two-step'
  | 'account'
  | DbTab;

/** The Database window's tabs (RPG Maker and Punkland keep the game's data in one window). */
type DbTab =
  | 'items'
  | 'enhancement'
  | 'monsters'
  | 'skills'
  | 'npcs'
  | 'looks'
  | 'shops'
  | 'tokens'
  | 'pvp'
  | 'hot-time'
  | 'crafting'
  | 'quests'
  | 'classes'
  | 'stats'
  | 'audio'
  | 'themes'
  | 'text'
  | 'rewards'
  | 'bosses'
  | 'rules'
  | 'sheets'
  | 'content';

interface Section {
  id: Tab;
  label: string;
  /** One line on what the section is for. */
  about: string;
  icon: LucideIcon;
}

/**
 * The editor's layout (owner, 7 November: "Look at how RPG Maker has its UI, or Punkland; the
 * goal is something similar in ease of use and beginner friendly"): a menu bar, a toolbar of
 * named icons, the map editor as the main window with the maps listed beside it, and the
 * game's data in one Database window with a tab per kind.
 */
const DATABASE: Section[] = [
  {
    id: 'items',
    label: 'Items',
    icon: Sword,
    about: 'Equipment, use and etc items: icons, stats, text; New item opens the item creator.',
  },
  {
    id: 'enhancement',
    label: 'Enhancement',
    icon: Sparkles,
    about: 'Scroll families, scroll slots and support items, with the odds at each level.',
  },
  {
    id: 'monsters',
    label: 'Monsters',
    icon: Skull,
    about: 'Every monster with its art, stats, drops and spawns; New monster opens the creator.',
  },
  {
    id: 'skills',
    label: 'Skills',
    icon: Sparkles,
    about: 'Every skill: attacks, heals, revives and passives, with their numbers previewed.',
  },
  {
    id: 'npcs',
    label: 'NPCs',
    icon: Users,
    about: 'The people of the world: their look, greeting, roles and where they stand.',
  },
  {
    id: 'looks',
    label: 'Looks',
    icon: Shirt,
    about:
      'Build characters from every part of the art and keep them by name; NPCs, monsters and items pick them.',
  },
  { id: 'shops', label: 'Shops', icon: Store, about: 'What each shop sells and for how much.' },
  {
    id: 'tokens',
    label: 'Tokens',
    icon: Coins,
    about: 'Currencies other than gold: each with its icon, its cap and where it comes from.',
  },
  {
    id: 'pvp',
    label: 'PvP',
    icon: Swords,
    about:
      'Honor ranks and their badges; the PvP numbers are in Settings, each map’s rule in Map properties.',
  },
  {
    id: 'hot-time',
    label: 'Hot time',
    icon: CalendarClock,
    about:
      'The weekly calendar of boosts (EXP, drops, crafting EXP, gold) that start by themselves.',
  },
  {
    id: 'crafting',
    label: 'Crafting',
    icon: Hammer,
    about:
      'Recipes, professions, gathering nodes on the maps and what breaking down gear gives back.',
  },
  {
    id: 'quests',
    label: 'Quests',
    icon: ScrollText,
    about:
      'Build quests step by step: who gives them, what to do, who takes them back, the rewards.',
  },
  {
    id: 'classes',
    label: 'Classes',
    icon: GraduationCap,
    about: 'Jobs and their advancements, with the stats at each level.',
  },
  {
    id: 'stats',
    label: 'Stats',
    icon: ChartColumn,
    about: 'The stats and their formulas, previewed level by level.',
  },
  {
    id: 'audio',
    label: 'Audio',
    icon: Music,
    about: 'Music and sound effects, and where they play.',
  },
  {
    id: 'themes',
    label: 'UI theme',
    icon: Palette,
    about:
      "The game's look: fonts and colours for windows, menus, buttons and bars, in light and dark.",
  },
  {
    id: 'text',
    label: 'Text',
    icon: Languages,
    about: 'Every line the game shows, in each language.',
  },
  {
    id: 'rewards',
    label: 'Rewards',
    icon: Gift,
    about: 'Titles, the season pass, the cash shop and its boxes, and mail sent by the game.',
  },
  {
    id: 'bosses',
    label: 'Bosses',
    icon: Crown,
    about: 'Bosses and their phases, field bosses, dungeons, summons and map spawn rules.',
  },
  {
    id: 'rules',
    label: 'Game rules',
    icon: SlidersHorizontal,
    about:
      'Item grades, ammo, elements, weapon types, HP and MP, the bag tabs, character creation, factions and hints.',
  },
  {
    id: 'sheets',
    label: 'Sheets',
    icon: Sheet,
    about: 'Many records at once in a grid; import and export them as CSV.',
  },
  {
    id: 'content',
    label: 'Content',
    icon: Table,
    about: 'Every kind of game data, one record at a time (all fields).',
  },
];
const DB_IDS = new Set<Tab>(DATABASE.map((d) => d.id));

/**
 * The kinds that had no place but the Content list (the audit of 19 November), each in the
 * Database tab a person looks in.
 */
const KINDS: Record<'rewards' | 'bosses' | 'rules', Kind[]> = {
  rewards: [
    { id: 'titles.title', label: 'Titles' },
    { id: 'season-pass.season', label: 'Season pass: seasons' },
    { id: 'season-pass.reward', label: 'Season pass: rewards' },
    { id: 'season-pass.quest', label: 'Season pass: quests' },
    { id: 'cash-shop.entry', label: 'Cash shop' },
    { id: 'cash-shop.box', label: 'Cash shop boxes' },
    { id: 'cash-shop.styler', label: 'Cash shop stylers' },
    { id: 'mail.template', label: 'Game mail' },
  ],
  bosses: [
    { id: 'mobs.boss', label: 'Bosses and their phases' },
    { id: 'mobs.field-boss', label: 'Field bosses' },
    { id: 'dungeons.dungeon', label: 'Dungeons' },
    { id: 'summons.summon', label: 'Summons' },
    { id: 'mobs.map-rule', label: 'Map spawn rules' },
  ],
  rules: [
    { id: 'items.grade', label: 'Item grades' },
    { id: 'items.ammo-type', label: 'Ammo types' },
    { id: 'items.use', label: 'Use effects' },
    { id: 'combat.element', label: 'Elements' },
    { id: 'combat.weapon-type', label: 'Weapon types' },
    { id: 'characters.resource-def', label: 'HP, MP and other bars' },
    { id: 'inventory.tab', label: 'Bag tabs' },
    { id: 'characters.creation-option', label: 'Character creation' },
    { id: 'characters.name-rule', label: 'Name rules' },
    { id: 'factions.faction', label: 'Factions' },
    { id: 'hints.hint', label: 'Hints' },
  ],
};

/** A section's button in the toolbar: its icon over its name. */
function SectionButton(props: { section: Section; current: boolean; onPick(id: Tab): void }) {
  const { section } = props;
  return (
    <button
      type="button"
      aria-current={props.current}
      title={section.about}
      onClick={() => props.onPick(section.id)}
    >
      <section.icon aria-hidden="true" size={18} strokeWidth={1.8} />
      <span>{section.label}</span>
    </button>
  );
}

/** One control of the toolbar: a section's button, the Database, or Open the game. */
type Control = { id: string; section?: Section };

/** The Database button's tooltip. */
const DATABASE_ABOUT =
  "The game's data: items, monsters, NPCs, shops, quests, classes, stats, audio and text.";

/** A toolbar group's name in More sections, by what it holds. */
function groupName(g: Control[]): string {
  const ids = new Set(g.map((c) => c.id));
  if (['maps', 'events', 'database'].some((id) => ids.has(id))) return 'World';
  if (['assets', 'objects', 'sprites'].some((id) => ids.has(id))) return 'Art';
  if (['warnings', 'publish'].some((id) => ids.has(id))) return 'Release';
  if (ids.has('play')) return 'Play';
  return 'Server and account';
}

/** The toolbar: the map editor first, then the world's tools, the Database, and release. */
function toolbar(access: Access, me: Me): Section[][] {
  const groups: Section[][] = [
    [
      {
        id: 'maps',
        label: 'Maps',
        icon: MapIcon,
        about: 'Paint the maps: tiles, objects, walls and roofs, regions, portals and NPCs.',
      },
      {
        id: 'events',
        label: 'Events',
        icon: Zap,
        about: "Common events, switches and variables: what NPCs say and do, and the game's flags.",
      },
    ],
    [
      {
        id: 'assets',
        label: 'Assets',
        icon: Images,
        about: 'The resource manager: upload images and make tilesets and object sets.',
      },
      {
        id: 'objects',
        label: 'Object creator',
        icon: Boxes,
        about: 'Build an object from 32-pixel blocks of your tilesheets and sprites.',
      },
      {
        id: 'sprites',
        label: 'Sprites',
        icon: PersonStanding,
        about: 'How characters are drawn: the sprite definition and a live preview.',
      },
    ],
    [
      {
        id: 'warnings',
        label: 'Warnings',
        icon: TriangleAlert,
        about: 'What would break the game or looks unfinished, each with a button to open it.',
      },
      {
        id: 'publish',
        label: 'Publish',
        icon: Rocket,
        about: 'Check your changes, see what changed, publish them to the game, or roll back.',
      },
    ],
  ];
  const admin: Section[] = [];
  if (access.transfer) {
    admin.push({
      id: 'transfer',
      label: 'Transfer',
      icon: ArrowLeftRight,
      about: 'Move the whole game between a test server and the live one.',
    });
  }
  if (access.settings) {
    admin.push({
      id: 'settings',
      label: 'Settings',
      icon: SettingsIcon,
      about: 'How each part of the game behaves: its rules, limits and switches.',
    });
  }
  // Staff roles may count only after it (production), so anyone can set it up here.
  if (me.totp !== true) {
    admin.push({
      id: 'two-step',
      label: 'Two-step sign-in',
      icon: ShieldCheck,
      about: 'Protect your account with a code from an authenticator app.',
    });
  }
  if (admin.length > 0) groups.push(admin);
  return groups;
}

/**
 * Closes an open menu on Escape, and on a click anywhere outside its own `wrapper` (so a click
 * on another menu's button closes this one while that one opens: one menu open at a time).
 */
function useCloseOutside(
  open: boolean,
  wrapper: React.RefObject<HTMLElement | null>,
  close: () => void,
): void {
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('click', onClick);
    return () => window.removeEventListener('click', onClick);
  }, [open]);
}

/**
 * Caps an open menu's list to the room below its top edge, less 8 px, so its last item can
 * always be scrolled to on the screen (the CSS `max-height` is the fallback).
 */
function useRoomBelow(open: boolean, list: React.RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el) return;
    el.style.maxHeight = `${Math.max(120, window.innerHeight - el.getBoundingClientRect().top - 8)}px`;
  }, [open]);
}

/** A menu of the menu bar: a button that opens a list of actions. */
function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  useCloseOutside(open, wrapper, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <div className="menu" ref={wrapper}>
      <button
        type="button"
        className="menu-title"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && (
        <div className="menu-list" role="menu" aria-label={label}>
          {items.map((i) => (
            <button
              key={i.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                i.run();
              }}
            >
              <span>{i.label}</span>
              {i.hint && <span className="muted">{i.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type MenuItem = {
  label: string;
  run(): void;
  hint?: string;
  /** Drawn before the label (16 px). */
  icon?: LucideIcon;
  /** The item's `title`. */
  title?: string;
  /** The current section: `aria-current="true"`. */
  current?: boolean;
};

/**
 * The menu bar on a phone (E21a): one More button whose menu holds the bar's menus as groups
 * and the buttons that do not fit. Each item is a full-width row at least 44 px tall; a tap
 * outside or Escape closes it (Escape gives the focus back to More), and the arrow keys move
 * between the items. The toolbar's More sections (E21b) is the same menu with its own `name`,
 * an `icon` (drawn as a toolbar button) and no account line, marked `current` while the
 * section shown is one of its items.
 */
function MoreMenu({
  who,
  groups,
  name = 'More',
  icon: Icon,
  current = false,
}: {
  who?: string;
  groups: { label: string; items: MenuItem[] }[];
  name?: string;
  icon?: LucideIcon;
  current?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useCloseOutside(open, wrapper, () => setOpen(false));
  useRoomBelow(open, list);
  useEffect(() => {
    if (!open) return;
    const items = () => [
      ...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
    ];
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const all = items();
        const at = all.indexOf(document.activeElement as HTMLElement);
        const step = e.key === 'ArrowDown' ? 1 : -1;
        all[
          at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length
        ]?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <div className={Icon ? 'menu more-menu tool-more' : 'menu more-menu'} ref={wrapper}>
      <button
        ref={button}
        type="button"
        className={Icon ? undefined : 'menu-title'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={Icon ? name : undefined}
        aria-current={Icon ? current : undefined}
        onClick={() => setOpen(!open)}
      >
        {Icon && <Icon aria-hidden="true" size={18} strokeWidth={1.8} />}
        {Icon ? <span>More</span> : name}
      </button>
      {open && (
        <div ref={list} className="menu-list more-list" role="menu" aria-label={name}>
          {who !== undefined && (
            <p className="more-who" role="none">
              {who}
            </p>
          )}
          {groups.map((g) => (
            <div key={g.label} role="group" aria-label={g.label}>
              <p className="more-group" role="none">
                {g.label}
              </p>
              {g.items.map((i) => (
                <button
                  key={i.label}
                  type="button"
                  role="menuitem"
                  title={i.title}
                  aria-current={i.current ? 'true' : undefined}
                  onClick={() => {
                    setOpen(false);
                    i.run();
                  }}
                >
                  {i.icon && <i.icon aria-hidden="true" size={16} strokeWidth={1.8} />}
                  <span>{i.label}</span>
                  {i.hint && <span className="muted">{i.hint}</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Getting started: the few steps that make a game, for someone opening the editor first. */
function GettingStarted({ onClose }: { onClose(): void }) {
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <section
        className="dialog"
        role="dialog"
        aria-label="Getting started"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>Getting started</h2>
        <ol className="steps">
          <li>
            <b>Pick a map</b> in the list on the left of Maps, or make a new one with New map.
          </li>
          <li>
            <b>Paint it:</b> choose a tile in the palette and a tool (Brush, Rectangle, Fill), then
            click or drag on the map.
          </li>
          <li>
            <b>Bring it to life:</b> place NPCs, portals, objects and events with their tools.
          </li>
          <li>
            <b>Make the game's things</b> in the Database: items, monsters, NPCs, shops and quests.
          </li>
          <li>
            <b>Try it:</b> Play from here in the map editor runs your changes in a private copy.
          </li>
          <li>
            <b>Publish</b> when it is ready: players see it straight away. Warnings lists anything
            unfinished first.
          </li>
        </ol>
        <div className="actions">
          <button type="button" className="primary" onClick={onClose}>
            Got it
          </button>
        </div>
      </section>
    </div>
  );
}

/** The editor web app (design 21): content browser and publish panel behind editor roles. */
/** `onFirstView`: told once the first view (the sign-in or the editor) is ready to draw. */
export function App({ onFirstView }: { onFirstView?: () => void } = {}) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [access, setAccess] = useState<Access>({ settings: false });
  // The map editor is the main window, as in RPG Maker and Punkland.
  const [tab, setTab] = useState<Tab>('maps');
  /** The Database window's tab, while it is open. */
  const [db, setDb] = useState<DbTab | null>(null);
  const [lastDb, setLastDb] = useState<DbTab>('items');
  /** A row the warnings panel asked to open in Content. */
  const [jump, setJump] = useState<OpenRow | null>(null);
  const [help, setHelp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The toolbar's band (E21b): what of it is in the bar, the rest in More sections. */
  const band = useBand();
  // While the Database window is open, what is behind it takes no clicks, keys or focus (a
  // modal window, as in RPG Maker), but stays loaded so an open map keeps its place.
  const behind = useRef<HTMLElement>(null);
  const behindHead = useRef<HTMLElement>(null);
  useEffect(() => {
    for (const el of [behind.current, behindHead.current]) {
      if (!el) continue;
      el.inert = db !== null;
      if (db !== null) el.setAttribute('aria-hidden', 'true');
      else el.removeAttribute('aria-hidden');
    }
  });

  const load = () =>
    call<Me>('GET', '/accounts/me')
      .then((m) => {
        setSizeUser(m.email);
        setMe(m);
        // Only staff who may change the settings see that tab.
        call<Access>('GET', '/editor/access')
          .then(setAccess)
          .catch(() => setAccess({ settings: false }));
      })
      .catch((err: unknown) => {
        setMe(null);
        if (!(err instanceof ApiError && err.status === 401)) setError(errorText(err));
      });
  const logOut = () =>
    void call('POST', '/accounts/logout', {}).then(() => {
      setMe(null);
      setAccess({ settings: false });
      setTab('maps');
      setDb(null);
    });

  useEffect(() => {
    void load();
  }, []);
  // The loading screen goes when the session is known: the sign-in or the editor shows.
  useEffect(() => {
    if (me !== undefined) onFirstView?.();
  }, [me, onFirstView]);
  // Escape closes the Database window.
  useEffect(() => {
    if (!db) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) setDb(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [db]);

  if (me === undefined) return <p className="muted center">Loading…</p>;
  if (me === null) {
    return (
      <>
        {error && <p className="error center">{error}</p>}
        <Login onIn={() => void load()} />
        {/* The sign-in is open too: a newer build waits for its Refresh, never reloads it. */}
        <UpdateBar signIn />
      </>
    );
  }
  const held = me.heldBack ?? [];
  const groups = toolbar(access, me);
  const go = (id: Tab) => {
    if (DB_IDS.has(id)) {
      setDb(id as DbTab);
      setLastDb(id as DbTab);
    } else {
      setDb(null);
      setTab(id);
    }
  };
  const openRow = (type: string, key: string) => {
    setJump({ type, key, n: (jump?.n ?? 0) + 1 });
    go('content');
  };
  const current = groups.flat().find((i) => i.id === tab);
  const playUrl = access.play && access.playUrl ? access.playUrl : null;
  // The toolbar's controls in its groups (the Database after Maps and Events, Open the game
  // in a group of its own), split by the band into the bar and More sections.
  const controls: Control[][] = groups.map((g, n) => [
    ...g.map((section) => ({ id: section.id as string, section })),
    ...(n === 0 ? [{ id: 'database' }] : []),
  ]);
  if (playUrl) controls.push([{ id: 'play' }]);
  const { bar: inBar, more } = splitGroups(controls, band);
  const playInBar = inBar.some((g) => g.some((c) => c.id === 'play'));
  // Open the game is drawn on its own after the spacer, not as a group of the bar.
  const bar = inBar.filter((g) => g.some((c) => c.id !== 'play'));
  const moreIds = new Set(more.flat().map((c) => c.id));
  const canEdit = access.edit !== false;

  const view = (id: Tab) =>
    me.roles.length === 0 && held.length > 0 ? (
      // Every staff role waits (B3.1f): say for what, with the button that fixes it.
      <HeldBack
        held={held}
        totp={me.totp === true}
        mailSetUp={me.mailSetUp === true}
        trustDays={me.trustDays ?? 0}
        onChange={() => void load()}
        onLogOut={logOut}
      />
    ) : id === 'warnings' ? (
      <WarningsTab onOpen={openRow} />
    ) : id === 'quests' ? (
      <QuestsTab canEdit={canEdit} />
    ) : id === 'npcs' ? (
      <NpcsTab canEdit={canEdit} onOpen={openRow} />
    ) : id === 'looks' ? (
      <LooksTab canEdit={canEdit} />
    ) : id === 'shops' ? (
      <ShopsTab canEdit={canEdit} />
    ) : id === 'crafting' ? (
      <CraftingTab canEdit={canEdit} />
    ) : id === 'monsters' ? (
      <MonstersTab canEdit={canEdit} onOpen={openRow} />
    ) : id === 'items' ? (
      <ItemsTab canEdit={canEdit} />
    ) : id === 'skills' ? (
      <SkillsTab canEdit={canEdit} />
    ) : id === 'enhancement' ? (
      <EnhancementTab canEdit={canEdit} />
    ) : id === 'tokens' ? (
      <TokensTab canEdit={canEdit} />
    ) : id === 'pvp' ? (
      <PvpTab canEdit={canEdit} />
    ) : id === 'hot-time' ? (
      <HotTimeTab canEdit={canEdit} />
    ) : id === 'content' ? (
      <ContentBrowser start={jump} />
    ) : id === 'rewards' || id === 'bosses' || id === 'rules' ? (
      <ContentBrowser key={id} kinds={KINDS[id]} />
    ) : id === 'sheets' ? (
      <SheetTab canEdit={canEdit} onPublish={() => go('publish')} />
    ) : id === 'maps' ? (
      <Studio
        access={{ play: access.play === true, playUrl: access.playUrl ?? '' }}
        onPublish={() => go('publish')}
      />
    ) : id === 'events' ? (
      <EventsTab />
    ) : id === 'assets' ? (
      <AssetsTab painter={showPainterButton(access)} />
    ) : id === 'objects' ? (
      <ObjectCreator />
    ) : id === 'sprites' ? (
      <SpritesTab />
    ) : id === 'stats' ? (
      <StatsTab />
    ) : id === 'classes' ? (
      <ClassesTab />
    ) : id === 'audio' ? (
      <AudioTab />
    ) : id === 'themes' ? (
      <ThemesTab canEdit={canEdit} />
    ) : id === 'text' ? (
      <TextTab />
    ) : id === 'settings' ? (
      <SettingsTab totp={me.totp === true} onTwoStep={() => void load()} onLogOut={logOut} />
    ) : id === 'transfer' ? (
      <TransferTab role={access.role ?? 'test'} />
    ) : id === 'account' ? (
      <div className="settings-tab single">
        <TrustedDevices />
      </div>
    ) : id === 'two-step' ? (
      <div className="settings-tab single">
        <TwoStep enabled={me.totp === true} onEnabled={() => void load()} onLogOut={logOut} />
      </div>
    ) : (
      <PublishPanel canSave={access.transfer === true} />
    );

  const dbSection = DATABASE.find((d) => d.id === db);
  // The bar's menus, shared by the wide bar and the More menu of a phone (E21a).
  const fileItems: MenuItem[] = [
    ...(access.transfer
      ? [{ label: 'Export or import the game…', run: () => go('transfer') }]
      : []),
    { label: 'Account…', run: () => go('account'), hint: 'trusted devices' },
    ...(me.totp !== true ? [{ label: 'Two-step sign-in…', run: () => go('two-step') }] : []),
    { label: 'Log out', run: logOut },
  ];
  const gameItems: MenuItem[] = [
    ...(playUrl ? [{ label: 'Open the game', run: () => window.open(playUrl, '_blank') }] : []),
    { label: 'Warnings', run: () => go('warnings') },
    { label: 'Publish…', run: () => go('publish') },
  ];
  const toolItems: MenuItem[] = [
    { label: 'Database', run: () => go(lastDb), hint: 'items, monsters, quests…' },
    { label: 'Resource manager', run: () => go('assets') },
    { label: 'Object creator', run: () => go('objects') },
    { label: 'Sprites', run: () => go('sprites') },
    { label: 'Events', run: () => go('events') },
    ...(access.settings ? [{ label: 'Settings', run: () => go('settings') }] : []),
  ];
  const helpItems: MenuItem[] = [{ label: 'Getting started', run: () => setHelp(true) }];
  const roleText = me.roles.join(', ') || (held.length > 0 ? 'no active role' : 'no editor role');
  return (
    <div className="app studio-app" data-user={me.email}>
      <header className="menubar">
        <strong className="brand-name">KichiCreator</strong>
        {access.role && (
          // Which server this is (B4.8b): a test server builds the game, the live one has players.
          <span className={`server-role ${access.role}`} data-role={access.role}>
            {access.role === 'live' ? 'Live server' : 'Test server'}
          </span>
        )}
        {/* Wide screens: the menus and buttons as before. A phone has them under More (E21a). */}
        <div className="menubar-wide">
          <Menu label="File" items={fileItems} />
          <Menu label="Game" items={gameItems} />
          <Menu label="Tools" items={toolItems} />
          <Menu label="Help" items={helpItems} />
        </div>
        <span className="menubar-space" />
        <span className="who menubar-wide">
          {me.email} · {roleText}
          {held.map((h) => (
            <span key={h.role} className="muted" data-held={h.role}>
              {' · '}
              {heldBackText(h)}
            </span>
          ))}
        </span>
        {showPainterButton(access) && (
          <button
            id="open-painter"
            type="button"
            className="small menubar-wide"
            title="Open Painter, the art tool, in a new tab"
            aria-label="Painter"
            onClick={() => window.open(PAINTER_URL, '_blank', 'noopener')}
          >
            <Palette aria-hidden="true" size={14} /> <span>Painter</span>
          </button>
        )}
        <button
          id="play-game"
          type="button"
          className="small"
          title="Back to the game"
          aria-label="Play the game"
          onClick={() => window.location.assign('/')}
        >
          <Gamepad2 aria-hidden="true" size={14} /> <span>Play the game</span>
        </button>
        <InstallApp />
        <button type="button" className="small menubar-wide" onClick={logOut}>
          Log out
        </button>
        <div className="menubar-narrow">
          <MoreMenu
            who={`${me.email} · ${roleText}${held.map((h) => ` · ${heldBackText(h)}`).join('')}`}
            groups={[
              { label: 'File', items: fileItems },
              { label: 'Game', items: gameItems },
              { label: 'Tools', items: toolItems },
              { label: 'Help', items: helpItems },
              ...(showPainterButton(access)
                ? [
                    {
                      label: 'Apps',
                      items: [
                        {
                          label: 'Painter',
                          hint: 'the art tool',
                          run: () => window.open(PAINTER_URL, '_blank', 'noopener'),
                        },
                      ],
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </header>
      <nav className="toolbar" aria-label="Sections">
        {bar.map((g, n) => (
          <div className="tool-group" key={n}>
            {g.map((c) =>
              c.id === 'database' ? (
                <button
                  key="database"
                  type="button"
                  className="tool-database"
                  aria-current={db !== null}
                  title={DATABASE_ABOUT}
                  onClick={() => go(lastDb)}
                >
                  <DatabaseIcon aria-hidden="true" size={18} strokeWidth={1.8} />
                  <span>Database</span>
                </button>
              ) : c.section ? (
                <SectionButton
                  key={c.id}
                  section={c.section}
                  current={!db && tab === c.id}
                  onPick={go}
                />
              ) : null,
            )}
          </div>
        ))}
        <span className="menubar-space" />
        {playUrl && playInBar && (
          <a
            className="tool-play"
            href={playUrl}
            target="_blank"
            rel="noreferrer"
            title="Open the game in a new tab"
          >
            <Play aria-hidden="true" size={18} strokeWidth={1.8} />
            <span>Open the game</span>
          </a>
        )}
        <CodePrompt trustDays={me.trustDays ?? 0} />
        <TopPublish canPublish={access.publish === true} refreshKey={tab} />
        {more.length > 0 && (
          <MoreMenu
            name="More sections"
            icon={Ellipsis}
            current={db === null && moreIds.has(tab)}
            groups={more.map((g) => ({
              label: groupName(g),
              items: g.map((c): MenuItem => {
                if (c.id === 'database') {
                  return {
                    label: 'Database',
                    icon: DatabaseIcon,
                    title: DATABASE_ABOUT,
                    current: db !== null,
                    run: () => go(lastDb),
                  };
                }
                if (c.id === 'play') {
                  return {
                    label: 'Open the game',
                    icon: Play,
                    title: 'Open the game in a new tab',
                    run: () => window.open(playUrl ?? '', '_blank', 'noopener,noreferrer'),
                  };
                }
                const section = c.section!;
                return {
                  label: section.label,
                  icon: section.icon,
                  title: section.about,
                  current: !db && tab === section.id,
                  run: () => go(section.id),
                };
              }),
            }))}
          />
        )}
      </nav>
      {/* A newer version is out (B3.10c): a strip above the work area, covering nothing. */}
      <UpdateBar />
      <div className="workspace">
        {tab !== 'maps' && current && (
          <header className="page-head" ref={behindHead}>
            <div className="page-title">
              <h1>{current.label}</h1>
              <p className="muted">{current.about}</p>
            </div>
          </header>
        )}
        <main ref={behind}>{view(tab)}</main>
        {/* Over the work area, so the toolbar stays usable and an open map stays loaded. */}
        {db && dbSection && (
          <div className="database-overlay">
            <section className="database" role="dialog" aria-modal="true" aria-label="Database">
              <header className="database-head">
                <DatabaseIcon aria-hidden="true" size={20} />
                <h2>Database</h2>
                <span className="muted">{dbSection.about}</span>
                <button type="button" className="small" onClick={() => setDb(null)}>
                  Close
                </button>
              </header>
              <Split id="database.tabs" label="tab list" className="database-split" size={NAV_SIZE}>
                <nav className="database-tabs" aria-label="Database tabs">
                  {DATABASE.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      aria-current={db === d.id}
                      title={d.about}
                      onClick={() => go(d.id)}
                    >
                      <d.icon aria-hidden="true" size={16} strokeWidth={1.8} />
                      <span>{d.label}</span>
                    </button>
                  ))}
                </nav>
                <div className="database-body">{view(db)}</div>
              </Split>
            </section>
          </div>
        )}
      </div>
      {help && <GettingStarted onClose={() => setHelp(false)} />}
    </div>
  );
}

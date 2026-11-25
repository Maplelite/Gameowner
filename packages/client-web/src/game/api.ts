import { useSyncExternalStore } from 'react';
import {
  HUD_STRINGS,
  INSTALL_STRINGS,
  SERVER_ROLE_STRINGS,
  SETTINGS_STRINGS,
  UPDATE_STRINGS,
} from '@mmorpg/shared';
import { DEATH_STRINGS, STATS_STRINGS } from '@mmorpg/module-characters/client';
import { INVENTORY_STRINGS } from '@mmorpg/module-inventory/client';
import { SKILL_WINDOW_STRINGS } from '@mmorpg/module-skills/client';
import { CHAT_STRINGS } from '@mmorpg/module-chat/client';
import { NUMBER_STRINGS } from '@mmorpg/module-combat/client';
import { PORTAL_STRINGS, SCREEN_STRINGS } from '@mmorpg/module-core-world/client';
import { ENHANCEMENT_STRINGS } from '@mmorpg/module-enhancement/client';
import { EVENTS_STRINGS } from '@mmorpg/module-events/client';
import { MAIL_STRINGS } from '@mmorpg/module-mail/client';
import { NPCS_STRINGS } from '@mmorpg/module-npcs/client';
import { FACTION_STRINGS } from '@mmorpg/module-factions/client';
import { FRIEND_STRINGS } from '@mmorpg/module-friends/client';
import { PVP_STRINGS } from '@mmorpg/module-pvp/client';
import { PARTY_STRINGS } from '@mmorpg/module-parties/client';
import { GUILD_STRINGS } from '@mmorpg/module-guilds/client';
import { TRADE_STRINGS } from '@mmorpg/module-trade/client';
import { AUCTION_STRINGS } from '@mmorpg/module-auction/client';
import { CASH_STRINGS } from '@mmorpg/module-cash-shop/client';
import { WANTED_STRINGS } from '@mmorpg/module-wanted/client';
import { HOT_TIME_STRINGS } from '@mmorpg/module-hot-time/client';
import { TITLES_STRINGS } from '@mmorpg/module-titles/client';
import { SEASON_PASS_STRINGS } from '@mmorpg/module-season-pass/client';
import { PETS_STRINGS } from '@mmorpg/module-pets/client';
import { QUESTS_STRINGS } from '@mmorpg/module-quests/client';
import { CRAFTING_STRINGS } from '@mmorpg/module-crafting/client';
import { SHOPS_STRINGS } from '@mmorpg/module-shops/client';
import { SESSION_STRINGS } from '@mmorpg/module-sessions/client';
import { THEME_STRINGS } from '@mmorpg/module-themes/client';
import { isLocale } from '../settings.js';

/** A refused request: the server's error code and the text to show the player. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let strings: Record<string, string> = {};
/** The content version the string table was loaded on; 0 before it was. */
let loadedOn = 0;
/** The locale of the text on hand, and every locale the game has (B2.19b). */
let locale = 'en';
let locales: readonly string[] = [];
/** Asks made so far: only the latest one's answer is kept. */
let asks = 0;
/** The language the player picked in the settings window, if any. */
let chosen: string | undefined;
/** Tables loaded so far, and what to tell when another loads (`useStrings`). */
let loads = 0;
const onLoad = new Set<() => void>();
const watchStrings = (fn: () => void) => {
  onLoad.add(fn);
  return () => {
    onLoad.delete(fn);
  };
};

/**
 * The English of the keys the client itself shows (B3.10b): what the server's table says
 * wins, these stand in before it loads or when the module that registers them is off.
 */
const DEFAULTS: Record<string, string> = {
  ...UPDATE_STRINGS,
  ...INSTALL_STRINGS,
  ...SERVER_ROLE_STRINGS,
  ...SETTINGS_STRINGS,
  ...HUD_STRINGS,
  ...SCREEN_STRINGS,
  ...PORTAL_STRINGS,
  ...SESSION_STRINGS,
  ...DEATH_STRINGS,
  ...NUMBER_STRINGS,
  ...NPCS_STRINGS,
  ...SHOPS_STRINGS,
  ...CRAFTING_STRINGS,
  ...MAIL_STRINGS,
  ...ENHANCEMENT_STRINGS,
  ...QUESTS_STRINGS,
  ...CHAT_STRINGS,
  ...EVENTS_STRINGS,
  ...PARTY_STRINGS,
  ...GUILD_STRINGS,
  ...TRADE_STRINGS,
  ...AUCTION_STRINGS,
  ...CASH_STRINGS,
  ...WANTED_STRINGS,
  ...HOT_TIME_STRINGS,
  ...TITLES_STRINGS,
  ...SEASON_PASS_STRINGS,
  ...PETS_STRINGS,
  ...FRIEND_STRINGS,
  ...PVP_STRINGS,
  ...FACTION_STRINGS,
  ...STATS_STRINGS,
  ...INVENTORY_STRINGS,
  ...SKILL_WINDOW_STRINGS,
  ...THEME_STRINGS,
};

/**
 * The name the server answers with the game's default language (English unless the game's
 * config says otherwise), whatever languages it has.
 */
export const DEFAULT_LOCALE = 'default';

/**
 * The locale to ask for (design 2.26.6: the client picks it): the player's choice in the
 * settings window, else the game's default (owner, 8 November: "set to English by
 * default"), never the browser's own language. The server answers in the one asked for, in
 * one of the same language, or in the default.
 */
function wantedLocale(): string {
  return chosen && isLocale(chosen) ? chosen : DEFAULT_LOCALE;
}

/**
 * The server's string table (design 2.26.6): its messages name keys, never sentences. A
 * new table draws every screen again (`useStrings`), in its locale: the page's language,
 * and dates, follow it.
 */
export async function loadStrings(asked = wantedLocale()): Promise<boolean> {
  const ask = ++asks;
  try {
    const res = await fetch(`/api/strings/${encodeURIComponent(asked)}`);
    if (!res.ok) return false;
    const body = (await res.json()) as {
      strings: Record<string, string>;
      contentVersion?: number;
      locale?: string;
      locales?: string[];
    };
    // A later ask (the player picked again meanwhile) wins.
    if (ask !== asks) return true;
    strings = body.strings;
    loadedOn = body.contentVersion ?? 0;
    locale = typeof body.locale === 'string' ? body.locale : asked;
    locales = Array.isArray(body.locales) ? body.locales : [locale];
    document.documentElement.lang = locale;
    loads++;
    for (const fn of onLoad) fn();
    return true;
  } catch {
    return false;
  }
}

/** The player's language from the settings (undefined: the browser's); the next load asks it. */
export function chooseLanguage(locale: string | undefined): void {
  chosen = locale;
}

/** The locale of the text on hand ('en' before the table loads, and in the demos). */
export function currentLocale(): string {
  return locale;
}

/** Every locale the game has, the default first (empty before the table loads). */
export function gameLocales(): readonly string[] {
  return locales;
}

/** The locale on hand as `Intl` takes it, and the name it was worked out from. */
let intl: { from: string; tag: string | undefined } = { from: 'en', tag: 'en' };

/**
 * The locale of the text on hand as `Intl` takes it (`en_GB` becomes `en-GB`), or
 * undefined (the browser's) when it is not a language tag at all: the server's names are
 * the game's, and `Intl` throws on a name it cannot read.
 */
export function intlLocale(): string | undefined {
  if (intl.from !== locale) {
    let tag: string | undefined;
    try {
      tag = Intl.getCanonicalLocales(locale.replace(/_/g, '-'))[0];
    } catch {
      tag = undefined;
    }
    intl = { from: locale, tag };
  }
  return intl.tag;
}

/** A date as the player's locale writes it (design 2.26.6: formatted with `Intl`). */
export function formatDate(when: string | number | Date): string {
  return new Date(when).toLocaleDateString(intlLocale());
}

/** A number as the player's locale writes it (`2.63` is `2,63` in French). */
export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return value.toLocaleString(intlLocale(), options);
}

/** The content version the strings on hand were loaded on (0: not known). */
export function stringsVersion(): number {
  return loadedOn;
}

/**
 * Draws the component again when a new string table loads, so the strings it shows follow
 * a publish at once even when nothing else of its changes (the prompt to turn a phone).
 */
export function useStrings(): void {
  useSyncExternalStore(watchStrings, () => loads);
}

/** The text of a string key with its {name} parameters filled in. */
export function t(key: string, params: Record<string, unknown> = {}): string {
  return (strings[key] ?? DEFAULTS[key] ?? key).replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

/**
 * The text of a name the server sends: a string key is looked up, and `fallback` stands in
 * when the table has no such key (the player never sees a raw key like `opening.job.x`); a
 * plain name (not a dotted lower-case id) is shown as it is.
 */
export function named(key: string, fallback = ''): string {
  if (!key) return fallback;
  const text = t(key);
  if (text !== key) return text;
  return /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/.test(key) ? fallback : key;
}

/** Calls a module route under /api: a GET, or a POST when there is a body. */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(
      `/api${path}`,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          },
    );
  } catch {
    throw new ApiError(0, 'offline', 'The server cannot be reached. Try again in a moment.');
  }
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // Not JSON: a proxy or gateway error page.
  }
  if (!res.ok) {
    const code = typeof data.error === 'string' ? data.error : `http_${res.status}`;
    const key = typeof data.messageKey === 'string' ? data.messageKey : undefined;
    const params = (data.params as Record<string, unknown> | undefined) ?? {};
    throw new ApiError(
      res.status,
      code,
      key
        ? t(key, params)
        : res.status >= 500
          ? 'The server cannot be reached. Try again in a moment.'
          : `That did not work (${code}).`,
    );
  }
  return data as T;
}

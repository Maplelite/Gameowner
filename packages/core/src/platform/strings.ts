import { and, eq } from 'drizzle-orm';
import type { StringTable } from '@mmorpg/sdk';
import type { CoreDb } from '../db/persistence.js';
import { i18nStrings } from '../db/schema.js';
import type { Ownership } from '../owner.js';

/**
 * Localized string table (design 2.26.6). Modules register keys with default text;
 * translations are rows in i18n_strings. Server messages send keys, never sentences.
 */
export class CoreStrings {
  private readonly defaults = new Map<string, string>();
  private readonly translations = new Map<string, Map<string, string>>();
  /** The extra languages players may pick (set by the editor's setting). */
  private extraPlayerLocales: readonly string[] = [];

  constructor(
    private readonly db: CoreDb,
    private readonly gameId: number,
    readonly defaultLocale: string,
    private readonly ownership: Ownership,
  ) {}

  async load(): Promise<void> {
    const rows = await this.db
      .select()
      .from(i18nStrings)
      .where(eq(i18nStrings.gameId, this.gameId));
    this.translations.clear();
    for (const r of rows) this.localeMap(r.locale).set(r.key, r.text);
  }

  private localeMap(locale: string): Map<string, string> {
    let m = this.translations.get(locale);
    if (!m) {
      m = new Map();
      this.translations.set(locale, m);
    }
    return m;
  }

  forOwner(owner: string): StringTable {
    return {
      defaultLocale: this.defaultLocale,
      register: (strings) => this.register(owner, strings),
      t: (key, params, locale) => this.t(key, params, locale),
      has: (key) => this.defaults.has(key),
      setTranslation: (key, locale, text) => this.setTranslation(key, locale, text),
      removeTranslation: (key, locale) => this.removeTranslation(key, locale),
      missing: (locale) => this.missing(locale),
      defaults: () => Object.fromEntries(this.defaults),
      translations: (locale) => Object.fromEntries(this.translations.get(locale) ?? []),
      locales: () =>
        [...this.translations.keys()].filter((l) => this.translations.get(l)!.size > 0).sort(),
      playerLocales: () => this.locales(),
      setPlayerLocales: (locales) => this.setPlayerLocales(locales),
    };
  }

  register(owner: string, strings: Record<string, string>): void {
    for (const [key, text] of Object.entries(strings)) {
      if (owner !== 'core' && !key.startsWith(`${owner}.`)) {
        throw new Error(`string key "${key}" must be in the "${owner}." namespace`);
      }
      if (this.defaults.has(key)) throw new Error(`string key "${key}" is already registered`);
      this.defaults.set(key, text);
      this.ownership.add(owner, () => this.defaults.delete(key));
    }
  }

  t(
    key: string,
    params: Record<string, string | number> = {},
    locale = this.defaultLocale,
  ): string {
    const text =
      this.translations.get(locale)?.get(key) ??
      this.translations.get(this.defaultLocale)?.get(key) ??
      this.defaults.get(key) ??
      key;
    return text.replace(/\{(\w+)\}/g, (m, name: string) =>
      name in params ? String(params[name]) : m,
    );
  }

  async setTranslation(key: string, locale: string, text: string): Promise<void> {
    await this.db
      .insert(i18nStrings)
      .values({ gameId: this.gameId, key, locale, text })
      .onConflictDoUpdate({
        target: [i18nStrings.gameId, i18nStrings.key, i18nStrings.locale],
        set: { text, updatedAt: new Date() },
      });
    this.localeMap(locale).set(key, text);
  }

  /** Every translation row, by locale and key (a game file, B4.8b). */
  allTranslations(): Record<string, Record<string, string>> {
    const out: Record<string, Record<string, string>> = {};
    for (const [locale, rows] of this.translations) {
      if (rows.size > 0)
        out[locale] = Object.fromEntries([...rows].sort(([a], [b]) => (a < b ? -1 : 1)));
    }
    return out;
  }

  /**
   * Makes the translation rows exactly `rows` inside a transaction (an imported game,
   * B4.8b). Call `load` after the commit.
   */
  async replaceIn(
    tx: { query(sql: string, params?: unknown[]): Promise<unknown[]> },
    rows: Record<string, Record<string, string>>,
  ): Promise<void> {
    const keys: string[] = [];
    const locales: string[] = [];
    const texts: string[] = [];
    for (const [locale, entries] of Object.entries(rows)) {
      for (const [key, text] of Object.entries(entries)) {
        keys.push(key);
        locales.push(locale);
        texts.push(text);
      }
    }
    await tx.query('DELETE FROM i18n_strings WHERE game_id = $1', [this.gameId]);
    await tx.query(
      `INSERT INTO i18n_strings (game_id, key, locale, text)
       SELECT $1, k, l, t FROM unnest($2::text[], $3::text[], $4::text[]) AS r(k, l, t)`,
      [this.gameId, keys, locales, texts],
    );
  }

  async removeTranslation(key: string, locale: string): Promise<void> {
    await this.db
      .delete(i18nStrings)
      .where(
        and(
          eq(i18nStrings.gameId, this.gameId),
          eq(i18nStrings.key, key),
          eq(i18nStrings.locale, locale),
        ),
      );
    this.translations.get(locale)?.delete(key);
  }

  /**
   * Every key with its text in a locale, for clients (falls back as `t` does): registered
   * keys and the keys content uses (a job's name), which have only translation rows.
   */
  all(locale = this.defaultLocale): Record<string, string> {
    const out = Object.fromEntries(this.defaults);
    for (const l of new Set([this.defaultLocale, locale])) {
      for (const [key, text] of this.translations.get(l) ?? []) out[key] = text;
    }
    return out;
  }

  /** The extra languages players may pick in their settings. */
  setPlayerLocales(locales: readonly string[]): void {
    this.extraPlayerLocales = locales;
  }

  /**
   * The locales a client can play in (B2.19b, B2.19c): the default first, then the extra
   * languages the editor lets players pick that have a translation row, sorted. Just the
   * default until the editor allows more.
   */
  locales(): string[] {
    const translated = [...this.translations.keys()]
      .filter(
        (l) =>
          l !== this.defaultLocale &&
          this.translations.get(l)!.size > 0 &&
          this.extraPlayerLocales.includes(l),
      )
      .sort();
    return [this.defaultLocale, ...translated];
  }

  /**
   * The locale to answer a client in: the one it asks for (any case), else one of the same
   * language (`fr-CA` gets `fr`, `pt` gets `pt-BR`), else the default (design 2.26.6).
   */
  pick(asked: string): string {
    const known = this.locales();
    const want = asked.toLowerCase();
    const exact = known.find((l) => l.toLowerCase() === want);
    if (exact) return exact;
    const language = want.split('-')[0];
    return known.find((l) => l.toLowerCase().split('-')[0] === language) ?? this.defaultLocale;
  }

  missing(locale: string): string[] {
    const have = this.translations.get(locale) ?? new Map<string, string>();
    return [...this.defaults.keys()].filter((k) => !have.has(k)).sort();
  }
}

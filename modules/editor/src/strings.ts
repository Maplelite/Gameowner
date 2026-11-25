import {
  hasTextKeys,
  textKeysOf,
  type ContentTypeDef,
  type ModuleContext,
  type ValidationContext,
} from '@mmorpg/sdk';
import type { EditorSettings } from './settings.js';

/** The publish check's words for a content string key with no default-locale text. */
export const missingTextMessage = (type: string, key: string, locale: string): string =>
  `${type}: string ${key} has no ${locale} text`;

/** The keys a row names: in its text-key fields, and those its type finds in other fields. */
const keysOf = (def: ContentTypeDef, row: unknown): string[] => [
  ...textKeysOf(def.schema, row),
  ...(def.textKeys?.(row as never) ?? []),
];

/** One string as the Text panel shows it in a locale. */
export interface StringRow {
  key: string;
  /** Who uses it: the module that registered it, or the content rows (`type/key`) that name it. */
  usedBy: string[];
  /** The text players see when the locale has none: the registered default or the default locale's row. */
  fallback: string | null;
  /** The locale's own row. */
  text: string | null;
  missing: boolean;
}

export interface MissingByLocale {
  locale: string;
  keys: string[];
}

/**
 * The Text panel's side of localization (design 2.26.6): every string a game shows, the
 * keys modules register and the keys content names in its text fields, with the text of
 * each locale and what is missing per locale. Translations are core string-table rows.
 */
export class EditorStrings {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => EditorSettings,
  ) {}

  /** The default locale first, then the configured ones and any with rows. */
  locales(): string[] {
    const { defaultLocale } = this.ctx.strings;
    const rest = new Set([...this.settings().locales, ...this.ctx.strings.locales()]);
    rest.delete(defaultLocale);
    return [defaultLocale, ...[...rest].sort()];
  }

  /** Content types whose rows can name string keys. */
  private textTypes() {
    return this.ctx.content.types().filter((t) => hasTextKeys(t.def.schema) || t.def.textKeys);
  }

  /** Every key in use, with who uses it: registered keys by module, then content keys. */
  async keys(): Promise<Map<string, string[]>> {
    const used = new Map<string, string[]>();
    const add = (key: string, by: string) => {
      const list = used.get(key);
      if (!list) used.set(key, [by]);
      else if (!list.includes(by)) list.push(by);
    };
    for (const key of Object.keys(this.ctx.strings.defaults())) add(key, key.split('.')[0]!);
    for (const info of this.textTypes()) {
      for (const { row } of await this.ctx.content.drafts(info.def)) {
        const name = `${info.id}/${String((row as Record<string, unknown>)[info.key])}`;
        for (const key of keysOf(info.def, row)) add(key, name);
      }
    }
    return used;
  }

  /** The text a key falls back to when a locale has none. */
  private fallback(key: string, defaults: Record<string, string>, base: Record<string, string>) {
    return base[key] ?? defaults[key] ?? null;
  }

  async table(locale: string): Promise<StringRow[]> {
    const { defaultLocale } = this.ctx.strings;
    const defaults = this.ctx.strings.defaults();
    const base = this.ctx.strings.translations(defaultLocale);
    const own = this.ctx.strings.translations(locale);
    const rows: StringRow[] = [];
    for (const [key, usedBy] of await this.keys()) {
      const text = own[key] ?? null;
      // In the default locale a registered default is text enough; elsewhere a row is needed.
      const missing = text === null && (locale !== defaultLocale || defaults[key] === undefined);
      rows.push({
        key,
        usedBy,
        fallback:
          locale === defaultLocale ? (defaults[key] ?? null) : this.fallback(key, defaults, base),
        text,
        missing,
      });
    }
    return rows.sort((a, b) => a.key.localeCompare(b.key));
  }

  /** The missing translations of every locale (design 2.26.6: listed per locale). */
  async missing(): Promise<MissingByLocale[]> {
    const out: MissingByLocale[] = [];
    for (const locale of this.locales()) {
      const keys = (await this.table(locale)).filter((r) => r.missing).map((r) => r.key);
      out.push({ locale, keys });
    }
    return out;
  }

  /**
   * The publish check: a key content names with no text in the default locale shows players
   * the key itself. It warns or blocks per the `missingStrings` setting. A game import's
   * check reads the file's translations (B4.8b), which come with its content.
   */
  check(v: ValidationContext): void {
    const mode = this.settings().missingStrings;
    if (mode === 'off') return;
    const { defaultLocale } = this.ctx.strings;
    const defaults = this.ctx.strings.defaults();
    const base = v.translations?.(defaultLocale) ?? this.ctx.strings.translations(defaultLocale);
    for (const info of this.textTypes()) {
      for (const row of v.rows(info.def)) {
        for (const key of keysOf(info.def, row)) {
          if (base[key] !== undefined || defaults[key] !== undefined) continue;
          const message = missingTextMessage(info.id, key, defaultLocale);
          const rowKey = String((row as Record<string, unknown>)[info.key]);
          if (mode === 'block') v.error(message, rowKey, info.id);
          else v.warning(message, rowKey, info.id);
        }
      }
    }
  }
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chooseLanguage,
  currentLocale,
  formatDate,
  formatNumber,
  gameLocales,
  intlLocale,
  loadStrings,
  t,
} from '../src/game/api.js';

/** The server's string table, as `GET /api/strings/:locale` answers. */
function serve(body: { locale: string; locales: string[]; strings: Record<string, string> }) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal('document', { documentElement: { lang: 'en' } });
  return asked;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the player locale (B2.19b)', () => {
  it('writes numbers and dates for the locale the strings came in', async () => {
    const asked = serve({ locale: 'fr', locales: ['en', 'fr'], strings: { hi: 'Salut {n}' } });
    expect(await loadStrings('fr-CA')).toBe(true);
    expect(asked).toEqual(['/api/strings/fr-CA']);
    expect(currentLocale()).toBe('fr');
    expect(gameLocales()).toEqual(['en', 'fr']);
    expect(intlLocale()).toBe('fr');
    expect(formatNumber(2.63)).toBe('2,63');
    expect(formatNumber(1234.5)).toBe(new Intl.NumberFormat('fr').format(1234.5));
    expect(formatDate('2026-11-01T12:00:00Z')).toBe('01/11/2026');
    expect(t('hi', { n: formatNumber(0.5) })).toBe('Salut 0,5');
  });

  it('never throws on a locale name the server has that Intl cannot read', async () => {
    // The game's default comes from the server's config: `en_GB` is read as en-GB.
    serve({ locale: 'en_GB', locales: ['en_GB', 'fr'], strings: {} });
    await loadStrings('de');
    expect(intlLocale()).toBe('en-GB');
    expect(formatDate('2026-11-01T12:00:00Z')).toBe('01/11/2026');
    expect(['b', 'a'].sort((x, y) => x.localeCompare(y, intlLocale()))).toEqual(['a', 'b']);
    // A name that is no language tag at all: the browser's own locale, and no error.
    serve({ locale: 'not a tag!', locales: ['not a tag!'], strings: {} });
    await loadStrings('xx');
    expect(currentLocale()).toBe('not a tag!');
    expect(intlLocale()).toBeUndefined();
    expect(() => formatDate(0)).not.toThrow();
    expect(formatNumber(3)).toBe('3');
    expect('a'.localeCompare('b', intlLocale())).toBe(-1);
  });
});

describe('the language asked for (B2.19c)', () => {
  it("asks for the game's default until the player picks one, whatever the browser's language", async () => {
    vi.stubGlobal('navigator', { language: 'fr-FR' });
    const asked = serve({ locale: 'en', locales: ['en', 'fr'], strings: {} });
    chooseLanguage(undefined);
    expect(await loadStrings()).toBe(true);
    expect(asked).toEqual(['/api/strings/default']);
    // Picked in the settings window: that one, from the next load on.
    chooseLanguage('fr');
    await loadStrings();
    expect(asked.at(-1)).toBe('/api/strings/fr');
    // And back to nothing picked: the default again.
    chooseLanguage(undefined);
    await loadStrings();
    expect(asked.at(-1)).toBe('/api/strings/default');
  });
});

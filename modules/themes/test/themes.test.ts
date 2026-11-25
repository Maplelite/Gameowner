import { defineModule, standardEvents, type ModuleContext } from '@mmorpg/sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import themes, {
  CHOICE_KEY,
  COLOUR_KEYS,
  PREMADE,
  themeChoice,
  themeDefs,
  themeVars,
  type ThemePayload,
  type ThemesApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * The game's UI themes (B4.10): ten premade themes in light and dark, the game's own, the
 * one the game uses published like other content, and the choice players may be given.
 */

let ts: TestServer;
let ctx: ModuleContext;

/** Reaches the module's API, as another module would. */
const probe = defineModule({
  manifest: {
    id: 'themes-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { themes: '^0.1.0' },
  },
  start(c) {
    ctx = c;
  },
});
const author = { author: 'test' };

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([themes, probe]);
  await ts.server.start();
});

afterEach(async () => {
  await ts?.server.stop();
});

const get = async () =>
  (await (await fetch(ts.server.url('/api/themes/theme'))).json()) as ThemePayload;

const choose = (theme: string) =>
  ts.server.content.saveDraft(themeChoice, themeChoice.schema.parse({ theme }), author);

const mine = (over: Record<string, unknown> = {}) =>
  themeDefs.schema.parse({ id: 'mine', name: 'themes.theme.mine.name', ...over });

describe('premade themes', () => {
  it('are ten, with plain names, and a full light and dark set each', () => {
    expect(PREMADE).toHaveLength(10);
    expect(new Set(PREMADE.map((p) => p.id)).size).toBe(10);
    for (const p of PREMADE) {
      expect(p.name).toMatch(/^[A-Z][a-z]+$/);
      for (const mode of [p.light, p.dark]) {
        expect(Object.keys(mode).sort()).toEqual([...COLOUR_KEYS].sort());
        for (const c of Object.values(mode)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
      }
      expect(p.light.panel).not.toBe(p.dark.panel);
    }
  });

  it('keep the text readable on the window in both versions', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const v = parseInt(hex.slice(i, i + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const p of PREMADE) {
      for (const [mode, c] of [
        ['light', p.light],
        ['dark', p.dark],
      ] as const) {
        expect(ratio(c.text, c.panel), `${p.id} ${mode} text`).toBeGreaterThan(7);
        expect(ratio(c.on_accent, c.accent), `${p.id} ${mode} pick`).toBeGreaterThan(4.5);
        expect(ratio(c.button_text, c.button), `${p.id} ${mode} button`).toBeGreaterThan(4.5);
        expect(ratio(c.muted, c.panel), `${p.id} ${mode} quiet text`).toBeGreaterThan(4.5);
        expect(ratio(c.accent, c.panel), `${p.id} ${mode} title`).toBeGreaterThan(3);
        expect(ratio(c.danger, c.panel), `${p.id} ${mode} danger`).toBeGreaterThan(3);
        expect(ratio(c.good, c.panel), `${p.id} ${mode} good`).toBeGreaterThan(3);
      }
    }
  });

  it('become the CSS variables the windows read', () => {
    const classic = PREMADE[0]!;
    const vars = themeVars(
      { ...classic, name: 'x', premade: true, title_font: 'silkscreen', read_font: 'lora' },
      'light',
    );
    expect(vars['--ui-panel']).toBe(classic.light.panel);
    expect(vars['--ui-bar-hp']).toBe(classic.light.bar_hp);
    expect(vars['--ui-font-title']).toContain("'Silkscreen'");
    expect(vars['--ui-font-read']).toContain("'Lora'");
  });
});

describe('the game theme', () => {
  it('is Classic before anything is published', async () => {
    const body = await get();
    expect(body.chosen).toBe('classic');
    expect(body.playersPick).toBe(false);
    expect(body.themes.map((t) => t.id)).toEqual(['classic']);
  });

  it('follows the published choice, a premade theme or the game’s own', async () => {
    await choose('ocean');
    await ts.server.content.publish(author);
    expect((await get()).chosen).toBe('ocean');
    expect((await get()).themes.map((t) => t.id)).toEqual(['ocean']);

    const custom = mine({
      title_font: 'silkscreen',
      light: { ...PREMADE[0]!.light, button: '#112233' },
    });
    await ts.server.content.saveDraft(themeDefs, custom, author);
    await choose('mine');
    // Drafts are not the game: until publish the game still uses Ocean.
    expect((await get()).chosen).toBe('ocean');
    await ts.server.content.publish(author);
    const body = await get();
    expect(body.chosen).toBe('mine');
    expect(body.themes[0]).toMatchObject({ id: 'mine', premade: false, title_font: 'silkscreen' });
    expect(body.themes[0]!.light.button).toBe('#112233');
    expect(body.themes[0]!.dark).toEqual(PREMADE[0]!.dark);
  });

  it('offers the game’s theme and the ones marked available, never the others', async () => {
    await ts.server.content.saveDraft(themeDefs, mine(), author);
    await ts.server.content.saveDraft(
      themeChoice,
      themeChoice.schema.parse({ theme: 'forest', available: ['ocean', 'mine', 'rose'] }),
      author,
    );
    await ts.server.content.publish(author);
    const body = await get();
    expect(body.chosen).toBe('forest');
    expect(body.playersPick).toBe(true);
    // Premade themes in their order, then the game's own; Slate and the rest stay out.
    expect(body.themes.map((t) => t.id)).toEqual(['ocean', 'forest', 'rose', 'mine']);
    // Marked available or not, per theme: unmarking leaves the game's theme alone.
    await ts.server.content.saveDraft(
      themeChoice,
      themeChoice.schema.parse({ theme: 'forest' }),
      author,
    );
    await ts.server.content.publish(author);
    expect((await get()).themes.map((t) => t.id)).toEqual(['forest']);
    expect((await get()).playersPick).toBe(false);
  });

  it('falls back to Classic when the chosen theme is gone', async () => {
    await ts.server.content.saveDraft(themeDefs, mine(), author);
    await choose('mine');
    await ts.server.content.publish(author);
    expect((await get()).chosen).toBe('mine');
    await ts.server.content.deleteDraft(themeDefs, 'mine', 'test');
    await choose('classic');
    await ts.server.content.publish(author);
    expect((await get()).chosen).toBe('classic');
  });
});

describe('publish checks', () => {
  /** What publish refuses with, as one text. */
  const refusal = async () => {
    const result = await ts.server.content.publish(author);
    expect(result.ok).toBe(false);
    return result.issues.map((i) => i.message).join('\n');
  };

  it('refuses a choice that names no theme', async () => {
    await choose('nowhere');
    expect(await refusal()).toMatch(/not a theme of this game/);
  });

  it('refuses a theme named like a premade one, an unknown font or a bad colour', async () => {
    await ts.server.content.saveDraft(themeDefs, mine({ id: 'ocean' }), author);
    expect(await refusal()).toMatch(/premade theme/);
    await ts.server.content.deleteDraft(themeDefs, 'ocean', 'test');
    await ts.server.content.saveDraft(themeDefs, mine({ title_font: 'comic' }), author);
    expect(await refusal()).toMatch(/not one of the game's fonts/);
    expect(() => mine({ light: { ...PREMADE[0]!.light, text: 'red' } })).toThrow();
  });

  it('refuses an available theme that does not exist', async () => {
    await ts.server.content.saveDraft(
      themeChoice,
      themeChoice.schema.parse({ available: ['ocean', 'nowhere'] }),
      author,
    );
    expect(await refusal()).toMatch(/nowhere is not a theme of this game/);
  });

  it('keeps one choice row, key game', () => {
    expect(() => themeChoice.schema.parse({ key: 'other', theme: 'classic' })).toThrow();
    expect(themeChoice.schema.parse({}).key).toBe(CHOICE_KEY);
  });
});

describe("a character's own pick", () => {
  const service = () => ctx.modules.api<ThemesApi>('themes')!;

  const offer = async (theme: string, available: string[]) => {
    await ts.server.content.saveDraft(
      themeChoice,
      themeChoice.schema.parse({ theme, available }),
      author,
    );
    await ts.server.content.publish(author);
  };

  it('is kept per character, and is theirs alone', async () => {
    await offer('classic', ['ocean', 'forest']);
    expect(await service().choiceOf(7)).toEqual({ theme: '', mode: '' });
    expect(await service().choose(7, { theme: 'ocean', mode: 'light' })).toBe(true);
    expect(await service().choose(8, { theme: 'forest', mode: 'device' })).toBe(true);
    expect(await service().choiceOf(7)).toEqual({ theme: 'ocean', mode: 'light' });
    expect(await service().choiceOf(8)).toEqual({ theme: 'forest', mode: 'device' });
    // Changed again: the latest stands.
    await service().choose(7, { theme: '', mode: 'dark' });
    expect(await service().choiceOf(7)).toEqual({ theme: '', mode: 'dark' });
  });

  it('refuses a theme that is not on offer, and a mode that is not one', async () => {
    await offer('classic', ['ocean']);
    await service().choose(7, { theme: 'ocean', mode: 'light' });
    expect(await service().choose(7, { theme: 'slate', mode: 'light' })).toBe(false);
    expect(await service().choose(7, { theme: 'ocean', mode: 'sepia' })).toBe(false);
    expect(await service().choose(7, { theme: 'mine', mode: 'dark' })).toBe(false);
    expect(await service().choiceOf(7)).toEqual({ theme: 'ocean', mode: 'light' });
  });

  it('reads as the game’s own once the theme stops being offered', async () => {
    await offer('classic', ['ocean']);
    await service().choose(7, { theme: 'ocean', mode: 'dark' });
    await offer('classic', []);
    expect(await service().choiceOf(7)).toEqual({ theme: '', mode: 'dark' });
  });

  it('is forgotten with a purged character', async () => {
    await offer('classic', ['ocean']);
    await service().choose(7, { theme: 'ocean', mode: 'light' });
    // Through the event, as the characters module purges: it waits for every module's delete.
    await ctx.events.emitAndWait(standardEvents.characterPurged, { characterId: 7, accountId: 1 });
    expect(await service().choiceOf(7)).toEqual({ theme: '', mode: '' });
  });
});

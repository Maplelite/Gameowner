import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contentTableSql, defineContentType, defineModule, textKey, z } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import editor from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;

/** Monsters whose names and taunts are string keys. */
const monsters = defineContentType({
  id: 'bestiary.monster',
  table: 'bestiary_monsters',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.string().min(1),
    name: textKey().default(''),
    taunts: z.array(textKey()).default([]),
    /** Not player text: never listed. */
    note: z.string().default(''),
  }),
});

const bestiary = defineModule({
  manifest: { id: 'bestiary', version: '1.0.0', layer: 'gameplay', tables: ['bestiary_monsters'] },
  register(ctx) {
    ctx.db.registerMigrations([
      {
        id: '0001_bestiary',
        sql: contentTableSql(
          'bestiary_monsters',
          'id text NOT NULL, name text NOT NULL, taunts jsonb NOT NULL, note text NOT NULL',
          'id',
        ),
      },
    ]);
    ctx.content.register(monsters);
    ctx.strings.register({ 'bestiary.fled': 'The monster fled.' });
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, bestiary, editor]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

async function designer() {
  const email = 'dee@example.com';
  const cookie = await signUp(ts, email);
  await ts.server.executeCommand('accounts.role', { email, role: 'publisher' });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  return {
    get: (path: string) => call('GET', path),
    put: (path: string, body: unknown) => call('PUT', path, body),
    post: (path: string, body: unknown = {}) => call('POST', path, body),
  };
}

const slime = { id: 'slime', name: 'bestiary.slime', taunts: ['bestiary.slime.taunt'], note: 'x' };
const missingOf = (body: Record<string, unknown>, locale: string) =>
  (body.locales as { locale: string; keys: string[] }[])
    .find((l) => l.locale === locale)
    ?.keys.filter((k) => k.startsWith('bestiary.'));

describe('the Text panel (B4.7)', () => {
  it('lists missing translations per locale, and translating fills them', async () => {
    const dee = await designer();
    await ts.server.content.saveDraft(monsters, slime, { author: 'test' });
    await ts.server.settings.set('editor', { locales: ['fr'] });
    const asked = async () =>
      fetch(ts.server.url('/api/strings/fr')).then(
        (r) => r.json() as Promise<{ locale: string; locales: string[] }>,
      );
    // French has no player language yet: clients get English only (B2.19c).
    expect(await asked()).toMatchObject({ locale: 'en', locales: ['en'] });

    // English needs text for the content keys; French needs everything.
    let missing = await dee.get('/strings/missing');
    expect(missing.body.locales.map((l: { locale: string }) => l.locale)).toEqual(['en', 'fr']);
    expect(missingOf(missing.body, 'en')).toEqual(['bestiary.slime', 'bestiary.slime.taunt']);
    expect(missingOf(missing.body, 'fr')).toEqual([
      'bestiary.fled',
      'bestiary.slime',
      'bestiary.slime.taunt',
    ]);

    // The table says who uses each key and what it falls back to.
    const fr = await dee.get('/strings?locale=fr');
    expect(fr.body.locales).toEqual(['en', 'fr']);
    expect(fr.body.rows.find((r: { key: string }) => r.key === 'bestiary.fled')).toEqual({
      key: 'bestiary.fled',
      usedBy: ['bestiary'],
      fallback: 'The monster fled.',
      text: null,
      missing: true,
    });
    expect(fr.body.rows.find((r: { key: string }) => r.key === 'bestiary.slime')).toMatchObject({
      usedBy: ['bestiary.monster/slime'],
      fallback: null,
    });

    // Translate: each saved text leaves that locale's list.
    expect((await dee.put('/strings/en/bestiary.slime', { text: 'Slime' })).status).toBe(200);
    expect((await dee.put('/strings/fr/bestiary.fled', { text: 'Le monstre a fui.' })).status).toBe(
      200,
    );
    missing = await dee.get('/strings/missing');
    expect(missingOf(missing.body, 'en')).toEqual(['bestiary.slime.taunt']);
    expect(missingOf(missing.body, 'fr')).toEqual(['bestiary.slime', 'bestiary.slime.taunt']);
    const after = await dee.get('/strings?locale=fr');
    expect(after.body.rows.find((r: { key: string }) => r.key === 'bestiary.slime')).toMatchObject({
      fallback: 'Slime',
      missing: true,
    });

    // Clients get content text too, in their locale with the default as fallback, once the
    // editor lets players pick French (B2.19c).
    await ts.server.settings.set('editor', { locales: ['fr'], playerLocales: ['fr'] });
    expect(await asked()).toMatchObject({ locale: 'fr', locales: ['en', 'fr'] });
    const client = await fetch(ts.server.url('/api/strings/fr')).then(
      (r) => r.json() as Promise<{ strings: Record<string, string> }>,
    );
    expect(client.strings['bestiary.fled']).toBe('Le monstre a fui.');
    expect(client.strings['bestiary.slime']).toBe('Slime');

    // An empty text removes the row again.
    await dee.put('/strings/fr/bestiary.fled', { text: '' });
    missing = await dee.get('/strings/missing');
    expect(missingOf(missing.body, 'fr')).toContain('bestiary.fled');
    expect((await dee.put('/strings/x!/bestiary.fled', { text: 'a' })).status).toBe(400);
  });

  it('warns at publish about content text with none in the default locale, or blocks', async () => {
    const dee = await designer();
    await ts.server.content.saveDraft(monsters, slime, { author: 'test' });
    let check = await dee.post('/validate');
    expect(check.body.ok).toBe(true);
    expect(check.body.issues).toEqual([
      expect.objectContaining({
        severity: 'warning',
        key: 'slime',
        message: 'bestiary.monster: string bestiary.slime has no en text',
      }),
      expect.objectContaining({ severity: 'warning', key: 'slime' }),
    ]);

    await ts.server.settings.set('editor', { missingStrings: 'block' });
    expect((await dee.post('/publish', { note: 'too soon' })).status).toBe(422);
    await dee.put('/strings/en/bestiary.slime', { text: 'Slime' });
    await dee.put('/strings/en/bestiary.slime.taunt', { text: 'Blub!' });
    check = await dee.post('/validate');
    expect(check.body.issues).toEqual([]);
    expect((await dee.post('/publish', { note: 'named' })).status).toBe(200);
  });
});

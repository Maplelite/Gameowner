import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { GameData } from '@mmorpg/sdk';
import { buildTree, makeZip, readTree, rowFileName, TYPE_FILE } from '../src/index.js';

/** The saved game's file layout (H4b), without a server: names, formatting, reading back. */

const data = (text: string) => new Uint8Array(Buffer.from(text));
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const PNG = data('not really a png, only bytes');

const game: GameData = {
  content: [
    {
      type: 'items.item',
      module: 'items',
      schemaVersion: 1,
      rows: [
        { id: 12, name: 'item.b', tier: 2 },
        { id: 3, name: 'item.a', tier: 1 },
      ],
    },
    { type: 'quests.quest', module: 'quests', schemaVersion: 2, rows: [] },
    {
      type: 'words.word',
      module: 'words',
      schemaVersion: 1,
      rows: [
        { key: 'Hello World', text: 'x' },
        { key: 'hello_world', text: 'y' },
        { key: '_type', text: 'z' },
        { key: 'café', text: 'w' },
      ],
    },
  ],
  strings: { fr: { 'item.a': 'Un', 'item.b': 'Deux' } },
  settings: { editor: { locales: ['fr'] } },
  assets: [{ hash: hash(PNG), mime: 'image/png', size: PNG.length }],
};

const keys: Record<string, string> = {
  'items.item': 'id',
  'quests.quest': 'id',
  'words.word': 'key',
};

const input = {
  game,
  library: [
    {
      hash: hash(PNG),
      name: 'Meadow',
      kind: 'image' as const,
      mime: 'image/png',
      size: PNG.length,
      width: 16,
      height: 16,
      tags: ['tiles'],
    },
  ],
  bytes: async () => PNG,
  keyOf: (t: string) => keys[t],
  world: 'opening',
  engine: 'test-1',
  serverRole: 'test',
  contentVersion: 4,
  now: new Date('2026-11-08T10:00:00Z'),
};

const folder = async () => new Map((await buildTree(input)).files.map((f) => [f.path, f.data]));

describe('row file names', () => {
  it('keep simple keys, escape the rest, and never make _type.json', () => {
    expect(rowFileName(12)).toBe('12.json');
    // Windows device names get their first letter escaped; longer names are left alone.
    expect(rowFileName('con')).toBe('%63on.json');
    expect(rowFileName('nul')).toBe('%6Eul.json');
    expect(rowFileName('com1')).toBe('%63om1.json');
    expect(rowFileName('lpt9')).toBe('%6Cpt9.json');
    expect(rowFileName('con.x')).toBe('%63on.x.json');
    expect(rowFileName('conx')).toBe('conx.json');
    expect(rowFileName('com10')).toBe('com10.json');
    expect(rowFileName('oak-tree')).toBe('oak-tree.json');
    expect(rowFileName('a.b_c')).toBe('a.b_c.json');
    // Capitals would clash on a disk that ignores case; a leading dot or underscore is hidden.
    expect(rowFileName('Hello World')).toBe('%48ello%20%57orld.json');
    expect(rowFileName('_type')).toBe('%5Ftype.json');
    expect(rowFileName('.hidden')).toBe('%2Ehidden.json');
    expect(rowFileName('a/b')).toBe('a%2Fb.json');
    expect(rowFileName('café')).toBe('caf%C3%A9.json');
    expect(rowFileName('')).toBe('%00.json');
    // Two keys that differ only in case do not share a file.
    expect(rowFileName('Ab').toLowerCase()).not.toBe(rowFileName('ab').toLowerCase());
    const long = rowFileName('x'.repeat(300));
    expect(long.length).toBeLessThan(110);
    expect(long).not.toBe(rowFileName(`${'x'.repeat(299)}y`));
  });
});

describe('the files of a saved game', () => {
  it('has one file per row in a folder per type, and a _type.json for each type', async () => {
    const files = await folder();
    expect([...files.keys()]).toEqual(
      [
        'assets/files/' + hash(PNG) + '.png',
        'assets/manifest.json',
        'game.json',
        'items.item/12.json',
        'items.item/3.json',
        `items.item/${TYPE_FILE}`,
        `quests.quest/${TYPE_FILE}`,
        'settings/editor.json',
        'strings/fr.json',
        'words.word/%48ello%20%57orld.json',
        'words.word/%5Ftype.json',
        'words.word/_type.json',
        'words.word/caf%C3%A9.json',
        'words.word/hello_world.json',
      ].sort((a, b) => (a < b ? -1 : 1)),
    );
    expect(JSON.parse(files.get('items.item/_type.json')!.toString())).toEqual({
      key: 'id',
      module: 'items',
      schemaVersion: 1,
      type: 'items.item',
    });
    // A type with no rows is still there.
    expect(JSON.parse(files.get('quests.quest/_type.json')!.toString())).toMatchObject({
      type: 'quests.quest',
      schemaVersion: 2,
    });
  });

  it('writes the same bytes every time: sorted keys, two spaces, a final newline', async () => {
    const files = await folder();
    expect(files.get('items.item/3.json')!.toString()).toBe(
      '{\n  "id": 3,\n  "name": "item.a",\n  "tier": 1\n}\n',
    );
    // The same game with keys in another order gives the same files.
    const shuffled: GameData = {
      ...game,
      content: game.content.map((c) => ({
        ...c,
        rows: [...c.rows].reverse().map((r) => Object.fromEntries(Object.entries(r).reverse())),
      })),
    };
    const again = await buildTree({ ...input, game: shuffled });
    for (const f of again.files) expect(f.data.equals(files.get(f.path)!), f.path).toBe(true);
    // Changing one row changes that row's file and no other row's.
    const edited: GameData = {
      ...game,
      content: game.content.map((c) =>
        c.type === 'items.item'
          ? { ...c, rows: c.rows.map((r) => (r.id === 3 ? { ...r, tier: 9 } : r)) }
          : c,
      ),
    };
    const changed = (await buildTree({ ...input, game: edited })).files
      .filter((f) => !f.data.equals(files.get(f.path) ?? Buffer.alloc(0)))
      .map((f) => f.path);
    expect(changed).toEqual(['items.item/3.json']);
  });

  it('reads back the same game, and says what is wrong with a damaged folder', async () => {
    const files = await folder();
    const read = readTree(files);
    expect(read.issues).toEqual([]);
    expect(read.info).toMatchObject({ format: 1, world: 'opening', contentVersion: 4 });
    expect(read.game.content.find((c) => c.type === 'items.item')!.rows.map((r) => r.id)).toEqual([
      3, 12,
    ]);
    expect(read.game.content.find((c) => c.type === 'words.word')!.rows).toHaveLength(4);
    expect(read.game.strings).toEqual(game.strings);
    expect(read.game.settings).toEqual(game.settings);
    expect(read.game.assets[0]!.hash).toBe(hash(PNG));
    expect(read.library[0]).toMatchObject({ name: 'Meadow', tags: ['tiles'] });

    const problem = (change: (m: Map<string, Buffer>) => void) => {
      const copy = new Map(files);
      change(copy);
      return readTree(copy).issues.filter((i) => i.severity === 'error');
    };
    // A row in a file its key does not name.
    expect(problem((m) => m.set('items.item/7.json', m.get('items.item/3.json')!))).toEqual([
      expect.objectContaining({ path: 'items.item/7.json' }),
    ]);
    // A file that is not JSON; a missing type file; a folder named for another type.
    expect(problem((m) => m.set('items.item/3.json', Buffer.from('{ no')))[0]!.message).toMatch(
      /not valid JSON/,
    );
    expect(problem((m) => m.delete('items.item/_type.json'))[0]!.message).toMatch(
      /what content type/,
    );
    expect(
      problem((m) =>
        m.set(
          'items.item/_type.json',
          Buffer.from('{"type":"x.y","module":"x","schemaVersion":1,"key":"id"}'),
        ),
      )[0]!.message,
    ).toMatch(/is for x\.y/);
    // A missing game.json, a newer format, a changed asset and a missing asset.
    expect(problem((m) => m.delete('game.json'))[0]!.message).toMatch(/not a game folder/);
    expect(problem((m) => m.set('game.json', Buffer.from('{"format":99}')))[0]!.message).toMatch(
      /newer engine/,
    );
    expect(
      problem((m) => m.set(`assets/files/${hash(PNG)}.png`, Buffer.from('changed')))[0]!.message,
    ).toMatch(/does not match its hash/);
    expect(problem((m) => m.delete(`assets/files/${hash(PNG)}.png`))[0]!.message).toMatch(
      /missing/,
    );
  });

  it('refuses a content type with an odd name instead of writing outside the folder', async () => {
    await expect(
      buildTree({
        ...input,
        game: { ...game, content: [{ type: '../evil', module: 'x', schemaVersion: 1, rows: [] }] },
      }),
    ).rejects.toThrow(/odd name/);
    await expect(
      buildTree({
        ...input,
        game: { ...game, content: [{ type: 'strings', module: 'x', schemaVersion: 1, rows: [] }] },
      }),
    ).rejects.toThrow(/odd name/);
  });
});

describe('the zip', () => {
  it('holds every file with the same bytes', async () => {
    const files = (await buildTree(input)).files;
    const zip = unzipSync(
      new Uint8Array(makeZip(files.map((f) => ({ path: `game/opening/${f.path}`, data: f.data })))),
    );
    expect(Object.keys(zip)).toHaveLength(files.length);
    for (const f of files) {
      expect(Buffer.from(zip[`game/opening/${f.path}`]!).equals(f.data)).toBe(true);
    }
  });
});

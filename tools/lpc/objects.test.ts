import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import type { ObjectAtlas } from '@mmorpg/shared';
import { buildObjects, type ObjectRecipe } from './objects.js';

const PUBLIC = resolve(import.meta.dirname, '../../packages/client-web/public/assets/lpc-objects');

/**
 * A 64x64 sheet with one tree: a 20-wide trunk over columns 20-39, rows 10-39, with a
 * translucent shadow under it (rows 30-49, columns 10-49) that the trunk covers; and a
 * 12x16 opaque plank at 52,0.
 */
function sheet(): PNG {
  const png = new PNG({ width: 64, height: 64 });
  const set = (x: number, y: number, c: number[]) => png.data.set(c, (y * 64 + x) * 4);
  for (let y = 30; y < 50; y++) for (let x = 10; x < 50; x++) set(x, y, [0, 0, 0, 60]);
  for (let y = 10; y < 40; y++) for (let x = 20; x < 40; x++) set(x, y, [120, 80, 40, 255]);
  for (let y = 0; y < 16; y++) for (let x = 52; x < 64; x++) set(x, y, [150, 100, 60, 255]);
  return png;
}

async function withPack<T>(run: (packs: string, out: string) => Promise<T>): Promise<T> {
  const packs = await mkdtemp(join(tmpdir(), 'packs-'));
  const out = await mkdtemp(join(tmpdir(), 'objects-'));
  try {
    await mkdir(join(packs, 'p'));
    await writeFile(join(packs, 'p', 'a.png'), PNG.sync.write(sheet()));
    await writeFile(join(packs, 'p', 'CREDITS.txt'), 'Ada drew the tree.\n');
    await writeFile(
      join(packs, 'p', 'pack.json'),
      JSON.stringify({
        title: 'P',
        url: 'https://example.org/p',
        authors: ['Ada'],
        licenses: ['CC-BY-SA 3.0'],
        files: ['a.png', 'CREDITS.txt'],
        creditFiles: ['CREDITS.txt'],
      }),
    );
    return await run(packs, out);
  } finally {
    await rm(packs, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  }
}

const recipe = (objects: ObjectRecipe['objects']): ObjectRecipe => ({
  name: 'test-objects',
  width: 128,
  objects,
});
const tree = { label: 'Tree', kind: 'tree', pack: 'p', file: 'a.png', x: 0, y: 0, w: 52, h: 64 };

describe('object atlas', () => {
  it('splits an object into its upright part and its flat shadow, standing on its trunk', async () => {
    await withPack(async (packs, out) => {
      const atlas = await buildObjects(
        recipe({
          tree,
          plank: { ...tree, label: 'Plank', kind: 'bridge', x: 52, w: 12, h: 16, flat: true },
        }),
        packs,
        out,
      );
      const t = atlas.objects.tree!;
      // Trimmed to columns 10-49 and rows 10-49: the trunk ends 30 rows down, at its middle.
      expect(t.foot).toEqual({ x: 20, y: 30 });
      expect(t.sprite).toMatchObject({ w: 40, h: 30 });
      expect(t.shadow).toMatchObject({ w: 40, h: 40 });
      expect(atlas.objects.plank).toMatchObject({ flat: true, sprite: { w: 12, h: 16 } });
      const png = PNG.sync.read(readFileSync(join(out, 'test-objects.png')));
      const at = (r: { x: number; y: number }, x: number, y: number) => [
        ...png.data.subarray(
          ((r.y + y) * png.width + r.x + x) * 4,
          ((r.y + y) * png.width + r.x + x) * 4 + 4,
        ),
      ];
      expect(at(t.sprite, 20, 25)).toEqual([120, 80, 40, 255]); // the trunk
      expect(at(t.sprite, 2, 25)).toEqual([0, 0, 0, 0]); // the shadow left the upright part
      expect(at(t.shadow!, 2, 25)).toEqual([0, 0, 0, 60]);
      // Under the trunk the shadow is filled in, so laid flat it has no hole.
      expect(at(t.shadow!, 20, 25)).toEqual([0, 0, 0, 60]);
      expect(at(t.shadow!, 20, 5)).toEqual([0, 0, 0, 0]); // above the shadow: nothing
      const credits = await readFile(join(out, 'CREDITS.md'), 'utf8');
      expect(credits).toContain('**Ada** (CC-BY-SA 3.0)');
      expect(credits).toContain('Used for: Tree, Plank');
      expect(credits).toContain('`credits/p/CREDITS.txt`');
      expect(await readFile(join(out, 'credits', 'p', 'CREDITS.txt'), 'utf8')).toBe(
        'Ada drew the tree.\n',
      );
    });
  });

  it('carries what glows into the atlas, with the light and beam it gives (B2.17)', async () => {
    await withPack(async (packs, out) => {
      // The top of the trunk glows (rows 10-14 of the sheet); the tree lights the ground.
      const light = { radius: 64, color: '#ffd8b0', intensity: 1 };
      const shaft = { length: 2, width: 16, intensity: 0.3 };
      const atlas = await buildObjects(
        recipe({
          tree: { ...tree, glow: { x: 20, y: 10, w: 20, h: 5, strength: 2 }, light, shaft },
        }),
        packs,
        out,
      );
      const t = atlas.objects.tree!;
      // Trimmed at column 10, row 10: the glow keeps its place on the sprite in the atlas.
      expect(t.glow).toEqual({ x: t.sprite.x + 10, y: t.sprite.y, w: 20, h: 5, strength: 2 });
      expect(t).toMatchObject({ light, shaft });
      // A flat object (a glowing plank in the floor) keeps its glow and lights too.
      const flat = await buildObjects(
        recipe({
          plank: {
            ...tree,
            label: 'Plank',
            kind: 'bridge',
            x: 52,
            w: 12,
            h: 16,
            flat: true,
            glow: { x: 54, y: 4, w: 8, h: 8, strength: 1 },
            light,
          },
        }),
        packs,
        out,
      );
      const plank = flat.objects.plank!;
      expect(plank).toMatchObject({ flat: true, light });
      expect(plank.glow).toEqual({
        x: plank.sprite.x + 2,
        y: plank.sprite.y + 4,
        w: 8,
        h: 8,
        strength: 1,
      });
      await expect(
        buildObjects(
          recipe({ tree: { ...tree, glow: { x: 20, y: 45, w: 20, h: 5, strength: 1 } } }),
          packs,
          out,
        ),
      ).rejects.toThrow(/below its foot/);
    });
  });

  it('refuses rectangles outside the image, empty ones and unlisted files', async () => {
    await withPack(async (packs, out) => {
      await expect(buildObjects(recipe({ tree: { ...tree, w: 80 } }), packs, out)).rejects.toThrow(
        /outside/,
      );
      await expect(
        buildObjects(recipe({ tree: { ...tree, x: 0, y: 52, w: 8, h: 8 } }), packs, out),
      ).rejects.toThrow(/empty/);
      await expect(
        buildObjects(recipe({ tree: { ...tree, file: 'b.png' } }), packs, out),
      ).rejects.toThrow(/not listed/);
    });
  });

  it('credits every object the client ships', () => {
    const atlas = JSON.parse(
      readFileSync(join(PUBLIC, 'demo-objects.json'), 'utf8'),
    ) as ObjectAtlas;
    const credits = readFileSync(join(PUBLIC, 'CREDITS.md'), 'utf8');
    expect(Object.keys(atlas.objects).length).toBeGreaterThan(20);
    for (const [id, o] of Object.entries(atlas.objects)) {
      const pack = atlas.packs[o.pack];
      expect(pack, id).toBeDefined();
      expect(pack!.authors.length, id).toBeGreaterThan(0);
      expect(pack!.licenses.length, id).toBeGreaterThan(0);
      expect(credits, id).toContain(o.label);
    }
  });
});

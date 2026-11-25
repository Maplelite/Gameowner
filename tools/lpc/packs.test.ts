import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { packProblems, parseOgaPage, readPack } from './packs.js';
import { buildTileset, tileCredits } from './tiles.js';

const PACKS = resolve(import.meta.dirname, '../../assets/lpc-packs');
const INBOX = resolve(import.meta.dirname, '../../assets/lpc-inbox');

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

/** A trimmed OpenGameArt art page with the fields the parser reads. */
const PAGE = `
<div class="field field-name-title field-type-ds"><div class="field-items"><div class="field-item even"><h2>LPC Thing &amp; More</h2></div></div></div>
<div class="field field-name-author-submitter field-type-ds"><a href="/users/ada">Ada</a></div>
<div class="field field-name-field-art-attribution"><div class="field-items"><div class="field-item even">Credit Ada and <b>Bo</b>.</div></div></div>
<div class="field field-name-field-art-files"><a href="https://opengameart.org/sites/default/files/thing.png">thing.png</a>
<a href="https://opengameart.org/sites/default/files/thing.zip">thing.zip</a></div>
<div class="field field-name-field-art-licenses"><div class='license-name'>CC-BY-SA 3.0</div><div class='license-name'>GPL 3.0</div></div>
<div class="field field-name-field-art-collections"><a href="https://opengameart.org/sites/default/files/other.png">not a pack file</a></div>`;

describe('art packs', () => {
  it('reads title, submitter, licenses, attribution and files from an OpenGameArt page', () => {
    expect(parseOgaPage(PAGE, 'https://opengameart.org/content/thing')).toEqual({
      title: 'LPC Thing & More',
      submitter: 'Ada',
      licenses: ['CC-BY-SA 3.0', 'GPL 3.0'],
      attribution: 'Credit Ada and Bo .',
      files: [
        'https://opengameart.org/sites/default/files/thing.png',
        'https://opengameart.org/sites/default/files/thing.zip',
      ],
    });
  });

  it('refuses a pack without a license or authors', () => {
    expect(packProblems({ title: 't', url: 'u', authors: [], licenses: [], files: [] })).toEqual([
      'no license',
      'no authors',
    ]);
  });

  it('every pack in the drop folder is credited and lists every image it holds', async () => {
    const dirs = (await readdir(PACKS, { withFileTypes: true })).filter((e) => e.isDirectory());
    expect(dirs.length).toBeGreaterThan(0);
    for (const d of dirs) {
      const dir = join(PACKS, d.name);
      const pack = await readPack(dir);
      for (const f of pack.files) expect(existsSync(join(dir, f)), `${d.name}/${f}`).toBe(true);
      const images = (await walk(dir))
        .map((p) => relative(dir, p).split(sep).join('/'))
        .filter((p) => p.endsWith('.png'));
      for (const img of images) expect(pack.files, `${d.name}: ${img}`).toContain(img);
    }
  });

  it('keeps uncredited uploads in the inbox, each with a review note and its images listed', async () => {
    const dirs = (await readdir(INBOX, { withFileTypes: true })).filter((e) => e.isDirectory());
    for (const d of dirs) {
      const dir = join(INBOX, d.name);
      const pack = JSON.parse(readFileSync(join(dir, 'pack.json'), 'utf8')) as {
        review?: string;
        files: string[];
      };
      expect(pack.review, d.name).toBeTruthy();
      await expect(readPack(dir)).rejects.toThrow(/waiting for review/);
      const images = (await walk(dir))
        .map((p) => relative(dir, p).split(sep).join('/'))
        .filter((p) => p.endsWith('.png'));
      for (const img of images) expect(pack.files, `${d.name}: ${img}`).toContain(img);
    }
  });

  it('builds a tileset from pack cells, lays cells over others, and refuses cells outside the image or unlisted files', async () => {
    const packs = await mkdtemp(join(tmpdir(), 'packs-'));
    const out = await mkdtemp(join(tmpdir(), 'tiles-'));
    try {
      await mkdir(join(packs, 'p'));
      const png = new PNG({ width: 64, height: 32 });
      for (let i = 0; i < png.data.length; i += 4) {
        const right = (i / 4) % 64 >= 32;
        png.data.set(right ? [0, 0, 255, 255] : [255, 0, 0, 255], i);
      }
      await writeFile(join(packs, 'p', 'a.png'), PNG.sync.write(png));
      await writeFile(
        join(packs, 'p', 'pack.json'),
        JSON.stringify({
          title: 'P',
          url: 'u',
          authors: ['Ada'],
          licenses: ['CC0'],
          files: ['a.png'],
        }),
      );
      const recipe = (tiles: Record<string, { x: number; y: number; file?: string }>) => ({
        name: 'demo',
        columns: 2,
        rows: 2,
        cellPx: 32,
        tiles: Object.fromEntries(
          Object.entries(tiles).map(([id, t]) => [
            id,
            { label: `t${id}`, pack: 'p', file: t.file ?? 'a.png', x: t.x, y: t.y },
          ]),
        ),
      });
      const built = await buildTileset(
        recipe({ 1: { x: 32, y: 0 }, 4: { x: 0, y: 0 } }),
        packs,
        out,
      );
      expect(built.tiles).toEqual({ 1: { label: 't1', pack: 'p' }, 4: { label: 't4', pack: 'p' } });
      const atlas = PNG.sync.read(readFileSync(join(out, 'demo.png')));
      const at = (x: number, y: number) => [
        ...atlas.data.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4),
      ];
      expect(at(5, 5)).toEqual([0, 0, 255, 255]); // tile 1: the blue cell
      expect(at(37, 37)).toEqual([255, 0, 0, 255]); // tile 4: the red cell
      expect(at(37, 5)).toEqual([0, 0, 0, 0]); // tile 2: empty
      await expect(buildTileset(recipe({ 1: { x: 48, y: 0 } }), packs, out)).rejects.toThrow(
        /outside/,
      );
      await expect(
        buildTileset(recipe({ 1: { x: 0, y: 0, file: 'b.png' } }), packs, out),
      ).rejects.toThrow(/not listed/);
      // A door laid over a wall (B2.18): the blue cell, half past the image's foot, over the
      // red cell of another pack, which is credited too.
      await mkdir(join(packs, 'q'));
      await writeFile(join(packs, 'q', 'a.png'), PNG.sync.write(png));
      await writeFile(
        join(packs, 'q', 'pack.json'),
        JSON.stringify({
          title: 'Q',
          url: 'v',
          authors: ['Grace'],
          licenses: ['CC-BY 4.0'],
          files: ['a.png'],
        }),
      );
      const layered = await buildTileset(
        {
          ...recipe({}),
          tiles: {
            1: {
              label: 'door',
              pack: 'p',
              file: 'a.png',
              x: 32,
              y: 16,
              under: { pack: 'q', file: 'a.png', x: 0, y: 0 },
            },
          },
        },
        packs,
        out,
      );
      expect(layered.tiles[1]).toEqual({ label: 'door', pack: 'p', under: 'q' });
      const credits = tileCredits(layered);
      expect(credits).toContain('## Q\n\n- **Grace** (CC-BY 4.0)\n  - v\n  - Used for: door');
      expect(credits).toContain('## P\n\n- **Ada** (CC0)\n  - u\n  - Used for: door');
      const door = PNG.sync.read(readFileSync(join(out, 'demo.png')));
      const px = (x: number, y: number) => [
        ...door.data.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4),
      ];
      expect(px(5, 5)).toEqual([0, 0, 255, 255]);
      expect(px(5, 25)).toEqual([255, 0, 0, 255]);
      await expect(
        buildTileset(
          {
            ...recipe({}),
            tiles: {
              1: {
                label: 'x',
                pack: 'p',
                file: 'a.png',
                x: 0,
                y: 0,
                under: { pack: 'p', file: 'a.png', x: 48, y: 0 },
              },
            },
          },
          packs,
          out,
        ),
      ).rejects.toThrow(/outside/);
    } finally {
      await rm(packs, { recursive: true, force: true });
      await rm(out, { recursive: true, force: true });
    }
  });
});

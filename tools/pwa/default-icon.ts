import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';

/**
 * Makes the app icon a game has until its owner picks one (B9.3): one item picture from the
 * credited LPC item sheet (the red heater shield, 32 px cell column 3, row 1), cut to its
 * outline, scaled up by whole pixels so it stays crisp, and set on the plain Classic dark
 * window colour. Nothing is drawn: the pixels are the pack's. Run it with
 * `pnpm tsx tools/pwa/default-icon.ts`; the result is committed in modules/editor/assets
 * with its credit in that folder's CREDITS.md.
 */
const ROOT = resolve(import.meta.dirname, '../..');
const SHEET = resolve(ROOT, 'packages/client-web/public/assets/lpc-items/items.png');
const OUT = resolve(ROOT, 'modules/editor/assets/default-app-icon.png');
const CELL = { col: 3, row: 1, size: 32 };
const BACKGROUND = [0x0e, 0x10, 0x16, 0xff] as const;
const SIZE = 512;

const sheet = PNG.sync.read(readFileSync(SHEET));
const at = (x: number, y: number) => (sheet.width * y + x) * 4;
let [minX, minY, maxX, maxY] = [CELL.size, CELL.size, -1, -1];
for (let y = 0; y < CELL.size; y++) {
  for (let x = 0; x < CELL.size; x++) {
    if (sheet.data[at(CELL.col * CELL.size + x, CELL.row * CELL.size + y) + 3]! > 0) {
      [minX, minY] = [Math.min(minX, x), Math.min(minY, y)];
      [maxX, maxY] = [Math.max(maxX, x), Math.max(maxY, y)];
    }
  }
}
const [w, h] = [maxX - minX + 1, maxY - minY + 1];
// The whole-pixel scale that leaves a tenth of the icon free on each side.
const scale = Math.floor((SIZE * 0.8) / Math.max(w, h));
const left = Math.floor((SIZE - w * scale) / 2);
const top = Math.floor((SIZE - h * scale) / 2);
const out = new PNG({ width: SIZE, height: SIZE });
for (let i = 0; i < SIZE * SIZE; i++) out.data.set(BACKGROUND, i * 4);
for (let y = 0; y < h * scale; y++) {
  for (let x = 0; x < w * scale; x++) {
    const from = at(
      CELL.col * CELL.size + minX + Math.floor(x / scale),
      CELL.row * CELL.size + minY + Math.floor(y / scale),
    );
    const a = sheet.data[from + 3]! / 255;
    const to = ((top + y) * SIZE + left + x) * 4;
    for (let c = 0; c < 3; c++) {
      out.data[to + c] = Math.round(sheet.data[from + c]! * a + out.data[to + c]! * (1 - a));
    }
  }
}
writeFileSync(OUT, PNG.sync.write(out));
console.log(`${OUT}: ${w}x${h} cut, scale ${scale}`);

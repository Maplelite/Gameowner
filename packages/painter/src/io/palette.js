// Palette presets and .gpl (GIMP) / .hex (Lospec) palette files.
import { fromHex, toHex, rgba, red, green, blue } from '../core/color.js';

const hexList = (s) => s.trim().split(/\s+/).map(fromHex);

// Well-known public palettes, as published (lospec.com).
export const PALETTE_PRESETS = {
  'DB16': hexList('140c1c 442434 30346d 4e4a4e 854c30 346524 d04648 757161 597dce d27d2c 8595a1 6daa2c d2aa99 6dc2ca dad45e deeed6'),
  'DB32': hexList('000000 222034 45283c 663931 8f563b df7126 d9a066 eec39a fbf236 99e550 6abe30 37946e 4b692f 524b24 323c39 3f3f74 306082 5b6ee1 639bff 5fcde4 cbdbfc ffffff 9badb7 847e87 696a6a 595652 76428a ac3232 d95763 d77bba 8f974a 8a6f30'),
  'PICO-8': hexList('000000 1d2b53 7e2553 008751 ab5236 5f574f c2c3c7 fff1e8 ff004d ffa300 ffec27 00e436 29adff 83769c ff77a8 ffccaa'),
  'Endesga 32': hexList('be4a2f d77643 ead4aa e4a672 b86f50 733e39 3e2731 a22633 e43b44 f77622 feae34 fee761 63c74d 3e8948 265c42 193c3e 124e89 0099db 2ce8f5 ffffff c0cbdc 8b9bb4 5a6988 3a4466 262b44 181425 ff0044 68386c b55088 f6757a e8b796 c28569'),
  'Game Boy': hexList('0f380f 306230 8bac0f 9bbc0f'),
  'Sweetie 16': hexList('1a1c2c 5d275d b13e53 ef7d57 ffcd75 a7f070 38b764 257179 29366f 3b5dc9 41a6f6 73eff7 f4f4f4 94b0c2 566c86 333c57'),
  'Grayscale 8': hexList('000000 242424 494949 6d6d6d 929292 b6b6b6 dbdbdb ffffff'),
};

export function parseHexPalette(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith(';') || s.startsWith('//')) continue;
    const c = fromHex(s.split(/\s+/)[0]);
    if (c !== null) out.push(c);
  }
  return out;
}

export function exportHexPalette(colors) {
  return colors.map((c) => toHex(c).slice(1)).join('\n') + '\n';
}

export function parseGpl(text) {
  const lines = String(text).split(/\r?\n/);
  if (!/^GIMP Palette/i.test(lines[0]?.trim() || '')) throw new Error('Not a GIMP palette (.gpl) file');
  const out = [];
  let name = '';
  for (const line of lines.slice(1)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const m = /^Name:\s*(.*)$/i.exec(s);
    if (m) { name = m[1]; continue; }
    if (/^Columns:/i.test(s)) continue;
    const parts = s.split(/\s+/);
    if (parts.length >= 3 && parts.slice(0, 3).every((p) => /^\d+$/.test(p))) {
      const [r, g, b] = parts.slice(0, 3).map(Number);
      const a = 255;
      out.push(rgba(r, g, b, a));
    }
  }
  out.name = name;
  return out;
}

export function exportGpl(colors, name = 'Palette') {
  let s = `GIMP Palette\nName: ${name}\nColumns: 8\n#\n`;
  for (const c of colors) {
    const r = red(c), g = green(c), b = blue(c);
    s += `${String(r).padStart(3)} ${String(g).padStart(3)} ${String(b).padStart(3)}\t${toHex(c).slice(1)}\n`;
  }
  return s;
}

// Load a palette from a filename + text, by extension.
export function parsePaletteFile(name, text) {
  if (/\.gpl$/i.test(name)) return parseGpl(text);
  return parseHexPalette(text);
}

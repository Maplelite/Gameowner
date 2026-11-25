// Sprite sheet export with Aseprite-style JSON (hash or array).
import { PixelImage } from '../core/image.js';
import { toHex } from '../core/color.js';
import { slicesJson } from '../core/slices.js';

export const SHEET_TYPES = ['horizontal', 'vertical', 'rows', 'columns', 'packed'];

/**
 * opts: { type, columns, padding (border around each frame), spacing, json: 'hash'|'array',
 *         image: 'sprite.png', name: 'sprite', tag (only that tag's frames), layer (only one layer id) }
 */
export function buildSpriteSheet(sprite, opts = {}) {
  const type = opts.type || 'horizontal';
  const spacing = opts.spacing || 0;
  const pad = opts.padding || 0;
  const tag = opts.tag ? sprite.tags.find((t) => t.name === opts.tag) : null;
  const frames = [];
  for (let f = tag ? tag.from : 0; f <= (tag ? tag.to : sprite.frames.length - 1); f++) frames.push(f);
  const n = frames.length;
  const fw = sprite.width + pad * 2, fh = sprite.height + pad * 2;
  let cols, rows;
  if (type === 'horizontal') { cols = n; rows = 1; }
  else if (type === 'vertical') { cols = 1; rows = n; }
  else if (type === 'columns') { rows = opts.rows || Math.ceil(Math.sqrt(n)); cols = Math.ceil(n / rows); }
  else { cols = opts.columns || Math.ceil(Math.sqrt(n)); rows = Math.ceil(n / cols); }
  const W = cols * fw + (cols - 1) * spacing, H = rows * fh + (rows - 1) * spacing;
  const sheet = new PixelImage(Math.max(1, W), Math.max(1, H));
  const name = opts.name || 'sprite';
  const entries = [];
  frames.forEach((f, i) => {
    const col = type === 'columns' ? Math.floor(i / rows) : i % cols;
    const row = type === 'columns' ? i % rows : Math.floor(i / cols);
    const x = col * (fw + spacing), y = row * (fh + spacing);
    const img = sprite.renderFrame(f, opts.layer != null ? { onlyLayer: opts.layer } : {});
    sheet.paste(img, x + pad, y + pad);
    entries.push({
      filename: `${name} ${f}.aseprite`,
      frame: { x: x + pad, y: y + pad, w: sprite.width, h: sprite.height },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: sprite.width, h: sprite.height },
      sourceSize: { w: sprite.width, h: sprite.height },
      duration: sprite.frames[f].duration,
    });
  });
  const meta = {
    app: 'https://github.com/Maplelite/pixeleditor',
    version: '1.0',
    image: opts.image || `${name}.png`,
    format: 'RGBA8888',
    size: { w: sheet.width, h: sheet.height },
    scale: '1',
    frameTags: sprite.tags
      .filter((t) => !tag || t === tag)
      .map((t) => ({
        name: t.name,
        from: t.from - (tag ? tag.from : 0),
        to: t.to - (tag ? tag.from : 0),
        direction: t.direction,
        color: toHex(t.color ?? 0xff000000) + 'ff',
        ...(t.repeat ? { repeat: String(t.repeat) } : {}),
      })),
    layers: sprite.layers.map((l) => ({
      name: l.name,
      opacity: l.opacity,
      blendMode: l.blendMode,
    })),
    slices: slicesJson(sprite.slices, toHex),
  };
  let jsonFrames;
  if (opts.json === 'array') jsonFrames = entries;
  else {
    jsonFrames = {};
    for (const e of entries) { const { filename, ...rest } = e; jsonFrames[filename] = rest; }
  }
  return { image: sheet, json: { frames: jsonFrames, meta } };
}

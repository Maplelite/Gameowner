// Drives KichiCreator Painter in a real browser (Chromium via Playwright) and checks that
// drawing, shortcuts, selections, layers, frames, files, GitHub saving, autosave and
// the layout work. Run with `npm run test:browser`.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { serve } from '../../tools/serve.js';
import { readAseprite } from '../../src/io/aseprite.js';
import { decodeGIF } from '../helpers.js';
import { fakeKichi } from '../support/fake-kichi.js';
import { encodePNG as encodePNGNode } from '../../src/io/png.js';
import { PixelImage as NodeImage } from '../../src/core/image.js';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright')); }

const results = [];
async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push(['ok', name]);
    console.log(`ok - ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    results.push(['fail', name]);
    console.log(`not ok - ${name}\n  ${String(e.stack || e).split('\n').slice(0, 24).join('\n  ')}`);
  }
}

// In-memory GitHub contents API.
function fakeGitHub() {
  const files = new Map();
  let n = 0;
  const handle = async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const method = req.method();
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: { 'access-control-allow-origin': '*' } });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,PUT' } });
    if (req.headers().authorization !== 'Bearer test-token') return json(401, { message: 'Bad credentials' });
    const p = u.pathname;
    if (p === '/user') return json(200, { login: 'pixel-tester' });
    if (p === '/user/repos') return json(200, [{ full_name: 'pixel-tester/art', permissions: { push: true } }]);
    let m = /^\/repos\/[^/]+\/[^/]+$/.exec(p);
    if (m) return json(200, { default_branch: 'main' });
    if (/\/branches$/.test(p)) return json(200, [{ name: 'main' }]);
    m = /^\/repos\/([^/]+)\/([^/]+)\/contents\/?(.*)$/.exec(p);
    if (!m) return json(404, { message: 'Not Found' });
    const path = decodeURIComponent(m[3]);
    if (method === 'GET') {
      if (files.has(path)) { const f = files.get(path); return json(200, { type: 'file', sha: f.sha, content: f.content, encoding: 'base64' }); }
      const prefix = path ? path + '/' : '';
      const kids = [...files.keys()].filter((k) => k.startsWith(prefix));
      if (!kids.length && path) return json(404, { message: 'Not Found' });
      const seen = new Map();
      for (const k of kids) { const rest = k.slice(prefix.length).split('/'); seen.set(rest[0], rest.length > 1 ? 'dir' : 'file'); }
      return json(200, [...seen].map(([name, type]) => ({ name, type, path: prefix + name, sha: 'x', size: 1 })));
    }
    if (method === 'PUT') {
      const body = JSON.parse(req.postData());
      const ex = files.get(path);
      if (ex && body.sha !== ex.sha) return json(409, { message: 'does not match' });
      const sha = `sha-${++n}`;
      files.set(path, { content: body.content, sha, branch: body.branch, message: body.message });
      return json(ex ? 200 : 201, { content: { sha, html_url: 'https://github.com/x' }, commit: { sha: `c${n}` } });
    }
    return json(405, {});
  };
  return { files, handle };
}

const server = await serve(0);
const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, serviceWorkers: 'block' });
// Use the plain <input type=file> and download paths, which the test can drive.
await context.addInitScript(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
const gh = fakeGitHub();
await context.route('https://api.github.com/**', gh.handle);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  // 401, 404 and 412 answers from the fake APIs are expected (wrong token, new file, changed file).
  if (m.type() === 'error' && !/^Failed to load resource: the server responded with a status of (40[14]|412)/.test(m.text())) errors.push(m.text());
});

const state = (fn, arg) => page.evaluate(fn, arg);
const pixel = (x, y, frame) => state(([x, y, f]) => {
  const d = window.pixelStudio.app.doc;
  return d.sprite.renderFrame(f ?? d.frame).get(x, y) >>> 0;
}, [x, y, frame]);
async function screenPoint(x, y) {
  const box = await page.locator('#canvas').boundingBox();
  const v = await state(() => window.pixelStudio.app.doc.view);
  return [box.x + v.panX + (x + 0.5) * v.zoom, box.y + v.panY + (y + 0.5) * v.zoom];
}
async function drag(x0, y0, x1, y1, opts = {}) {
  const [a, b] = await screenPoint(x0, y0);
  const [c, d] = await screenPoint(x1, y1);
  await page.mouse.move(a, b);
  await page.mouse.down(opts);
  await page.mouse.move(c, d, { steps: opts.steps || 8 });
  await page.mouse.up(opts);
}
async function click(x, y, opts = {}) {
  const [a, b] = await screenPoint(x, y);
  await page.mouse.click(a, b, opts);
}
async function fillDialog(values) {
  for (const [name, value] of Object.entries(values)) {
    const el = page.locator(`.dialog [name="${name}"]`);
    const type = await el.evaluate((e) => (e.tagName === 'SELECT' ? 'select' : e.type));
    if (type === 'select') await el.selectOption(String(value));
    else if (type === 'checkbox') await el.setChecked(!!value);
    else await el.fill(String(value));
  }
}
const submit = () => page.locator('.dialog button[type=submit]').click();
// Press a shortcut that opens the file picker; on failure, say what the page looked like.
async function chooseWith(keys) {
  await page.locator('#statusbar').click();
  const fc = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.keyboard.press(keys);
  try { return await fc; } catch (e) {
    const why = await page.evaluate(() => ({ active: document.activeElement?.outerHTML.slice(0, 80), dialogs: document.querySelectorAll('.overlay').length, inputs: document.querySelectorAll('input[type=file]').length, menus: document.querySelectorAll('.menu-list,.ctx-menu,.tool-flyout').length }));
    throw new Error(`no file picker after ${keys}: ${JSON.stringify(why)}`);
  }
}
const BLACK = 0xff000000, WHITE = 0xffffffff, RED = 0xff0000ff >>> 0, BLUE = 0xffff0000 >>> 0;
const setFg = (c) => state((c) => { window.pixelStudio.app.fg = c; window.pixelStudio.app.emit('colors'); }, c);

await page.goto(base);
await page.waitForSelector('body.ready');

await step('starts with a blank 32×32 sprite and no errors', async () => {
  const s = await state(() => { const d = window.pixelStudio.app.doc; return [d.sprite.width, d.sprite.height, d.sprite.layers.length, d.sprite.frames.length]; });
  assert.deepEqual(s, [32, 32, 1, 1]);
  assert.deepEqual(errors, []);
});

await step('every tool and timeline icon loads', async () => {
  const urls = await state(() => [...new Set([...document.querySelectorAll('.ico')].map((e) => /url\("(.*)"\)/.exec(e.style.maskImage || e.style.webkitMaskImage)?.[1]))]);
  assert.ok(urls.length >= 25, `${urls.length} icons`);
  assert.equal(await page.locator('#toolbar .tool .ico').count(), 18);
  const bad = await state(async (list) => (await Promise.all(list.map(async (u) => { const r = await fetch(u); const t = await r.text(); return r.ok && t.includes('<svg') ? null : u; }))).filter(Boolean), urls);
  assert.deepEqual(bad, []);
});

await step('pencil draws, Ctrl+Z undoes and Ctrl+Y redoes', async () => {
  await page.keyboard.press('b');
  await drag(2, 2, 10, 2);
  assert.equal(await pixel(2, 2), BLACK);
  assert.equal(await pixel(10, 2), BLACK);
  assert.equal(await pixel(6, 2), BLACK);
  await page.keyboard.press('Control+z');
  assert.equal(await pixel(6, 2), 0);
  await page.keyboard.press('Control+y');
  assert.equal(await pixel(6, 2), BLACK);
});

await step('brush size, round brush and pixel-perfect option', async () => {
  await page.keyboard.press('=');
  await page.keyboard.press('=');
  assert.equal(await state(() => window.pixelStudio.app.opts.brushSize), 3);
  await click(20, 20);
  assert.equal(await pixel(19, 19), BLACK);
  assert.equal(await pixel(21, 21), BLACK);
  await page.keyboard.press('-'); await page.keyboard.press('-');
  await page.locator('[data-opt=pixelPerfect]').check();
  assert.equal(await state(() => window.pixelStudio.app.opts.pixelPerfect), true);
  await page.locator('[data-opt=pixelPerfect]').uncheck();
});

await step('mirror symmetry paints both halves', async () => {
  await page.locator('[data-opt=symmetryH]').check();
  await click(1, 28);
  assert.equal(await pixel(1, 28), BLACK);
  assert.equal(await pixel(30, 28), BLACK);
  await page.locator('[data-opt=symmetryH]').uncheck();
});

await step('rectangle (U), filled rectangle (U again), ellipse and line', async () => {
  await setFg(RED);
  await page.keyboard.press('u');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'rect');
  await drag(4, 6, 9, 10);
  assert.equal(await pixel(4, 6), RED);
  assert.equal(await pixel(9, 10), RED);
  assert.equal(await pixel(6, 8), 0, 'outline only');
  await page.keyboard.press('u');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'filled-rect');
  await drag(12, 6, 14, 8);
  assert.equal(await pixel(13, 7), RED);
  await page.keyboard.press('Shift+u');
  await drag(16, 6, 22, 12);
  assert.equal(await pixel(19, 6), RED);
  assert.equal(await pixel(19, 9), 0);
  await page.keyboard.press('l');
  await drag(24, 4, 30, 10);
  assert.equal(await pixel(27, 7), RED);
});

await step('bucket fill (G) fills the inside of the rectangle only', async () => {
  await setFg(WHITE);
  await page.keyboard.press('g');
  await click(6, 8);
  assert.equal(await pixel(6, 8), WHITE);
  assert.equal(await pixel(0, 0), 0);
});

await step('eyedropper (I) picks a colour; X swaps colours', async () => {
  await page.keyboard.press('i');
  await click(4, 6);
  assert.equal(await state(() => window.pixelStudio.app.fg >>> 0), RED);
  await page.keyboard.press('x');
  assert.equal(await state(() => window.pixelStudio.app.bg >>> 0), RED);
  await page.keyboard.press('x');
});

await step('rectangle selection, copy, paste, move and drop', async () => {
  await page.keyboard.press('m');
  await drag(4, 6, 9, 10);
  const b = await state(() => window.pixelStudio.app.doc.selection.bounds());
  assert.deepEqual(b, { x: 4, y: 6, w: 6, h: 5 });
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'move');
  assert.ok(await state(() => !!window.pixelStudio.app.doc.floating));
  await drag(5, 7, 5, 19);
  await page.keyboard.press('Enter');
  assert.ok(await state(() => !window.pixelStudio.app.doc.floating));
  assert.equal(await pixel(4, 18), RED);
  assert.equal(await pixel(6, 20), WHITE);
  assert.equal(await pixel(4, 6), RED, 'original stays');
  await page.keyboard.press('Control+d');
  assert.ok(await state(() => !window.pixelStudio.app.doc.selection));
});

await step('selection add (Shift) and subtract (Alt), magic wand, delete clears', async () => {
  await page.keyboard.press('m');
  await drag(0, 0, 3, 3);
  await page.keyboard.down('Shift');
  await drag(28, 0, 31, 3);
  await page.keyboard.up('Shift');
  assert.deepEqual(await state(() => window.pixelStudio.app.doc.selection.bounds()), { x: 0, y: 0, w: 32, h: 4 });
  await page.keyboard.down('Alt');
  await drag(0, 0, 31, 1);
  await page.keyboard.up('Alt');
  assert.deepEqual(await state(() => window.pixelStudio.app.doc.selection.bounds()), { x: 0, y: 2, w: 32, h: 2 });
  await page.keyboard.press('w');
  await click(6, 8);
  const sel = await state(() => window.pixelStudio.app.doc.selection.bounds());
  assert.deepEqual(sel, { x: 5, y: 7, w: 4, h: 3 });
  await page.keyboard.press('Delete');
  assert.equal(await pixel(6, 8), 0);
  await page.keyboard.press('Control+z');
  assert.equal(await pixel(6, 8), WHITE);
  await page.keyboard.press('Control+d');
});

await step('new brush from selection (Ctrl+B) stamps the selected pixels', async () => {
  await page.keyboard.press('m');
  await drag(4, 6, 5, 7);
  await page.keyboard.press('Control+b');
  assert.equal(await state(() => window.pixelStudio.app.opts.brushType), 'custom');
  await click(26, 26);
  assert.equal(await pixel(25, 25), RED);
  await page.locator('[data-opt=brushType]').selectOption('square');
});

await step('layers: new layer (Shift+N), blend mode and opacity, hide, merge down', async () => {
  await page.keyboard.press('Shift+n');
  assert.equal(await state(() => window.pixelStudio.app.doc.sprite.layers.length), 2);
  await page.keyboard.press('Shift+p');
  await fillDialog({ name: 'Shade', mode: 'multiply', opacity: 128 });
  await submit();
  const l = await state(() => { const x = window.pixelStudio.app.doc.layer; return [x.name, x.blendMode, x.opacity]; });
  assert.deepEqual(l, ['Shade', 'multiply', 128]);
  assert.ok(await page.locator('.lname', { hasText: 'Shade' }).isVisible());
  await page.keyboard.press('Shift+x');
  assert.equal(await state(() => window.pixelStudio.app.doc.layer.visible), false);
  await page.keyboard.press('Shift+x');
  await page.keyboard.press('Shift+4');
  assert.equal(await state(() => window.pixelStudio.app.doc.layer.opacity), 255);
  await state(() => { window.pixelStudio.run('mergeDown'); });
  assert.equal(await state(() => window.pixelStudio.app.doc.sprite.layers.length), 1);
});

await step('frames: Alt+N copies the frame, durations, tags, onion skin and playback', async () => {
  await page.keyboard.press('Alt+n');
  await page.keyboard.press('Alt+n');
  assert.equal(await state(() => window.pixelStudio.app.doc.sprite.frames.length), 3);
  assert.equal(await state(() => window.pixelStudio.app.doc.frame), 2);
  assert.equal(await pixel(4, 6, 2), RED);
  await page.keyboard.press('b');
  await setFg(BLACK);
  await click(0, 31);
  assert.equal(await pixel(0, 31, 2), BLACK);
  assert.equal(await pixel(0, 31, 0), 0);
  await page.keyboard.press('p');
  await fillDialog({ duration: 250 });
  await submit();
  assert.equal(await state(() => window.pixelStudio.app.doc.sprite.frames[2].duration), 250);
  await page.locator('.frame-head').nth(0).click();
  await page.locator('.frame-head').nth(2).click({ modifiers: ['Shift'] });
  await state(() => { window.pixelStudio.run('newTag'); });
  await fillDialog({ name: 'walk', direction: 'pingpong' });
  await submit();
  assert.deepEqual(await state(() => window.pixelStudio.app.doc.sprite.tags.map((t) => [t.name, t.from, t.to, t.direction])), [['walk', 0, 2, 'pingpong']]);
  assert.ok(await page.locator('.tag', { hasText: 'walk' }).isVisible());
  await page.keyboard.press('F3');
  assert.equal(await state(() => window.pixelStudio.app.view.onion), true);
  await page.keyboard.press('F3');
  await page.keyboard.press('Enter');
  assert.equal(await state(() => window.pixelStudio.app.doc.playing), true);
  await page.waitForTimeout(450);
  await page.keyboard.press('Enter');
  assert.equal(await state(() => window.pixelStudio.app.doc.playing), false);
  await page.keyboard.press('Home');
  assert.equal(await state(() => window.pixelStudio.app.doc.frame), 0);
  await page.keyboard.press('ArrowRight');
  assert.equal(await state(() => window.pixelStudio.app.doc.frame), 1);
});

await step('image edits: flip, outline, invert, hue/saturation, rotate, canvas and sprite size, trim', async () => {
  const before = await pixel(4, 6);
  await page.keyboard.press('Shift+h');
  assert.equal(await pixel(27, 6), before);
  await page.keyboard.press('Control+z');
  await state(() => { window.pixelStudio.run('invert'); });
  assert.equal(await pixel(4, 6), 0xffffff00 >>> 0);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+u');
  await fillDialog({ hue: 120 });
  await submit();
  assert.equal(await pixel(4, 6), 0xff00ff00 >>> 0);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Shift+o');
  await fillDialog({ color: '00ff00' });
  await submit();
  assert.equal(await pixel(3, 6), 0xff00ff00 >>> 0);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('c');
  await fillDialog({ width: 40, height: 32, anchor: 'left' });
  await submit();
  assert.equal(await state(() => window.pixelStudio.app.doc.sprite.width), 40);
  await page.keyboard.press('Control+Alt+i');
  await fillDialog({ lock: false, width: 80, height: 64 });
  await submit();
  assert.deepEqual(await state(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [80, 64]);
  assert.equal(await pixel(8, 12), RED);
  await state(() => { window.pixelStudio.run('rotateCanvas', 90); });
  assert.deepEqual(await state(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [64, 80]);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await state(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [32, 32]);
  await state(() => { window.pixelStudio.run('trim'); });
  const s = await state(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]);
  assert.ok(s[0] <= 32 && s[1] <= 32);
  await page.keyboard.press('Control+z');
});

await step('palette presets, .gpl import and export', async () => {
  await page.locator('#palette-panel select').selectOption('PICO-8');
  assert.equal(await state(() => window.pixelStudio.app.doc.sprite.palette.length), 16);
  assert.equal(await page.locator('.pal').count(), 16);
  await page.locator('#statusbar').click(); // keyboard focus on the page, not a field
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#palette-panel button', { hasText: 'Import' }).click();
  await (await chooser).setFiles({ name: 'two.gpl', mimeType: 'text/plain', buffer: Buffer.from('GIMP Palette\nName: Two\n#\n255 0 0\tred\n0 0 255\tblue\n') });
  await page.waitForFunction(() => window.pixelStudio.app.doc.sprite.palette.length === 2);
  await page.locator('#palette-panel button', { hasText: 'Export' }).click();
  const dl = page.waitForEvent('download');
  await submit();
  const text = await readFile(await (await dl).path(), 'utf8');
  assert.match(text, /^GIMP Palette/);
  assert.match(text, /255\s+0\s+0/);
  const sw = await page.locator('.pal').first().evaluate((e) => getComputedStyle(e).getPropertyValue('--c'));
  assert.match(sw, /rgba\(255,\s*0,\s*0/);
});

let asepriteBytes;
await step('Save As downloads an .aseprite file that matches the sprite', async () => {
  await page.keyboard.press('Control+Shift+s');
  await fillDialog({ name: 'hero.aseprite', where: 'file' });
  const dl = page.waitForEvent('download');
  await submit();
  const d = await dl;
  assert.equal(d.suggestedFilename(), 'hero.aseprite');
  asepriteBytes = await readFile(await d.path());
  const s = await readAseprite(new Uint8Array(asepriteBytes));
  assert.equal(s.frames.length, 3);
  assert.deepEqual(s.tags.map((t) => t.name), ['walk']);
  assert.equal(s.frames[2].duration, 250);
  assert.equal(s.renderFrame(2).get(0, 31), BLACK);
  assert.equal(s.renderFrame(0).get(4, 6), RED);
  assert.equal(await state(() => window.pixelStudio.app.doc.dirty), false);
});

await step('opens .aseprite and .png files into new tabs', async () => {
  await (await chooseWith('Control+o')).setFiles({ name: 'copy.aseprite', mimeType: 'application/octet-stream', buffer: asepriteBytes });
  await page.waitForFunction(() => window.pixelStudio.app.docs.length === 2);
  assert.equal(await state(() => window.pixelStudio.app.doc.name), 'copy');
  assert.equal(await pixel(0, 31, 2), BLACK);
  assert.equal(await page.locator('.tab').count(), 2);
  const fixture = await readFile(new URL('../fixtures/indexed.aseprite', import.meta.url));
  await (await chooseWith('Control+o')).setFiles({ name: 'indexed.aseprite', mimeType: 'application/octet-stream', buffer: fixture });
  await page.waitForFunction(() => window.pixelStudio.app.docs.length === 3);
  assert.equal(await state(() => window.pixelStudio.app.doc.sprite.width), 256);
  await page.keyboard.press('Control+Tab');
  assert.equal(await state(() => window.pixelStudio.app.doc.name), 'hero');
});

await step('exports a GIF and a sprite sheet with JSON', async () => {
  await state(() => { window.pixelStudio.run('exportGIF'); });
  await fillDialog({ scale: 2 });
  let dl = page.waitForEvent('download');
  await submit();
  const gif = decodeGIF(new Uint8Array(await readFile(await (await dl).path())));
  assert.deepEqual([gif.width, gif.height, gif.frames.length], [64, 64, 3]);
  assert.equal(gif.frames[2].delay, 25);
  await page.keyboard.press('Control+e');
  await fillDialog({ type: 'horizontal', json: 'hash' });
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  await submit();
  await page.waitForTimeout(500);
  assert.deepEqual(downloads.map((d) => d.suggestedFilename()).sort(), ['hero.json', 'hero.png']);
  const json = JSON.parse(await readFile(await downloads.find((d) => d.suggestedFilename() === 'hero.json').path(), 'utf8'));
  assert.deepEqual(json.meta.size, { w: 96, h: 32 });
  assert.equal(json.meta.frameTags[0].name, 'walk');
  assert.equal(json.frames['hero 2.aseprite'].duration, 250);
  dl = null;
});

await step('GitHub: sign in, save, re-save with Ctrl+S, browse and open', async () => {
  await page.locator('#gh-status').click();
  await fillDialog({ token: 'wrong' });
  await submit();
  await page.waitForSelector('.dialog-error:not(:empty)');
  assert.match(await page.locator('.dialog-error').textContent(), /Bad credentials/);
  await fillDialog({ token: 'test-token', remember: false });
  await submit();
  await page.waitForFunction(() => document.querySelector('#gh-status').textContent.includes('pixel-tester'));
  await page.keyboard.press('Control+Alt+s');
  await fillDialog({ repo: 'pixel-tester/art', branch: 'main', path: 'sprites/hero.aseprite', message: 'Add hero' });
  await submit();
  await page.waitForFunction(() => window.pixelStudio.app.doc.source?.type === 'github');
  const f1 = gh.files.get('sprites/hero.aseprite');
  assert.equal(f1.message, 'Add hero');
  assert.equal(f1.branch, 'main');
  const saved = await readAseprite(new Uint8Array(Buffer.from(f1.content, 'base64')));
  assert.equal(saved.frames.length, 3);
  // Change and re-save with Ctrl+S: uses the stored sha, no dialog.
  await page.keyboard.press('b');
  await click(31, 0);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.pixelStudio.app.doc.source.sha === 'sha-2');
  assert.equal(await page.locator('.dialog').count(), 0);
  const again = await readAseprite(new Uint8Array(Buffer.from(gh.files.get('sprites/hero.aseprite').content, 'base64')));
  assert.equal(again.renderFrame(1).get(31, 0), BLACK);
  // Open it from GitHub through the browser dialog.
  await page.keyboard.press('Control+Alt+o');
  // It opens in the folder last saved to; go up to the root and back down.
  await page.locator('.gh-entry', { hasText: '..' }).click();
  await page.locator('.gh-entry', { hasText: 'sprites' }).click();
  await page.locator('.gh-entry', { hasText: 'hero.aseprite' }).click();
  await page.waitForFunction(() => window.pixelStudio.app.docs.length === 4);
  const src = await state(() => window.pixelStudio.app.doc.source);
  assert.deepEqual([src.repo, src.branch, src.path, src.sha], ['pixel-tester/art', 'main', 'sprites/hero.aseprite', 'sha-2']);
  const info = await state(() => { const d = window.pixelStudio.app.doc; return { name: d.name, frames: d.sprite.frames.length, frame: d.frame, px: [0, 1, 2].map((f) => d.sprite.renderFrame(f).get(31, 0) >>> 0) }; });
  assert.equal(await pixel(31, 0, 1), BLACK, JSON.stringify(info));
});

await step('autosave restores open sprites after a reload', async () => {
  await page.keyboard.press('b');
  await click(15, 15);
  const n = await state(() => window.pixelStudio.app.docs.length);
  await page.waitForTimeout(1600);
  await page.reload();
  await page.waitForSelector('body.ready');
  assert.equal(await state(() => window.pixelStudio.app.docs.length), n);
  const names = await state(() => window.pixelStudio.app.docs.map((d) => d.name));
  assert.deepEqual(names, ['hero', 'copy', 'indexed', 'hero']);
  const restored = await state(() => { const d = window.pixelStudio.app.docs[3]; return [d.source?.repo, d.sprite.renderFrame(0).get(15, 15) >>> 0]; });
  assert.deepEqual(restored, ['pixel-tester/art', BLACK]);
});

await step('New dialog, then spray, contour, gradient, text, lasso, ellipse marquee, zoom, hand and tiled view', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 48, height: 40, background: 'white' });
  await submit();
  assert.deepEqual(await state(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [48, 40]);
  assert.equal(await pixel(0, 0), WHITE);
  await page.keyboard.press('Shift+n');
  await setFg(RED);
  const count = () => state(() => { const d = window.pixelStudio.app.doc; return d.sprite.getCel(d.layerId, d.frame)?.image.data.filter((c) => c >>> 24).length || 0; });
  // Spray
  await page.keyboard.press('Shift+b');
  const [sx, sy] = await screenPoint(10, 10);
  await page.mouse.move(sx, sy); await page.mouse.down(); await page.waitForTimeout(200); await page.mouse.up();
  const sprayed = await count();
  assert.ok(sprayed > 5, `spray painted ${sprayed}`);
  await page.keyboard.press('Control+z');
  assert.equal(await count(), 0);
  // Contour: a closed path is filled
  await page.keyboard.press('d');
  const pts = [[20, 5], [30, 5], [30, 15], [20, 15], [20, 5]];
  const [a0, b0] = await screenPoint(...pts[0]);
  await page.mouse.move(a0, b0); await page.mouse.down();
  for (const p of pts.slice(1)) { const [x, y] = await screenPoint(...p); await page.mouse.move(x, y, { steps: 4 }); }
  await page.mouse.up();
  assert.equal(await pixel(25, 10), RED);
  await page.keyboard.press('Control+z');
  // Dithered gradient from red (left) to blue (right) inside a selection
  await page.keyboard.press('m');
  await drag(0, 20, 15, 23);
  await state(() => { window.pixelStudio.app.bg = 0xffff0000; });
  await page.keyboard.press('Shift+g');
  await drag(0, 21, 15, 21);
  assert.equal(await pixel(0, 20), RED);
  assert.equal(await pixel(15, 23), 0xffff0000 >>> 0);
  assert.equal(await pixel(16, 21), WHITE, 'outside the selection is untouched');
  await page.keyboard.press('Control+d');
  // Text
  await page.keyboard.press('t');
  await click(2, 30);
  await fillDialog({ text: 'Hi', size: 10 });
  await submit();
  assert.ok(await state(() => !!window.pixelStudio.app.doc.floating));
  await page.keyboard.press('Enter');
  assert.ok((await count()) > 10, 'text drew pixels');
  // Lasso and elliptical marquee
  await page.keyboard.press('q');
  const lasso = [[30, 20], [44, 20], [44, 34], [30, 20]];
  const [l0, l1] = await screenPoint(...lasso[0]);
  await page.mouse.move(l0, l1); await page.mouse.down();
  for (const p of lasso.slice(1)) { const [x, y] = await screenPoint(...p); await page.mouse.move(x, y, { steps: 5 }); }
  await page.mouse.up();
  assert.ok(await state(() => window.pixelStudio.app.doc.selection.has(42, 22)));
  assert.ok(await state(() => !window.pixelStudio.app.doc.selection.has(31, 33)));
  // A drag inside a selection would move its pixels (as in Aseprite), so deselect first.
  await page.keyboard.press('Control+d');
  await page.keyboard.press('Shift+m');
  await drag(30, 20, 40, 30);
  assert.ok(await state(() => window.pixelStudio.app.doc.selection.has(35, 25) && !window.pixelStudio.app.doc.selection.has(30, 20)));
  await page.keyboard.press('Control+d');
  // Zoom and hand
  const z0 = await state(() => window.pixelStudio.app.doc.view.zoom);
  await page.keyboard.press('z');
  await click(24, 20);
  assert.ok((await state(() => window.pixelStudio.app.doc.view.zoom)) > z0);
  await page.keyboard.press('h');
  const p0 = await state(() => window.pixelStudio.app.doc.view.panX);
  const [hx, hy] = await screenPoint(24, 20);
  await page.mouse.move(hx, hy); await page.mouse.down(); await page.mouse.move(hx + 40, hy, { steps: 3 }); await page.mouse.up();
  assert.equal(await state(() => window.pixelStudio.app.doc.view.panX), p0 + 40);
  await state(() => { window.pixelStudio.run('fit'); window.pixelStudio.run('tiled', 'both'); });
  assert.equal(await state(() => window.pixelStudio.app.view.tiled), 'both');
  await state(() => { window.pixelStudio.run('tiled', 'both'); });
  await page.keyboard.press('b');
});

await step('transform: scale with a handle, rotate, move with the marquee, drop, undo', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 32, height: 32, background: 'transparent' });
  await submit();
  await setFg(RED);
  await page.keyboard.press('u'); // rectangle; U again = filled
  await page.keyboard.press('u');
  await drag(4, 4, 7, 5); // a 4×2 red block
  await setFg(BLUE);
  await page.keyboard.press('b');
  await click(7, 5); // blue bottom-right pixel, to see orientation
  await page.keyboard.press('Control+Alt+t');
  let f = await state(() => { const x = window.pixelStudio.app.doc.floating; return [x.x, x.y, x.w, x.h]; });
  assert.deepEqual(f, [4, 4, 4, 2]);
  // Drag the bottom-right handle (screen position of sprite point 8,6) to 12,8: twice the size.
  const [hx, hy] = await (async () => { const box = await page.locator('#canvas').boundingBox(); const v = await state(() => window.pixelStudio.app.doc.view); return [box.x + v.panX + 8 * v.zoom, box.y + v.panY + 6 * v.zoom]; })();
  const [tx, ty] = await (async () => { const box = await page.locator('#canvas').boundingBox(); const v = await state(() => window.pixelStudio.app.doc.view); return [box.x + v.panX + 12 * v.zoom, box.y + v.panY + 8 * v.zoom]; })();
  await page.mouse.move(hx, hy); await page.mouse.down(); await page.mouse.move(tx, ty, { steps: 6 }); await page.mouse.up();
  f = await state(() => { const x = window.pixelStudio.app.doc.floating; return [x.x, x.y, x.w, x.h]; });
  assert.deepEqual(f, [4, 4, 8, 4]);
  assert.equal(await page.locator('[data-float="w"]').inputValue(), '8');
  // Rotate 90° with the angle field.
  await page.locator('[data-float="angle"]').fill('90');
  await page.locator('[data-float="angle"]').press('Enter');
  f = await state(() => { const x = window.pixelStudio.app.doc.floating; return [x.image.width, x.image.height, x.angle]; });
  assert.deepEqual(f, [4, 8, 90]);
  assert.equal(await page.locator('[data-float="x"]').inputValue(), String(await state(() => window.pixelStudio.app.doc.floating.x)), 'fields follow');
  await page.locator('#statusbar').click();
  await page.keyboard.press('Enter');
  assert.ok(await state(() => !window.pixelStudio.app.doc.floating));
  // After a quarter turn the blue corner (bottom-right) is at the bottom-left.
  const b = await state(() => window.pixelStudio.app.doc.selection.bounds());
  assert.deepEqual([b.w, b.h], [4, 8]);
  assert.equal(await pixel(b.x, b.y + 7), BLUE);
  assert.equal(await pixel(b.x + 3, b.y), RED);
  // With the marquee, dragging inside the selection moves its pixels.
  await page.keyboard.press('m');
  const before = await state(() => window.pixelStudio.app.doc.selection.bounds());
  await drag(before.x + 1, before.y + 1, before.x + 11, before.y + 1);
  assert.ok(await state(() => !!window.pixelStudio.app.doc.floating), 'lifted');
  await page.keyboard.press('Enter');
  assert.equal(await pixel(before.x + 13, before.y), RED);
  assert.equal(await pixel(before.x, before.y), 0, 'moved, not copied');
  // Undo twice: back to the original 4×2 block.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.equal(await pixel(4, 4), RED);
  assert.equal(await pixel(7, 5), BLUE);
  assert.equal(await pixel(8, 6), 0);
});

await step('timeline: drag frames and layers, right-click menus, thumbnails, copy and paste frames, cel opacity', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 16, height: 16, background: 'transparent' });
  await submit();
  // Three frames with a different colour each: red, green, blue.
  const paint = async (c) => { await setFg(c); await page.keyboard.press('b'); await click(1, 1); };
  await paint(RED);
  await page.keyboard.press('Alt+b'); await paint(0xff00ff00 >>> 0);
  await page.keyboard.press('Alt+b'); await paint(BLUE);
  const colours = () => state(() => window.pixelStudio.app.doc.sprite.frames.map((_, f) => window.pixelStudio.app.doc.sprite.renderFrame(f).get(1, 1) >>> 0));
  assert.deepEqual(await colours(), [RED, 0xff00ff00 >>> 0, BLUE]);
  assert.equal(await page.locator('.cel .cel-thumb').count(), 3, 'thumbnails');
  // Drag frame 1 after frame 3.
  const f1 = await page.locator('.frame-head[data-frame="0"]').boundingBox();
  const f3 = await page.locator('.frame-head[data-frame="2"]').boundingBox();
  await page.mouse.move(f1.x + f1.width / 2, f1.y + f1.height / 2); await page.mouse.down();
  await page.mouse.move(f3.x + f3.width - 2, f3.y + f3.height / 2, { steps: 8 }); await page.mouse.up();
  assert.deepEqual(await colours(), [0xff00ff00 >>> 0, BLUE, RED]);
  assert.equal(await state(() => window.pixelStudio.app.doc.frame), 2, 'the moved frame stays selected');
  // Select frames 1–2 and drag them to the end: order kept.
  await page.locator('.frame-head[data-frame="0"]').click();
  await page.locator('.frame-head[data-frame="1"]').click({ modifiers: ['Shift'] });
  const g1 = await page.locator('.frame-head[data-frame="0"]').boundingBox();
  const g3 = await page.locator('.frame-head[data-frame="2"]').boundingBox();
  await page.mouse.move(g1.x + g1.width / 2, g1.y + g1.height / 2); await page.mouse.down();
  await page.mouse.move(g3.x + g3.width - 2, g3.y + g3.height / 2, { steps: 8 }); await page.mouse.up();
  assert.deepEqual(await colours(), [RED, 0xff00ff00 >>> 0, BLUE]);
  // Right-click a frame: copy, then paste after the last frame.
  await page.locator('.frame-head[data-frame="0"]').click({ button: 'right' });
  await page.locator('.ctx-menu .menu-item', { hasText: 'Copy Frame' }).click();
  await page.locator('.frame-head[data-frame="2"]').click({ button: 'right' });
  await page.locator('.ctx-menu .menu-item', { hasText: 'Paste Frames After' }).click();
  assert.deepEqual(await colours(), [RED, 0xff00ff00 >>> 0, BLUE, RED]);
  // A clicked frame header still just selects (the drag code must not eat clicks).
  await page.locator('.frame-head[data-frame="1"]').click();
  assert.equal(await state(() => window.pixelStudio.app.doc.frame), 1);
  // Layers: add one above, drag it below Layer 1.
  await page.keyboard.press('Shift+n');
  await paint(BLUE);
  const names = () => state(() => window.pixelStudio.app.doc.sprite.layers.map((l) => l.name));
  assert.deepEqual(await names(), ['Layer 1', 'Layer 2']);
  const top = await page.locator('.layer-head').nth(0).boundingBox();
  const bottom = await page.locator('.layer-head').nth(1).boundingBox();
  await page.mouse.move(top.x + 120, top.y + top.height / 2); await page.mouse.down();
  await page.mouse.move(bottom.x + 120, bottom.y + bottom.height - 2, { steps: 8 }); await page.mouse.up();
  assert.deepEqual(await names(), ['Layer 2', 'Layer 1']);
  // Right-click a layer and use its menu.
  await page.locator('.layer-head').nth(0).click({ button: 'right' });
  await page.locator('.ctx-menu .menu-item', { hasText: 'Duplicate Layer' }).click();
  assert.equal((await names()).length, 3);
  // Cel menu: properties sets the cel's opacity; clear empties it.
  await page.locator('.cel').first().click({ button: 'right' });
  await page.locator('.ctx-menu .menu-item', { hasText: 'Cel Properties' }).click();
  await fillDialog({ opacity: 100 });
  await submit();
  assert.equal(await state(() => { const d = window.pixelStudio.app.doc; return d.sprite.getCel(d.layerId, d.frame).opacity; }), 100);
  await page.locator('.cel').first().click({ button: 'right' });
  await page.locator('.ctx-menu .menu-item', { hasText: 'Clear Cel' }).click();
  assert.equal(await state(() => { const d = window.pixelStudio.app.doc; return d.sprite.getCel(d.layerId, d.frame); }), null);
  // F6 turns thumbnails off and on.
  await page.locator('#statusbar').click();
  await page.keyboard.press('F6');
  assert.equal(await page.locator('.cel-thumb').count(), 0);
  await page.keyboard.press('F6');
  assert.ok(await page.locator('.cel-thumb').count() > 0);
  // Undo the last steps one by one back past the layer move.
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
  assert.deepEqual(await names(), ['Layer 1', 'Layer 2']);
});

await step('linked cels: Shift+click a run of cels, link them, draw once, unlink, save and open', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 8, height: 8, background: 'transparent' });
  await submit();
  await setFg(RED); await page.keyboard.press('b'); await click(1, 1);
  await page.keyboard.press('Alt+n'); await page.keyboard.press('Alt+n'); await page.keyboard.press('Alt+n');
  // Choose frames 2–4 of Layer 1 in the timeline, then Link Cels from the cel menu.
  await page.locator('.cel[data-cel$=":1"]').click();
  await page.locator('.cel[data-cel$=":3"]').click({ modifiers: ['Shift'] });
  assert.deepEqual(await state(() => window.pixelStudio.app.doc.frameRange), [1, 3]);
  assert.equal(await page.locator('.cel.in-range').count(), 3);
  await page.locator('.cel[data-cel$=":2"]').click({ button: 'right' });
  await page.locator('.ctx-menu .menu-item', { hasText: 'Link Cels' }).click();
  const links = () => state(() => { const d = window.pixelStudio.app.doc; return d.sprite.frames.map((_, f) => d.sprite.linkedFrames(d.layerId, f).length); });
  assert.deepEqual(await links(), [1, 3, 3, 3]);
  assert.equal(await page.locator('.cel.link-next').count(), 2);
  assert.equal(await page.locator('.cel.link-prev').count(), 2);
  assert.match(await page.locator('.cel[data-cel$=":3"]').getAttribute('title'), /linked with frames 2, 3/);
  // Drawing on frame 4 draws on 2 and 3 too, not on 1; one undo takes it back everywhere.
  await page.locator('.cel[data-cel$=":3"]').click();
  await setFg(BLUE); await click(5, 5);
  for (const f of [1, 2, 3]) assert.equal(await pixel(5, 5, f), BLUE);
  assert.equal(await pixel(5, 5, 0), 0);
  await page.keyboard.press('Control+z');
  for (const f of [1, 2, 3]) assert.equal(await pixel(5, 5, f), 0);
  await page.keyboard.press('Control+y');
  // Saved and opened again: still linked.
  const back = await readAseprite(await state(async () => Array.from(await (await import('./src/io/aseprite.js')).writeAseprite(window.pixelStudio.app.doc.sprite))).then((a) => new Uint8Array(a)));
  const L = back.layers[0].id;
  assert.equal(back.getCel(L, 1), back.getCel(L, 3));
  // Unlink frame 3 from the Frame menu: it keeps the picture and then changes alone.
  await page.locator('.cel[data-cel$=":2"]').click();
  await page.locator('.menu-btn', { hasText: 'Frame' }).click();
  await page.locator('.menu-list .menu-item', { hasText: 'Unlink Cel' }).click();
  assert.deepEqual(await links(), [1, 2, 1, 2]);
  await setFg(RED); await click(6, 6);
  assert.equal(await pixel(6, 6, 2), RED);
  assert.equal(await pixel(6, 6, 3), 0);
  await state(() => { const { app, run } = window.pixelStudio; app.doc.dirty = false; run('closeDoc'); });
});

await step('slices: Slice tool draws, picks, moves and resizes; properties, delete, undo, export, sheet JSON, .aseprite', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 32, height: 32, background: 'transparent' });
  await submit();
  await setFg(RED); await page.keyboard.press('b'); await drag(4, 4, 12, 4); await drag(4, 4, 4, 12);
  await page.locator('#statusbar').click();
  await page.keyboard.press('Shift+c');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'slice');
  assert.equal(await page.locator('#toolbar .tool[data-tool="slice"].active').count(), 1);
  const slices = () => state(() => window.pixelStudio.app.doc.sprite.slices.map((sl) => ({ name: sl.name, ...sl.keys[0] })));
  // Drag out a slice: from pixel (2, 3) to pixel (13, 15) makes a 12 × 13 slice.
  await drag(2, 3, 13, 15);
  let all = await slices();
  assert.deepEqual(all.map((k) => [k.name, k.x, k.y, k.w, k.h]), [['Slice 1', 2, 3, 12, 13]]);
  assert.match(await page.locator('#contextbar').textContent(), /Slice 1\s*2, 3 · 12 × 13/);
  // A plain click on empty canvas lets go of it and makes nothing.
  await click(28, 28);
  assert.equal((await slices()).length, 1);
  assert.equal(await state(() => window.pixelStudio.app.doc.slice), null);
  // Drag it by its inside: it moves; one undo step.
  const undoBefore = await state(() => window.pixelStudio.app.doc.history.undoStack.length);
  await drag(6, 6, 10, 8);
  all = await slices();
  assert.deepEqual([all[0].x, all[0].y], [6, 5]);
  assert.equal(await state(() => window.pixelStudio.app.doc.history.undoStack.length), undoBefore + 1);
  // Drag its bottom-right handle out by 4 pixels.
  const v = await state(() => window.pixelStudio.app.doc.view);
  const box = await page.locator('#canvas').boundingBox();
  const hx = box.x + v.panX + (6 + 12) * v.zoom, hy = box.y + v.panY + (5 + 13) * v.zoom;
  await page.mouse.move(hx, hy); await page.mouse.down();
  await page.mouse.move(hx + 4 * v.zoom, hy + 2 * v.zoom, { steps: 6 }); await page.mouse.up();
  all = await slices();
  assert.deepEqual([all[0].x, all[0].y, all[0].w, all[0].h], [6, 5, 16, 15]);
  // Double-click it: the properties dialog; name it, give it a 9-slice centre and a pivot.
  const [dx, dy] = await screenPoint(10, 10);
  await page.mouse.dblclick(dx, dy);
  await page.locator('.dialog-title', { hasText: 'Slice Properties' }).waitFor();
  assert.equal(await page.locator('.dialog [name="cx"]').isVisible(), false, 'centre fields hidden until 9-slice is on');
  await fillDialog({ name: 'Panel', nine: true });
  await fillDialog({ cx: 3, cy: 3, cw: 10, ch: 9, piv: true });
  await fillDialog({ px: 8, py: 15 });
  await submit();
  all = await slices();
  assert.equal(all[0].name, 'Panel');
  assert.deepEqual(all[0].center, { x: 3, y: 3, w: 10, h: 9 });
  assert.deepEqual(all[0].pivot, { x: 8, y: 15 });
  // A second slice, then the Slices list shows both.
  await drag(24, 24, 29, 29);
  assert.equal((await slices()).length, 2);
  await page.locator('#contextbar button', { hasText: 'All Slices (2)' }).click();
  assert.equal(await page.locator('.slice-row').count(), 2);
  assert.match(await page.locator('.slice-row').first().textContent(), /Panel.*6, 5 · 16 × 15 · 9-slice · pivot/);
  await page.locator('.dialog button[type=submit]').click();
  // Delete removes the chosen one; Ctrl+Z brings it back.
  await page.locator('#statusbar').click();
  await page.keyboard.press('Delete');
  assert.deepEqual((await slices()).map((k) => k.name), ['Panel']);
  await page.keyboard.press('Control+z');
  assert.deepEqual((await slices()).map((k) => k.name), ['Panel', 'Slice 2']);
  // Rotating the sprite turns the slices with it.
  await state(() => { window.pixelStudio.run('rotateCanvas', 180); });
  all = await slices();
  assert.deepEqual([all[0].x, all[0].y], [32 - 6 - 16, 32 - 5 - 15]);
  await page.keyboard.press('Control+z');
  // Export Slices: one PNG per slice, named after it, cut to its bounds.
  const downloads = [];
  const onDl = (d) => downloads.push(d);
  page.on('download', onDl);
  await state(() => { window.pixelStudio.run('exportSlices'); });
  await submit();
  await page.waitForFunction(() => true);
  for (let i = 0; i < 40 && downloads.length < 2; i++) await page.waitForTimeout(50);
  page.off('download', onDl);
  assert.deepEqual(downloads.map((d) => d.suggestedFilename()).sort(), ['Panel.png', 'Slice 2.png']);
  // Sprite sheet JSON and the .aseprite file both carry them.
  const json = await state(async () => (await import('./src/io/spritesheet.js')).buildSpriteSheet(window.pixelStudio.app.doc.sprite, {}).json.meta.slices);
  assert.deepEqual(json[0].keys[0], { frame: 0, bounds: { x: 6, y: 5, w: 16, h: 15 }, center: { x: 3, y: 3, w: 10, h: 9 }, pivot: { x: 8, y: 15 } });
  const back = await readAseprite(new Uint8Array(await state(async () => Array.from(await (await import('./src/io/aseprite.js')).writeAseprite(window.pixelStudio.app.doc.sprite)))));
  assert.deepEqual(back.slices.map((sl) => sl.name), ['Panel', 'Slice 2']);
  // View › Show Slices hides them for the other tools.
  await page.keyboard.press('b');
  await page.locator('.menu-btn', { hasText: 'View' }).click();
  await page.locator('.menu-list .menu-item', { hasText: 'Show Slices' }).click();
  assert.equal(await state(() => window.pixelStudio.app.view.slices), false);
  await state(() => { window.pixelStudio.run('toggleSlices'); const { app, run } = window.pixelStudio; app.doc.dirty = false; run('closeDoc'); });
});

await step('indexed colour: convert from the Sprite menu, draw, edit a palette colour, adjust, save, back to RGB', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 8, height: 8, background: 'transparent' });
  await submit();
  await state(() => { const d = window.pixelStudio.app.doc; d.sprite.palette = [0xff000000, 0xff0000ff, 0xff00c800, 0xffff0000]; window.pixelStudio.app.emit('change', 'all'); });
  await setFg(0xff1010f0 >>> 0); await page.keyboard.press('b'); await click(1, 1);
  await page.keyboard.press('Alt+n');
  await page.locator('.menu-btn', { hasText: 'Sprite' }).click();
  await page.locator('.menu-list .menu-item.has-sub', { hasText: 'Color Mode' }).hover();
  await page.getByRole('menuitemcheckbox', { name: 'Indexed' }).click();
  await page.locator('.dialog-title', { hasText: 'Color Mode: Indexed' }).waitFor();
  await submit();
  const sp = () => state(() => { const s = window.pixelStudio.app.doc.sprite; return { mode: s.colorMode, palette: s.palette.map((c) => c >>> 0), ti: s.transparentIndex }; });
  let info = await sp();
  assert.equal(info.mode, 'indexed');
  assert.deepEqual(info.palette, [0, 0xff000000, RED, 0xff00c800, BLUE]);
  assert.equal(await pixel(1, 1, 0), RED, 'the near-red pixel is palette red');
  assert.match(await page.locator('#status-doc').textContent(), /Indexed/);
  // Drawing with a colour off the palette draws its nearest palette colour.
  await setFg(0xff00b400 >>> 0); await click(3, 3);
  assert.equal(await pixel(3, 3), 0xff00c800);
  // Edit palette colour 2 (red) to yellow: frames 1 and 2 change with it.
  await page.locator('#palette-grid .pal[data-index="2"]').dblclick();
  await fillDialog({ hex: 'ffff00' });
  await submit();
  assert.equal(await pixel(1, 1, 0), 0xff00ffff);
  assert.equal(await pixel(1, 1, 1), 0xff00ffff);
  // Hue/saturation makes new colours; they go back to the palette.
  await state(() => { window.pixelStudio.run('hueSaturation'); });
  await fillDialog({ hue: 120 });
  await submit();
  const pal = (await sp()).palette;
  for (const [x, y] of [[1, 1], [3, 3]]) assert.ok(pal.includes(await pixel(x, y)), 'still a palette colour');
  // Saved as an 8-bit file that opens indexed.
  const back = await readAseprite(new Uint8Array(await state(async () => Array.from(await (await import('./src/io/aseprite.js')).writeAseprite(window.pixelStudio.app.doc.sprite)))));
  assert.equal(back.colorMode, 'indexed');
  // Back to RGB: pixels stay; any colour can be drawn again.
  await state(() => { window.pixelStudio.run('colorMode', 'rgb'); });
  assert.equal((await sp()).mode, 'rgb');
  await setFg(0xff1010f0 >>> 0); await click(5, 5);
  assert.equal(await pixel(5, 5), 0xff1010f0 >>> 0);
  await state(() => { const { app, run } = window.pixelStudio; app.doc.dirty = false; run('closeDoc'); });
});

await step('tilemap layers: new layer, draw to make tiles, Tile Brush, change everywhere or here, move by tiles, save, convert', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 32, height: 16, background: 'transparent' });
  await submit();
  await page.locator('.menu-btn', { hasText: 'Layer' }).click();
  await page.locator('.menu-list .menu-item', { hasText: 'New Tilemap Layer' }).click();
  await fillDialog({ name: 'Ground', tw: 8, th: 8 });
  await submit();
  const L = () => state(() => { const d = window.pixelStudio.app.doc, l = d.layer, ts = d.sprite.tilesets[l.tileset]; const cel = d.sprite.getCel(l.id, d.frame); return { type: l.type, name: l.name, tiles: ts?.tiles.length, data: cel?.tilemap ? [...cel.tilemap.data] : null, x: cel?.tilemap?.x }; });
  let t = await L();
  assert.deepEqual([t.type, t.name, t.tiles, t.data], ['tilemap', 'Ground', 1, [0, 0, 0, 0, 0, 0, 0, 0]]);
  assert.equal(await page.locator('.layer-head .layer-kind').count(), 1, 'the timeline marks the tilemap layer');
  await page.locator('.dock-tab[data-panel="tileset"]').click();
  assert.match(await page.locator('#tileset-panel').textContent(), /No tiles yet/);
  // Drawing on an empty place makes a tile there.
  await setFg(RED); await page.keyboard.press('b'); await click(1, 1);
  t = await L();
  assert.deepEqual([t.tiles, t.data], [2, [1, 0, 0, 0, 0, 0, 0, 0]]);
  // Pick tile 1 in the panel and place it twice with the Tile Brush; right-click empties a place.
  await page.locator('.tilemap-tile[data-tile="1"]').click();
  assert.equal(await state(() => window.pixelStudio.app.tool), 'tile');
  await drag(9, 1, 17, 1);
  await click(25, 9);
  t = await L();
  assert.deepEqual(t.data, [1, 1, 1, 0, 0, 0, 0, 1]);
  await click(25, 9, { button: 'right' });
  assert.deepEqual((await L()).data, [1, 1, 1, 0, 0, 0, 0, 0]);
  // Draw on one place: the tile changes everywhere it is used.
  await setFg(BLUE); await page.keyboard.press('b'); await click(10, 3);
  for (const x of [2, 10, 18]) assert.equal(await pixel(x, 3), BLUE, `place at ${x}`);
  assert.equal((await L()).tiles, 2);
  // "New tile here" in the context bar: only that place changes, with a tile of its own.
  await page.locator('#contextbar [data-opt="tileEdit"]').selectOption('here');
  await setFg(0xff00ff00 >>> 0); await click(18, 5);
  t = await L();
  assert.deepEqual([t.tiles, t.data.slice(0, 3)], [3, [1, 1, 2]]);
  assert.equal(await pixel(2, 5), 0, 'the other places keep the old tile');
  await page.locator('#contextbar [data-opt="tileEdit"]').selectOption('everywhere');
  // The Move tool moves the whole tilemap by whole tiles.
  await page.keyboard.press('v');
  await drag(4, 4, 12, 13);
  t = await L();
  assert.deepEqual(t.data, [0, 0, 0, 0, 0, 1, 1, 2]);
  await page.keyboard.press('Control+z');
  assert.deepEqual((await L()).data.slice(0, 3), [1, 1, 2]);
  // Saved and opened again: the same layer, tileset and grid.
  const back = await readAseprite(new Uint8Array(await state(async () => Array.from(await (await import('./src/io/aseprite.js')).writeAseprite(window.pixelStudio.app.doc.sprite)))));
  const bl = back.layers.find((l) => l.type === 'tilemap');
  assert.equal(bl.name, 'Ground');
  assert.deepEqual([...back.getCel(bl.id, 0).tilemap.data].slice(0, 3), [1, 1, 2]);
  // Remove Unused Tiles has nothing to remove; Tiles → New Sprite makes a sheet of the 2 tiles.
  const docs = await state(() => window.pixelStudio.app.docs.length);
  await page.locator('#tileset-panel button', { hasText: 'Tiles → New Sprite' }).click();
  assert.deepEqual(await state(() => [window.pixelStudio.app.docs.length, window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [docs + 1, 16, 8]);
  await state(() => { const { app, run } = window.pixelStudio; app.doc.dirty = false; run('closeDoc'); });
  // Rotating the sprite makes the tilemap an image layer, and says so.
  await state(() => { window.pixelStudio.run('rotateCanvas', 180); });
  await page.waitForSelector('.toast:has-text("became image layer")');
  assert.equal((await L()).type, 'image');
  // Convert to Tilemap from the layer's right-click menu: equal parts become one tile.
  await page.locator('.layer-head', { hasText: 'Ground' }).click({ button: 'right' });
  await page.locator('.ctx-menu .menu-item', { hasText: 'Convert to Tilemap' }).click();
  await fillDialog({ tw: 8, th: 8 });
  await submit();
  t = await L();
  assert.equal(t.type, 'tilemap');
  assert.equal(t.tiles, 3, 'empty, and the two different tiles (turned)');
  await state(() => { const { app, run } = window.pixelStudio; app.doc.dirty = false; run('closeDoc'); });
  await page.keyboard.press('b');
});

await step('Tile Brush: auto-tiled LPC terrain and stamped tiles, with undo', async () => {
  // A terrain sheet from the Tile Forge becomes the tileset.
  await page.locator('.dock-tab[data-panel="forge"]').click();
  await page.locator('[data-forge="mat"]').selectOption('grass');
  await page.locator('.forge-actions button', { hasText: 'Terrain sheet → sprite' }).click();
  const sheetId = await state(() => window.pixelStudio.app.doc.id);
  const sheet = await state(() => [...window.pixelStudio.app.doc.sprite.renderFrame(0).data]);
  // A 160×160 map to paint on.
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 160, height: 160, background: 'transparent' });
  await submit();
  await page.locator('.dock-tab[data-panel="tileset"]').click();
  await page.locator('[data-tileset="doc"]').selectOption(sheetId);
  await page.locator('[data-tileset="mode"]').selectOption('terrain');
  await page.locator('[data-tileset="t"]').fill('32');
  await page.locator('[data-tileset="t"]').press('Enter');
  await page.locator('#statusbar').click();
  await page.keyboard.press('k');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'tile');
  // Paint three cells in a row: (1,2) to (3,2).
  await drag(48, 80, 112, 80);
  const cellOf = (cx, cy) => state(([cx, cy]) => { const img = window.pixelStudio.app.doc.sprite.renderFrame(0); const out = []; for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) out.push(img.get(cx * 32 + x, cy * 32 + y) >>> 0); return out; }, [cx, cy]);
  const sheetCell = (c, r) => { const out = []; for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) out.push(sheet[(r * 32 + y) * 96 + c * 32 + x] >>> 0); return out; };
  // Above the strip: the top edge tile; the corners: the outer corner tiles.
  assert.deepEqual(await cellOf(2, 1), sheetCell(1, 2), 'top edge above the middle');
  assert.deepEqual(await cellOf(0, 1), sheetCell(0, 2), 'top-left corner');
  assert.deepEqual(await cellOf(4, 3), sheetCell(2, 4), 'bottom-right corner');
  const mid = await cellOf(2, 2);
  assert.ok(mid.every((c) => c >>> 24 === 255), 'painted cells are full');
  // A fast stroke (one jump from cell 0 to cell 4 of row 4) still paints every cell between.
  const [ax, ay] = await screenPoint(16, 144), [bx, by] = await screenPoint(144, 144);
  await page.mouse.move(ax, ay); await page.mouse.down(); await page.mouse.move(bx, by, { steps: 1 }); await page.mouse.up();
  for (const cx of [0, 1, 2, 3, 4]) assert.ok((await cellOf(cx, 4)).every((c) => c >>> 24 === 255), `cell ${cx} of the fast stroke`);
  await page.keyboard.press('Control+z');
  // Right-click erases the middle cell: it becomes empty and the cells round it change.
  await click(80, 80, { button: 'right' });
  assert.ok((await cellOf(2, 2)).every((c) => c === 0), 'erased');
  // Undo brings it back.
  await page.keyboard.press('Control+z');
  assert.deepEqual(await cellOf(2, 2), mid);
  // Tiles mode: pick the sheet's centre tile (1,3) in the panel and stamp it at (0,4).
  await page.locator('[data-tileset="mode"]').selectOption('tiles');
  // Click the picture at the centre of cell (1,3); clicking the element scrolls it into view first.
  const size = await page.locator('#tileset-panel .tileset-view').evaluate((c) => [c.clientWidth, c.clientHeight]);
  await page.locator('#tileset-panel .tileset-view').click({ position: { x: size[0] * (1.5 / 3), y: size[1] * (3.5 / 6) } });
  assert.deepEqual(await state(() => JSON.parse(localStorage.getItem('pixel-studio.tileset')).sel), { c0: 1, r0: 3, c1: 1, r1: 3 });
  assert.deepEqual(await state(() => window.pixelStudio.app.tool), 'tile');
  await click(10, 140);
  assert.deepEqual(await cellOf(0, 4), sheetCell(1, 3), 'stamped tile matches the sheet');
  // A tileset can't paint on itself.
  await state((id) => { const a = window.pixelStudio.app; a.doc = a.docs.find((d) => d.id === id); a.emit('doc'); }, sheetId);
  await click(10, 10);
  await page.waitForSelector('.toast.show.warn');
  assert.match(await page.locator('#toast').textContent(), /this one is the tileset/);
  await page.keyboard.press('b');
});

await step('palette editing: drag to reorder, edit, insert, sort, add used and remove unused colours', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 8, height: 8, background: 'transparent', palette: 'PICO-8' });
  await submit();
  const pal = () => state(() => window.pixelStudio.app.doc.sprite.palette.map((c) => c >>> 0));
  const p0 = await pal();
  assert.equal(p0.length, 16);
  // Drag colour 0 onto colour 3: it moves there.
  const a = await page.locator('.pal[data-index="0"]').boundingBox(), b = await page.locator('.pal[data-index="3"]').boundingBox();
  await page.mouse.move(a.x + 5, a.y + 5); await page.mouse.down(); await page.mouse.move(b.x + 5, b.y + 5, { steps: 6 }); await page.mouse.up();
  const p1 = await pal();
  assert.deepEqual(p1.slice(0, 4), [p0[1], p0[2], p0[3], p0[0]]);
  // Double-click edits a colour, and can change it in the layer too.
  await setFg(p1[0]); await page.keyboard.press('b'); await click(0, 0);
  await page.locator('.pal[data-index="0"]').dblclick();
  await fillDialog({ hex: '123456', replace: true });
  await submit();
  assert.equal((await pal())[0], 0xff563412 >>> 0);
  assert.equal(await pixel(0, 0), 0xff563412 >>> 0, 'the layer pixel changed too');
  // Menu: sort by lightness, remove unused, add used.
  await page.locator('#palette-panel button[aria-label="Palette options"]').click();
  await page.locator('.ctx-menu .menu-item', { hasText: 'Sort by Lightness' }).click();
  const sorted = await pal();
  const lum = (c) => { const r = c & 255, g = (c >>> 8) & 255, bl = (c >>> 16) & 255; return Math.max(r, g, bl) + Math.min(r, g, bl); };
  for (let i = 1; i < sorted.length; i++) assert.ok(lum(sorted[i]) >= lum(sorted[i - 1]) - 1, `sorted at ${i}`);
  await page.locator('#palette-panel button[aria-label="Palette options"]').click();
  await page.locator('.ctx-menu .menu-item', { hasText: 'Remove Unused Colours' }).click();
  assert.deepEqual(await pal(), [0xff563412 >>> 0]);
  await setFg(0xff00ffff >>> 0); await click(1, 1);
  await page.locator('#palette-panel button[aria-label="Palette options"]').click();
  await page.locator('.ctx-menu .menu-item', { hasText: 'Add Colours Used in the Sprite' }).click();
  assert.deepEqual(await pal(), [0xff563412 >>> 0, 0xff00ffff >>> 0]);
  await page.keyboard.press('Control+z');
  assert.equal((await pal()).length, 1, 'undo');
});

await step('command palette (Ctrl+Space) and changing a shortcut', async () => {
  await page.locator('#statusbar').click();
  await page.keyboard.press('Control+Space');
  await page.locator('.cmd-input').waitFor();
  await page.keyboard.type('flip hor');
  assert.ok((await page.locator('.cmd-list .menu-item').first().textContent()).includes('Flip Horizontal'));
  const before = await pixel(0, 0);
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.cmd-palette').count(), 0);
  assert.equal(await pixel(7, 0), before, 'flipped');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'pencil', 'Space did not stick the hand tool on');
  // Give the Pencil the key Y; B no longer selects it; Reset all brings B back.
  await page.keyboard.press('m');
  await page.keyboard.press('Control+Alt+Shift+k');
  await page.locator('.shortcut-filter').fill('pencil');
  await page.locator('.shortcut-list button', { hasText: 'Change' }).first().click();
  await page.keyboard.press('y');
  assert.ok((await page.locator('.shortcut-list kbd').first().textContent()).includes('Y'));
  await page.locator('.dialog button[type=submit]').click();
  await page.keyboard.press('y');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'pencil');
  await page.keyboard.press('m');
  await page.keyboard.press('b');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'rect-marquee', 'B is free now');
  await page.reload();
  await page.waitForSelector('body.ready');
  await page.keyboard.press('y');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'pencil', 'kept after a reload');
  await page.keyboard.press('Control+Alt+Shift+k');
  await page.locator('.shortcut-tools button', { hasText: 'Reset all' }).click();
  await page.locator('.dialog button[type=submit]').click();
  await page.keyboard.press('m');
  await page.keyboard.press('b');
  assert.equal(await state(() => window.pixelStudio.app.tool), 'pencil');
});

await step('layer groups and reference layers', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 8, height: 8, background: 'white' });
  await submit();
  await page.keyboard.press('Shift+n');
  const L2 = await state(() => window.pixelStudio.app.doc.layer.name);
  await setFg(RED); await page.keyboard.press('b'); await click(1, 1);
  const names = () => state(() => window.pixelStudio.app.doc.sprite.layers.map((l) => `${'-'.repeat(l.childLevel)}${l.name}`));
  // New Group from the layer menu, then drag the red layer into it.
  await page.locator('.layer-head').first().click({ button: 'right' });
  await page.locator('.ctx-menu .menu-item', { hasText: /^New Group/ }).click();
  const groupName = await state(() => window.pixelStudio.app.doc.layer.name);
  assert.match(groupName, /^Group/);
  const rowOf = (name) => page.locator('.layer-head', { hasText: name });
  const src = await rowOf(L2).boundingBox(), grp = await rowOf(groupName).boundingBox();
  await page.mouse.move(src.x + 120, src.y + src.height / 2); await page.mouse.down();
  await page.mouse.move(grp.x + 120, grp.y + grp.height / 2, { steps: 8 }); await page.mouse.up();
  assert.deepEqual((await names()).slice(-2), [groupName, '-' + L2]);
  // The timeline shows the layer indented under its group; folding hides it.
  assert.ok(await rowOf(L2).evaluate((e) => parseInt(e.style.paddingLeft) > 2));
  await rowOf(groupName).locator('.fold').click();
  assert.equal(await page.locator('.layer-head', { hasText: L2 }).count(), 0);
  await page.locator('.layer-head', { hasText: groupName }).locator('.fold').click();
  // Group opacity applies to the layers inside.
  await page.locator('.layer-head', { hasText: groupName }).dblclick();
  await fillDialog({ opacity: 128 });
  await submit();
  const px = await pixel(1, 1);
  assert.ok((px & 255) === 255 && ((px >>> 8) & 255) > 100 && ((px >>> 8) & 255) < 140, `half-red on white: ${px.toString(16)}`);
  // Out of the group again: drag above the group's row.
  const l2 = await rowOf(L2).boundingBox(), g2 = await rowOf(groupName).boundingBox();
  await page.mouse.move(l2.x + 120, l2.y + l2.height / 2); await page.mouse.down();
  await page.mouse.move(g2.x + 120, g2.y + 2, { steps: 8 }); await page.mouse.up();
  assert.deepEqual((await names()).slice(-2), [groupName, L2]);
  assert.equal(await pixel(1, 1), RED, 'no longer under the group opacity');
  await page.keyboard.press('Control+z');
  assert.deepEqual((await names()).slice(-1), ['-' + L2], 'undo puts it back in the group');
  // A reference layer: shown in the editor, left out of exports.
  const png = await state(async () => {
    const { PixelImage } = window.pixelStudio;
    const img = new PixelImage(8, 8); img.clear(0xffff0000);
    const { encodePNG } = await import('./src/io/png.js');
    return [...(await encodePNG(img))];
  });
  await page.locator('#statusbar').click();
  const chooser = page.waitForEvent('filechooser');
  await state(() => { window.pixelStudio.run('newReferenceLayer'); });
  await (await chooser).setFiles({ name: 'sketch.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.waitForFunction(() => window.pixelStudio.app.doc.sprite.layers.some((l) => l.reference));
  const ref = await state(() => { const l = window.pixelStudio.app.doc.sprite.layers.find((x) => x.reference); return [l.locked, l.opacity, l.name]; });
  assert.deepEqual(ref.slice(0, 2), [true, 128]);
  assert.equal(await page.locator('.ref-badge').count(), 1);
  const editor = await state(async () => { const { compositeCurrent } = await import('./src/app/canvasview.js'); return compositeCurrent().get(5, 5) >>> 0; });
  assert.notEqual(editor, WHITE, 'the editor shows the reference');
  assert.equal(await pixel(5, 5), WHITE, 'the exported picture does not');
});

await step('the transparency checkerboard has one square per sprite pixel', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 8, height: 8, background: 'transparent' });
  await submit();
  await state(() => window.pixelStudio.run('zoom', 16));
  await page.waitForTimeout(100);
  // Read the canvas at the centre of sprite pixels (0,0), (1,0), (0,1), (1,1): they alternate.
  const shades = await state(() => {
    const c = document.getElementById('canvas'), g = c.getContext('2d'), v = window.pixelStudio.app.doc.view, dpr = window.devicePixelRatio || 1;
    const at = (x, y) => g.getImageData(Math.round((v.panX + (x + 0.5) * v.zoom) * dpr), Math.round((v.panY + (y + 0.5) * v.zoom) * dpr), 1, 1).data[0];
    const edge = (x) => g.getImageData(Math.round((v.panX + x * v.zoom + 2) * dpr), Math.round((v.panY + 0.5 * v.zoom) * dpr), 1, 1).data[0];
    return { a: at(0, 0), b: at(1, 0), c: at(0, 1), d: at(1, 1), insideA: edge(0), insideB: edge(1) };
  });
  assert.notEqual(shades.a, shades.b);
  assert.equal(shades.a, shades.d);
  assert.equal(shades.b, shades.c);
  assert.equal(shades.insideA, shades.a, 'a square fills its whole sprite pixel');
  assert.equal(shades.insideB, shades.b);
});

await step('rotation: RotSprite by default, Nearest as an option', async () => {
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 32, height: 32, background: 'transparent' });
  await submit();
  // An ellipse outline: curves are where the two methods differ (a straight line comes out the same).
  await setFg(RED); await page.keyboard.press('Shift+u');
  if (await state(() => window.pixelStudio.app.tool) !== 'ellipse') await page.keyboard.press('Shift+u');
  await drag(6, 8, 25, 22);
  await page.keyboard.press('Control+Alt+t');
  assert.equal(await page.locator('[data-float="algo"]').inputValue(), 'rotsprite');
  await page.locator('[data-float="angle"]').fill('30');
  await page.locator('[data-float="angle"]').press('Enter');
  const look = () => state(() => [...window.pixelStudio.app.doc.floating.image.data].map((c) => (c ? 1 : 0)).join(''));
  const smooth = await look();
  await page.locator('[data-float="algo"]').selectOption('nearest');
  const near = await look();
  assert.notEqual(smooth, near, 'the two methods give different pixels');
  await page.locator('[data-float="algo"]').selectOption('rotsprite');
  assert.equal(await look(), smooth);
  await page.locator('#statusbar').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('b');
});

await step('themes: light and dark, kept after a reload', async () => {
  const bg = () => state(() => getComputedStyle(document.querySelector('.dock-group')).backgroundColor);
  const dark = await bg();
  await page.locator('.menu-btn', { hasText: 'View' }).click();
  await page.locator('.menu-item.has-sub', { hasText: 'Theme' }).hover();
  await page.locator('.submenu .menu-item', { hasText: 'Light' }).click();
  const light = await bg();
  assert.notEqual(light, dark);
  const lum = (c) => c.match(/\d+/g).slice(0, 3).reduce((a, b) => a + Number(b), 0);
  assert.ok(lum(light) > lum(dark) + 300, `${light} is lighter than ${dark}`);
  await page.reload();
  await page.waitForSelector('body.ready');
  assert.equal(await bg(), light);
  await state(() => { window.pixelStudio.run('theme', 'dark'); });
  assert.equal(await bg(), dark);
});

await step('keyboard shortcuts dialog lists Aseprite shortcuts', async () => {
  await page.keyboard.press('Control+Alt+Shift+k');
  const text = await page.locator('.shortcut-list').textContent();
  for (const k of ['Ctrl+Z', 'Ctrl+E', 'Alt+N', 'Shift+N', 'F3', 'Ctrl+B']) assert.ok(text.includes(k), k);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.dialog').count(), 0);
});

await step('layout: docks and panels never overlap or leave the screen at common sizes', async () => {
  for (const [w, hgt] of [[1920, 1080], [1280, 800], [1024, 700], [800, 600], [700, 500]]) {
    await page.setViewportSize({ width: w, height: hgt });
    await page.waitForTimeout(80);
    const boxes = await state(() => {
      const els = [...['menubar', 'tabs', 'contextbar', 'viewport', 'statusbar'].map((id) => document.getElementById(id)),
        ...document.querySelectorAll('#workspace .dock-group')];
      return els.map((el) => { const r = el.getBoundingClientRect(); return { id: el.id || el.getAttribute('aria-label'), x: r.x, y: r.y, w: r.width, h: r.height }; });
    });
    const shown = boxes.filter((b) => b.w > 0 && b.h > 0);
    for (const b of shown) {
      assert.ok(b.x >= -0.5 && b.y >= -0.5 && b.x + b.w <= w + 0.5 && b.y + b.h <= hgt + 0.5, `${b.id} leaves the ${w}×${hgt} screen: ${JSON.stringify(b)}`);
    }
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i], b = shown[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(ox <= 0.5 || oy <= 0.5, `${a.id} overlaps ${b.id} at ${w}×${hgt}`);
    }
    assert.ok(boxes.find((b) => b.id === 'viewport').h >= 80, `canvas too small at ${w}×${hgt}`);
    // No panel's content is wider than its panel (nothing sticks out of the right edge).
    for (const id of ['color', 'palette', 'preview', 'forge', 'tileset', 'tileprops']) {
      await page.locator(`.dock-tab[data-panel="${id}"]`).click();
      const over = await state((pid) => {
        const body = document.querySelector(`.dock-tab[data-panel="${pid}"]`).closest('.dock-group').querySelector('.dock-body');
        const r = body.getBoundingClientRect();
        const out = [...body.querySelectorAll('*')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > r.right + 1 && getComputedStyle(e).position !== 'fixed');
        return out.slice(0, 3).map((e) => `${e.tagName}.${e.className}`);
      }, id);
      assert.deepEqual(over, [], `${id} panel content sticks out at ${w}×${hgt}`);
    }
    await page.locator('.dock-tab[data-panel="preview"]').click();
    // Every tool button is reachable inside the Tools panel (it scrolls rather than cutting off).
    const tools = await state(() => { const body = document.querySelector('#toolbar').closest('.dock-body'); return { sh: body.scrollHeight, ch: body.clientHeight, ov: getComputedStyle(body).overflowY }; });
    assert.ok(tools.sh <= tools.ch + 1 || tools.ov === 'auto', `tools cut off at ${w}×${hgt}`);
    for (const m of ['File', 'Edit', 'View', 'Window']) {
      await page.locator('.menu-btn', { hasText: m }).click();
      const r = await page.locator('.menu-list:not(.submenu)').boundingBox();
      assert.ok(r.x >= 0 && r.x + r.width <= w + 0.5 && r.y + r.height <= hgt + 0.5, `${m} menu leaves the screen at ${w}×${hgt}`);
      await page.keyboard.press('Escape');
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
});

await step('tools fit without cutting off at 1280×800, and grouped tools open a flyout', async () => {
  const last = await page.locator('#toolbar .tool').last().boundingBox();
  const body = await page.locator('#toolbar').evaluate((e) => e.closest('.dock-body').getBoundingClientRect().bottom);
  assert.ok(last.y + last.height <= body, 'last tool is visible');
  const rectGroup = await page.locator('#toolbar .tool[data-tool="rect"]').getAttribute('data-group');
  await page.locator(`#toolbar .tool[data-group="${rectGroup}"]`).click({ button: 'right' });
  await page.locator('.tool-flyout [data-tool="filled-rect"]').click();
  assert.equal(await state(() => window.pixelStudio.app.tool), 'filled-rect');
  assert.equal(await page.locator(`#toolbar .tool[data-group="${rectGroup}"]`).getAttribute('data-tool'), 'filled-rect');
  await page.keyboard.press('b');
});

await step('panels: float, move, dock into another group as a tab, close, reopen, resize, reset', async () => {
  const layout = () => state(() => JSON.parse(localStorage.getItem('pixel-studio.layout')));
  // Drag the Palette tab out over the canvas: it floats.
  const tab = page.locator('.dock-tab[data-panel="palette"]');
  const tb = await tab.boundingBox();
  await page.mouse.move(tb.x + 10, tb.y + 10);
  await page.mouse.down();
  await page.mouse.move(500, 300, { steps: 8 });
  await page.mouse.up();
  let l = await layout();
  assert.deepEqual(l.floating.map((g) => g.tabs), [['palette']]);
  assert.ok(await page.locator('.dock-float #palette-panel').isVisible());
  // Move the floating window by its title.
  const fh = await page.locator('.dock-float .dock-head').boundingBox();
  await page.mouse.move(fh.x + fh.width - 80, fh.y + 10);
  await page.mouse.down();
  await page.mouse.move(fh.x + fh.width - 30, fh.y + 60, { steps: 6 });
  await page.mouse.up();
  l = await layout();
  assert.ok(Math.abs(l.floating[0].y - (fh.y + 50)) <= 2, 'window moved');
  // Resize it from the corner.
  const rz = await page.locator('.dock-float .dock-resize').boundingBox();
  await page.mouse.move(rz.x + 5, rz.y + 5);
  await page.mouse.down();
  await page.mouse.move(rz.x + 65, rz.y + 45, { steps: 4 });
  await page.mouse.up();
  l = await layout();
  assert.equal(l.floating[0].w, 340);
  // Drop it onto the Colour group's title bar: it becomes a tab there.
  const ptab = await page.locator('.dock-float .dock-tab[data-panel="palette"]').boundingBox();
  const chead = await page.locator('.dock-group[data-zone="right"]').first().locator('.dock-head').boundingBox();
  await page.mouse.move(ptab.x + 10, ptab.y + 10);
  await page.mouse.down();
  await page.mouse.move(chead.x + chead.width / 2, chead.y + chead.height / 2, { steps: 10 });
  await page.mouse.up();
  l = await layout();
  assert.equal(l.floating.length, 0);
  assert.deepEqual(l.right.groups[0].tabs, ['color', 'palette']);
  // Drag the Timeline into the left dock, under the tools.
  const tl = await page.locator('.dock-tab[data-panel="timeline"]').boundingBox();
  const tools = await page.locator('.dock-group[data-zone="left"]').boundingBox();
  await page.mouse.move(tl.x + 10, tl.y + 10);
  await page.mouse.down();
  await page.mouse.move(tools.x + tools.width / 2, tools.y + tools.height - 20, { steps: 10 });
  await page.mouse.up();
  l = await layout();
  assert.deepEqual(l.left.groups.map((g) => g.tabs), [['tools'], ['timeline']]);
  assert.equal(l.bottom.groups.length, 0);
  assert.ok(await page.locator('#viewport').evaluate((e) => e.getBoundingClientRect().bottom > window.innerHeight - 60), 'canvas takes the freed space');
  // Collapse and close from the title bar; reopen from the Window menu.
  await page.locator('.dock-group[data-zone="right"]').nth(1).locator('.dock-btn[aria-label="Collapse panel"]').click();
  assert.equal((await layout()).right.groups[1].collapsed, true);
  await page.locator('.dock-group[data-zone="right"]').nth(1).locator('.dock-btn[aria-label="Expand panel"]').click();
  await page.locator('.dock-btn[aria-label="Close Preview"]').click();
  assert.ok(!(await layout()).right.groups.some((g) => g.tabs.includes('preview')));
  await page.locator('.menu-btn', { hasText: 'Window' }).click();
  await page.locator('.menu-item', { hasText: 'Preview' }).click();
  assert.ok((await layout()).right.groups.some((g) => g.tabs.includes('preview')));
  // Resize the right dock with its splitter.
  const sp = await page.locator('.dock-split[data-split="right"]').boundingBox();
  const before = (await layout()).right.size;
  await page.mouse.move(sp.x + 2, sp.y + 200);
  await page.mouse.down();
  await page.mouse.move(sp.x - 58, sp.y + 200, { steps: 4 });
  await page.mouse.up();
  assert.equal((await layout()).right.size, before + 60);
  // The layout survives a reload; Reset Layout restores the default.
  await page.reload();
  await page.waitForSelector('body.ready');
  assert.deepEqual((await layout()).left.groups.map((g) => g.tabs), [['tools'], ['timeline']]);
  await state(() => { window.pixelStudio.run('resetLayout'); });
  l = await layout();
  assert.deepEqual([l.left.groups.map((g) => g.tabs), l.right.groups.map((g) => g.tabs), l.bottom.groups.map((g) => g.tabs)], [[['tools']], [['color'], ['palette'], ['preview', 'forge', 'tileset', 'tileprops']], [['timeline']]]);
});

await step('tile tools: Tile Forge, wrap drawing, offset, tiled preview, import sheet, snap to palette, ramp', async () => {
  // Tile Forge tab: generate grass and open the tiles and the terrain sheet as sprites.
  await page.locator('.dock-tab[data-panel="forge"]').click();
  await page.locator('[data-forge="mat"]').selectOption('dirt');
  await page.locator('[data-forge="variants"]').fill('3');
  await page.waitForFunction(() => document.querySelectorAll('.forge-tile-btn').length === 6);
  const n0 = await state(() => window.pixelStudio.app.docs.length);
  await page.locator('.forge-actions button', { hasText: 'Tiles → sprite' }).click();
  assert.equal(await state(() => window.pixelStudio.app.docs.length), n0 + 1);
  assert.deepEqual(await state(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [192, 32]);
  assert.ok(await state(() => window.pixelStudio.app.doc.sprite.renderFrame(0).data.every((c) => c >>> 24 === 255)), 'ground tiles are opaque');
  await page.locator('.forge-actions button', { hasText: 'Terrain sheet → sprite' }).click();
  assert.deepEqual(await state(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [96, 192]);
  // Paste a single tile into a new 32×32 sprite, and add the material's colours.
  await page.keyboard.press('Control+n');
  await fillDialog({ width: 32, height: 32, background: 'transparent' });
  await submit();
  const palBefore = await state(() => window.pixelStudio.app.doc.sprite.palette.length);
  await page.locator('.forge-actions button', { hasText: 'Colours → palette' }).click();
  assert.ok((await state(() => window.pixelStudio.app.doc.sprite.palette.length)) > palBefore);
  await page.locator('.forge-tile-btn').first().click();
  await page.keyboard.press('Enter');
  assert.ok(await state(() => window.pixelStudio.app.doc.sprite.renderFrame(0).data.every((c) => c >>> 24 === 255)), 'tile pasted');
  const tile = await state(() => [...window.pixelStudio.app.doc.sprite.renderFrame(0).data]);
  // Offset by half (Shift+F) moves the seams to the middle; twice is back to the start.
  await page.keyboard.press('Shift+f');
  assert.equal(await pixel(16, 16), tile[0] >>> 0);
  await page.keyboard.press('Shift+f');
  assert.deepEqual(await state(() => [...window.pixelStudio.app.doc.sprite.renderFrame(0).data]), tile);
  // Wrap drawing: a stroke off the right edge comes back on the left.
  await page.keyboard.press('Shift+n');
  await page.keyboard.press('b');
  await page.locator('[data-opt=wrap]').check();
  await page.keyboard.press('='); await page.keyboard.press('=');
  await setFg(RED);
  await click(31, 10);
  assert.equal(await state(() => { const d = window.pixelStudio.app.doc; return d.sprite.getCel(d.layerId, 0).image.get(0, 10) >>> 0; }), RED);
  await page.locator('[data-opt=wrap]').uncheck();
  await page.keyboard.press('-'); await page.keyboard.press('-');
  // Tiled preview.
  await page.locator('.dock-tab[data-panel="preview"]').click();
  await page.locator('#preview-panel button', { hasText: 'Tiled' }).click();
  assert.equal(await state(() => window.pixelStudio.app.view.previewTiled), true);
  await page.locator('#preview-panel button', { hasText: 'Tiled' }).click();
  // Snap to palette with a two-colour palette.
  await state(() => { const d = window.pixelStudio.app.doc; d.sprite.palette = [0xff0000ff, 0xff00ff00]; });
  await state(() => { window.pixelStudio.run('snapToPalette'); });
  await submit();
  const cols = await state(() => { const d = window.pixelStudio.app.doc; return [...new Set(d.sprite.getCel(d.layerId, 0).image.data.filter((c) => c >>> 24).map((c) => c >>> 0))]; });
  assert.deepEqual(cols, [RED]);
  // A colour ramp adds hue-shifted colours.
  await state(() => { window.pixelStudio.run('makeRamp'); });
  await fillDialog({ base: '5a9e3c', steps: 5 });
  assert.equal(await page.locator('.ramp-sw').count(), 5);
  await submit();
  assert.equal(await state(() => window.pixelStudio.app.doc.sprite.palette.length), 7);
  // Import a sprite sheet: the terrain sheet sprite, saved as PNG, cut into 32×32 frames.
  const png = await state(async () => {
    const d = window.pixelStudio.app.docs.find((x) => x.sprite.width === 96 && x.sprite.height === 192);
    const { encodePNG } = await import('./src/io/png.js');
    return [...(await encodePNG(d.sprite.renderFrame(0)))];
  });
  await (await chooseWith('Control+i')).setFiles({ name: 'terrain.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.locator('.dialog [name=tw]').waitFor();
  await fillDialog({ tw: 32, th: 32, skipEmpty: true });
  await submit();
  await page.waitForFunction(() => window.pixelStudio.app.doc.name === 'terrain');
  const f = await state(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.frames.length]);
  assert.equal(f[0], 32);
  assert.ok(f[1] >= 12 && f[1] <= 18, `${f[1]} frames`);
});

await step('no errors in the browser console', async () => {
  assert.deepEqual(errors, []);
});

// ---- A game server as a file source -------------------------------------------------
const gameFiles = new Map();
let etagN = 0;
await context.route('**/api/art/**', async (route) => {
  const req = route.request();
  const u = new URL(req.url());
  const path = u.searchParams.get('path');
  if (u.pathname.endsWith('/files')) {
    const prefix = path ? path + '/' : '';
    const seen = new Map();
    for (const k of gameFiles.keys()) if (k.startsWith(prefix)) { const r = k.slice(prefix.length).split('/'); seen.set(r[0], r.length > 1 ? 'dir' : 'file'); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([...seen].map(([name, type]) => ({ name, type }))) });
  }
  const f = gameFiles.get(path);
  if (req.method() === 'GET') return f ? route.fulfill({ status: 200, body: f.bytes, headers: { ETag: f.etag } }) : route.fulfill({ status: 404, body: '' });
  const ifMatch = req.headers()['if-match'];
  if (ifMatch && f && ifMatch !== f.etag) return route.fulfill({ status: 412, contentType: 'application/json', body: '{"message":"changed"}' });
  const etag = `"e${++etagN}"`;
  gameFiles.set(path, { bytes: req.postDataBuffer(), etag });
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ etag }) });
});

await step('game server: save, re-save with Ctrl+S, refuse a changed file, open', async () => {
  await page.goto(base + '?server=/api/art&serverLabel=Test%20game');
  await page.waitForSelector('body.ready');
  await page.locator('.menu-btn', { hasText: 'File' }).click();
  assert.ok(await page.locator('.menu-item', { hasText: 'Save to Test game…' }).isVisible());
  await page.locator('.menu-item', { hasText: 'Save to Test game…' }).click();
  await fillDialog({ path: 'sprites/knight.aseprite' });
  await submit();
  await page.waitForFunction(() => window.pixelStudio.app.doc.source?.type === 'server');
  assert.ok(gameFiles.has('sprites/knight.aseprite'));
  const first = await readAseprite(new Uint8Array(gameFiles.get('sprites/knight.aseprite').bytes));
  assert.equal(first.width, await state(() => window.pixelStudio.app.doc.sprite.width));
  await page.keyboard.press('b');
  await setFg(BLACK);
  await click(2, 2);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.pixelStudio.app.doc.source.etag === '"e2"');
  assert.equal(await page.locator('.dialog').count(), 0);
  const second = await readAseprite(new Uint8Array(gameFiles.get('sprites/knight.aseprite').bytes));
  assert.equal(second.renderFrame(0).get(2, 2), BLACK);
  // Someone else changes it on the server: the next save is refused, nothing overwritten.
  gameFiles.get('sprites/knight.aseprite').etag = '"other"';
  await click(3, 3);
  await page.keyboard.press('Control+s');
  await page.waitForSelector('.toast.show.error');
  assert.match(await page.locator('#toast').textContent(), /changed on Test game/);
  // Open from the server.
  await state(() => { window.pixelStudio.run('openServer'); });
  await page.locator('.gh-entry', { hasText: '..' }).click();
  await page.locator('.gh-entry', { hasText: 'sprites' }).click();
  await page.locator('.gh-entry', { hasText: 'knight.aseprite' }).click();
  await page.waitForFunction(() => window.pixelStudio.app.doc.source?.etag === '"other"');
  assert.equal(await pixel(2, 2, 0), BLACK);
});

await step('in a frame: the host page opens a file and gets it back on save', async () => {
  await page.goto(base + 'examples/embed.html');
  await page.waitForFunction(() => window.received.some((m) => m.type === 'ready'));
  const frame = page.frame({ url: /index\.html/ });
  await frame.waitForSelector('body.ready');
  const id = await page.evaluate((bytes) => window.openInEditor('hero.aseprite', new Uint8Array(bytes)), [...asepriteBytes]);
  await page.waitForFunction(() => window.received.some((m) => m.type === 'opened' && m.ok));
  const src = await frame.evaluate(() => window.pixelStudio.app.doc.source);
  assert.deepEqual([src.type, src.id], ['host', id]);
  assert.equal(await frame.evaluate(() => window.pixelStudio.app.doc.sprite.frames.length), 3);
  // Draw in the frame, then Ctrl+S.
  const cbox = await frame.locator('#canvas').boundingBox();
  const v = await frame.evaluate(() => window.pixelStudio.app.doc.view);
  await frame.evaluate(() => { window.pixelStudio.run('tool', 'pencil'); window.pixelStudio.app.fg = 0xff000000; });
  await page.mouse.click(cbox.x + v.panX + 5.5 * v.zoom, cbox.y + v.panY + 5.5 * v.zoom);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.received.some((m) => m.type === 'save'));
  const saved = await page.evaluate(() => { const m = window.received.find((x) => x.type === 'save'); return { id: m.id, name: m.name, bytes: [...m.bytes] }; });
  assert.deepEqual([saved.id, saved.name], [id, 'hero.aseprite']);
  const s = await readAseprite(new Uint8Array(saved.bytes));
  assert.equal(s.renderFrame(0).get(5, 5), BLACK);
  await frame.waitForFunction(() => !window.pixelStudio.app.doc.dirty);
  // Save As to the host page for a new sprite: the host gives it an id.
  await frame.evaluate(() => { window.pixelStudio.run('newFile'); });
  await frame.locator('.dialog button[type=submit]').click();
  await frame.evaluate(() => { window.pixelStudio.run('saveAs'); });
  await frame.locator('.dialog [name=where]').selectOption('host');
  await frame.locator('.dialog button[type=submit]').click();
  await frame.waitForFunction(() => window.pixelStudio.app.doc.source?.type === 'host' && window.pixelStudio.app.doc.source.id);
  assert.equal(await page.evaluate(() => window.received.filter((m) => m.type === 'save').length), 2);
});

await step('no errors in the browser console (server and frame)', async () => {
  assert.deepEqual(errors, []);
});

await step('phone layout: full-screen canvas, tool strip, sheets, touch drawing, pinch zoom, back to docks', async () => {
  const { devices } = require('playwright');
  for (const devName of ['Pixel 7', 'Pixel 7 landscape', 'iPhone 13']) {
    const ctx = await browser.newContext({ ...devices[devName], serviceWorkers: 'block' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(base);
    await p.waitForSelector('body.ready');
    assert.ok(await p.evaluate(() => document.body.classList.contains('mobile')), `${devName}: phone layout on`);
    const W = p.viewportSize().width, H = p.viewportSize().height;
    const box = async (sel) => p.locator(sel).boundingBox();
    const top = await box('#mobile-top'), view = await box('#viewport'), bottom = await box('#mobile-bottom');
    assert.ok(top.y >= 0 && top.y + top.height <= view.y + 0.5, `${devName}: top bar above the canvas`);
    assert.ok(view.y + view.height <= bottom.y + 0.5 && bottom.y + bottom.height <= H + 0.5, `${devName}: bottom bars below it, on screen`);
    assert.ok(view.height >= H * 0.45, `${devName}: the canvas gets most of the screen (${view.height} of ${H})`);
    assert.ok(view.width >= W - 1, `${devName}: and the full width`);
    // Every panel button has its icon.
    const broken = await p.evaluate(async () => { const out = []; for (const b of document.querySelectorAll('.m-sheet-btn')) { const ico = b.querySelector('.ico'); if (!ico && !b.querySelector('.m-swatch')) { out.push(b.dataset.sheet); continue; } if (ico) { const u = /url\("(.*)"\)/.exec(ico.style.maskImage || ico.style.webkitMaskImage)?.[1]; if (!u || !(await fetch(u)).ok) out.push(b.dataset.sheet); } } return out; });
    assert.deepEqual(broken, [], `${devName}: panel buttons without an icon`);
    // Tap a tool, tap to draw.
    await p.locator('#mobile-tools .tool[data-tool="pencil"]').tap();
    const pt = async (x, y) => { const b = await box('#canvas'); const v = await p.evaluate(() => window.pixelStudio.app.doc.view); return [b.x + v.panX + (x + 0.5) * v.zoom, b.y + v.panY + (y + 0.5) * v.zoom]; };
    await p.touchscreen.tap(...(await pt(3, 3)));
    assert.equal(await p.evaluate(() => window.pixelStudio.app.doc.sprite.renderFrame(0).get(3, 3) >>> 0), 0xff000000, `${devName}: a tap draws`);
    // Undo from the top bar.
    await p.locator('#mobile-top button[aria-label="Undo"]').tap();
    assert.equal(await p.evaluate(() => window.pixelStudio.app.doc.sprite.renderFrame(0).get(3, 3) >>> 0), 0);
    // Two fingers: the first finger's stroke is dropped and the canvas zooms.
    const z0 = await p.evaluate(() => window.pixelStudio.app.doc.view.zoom);
    const [ax, ay] = await pt(10, 16), [bx, by] = await pt(20, 16);
    const cb = await box('#canvas');
    await p.evaluate(({ ax, ay, bx, by }) => {
      const c = document.getElementById('canvas');
      const ev = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: id === 1, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
      ev('pointerdown', 1, ax, ay); ev('pointermove', 1, ax + 2, ay);
      ev('pointerdown', 2, bx, by);
      for (let k = 1; k <= 5; k++) { ev('pointermove', 1, ax - k * 10, ay); ev('pointermove', 2, bx + k * 10, by); }
      ev('pointerup', 2, bx + 50, by); ev('pointerup', 1, ax - 50, ay);
    }, { ax, ay, bx, by });
    void cb;
    const z1 = await p.evaluate(() => window.pixelStudio.app.doc.view.zoom);
    assert.ok(z1 > z0 * 1.3, `${devName}: pinch zoomed (${z0} → ${z1})`);
    assert.ok(await p.evaluate(() => window.pixelStudio.app.doc.sprite.renderFrame(0).data.every((c) => !c)), `${devName}: the first finger left no stroke`);
    assert.equal(await p.evaluate(() => window.pixelStudio.app.doc.history.undoStack.length), 0, 'no undo step left behind');
    // Sheets: colour, layers, options; they leave the top and bottom bars usable.
    for (const id of ['color', 'timeline', 'options', 'palette']) {
      await p.locator(`.m-sheet-btn[data-sheet="${id}"]`).tap();
      const sh = await box('.m-sheet');
      const t2 = await box('#mobile-top'), b2 = await box('#mobile-bottom');
      assert.ok(sh.y >= t2.y + t2.height - 0.5 && sh.y + sh.height <= b2.y + 0.5, `${devName}: ${id} sheet sits between the bars`);
      assert.ok(sh.x >= -0.5 && sh.x + sh.width <= W + 0.5, `${devName}: ${id} sheet on screen`);
      assert.ok(await p.locator('.m-sheet-body > *').first().isVisible());
    }
    await p.locator('.m-sheet .m-btn[aria-label="Close"]').tap();
    assert.equal(await p.locator('.m-sheet').count(), 0);
    // The menu sheet runs commands.
    await p.locator('#mobile-top button[aria-label="Menu"]').tap();
    await p.locator('.m-menu-sec summary', { hasText: 'Frame' }).tap();
    await p.locator('.m-menu-sec .menu-item', { hasText: 'New Empty Frame' }).tap();
    assert.equal(await p.evaluate(() => window.pixelStudio.app.doc.sprite.frames.length), 2);
    assert.deepEqual(errs, []);
    // Growing the window brings the docks back with every panel in place.
    await p.setViewportSize({ width: 1280, height: 800 });
    await p.waitForTimeout(200);
    assert.ok(!(await p.evaluate(() => document.body.classList.contains('mobile'))), 'desktop layout again');
    for (const id of ['toolbar', 'color-panel', 'palette-panel', 'timeline']) assert.ok(await p.locator(`.dock-zone #${id}`).count() === 1, `${id} back in a dock`);
    await ctx.close();
  }
});

await step('Simple mode on a phone: big tools, colours, size, mirror, new picture, save picture, back to the full editor', async () => {
  const { devices } = require('playwright');
  const ctx = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block', acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(base);
  await p.waitForSelector('body.ready');
  // Turn it on from the phone menu.
  await p.locator('#mobile-top button[aria-label="Menu"]').tap();
  await p.locator('.m-menu-sec summary', { hasText: 'View' }).tap();
  await p.locator('.m-menu-sec .menu-item', { hasText: 'Simple Mode' }).tap();
  await p.waitForFunction(() => document.body.classList.contains('simple'), null, { timeout: 5000 });
  const W = p.viewportSize().width, H = p.viewportSize().height;
  const top = await p.locator('#simple-top').boundingBox(), view = await p.locator('#viewport').boundingBox(), bottom = await p.locator('#simple-bottom').boundingBox();
  assert.ok(top.y + top.height <= view.y + 0.5 && view.y + view.height <= bottom.y + 0.5 && bottom.y + bottom.height <= H + 0.5, 'bars round the canvas, on screen');
  assert.ok(view.height >= H * 0.4 && view.width >= W - 1, 'the canvas still gets most of the screen');
  assert.equal(await p.locator('#mobile-bottom').isVisible(), false, 'the phone tool strip is hidden');
  // Every control is big enough to tap (at least 44 px).
  for (const sel of ['.s-tool', '#simple-top .s-btn', '.s-colour']) {
    const sizes = await p.locator(sel).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return Math.min(r.width, r.height); }));
    assert.ok(sizes.every((n) => n >= 44), `${sel}: ${sizes}`);
  }
  // Every icon loads.
  const bad = await p.evaluate(async () => (await Promise.all([...document.querySelectorAll('#simple-top .ico, #simple-bottom .ico')].map(async (i) => { const u = /url\("(.*)"\)/.exec(i.style.maskImage || i.style.webkitMaskImage)?.[1]; return u && (await fetch(u)).ok ? null : u; }))).filter(Boolean));
  assert.deepEqual(bad, []);
  const pt = async (x, y) => { const b = await p.locator('#canvas').boundingBox(); const v = await p.evaluate(() => window.pixelStudio.app.doc.view); return [b.x + v.panX + (x + 0.5) * v.zoom, b.y + v.panY + (y + 0.5) * v.zoom]; };
  const px = (x, y) => p.evaluate(([x, y]) => window.pixelStudio.app.doc.sprite.renderFrame(0).get(x, y) >>> 0, [x, y]);
  // Pick a colour swatch, draw with a bigger brush and the mirror on.
  await p.locator('.s-colour:not(.current)').nth(5).tap();
  const fg = await p.evaluate(() => window.pixelStudio.app.fg >>> 0);
  await p.locator('#s-size').fill('3');
  assert.equal(await p.evaluate(() => window.pixelStudio.app.opts.brushSize), 3);
  await p.locator('#s-mirror').tap();
  assert.equal(await p.locator('#s-mirror').getAttribute('aria-pressed'), 'true');
  await p.locator('.s-tool[data-tool="pencil"]').tap();
  await p.touchscreen.tap(...(await pt(4, 10)));
  const sw = await p.evaluate(() => window.pixelStudio.app.doc.sprite.width);
  assert.equal(await px(4, 10), fg);
  assert.equal(await px(5, 10), fg, 'a 3-pixel brush');
  assert.equal(await px(sw - 5, 10), fg, 'mirrored');
  await p.locator('#s-mirror').tap();
  // Fill and undo.
  await p.locator('.s-tool[data-tool="bucket"]').tap();
  await p.touchscreen.tap(...(await pt(20, 20)));
  assert.equal(await px(20, 20), fg);
  await p.locator('#simple-top button[aria-label="Undo"]').tap();
  assert.notEqual(await px(20, 20), fg);
  // The colour sheet opens and closes, and gives the panel back.
  await p.locator('.s-colour.current').tap();
  assert.ok(await p.locator('.s-sheet #color-panel').isVisible());
  await p.locator('.s-sheet button[aria-label="Close"]').tap();
  assert.equal(await p.locator('.s-sheet').count(), 0);
  assert.equal(await p.locator('#dock-park #color-panel').count(), 1);
  // Menu: a new 16×16 picture with a white background, then save it as a big PNG.
  await p.locator('#simple-top button[aria-label="Menu"]').tap();
  await p.locator('.s-size-btn', { hasText: '16' }).first().tap();
  assert.deepEqual(await p.evaluate(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [16, 16]);
  assert.equal(await px(0, 0), WHITE);
  await p.locator('.s-tool[data-tool="pencil"]').tap();
  await p.touchscreen.tap(...(await pt(8, 8)));
  await p.locator('#simple-top button[aria-label="Menu"]').tap();
  const dl = p.waitForEvent('download');
  await p.locator('.s-menu-item', { hasText: 'Save as picture' }).tap();
  const file = await dl;
  const { decodePNG } = await import('../../src/io/png.js');
  const img = await decodePNG(new Uint8Array(await readFile(await file.path())));
  assert.deepEqual([img.width, img.height], [1024, 1024], 'each pixel becomes a 64×64 block');
  assert.equal(img.get(8 * 64 + 10, 8 * 64 + 10) >>> 0, fg);
  // It stays on after a reload.
  await p.reload();
  await p.waitForSelector('body.ready');
  assert.ok(await p.evaluate(() => document.body.classList.contains('simple')));
  // Full editor: back to the phone layout with its tool strip.
  await p.locator('#simple-top .exit').tap();
  assert.ok(!(await p.evaluate(() => document.body.classList.contains('simple'))));
  assert.ok(await p.locator('#mobile-tools #toolbar').isVisible());
  // And on a big screen it gives the docks back.
  await p.evaluate(() => window.pixelStudio.run('simpleMode', true));
  await p.waitForFunction(() => document.body.classList.contains('simple'));
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.evaluate(() => window.pixelStudio.run('simpleMode', false));
  await p.waitForFunction(() => !document.body.classList.contains('simple'));
  await p.waitForTimeout(150);
  for (const id of ['toolbar', 'color-panel', 'timeline']) assert.equal(await p.locator(`.dock-zone #${id}`).count(), 1, `${id} docked`);
  assert.deepEqual(errs, []);
  await ctx.close();
});

await step('KichiCreator: export tilesets, objects, icons and parts into the editor, open them again, save back', async () => {
  const kc = fakeKichi({ types: ['core-world.tileset', 'core-world.object-set', 'items.item'] });
  kc.rows.set('items.item/iron-sword', { row: { key: 'iron-sword', name: 'Iron sword', icon: '' }, revision: 3 });
  const body = new NodeImage(832, 1344); for (let y = 0; y < 64; y++) for (let x = 20; x < 44; x++) body.set(x, y, 0xff7090c0);
  const bodyPng = Buffer.from(await encodePNGNode(body));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  await ctx.route(/\/api\/editor\//, async (route) => {
    const req = route.request();
    const r = kc.handle(req.method(), req.url(), req.postData());
    await route.fulfill({ status: r.status, body: r.body, contentType: r.type });
  });
  await ctx.route(/\/assets\/[0-9a-f]{64}\.png$/, async (route) => { const r = kc.handle('GET', route.request().url()); await route.fulfill({ status: r.status, body: r.body, contentType: 'image/png' }); });
  await ctx.route(/\/assets\/lpc\/sheets\/male\/body\/layer_1\.png$/, (route) => route.fulfill({ status: 200, body: bodyPng, contentType: 'image/png' }));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(base + '?kc=/api&kcLabel=Test%20Creator');
  await p.waitForSelector('body.ready');
  await p.evaluate(() => { window.kcHeard = []; new BroadcastChannel('kichicreator').onmessage = (e) => window.kcHeard.push(e.data); });
  const menu = async (item) => { await p.locator('.menu-btn', { hasText: 'KichiCreator' }).click(); await p.locator('.menu-item', { hasText: item }).click(); };
  const ok = () => p.locator('.dialog button[type=submit]').click();
  const fill = async (vals) => { for (const [n, v] of Object.entries(vals)) { const el = p.locator(`.dialog [name="${n}"]`); const t = await el.evaluate((e) => (e.tagName === 'SELECT' ? 'select' : e.type)); if (t === 'select') await el.selectOption(String(v)); else if (t === 'checkbox') await el.setChecked(!!v); else await el.fill(String(v)); } };
  const toast = async (re) => { await p.waitForFunction((src) => new RegExp(src).test(document.querySelector('#toast')?.textContent || ''), re.source, { timeout: 8000 }); };
  // Connection check.
  await menu('Check the Connection');
  await toast(/Connected to Test Creator: you can change its content/);
  // 1. A forged LPC terrain sheet as a tileset with a terrain.
  await p.evaluate(() => window.pixelStudio.run('forgeSheet'));
  await menu('Export as Tileset');
  await fill({ name: 'Meadow Grass' });
  assert.equal(await p.locator('.dialog [name="key"]').inputValue(), 'meadow-grass');
  await ok();
  await toast(/Tileset meadow-grass: 18 tiles, 1 terrain saved in Test Creator/);
  const ts = kc.rows.get('core-world.tileset/meadow-grass');
  assert.deepEqual([ts.revision, ts.row.columns, ts.row.rows, ts.row.cell_px, ts.row.terrains.length, ts.row.terrains[0].fill.length], [1, 3, 6, 32, 1, 4]);
  assert.ok(kc.assets.get(ts.row.image).tags.includes('tiles'));
  // 2. Draw a tree and export it as an object.
  await p.evaluate(() => { const { run } = window.pixelStudio; run('newFile'); });
  await fill({ width: 32, height: 48, background: 'transparent' }); await ok();
  await p.evaluate(() => { const { app } = window.pixelStudio; const d = app.doc; d.change('tree'); const img = d.sprite.celImage(d.layerId, 0); for (let y = 4; y < 30; y++) for (let x = 4; x < 28; x++) img.set(x, y, 0xff2e8b3a); for (let y = 30; y < 44; y++) for (let x = 13; x < 19; x++) img.set(x, y, 0xff2a4a6b); });
  await menu('Export as Objects');
  await fill({ name: 'Oak Tree', kind: 'tree', solid: true, credits: 'Drawn in Painter' });
  await ok();
  // The review step: one object; leave its foot at the bottom centre, add a lamp-sized light.
  await p.locator('.kc-obj[data-object="oak-tree"]').waitFor();
  await p.locator('.kc-obj [data-obj="light"]').selectOption('96');
  await p.locator('.kc-obj [data-obj="glow"]').selectOption('1');
  await ok();
  await toast(/Object set oak-tree: 1 object saved in Test Creator/);
  let os = kc.rows.get('core-world.object-set/oak-tree');
  assert.deepEqual(os.row.objects.map((o) => [o.id, o.kind, o.solid]), [['oak-tree', 'tree', true]]);
  assert.deepEqual(os.row.objects[0].sprite, { x: 0, y: 0, w: 24, h: 40 }, 'trimmed to its pixels');
  assert.deepEqual(os.row.objects[0].foot, { x: 12, y: 40 }, 'stands on its bottom centre');
  assert.equal(os.row.credits, 'Drawn in Painter');
  assert.equal(os.row.objects[0].light.radius, 96, 'light from the review step');
  assert.deepEqual(os.row.objects[0].glow, { x: 0, y: 0, w: 24, h: 40, strength: 1 });
  // KichiCreator changes the light; Painter changes the drawing and saves with Ctrl+S.
  os.row.objects[0].light = { radius: 80, color: '#ffd8b0', intensity: 1 };
  await p.evaluate(() => { delete window.pixelStudio.app.doc.sprite.meta.objects['oak-tree'].light; });
  await p.evaluate(() => { const { app } = window.pixelStudio; const d = app.doc; d.change('more'); d.sprite.celImage(d.layerId, 0).set(4, 2, 0xff2e8b3a); });
  await p.locator('#statusbar').click();
  await p.keyboard.press('Control+s');
  await p.waitForFunction(() => window.pixelStudio.app.doc.source?.revision === 2);
  os = kc.rows.get('core-world.object-set/oak-tree');
  assert.equal(os.revision, 2);
  assert.equal(os.row.objects[0].light.radius, 80, 'what was set in KichiCreator stays');
  assert.equal(os.row.objects[0].sprite.h, 42);
  // Two separate shapes become two objects.
  await p.evaluate(() => { const { app } = window.pixelStudio; const d = app.doc; d.change('rock'); const img = d.sprite.celImage(d.layerId, 0); img.clear(); for (let y = 2; y < 10; y++) for (let x = 2; x < 10; x++) img.set(x, y, 0xff808080); for (let y = 30; y < 40; y++) for (let x = 18; x < 30; x++) img.set(x, y, 0xff606060); d.source = null; });
  await menu('Export as Objects');
  await fill({ name: 'Rocks', split: 'shapes', kind: 'rock' });
  await ok();
  // Review: set the second rock's foot by clicking near its top-left on its picture.
  const pic = p.locator('.kc-obj[data-object="rocks-2"] .kc-obj-pic');
  const pb = await pic.boundingBox();
  await p.mouse.click(pb.x + pb.width * 0.25, pb.y + pb.height * 0.5);
  await p.locator('.kc-obj[data-object="rocks-2"] [data-obj="solid"]').uncheck();
  await ok();
  await toast(/Object set rocks: 2 objects saved/);
  const rocks = kc.rows.get('core-world.object-set/rocks').row.objects;
  const r2 = rocks[1];
  assert.equal(r2.solid, false);
  assert.ok(Math.abs(r2.foot.x - (r2.sprite.x + 3)) <= 1 && Math.abs(r2.foot.y - (r2.sprite.y + 5)) <= 1, JSON.stringify([r2.foot, r2.sprite]));
  assert.deepEqual(kc.rows.get('core-world.object-set/rocks').row.objects.map((o) => o.id), ['rocks', 'rocks-2']);
  // Slices as objects: named after the slices, standing on their pivots, cut to their bounds.
  await p.evaluate(async () => {
    const { makeSlice } = await import('./src/core/slices.js');
    const d = window.pixelStudio.app.doc;
    d.change('slices');
    d.sprite.slices.push(makeSlice('Grey rock', { x: 1, y: 1, w: 10, h: 10 }, { pivot: { x: 5, y: 9 } }), makeSlice('Big rock', { x: 16, y: 28, w: 16, h: 14 }));
    d.source = null;
  });
  await menu('Export as Objects');
  assert.equal(await p.locator('.dialog [name="split"]').inputValue(), 'slices', 'a sprite with slices exports one object per slice by default');
  await fill({ name: 'Slice Rocks', kind: 'rock' });
  await ok();
  await p.locator('.kc-obj[data-object="slice-rocks-2"]').waitFor();
  assert.equal(await p.locator('.kc-obj[data-object="slice-rocks"] [data-obj="label"]').inputValue(), 'Grey rock');
  await ok();
  await toast(/Object set slice-rocks: 2 objects saved/);
  const sr = kc.rows.get('core-world.object-set/slice-rocks').row.objects;
  assert.deepEqual(sr.map((o) => [o.label, o.sprite.w, o.sprite.h]), [['Grey rock', 10, 10], ['Big rock', 16, 14]]);
  assert.deepEqual([sr[0].foot.x - sr[0].sprite.x, sr[0].foot.y - sr[0].sprite.y], [5, 9], 'the pivot is the foot');
  assert.deepEqual([sr[1].foot.x - sr[1].sprite.x, sr[1].foot.y - sr[1].sprite.y], [8, 14], 'no pivot: the bottom centre');
  // 3. Open the object set from KichiCreator, change it, save it back: the objects stay.
  await menu('Open Object Set');
  await p.locator('.kc-list .gh-entry', { hasText: 'oak-tree' }).click();
  await p.waitForFunction(() => window.pixelStudio.app.doc.source?.key === 'oak-tree' && window.pixelStudio.app.doc.source.opts?.atlas);
  assert.deepEqual(await p.evaluate(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [24, 42]);
  await p.evaluate(() => { const { app } = window.pixelStudio; const d = app.doc; d.change('fix'); d.sprite.celImage(d.layerId, 0).set(0, 41, 0xff000000); });
  await p.locator('#statusbar').click();
  await p.keyboard.press('Control+s');
  await p.waitForFunction(() => window.pixelStudio.app.doc.source?.revision === 3);
  os = kc.rows.get('core-world.object-set/oak-tree');
  assert.equal(os.row.objects[0].light.radius, 80);
  assert.ok(kc.assets.has(os.row.image), 'the new picture is in the library');
  // Someone changes it in KichiCreator; saving again is refused, nothing overwritten.
  os.revision = 9;
  await p.keyboard.press('Control+s');
  await toast(/changed in Test Creator since you opened it/);
  assert.equal(kc.rows.get('core-world.object-set/oak-tree').revision, 9);
  // Tile settings set in the Tile Properties panel go with the tileset.
  await p.evaluate(() => window.pixelStudio.run('forgeSheet'));
  await p.locator('.dock-tab[data-panel="tileprops"]').click();
  const tv = await p.locator('.tp-view').evaluate((c) => [c.clientWidth, c.clientHeight]);
  await p.locator('.tp-view').click({ position: { x: tv[0] * (1.5 / 3), y: tv[1] * (0.5 / 6) } }); // tile 2
  await p.locator('[data-tp="solid"]').check();
  await p.locator('[data-tp="height"]').fill('2');
  await p.locator('[data-tp="height"]').press('Enter');
  assert.deepEqual(await p.evaluate(() => window.pixelStudio.app.doc.sprite.meta.tiles['2']), { solid: true, height: 2 });
  await p.locator('[data-tp="overlay"]').check();
  await menu('Export as Tileset');
  await fill({ name: 'Grass With Flags' });
  await ok();
  await toast(/Tileset grass-with-flags/);
  const flagged = kc.rows.get('core-world.tileset/grass-with-flags').row.tiles.find((t) => t.id === 2);
  assert.deepEqual([flagged.solid, flagged.height], [true, 2]);
  // Animated water: two frames become one sheet with every tile animated; opened again, two frames.
  await p.evaluate(() => { const { run, app } = window.pixelStudio; run('newFrame'); const d = app.doc; d.change('ripple'); d.sprite.celImage(d.layerId, 1).set(40, 40, 0xffff0000); });
  await menu('Export as Tileset');
  await fill({ name: 'Animated Grass', key: 'animated-grass', animate: true, frameMs: 180 }); // this sprite already exports to grass-with-flags: a new key
  await ok();
  await toast(/Tileset animated-grass: 18 tiles, 2 frames, 1 terrain/);
  const an = kc.rows.get('core-world.tileset/animated-grass').row;
  assert.deepEqual([an.columns, an.rows], [6, 6]);
  assert.ok(an.tiles.every((t) => t.frames === 2 && t.frame_ms === 180));
  assert.equal(an.tiles.find((t) => t.id === 3).solid, true, 'tile 2 is cell 3 on the animated sheet');
  const tabsBefore = await p.evaluate(() => window.pixelStudio.app.docs.length);
  await menu('Open Tileset');
  await p.locator('.kc-list .gh-entry', { hasText: 'animated-grass' }).click();
  // Wait for the new tab (the sprite just exported is linked to animated-grass too).
  await p.waitForFunction((n) => window.pixelStudio.app.docs.length === n + 1 && window.pixelStudio.app.doc.source?.key === 'animated-grass', tabsBefore);
  const opened = await p.evaluate(() => { const d = window.pixelStudio.app.doc; return [d.sprite.width, d.sprite.frames.length, d.sprite.frames[0].duration, d.sprite.renderFrame(1).get(40, 40) >>> 0, d.sprite.meta.tiles['2']]; });
  assert.deepEqual(opened, [96, 2, 180, 0xffff0000, { solid: true, height: 2 }]);
  // 4. An item icon given to an existing item.
  await menu('Export as Item Icon');
  await fill({ name: 'Iron sword icon', item: 'iron-sword' });
  await ok();
  await toast(/Iron sword now has this icon in Test Creator/);
  const sword = kc.rows.get('items.item/iron-sword');
  assert.equal(sword.revision, 4);
  assert.ok(kc.assets.has(sword.row.icon) && kc.assets.get(sword.row.icon).tags.includes('items'));
  // 5. Character parts: a new LPC sheet with the body to trace; uploaded as an asset until the server has part rows.
  await menu('Export as Character Part');
  await toast(/A character part is an LPC sheet of 832 × 1344/);
  await menu('New Character Part');
  await fill({ name: 'Spiky hair', body: 'male', layer: 'hair_front' });
  await ok();
  await p.waitForFunction(() => window.pixelStudio.app.doc.sprite.width === 832);
  const layers = await p.evaluate(() => window.pixelStudio.app.doc.sprite.layers.map((l) => [l.name, !!l.reference]));
  assert.deepEqual(layers.map((l) => l[1]), [true, false], 'the body is a reference layer');
  await p.evaluate(() => { const { app } = window.pixelStudio; const d = app.doc; d.change('hair'); const img = d.sprite.celImage(d.layerId, 0); for (let x = 22; x < 42; x++) img.set(x, 8, 0xff2050a0); });
  await menu('Export as Character Part');
  assert.equal(await p.locator('.dialog [name="body_male"]').isChecked(), true);
  assert.match(await p.locator('.dialog').textContent(), /cannot take new character parts yet/);
  await ok();
  await toast(/The sheet is in the Test Creator asset library/);
  const sheetAsset = [...kc.assets.values()].find((a) => a.tags.includes('paperdoll'));
  assert.ok(sheetAsset && sheetAsset.tags.includes('hair_front'));
  // The uploaded sheet leaves the reference body out.
  const { decodePNG } = await import('../../src/io/png.js');
  const sheetImg = await decodePNG(new Uint8Array(sheetAsset.bytes));
  assert.equal(sheetImg.get(30, 30) >>> 0, 0, 'no body pixels in the part');
  assert.equal(sheetImg.get(30, 8) >>> 0, 0xff2050a0);
  // Once the server is updated with part rows (request R2), the same export saves one.
  await ctx.unroute(/\/api\/editor\//);
  const kc2 = fakeKichi({ types: ['core-world.tileset', 'core-world.object-set', 'items.item', 'paperdoll.part'] });
  for (const [k, v] of kc.assets) kc2.assets.set(k, v);
  await ctx.route(/\/api\/editor\//, async (route) => { const req = route.request(); const r = kc2.handle(req.method(), req.url(), req.postData()); await route.fulfill({ status: r.status, body: r.body, contentType: r.type }); });
  await menu('Check the Connection'); // reads again what the server supports
  await toast(/Connected to Test Creator/);
  await menu('Export as Character Part');
  await fill({ name: 'Spiky hair', body_female: true });
  await ok();
  await toast(/Character part spiky-hair on hair_front saved/);
  const part = kc2.rows.get('paperdoll.part/spiky-hair').row;
  assert.deepEqual(Object.keys(part.sheets).sort(), ['female', 'male']);
  assert.equal(part.layer, 'hair_front');
  // An "Edit in Painter" link opens a row straight away.
  const p2 = await ctx.newPage();
  await ctx.unroute(/\/api\/editor\//);
  await ctx.route(/\/api\/editor\//, async (route) => { const req = route.request(); const r = kc.handle(req.method(), req.url(), req.postData()); await route.fulfill({ status: r.status, body: r.body, contentType: r.type }); });
  await p2.goto(base + '?kc=/api&open=core-world.tileset:meadow-grass');
  await p2.waitForFunction(() => window.pixelStudio?.app.doc?.source?.key === 'meadow-grass');
  assert.deepEqual(await p2.evaluate(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.gridSize.w]), [96, 32]);
  await p2.close();
  // The editor tab hears about every save.
  const heard = await p.evaluate(() => window.kcHeard.map((m) => `${m.contentType}/${m.key}`));
  assert.ok(heard.includes('paperdoll.part/spiky-hair'), heard.join());
  assert.deepEqual(errs, []);
  await ctx.close();
});

await step('opening a new version: the loading screen says it is updating, reloads once, then goes', async () => {
  const version = JSON.parse(await readFile(new URL('../../version.json', import.meta.url), 'utf8')).version;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // Record what the loading screen says, across the reload.
  await ctx.addInitScript(() => {
    const log = JSON.parse(sessionStorage.getItem('splashLog') || '[]');
    const note = () => { const t = document.querySelector('.splash-status')?.textContent; if (t && log[log.length - 1] !== t) { log.push(t); sessionStorage.setItem('splashLog', JSON.stringify(log)); } };
    new MutationObserver(note).observe(document, { subtree: true, childList: true, characterData: true });
    const loads = Number(sessionStorage.getItem('loads') || 0) + 1;
    sessionStorage.setItem('loads', String(loads));
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(base + 'version.json');
  await p.evaluate(() => { localStorage.setItem('kcp.version', '2000.01.01-1'); sessionStorage.clear(); });
  await p.goto(base);
  await p.waitForFunction(() => document.body.classList.contains('ready') && !document.getElementById('splash'), null, { timeout: 20000 });
  const log = await p.evaluate(() => JSON.parse(sessionStorage.getItem('splashLog') || '[]'));
  assert.ok(log.includes(`Updating to ${version}…`), log.join(' | '));
  assert.equal(await p.evaluate(() => sessionStorage.getItem('loads')), '2', 'reloaded exactly once');
  assert.equal(await p.evaluate(() => localStorage.getItem('kcp.version')), version);
  assert.ok((await p.evaluate(() => caches.keys())).includes(`kcp-${version}`), 'the new version\'s offline files');
  // Opening again with the same version: no update, one load.
  await p.evaluate(() => sessionStorage.setItem('loads', '0'));
  await p.reload();
  await p.waitForFunction(() => document.body.classList.contains('ready') && !document.getElementById('splash'));
  assert.equal(await p.evaluate(() => sessionStorage.getItem('loads')), '1');
  // The About box shows the version.
  await p.evaluate(() => { window.pixelStudio.run('about'); }); // the dialog's promise only settles when it closes
  assert.match(await p.locator('.dialog').textContent(), new RegExp(`Version ${version.replace(/\./g, '\\.')}`));
  assert.deepEqual(errs, []);
  await ctx.close();
});

await step('welcome screen cards, and tabs that fall back to icons when crowded', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  await p.goto(base);
  await p.waitForSelector('body.ready');
  await p.evaluate(() => { const { app, run } = window.pixelStudio; while (app.docs.length) { app.docs[0].dirty = false; run('closeDoc', app.docs[0]); } });
  await p.waitForSelector('.welcome-card');
  assert.ok((await p.locator('.welcome-card').count()) >= 6);
  await p.locator('.welcome-card', { hasText: 'Tile sheet' }).click();
  assert.deepEqual(await p.evaluate(() => { const s = window.pixelStudio.app.doc.sprite; return [s.width, s.height, s.gridSize.w]; }), [256, 256, 32]);
  await p.evaluate(() => { const { app, run } = window.pixelStudio; app.doc.dirty = false; run('closeDoc'); });
  await p.locator('.welcome-card', { hasText: 'Terrain block' }).click();
  assert.deepEqual(await p.evaluate(() => [window.pixelStudio.app.doc.sprite.width, window.pixelStudio.app.doc.sprite.height]), [96, 192]);
  // The four tabs beside Preview do not fit their names at this width: icons, each still named.
  const g = p.locator('.dock-group', { has: p.locator('.dock-tab[data-panel="tileprops"]') });
  await p.waitForFunction(() => document.querySelector('.dock-tab[data-panel="tileprops"]').closest('.dock-group').classList.contains('compact-tabs'));
  assert.equal(await g.locator('.dock-tab-label').first().isVisible(), false);
  assert.equal(await g.locator('.dock-tab[data-panel="forge"]').getAttribute('aria-label'), 'Tile Forge');
  // Widen the right dock: the names come back.
  const sp = await p.locator('.dock-split[data-split="right"]').boundingBox();
  await p.mouse.move(sp.x + 2, sp.y + 300); await p.mouse.down(); await p.mouse.move(sp.x - 300, sp.y + 300, { steps: 6 }); await p.mouse.up();
  await p.waitForFunction(() => !document.querySelector('.dock-tab[data-panel="tileprops"]').closest('.dock-group').classList.contains('compact-tabs'));
  assert.equal(await g.locator('.dock-tab-label').first().isVisible(), true);
  await ctx.close();
});

await step('paw prints behind the canvas; only the features KichiCreator must add first are shown as Soon, and not run', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  await p.goto(base + '?kc=/api');
  await p.waitForSelector('body.ready');
  // The workspace shows the credited paw trail, and the canvas leaves its background clear.
  const bg = await p.evaluate(() => { const st = getComputedStyle(document.querySelector('#viewport'), '::before'); return st.maskImage || st.webkitMaskImage; });
  assert.match(bg, /paw-trail\.svg/);
  assert.equal((await p.request.get(base + 'assets/app/paw-trail.svg')).status(), 200);
  const corner = await p.evaluate(() => document.querySelector('#canvas').getContext('2d').getImageData(1, 1, 1, 1).data[3]);
  assert.equal(corner, 0);
  // Every menu but KichiCreator's has no Soon items left.
  const soonIn = async (menu) => {
    await p.locator('.menu-btn', { hasText: new RegExp(`^${menu}$`) }).click();
    const n = await p.locator('.menu-list .menu-item.soon').count();
    await p.keyboard.press('Escape'); await p.locator('#statusbar').click();
    return n;
  };
  for (const m of ['File', 'Edit', 'Sprite', 'Layer', 'Frame', 'Tiles', 'Select', 'View', 'Help']) assert.equal(await soonIn(m), 0, `${m} menu`);
  // KichiCreator: the two that wait on KichiCreator changes, greyed, with a badge and a note.
  await p.locator('.menu-btn', { hasText: 'KichiCreator' }).click();
  const soonItems = p.locator('.menu-list .menu-item.soon');
  assert.deepEqual(await soonItems.allTextContents(), ['Export as Monster Sheet…Soon', 'New Item from This Icon…Soon']);
  assert.equal(await soonItems.first().getAttribute('aria-disabled'), 'true');
  assert.match(await soonItems.first().getAttribute('title'), /Not available yet\. Needs a KichiCreator change first/);
  const before = await p.evaluate(() => window.pixelStudio.app.docs.length);
  await soonItems.first().click({ force: true });
  await p.waitForSelector('.toast:has-text("not available yet")');
  assert.equal(await p.evaluate(() => window.pixelStudio.app.docs.length), before);
  // Soon items stay out of the command palette and the shortcut list.
  const labels = await p.evaluate(async () => (await import('./src/app/commands.js')).allBindings().map((b) => b.label));
  assert.ok(!labels.some((l) => /Monster Sheet|New Item from/.test(l)));
  await ctx.close();
});

await step('installable app: manifest, icons, service worker, and it opens offline', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(base);
  await p.waitForSelector('body.ready');
  const man = await p.evaluate(async () => {
    const href = document.querySelector('link[rel=manifest]').href;
    const m = await (await fetch(href)).json();
    const icons = await Promise.all(m.icons.map(async (i) => {
      const r = await fetch(new URL(i.src, href));
      const bmp = await createImageBitmap(await r.blob());
      return [i.sizes, i.purpose, r.headers.get('content-type'), `${bmp.width}x${bmp.height}`];
    }));
    return { name: m.name, display: m.display, start: m.start_url, icons };
  });
  assert.equal(man.name, 'KichiCreator Painter');
  assert.equal(man.display, 'standalone');
  for (const [sizes, , type, real] of man.icons) { assert.equal(type, 'image/png'); assert.equal(real, sizes); }
  assert.ok(man.icons.some(([s, purpose]) => s === '512x512' && purpose === 'maskable'));
  assert.ok(man.icons.some(([s, purpose]) => s === '192x192' && purpose === 'any'));
  // The service worker takes over, keeps the files, and the app starts with no network.
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.waitForSelector('body.ready');
  assert.ok(await p.evaluate(() => !!navigator.serviceWorker.controller), 'page is controlled');
  await p.waitForTimeout(500);
  await ctx.setOffline(true);
  await p.reload();
  await p.waitForSelector('body.ready', { timeout: 15000 });
  assert.ok(await p.locator('#toolbar .tool').count() > 10, 'the editor works offline');
  // A server interface in the same folder is never kept.
  const cached = await p.evaluate(async () => { const name = (await caches.keys()).find((k) => k.startsWith('kcp-')); return (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname); });
  assert.ok(cached.includes('/src/app/main.js') && cached.includes('/assets/icons/pencil.svg'), cached.slice(0, 5).join(' '));
  assert.ok(!cached.some((u) => u.startsWith('/api/')));
  await ctx.setOffline(false);
  assert.deepEqual(errs, []);
  await ctx.close();
});

await browser.close();
server.close();
const failed = results.filter((r) => r[0] === 'fail');
console.log(`\n# ${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);

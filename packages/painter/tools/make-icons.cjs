// Makes the app icons in assets/app, in KichiCreator's colours (its website's night
// background and lamp gold), with nothing drawn: "KC" over a "PAINTER" band, set in
// Press Start 2P (assets/app/font, SIL Open Font License), with plain CSS shading, over a
// faint paw print (Tabler Icons' filled "paw", assets/icons/paw-filled.svg, MIT, unchanged).
// Run: node tools/make-icons.cjs   (needs Playwright with Chromium)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const paw = fs.readFileSync(path.join(root, 'assets/icons/paw-filled.svg'), 'utf8').replace(/<svg/, '<svg class="paw"');
const font = fs.readFileSync(path.join(root, 'assets/app/font/press-start-2p-latin-400-normal.woff2')).toString('base64');

// [file, size, safe]: the share of the icon the design keeps inside (maskable icons are
// cropped to a circle, so their design sits further in, on the full background).
const ICONS = [['icon-192.png', 192, 1], ['icon-512.png', 512, 1], ['icon-maskable-512.png', 512, 0.78], ['apple-touch-icon.png', 180, 1]];

(async () => {
  const browser = await chromium.launch();
  for (const [name, size, safe] of ICONS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const u = (size * safe) / 256; // the design is laid out on a 256 grid
    const ring = (c, k) => [[-k, 0], [k, 0], [0, -k], [0, k], [-k, -k], [k, -k], [-k, k], [k, k]].map(([x, y]) => `${x}px ${y}px 0 ${c}`).join(',');
    const o = Math.max(1, Math.round(4 * u));
    await page.setContent(`<!doctype html><style>
      @font-face { font-family: PS; src: url(data:font/woff2;base64,${font}) format('woff2'); }
      html, body { margin: 0; width: ${size}px; height: ${size}px; overflow: hidden;
        background: radial-gradient(circle at 50% 30%, #2c3550 0%, #1b1f2a 55%, #10131b 100%); }
      .box { position: absolute; left: ${(size - 256 * u) / 2}px; top: ${(size - 256 * u) / 2}px; width: ${256 * u}px; height: ${256 * u}px; }
      .frame { position: absolute; inset: ${12 * u}px; border: ${Math.max(1, 4 * u)}px solid #e7c35a44; border-radius: ${44 * u}px; }
      .paw { position: absolute; left: ${33 * u}px; top: ${2 * u}px; width: ${190 * u}px; height: ${190 * u}px; color: #e7c35a; opacity: .16; transform: rotate(-14deg); }
      .kc { position: absolute; left: 0; right: 0; top: ${46 * u}px; text-align: center; font: ${92 * u}px/1 PS; color: #e7c35a;
            text-shadow: ${ring('#3a2a05', o)}, 0 ${Math.round(10 * u)}px 0 #3a2a05; }
      .band { position: absolute; left: ${28 * u}px; right: ${28 * u}px; top: ${170 * u}px; height: ${40 * u}px; border-radius: ${6 * u}px;
              background: linear-gradient(#f0d277, #e2b84a); box-shadow: 0 ${Math.max(1, 6 * u)}px 0 #8a6a12;
              display: grid; place-items: center; font: ${22 * u}px/1 PS; color: #1b1f2a; }
    </style><div class="box"><div class="frame"></div>${paw}<div class="kc">KC</div><div class="band">PAINTER</div></div>`);
    await page.evaluate(() => document.fonts.ready);
    if (!(await page.evaluate(() => document.fonts.check('40px PS')))) throw new Error('font did not load');
    await page.screenshot({ path: path.join(root, 'assets/app', name) });
    await page.close();
  }
  await browser.close();
  console.log('icons written to assets/app');
})();

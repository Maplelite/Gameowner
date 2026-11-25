import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BRAND_CREDITS,
  colorModeScript,
  loadingScreenCss,
  loadingScreenPlugin,
} from './vite-plugin.js';

/**
 * The loading screen's markup and style (B3.10c): in index.html, needing no script, Kichi's
 * credited frames shown whole and scaled by whole numbers, a still cat for reduced motion,
 * and the credit beside the copied files.
 */

const page =
  '<!doctype html><html><head><title>x</title></head><body><div id="root"></div></body></html>';

function transformed(name: string, command: 'build' | 'serve' = 'build') {
  const plugin = loadingScreenPlugin({ name, label: 'Loading', build: 77 });
  (plugin.configResolved as (c: unknown) => void)({ base: '/editor/', command });
  const hook = plugin.transformIndexHtml as { handler(html: string): string };
  return hook.handler(page);
}

describe('the loading screen in index.html', () => {
  it('is in the page itself: markup first in the body, style in the head, no script', () => {
    const html = transformed('KichiCreator<br>Editor');
    expect(html.indexOf('id="splash"')).toBeGreaterThan(html.indexOf('<body>'));
    expect(html.indexOf('id="splash"')).toBeLessThan(html.indexOf('id="root"'));
    expect(html).toContain('<style>');
    expect(html).not.toMatch(/<script/);
    for (const part of [
      'splash-logo',
      'splash-name',
      'splash-track',
      'splash-cat',
      'splash-bar',
      'splash-status',
      'splash-version',
    ]) {
      expect(html, part).toContain(`class="${part}`);
    }
    expect(html).toContain('KichiCreator<br>Editor');
    expect(html).toContain('Build 77');
    // The files come from the app's own base.
    expect(html).toContain('/editor/brand/kichi/Tuxedo-Run.png');
  });

  it('names nothing before the game is known, and shows no build on the dev server', () => {
    const html = transformed('', 'serve');
    expect(html).toContain('<div class="splash-name"></div>');
    expect(html).not.toContain('Build 77');
  });

  it('shows Kichi whole, from the credited frames, scaled by whole numbers, pixelated', () => {
    const css = loadingScreenCss('/brand/');
    // Idle is 12 frames and Run 6 frames of 48 px: 2x is 1152x96 and 576x96, 1x is 576x48 and 288x48.
    expect(css).toContain('Tuxedo-Idle.png) 0 0 / 1152px 96px');
    expect(css).toContain('Tuxedo-Run.png) 0 0 / 576px 96px');
    expect(css).toContain('background-size: 576px 48px');
    expect(css).toContain('background-size: 288px 48px');
    expect(css).toContain('steps(6)');
    expect(css.match(/image-rendering: pixelated/g)!.length).toBeGreaterThanOrEqual(3);
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain('prefers-color-scheme: light');
    expect(css).toContain('max-height: 520px');
  });

  it('copies the frames from the credited source, and the credit goes with them', () => {
    const frames = (name: string) =>
      readFileSync(resolve(import.meta.dirname, '../../assets/brand/kichi', name));
    // 576x48 and 288x48 PNGs: the width is in the header.
    expect(frames('Tuxedo-Idle.png').readUInt32BE(16)).toBe(576);
    expect(frames('Tuxedo-Run.png').readUInt32BE(16)).toBe(288);
    expect(BRAND_CREDITS).toContain('Carysaurus');
    expect(BRAND_CREDITS).toContain('Press Start 2P');
  });

  it('leaves by itself in the style alone when no script ever runs', () => {
    const css = loadingScreenCss('/brand/');
    expect(css).toMatch(/#splash \{ animation: kc-giveup 0s 20s forwards;/);
    expect(css).toMatch(
      /@keyframes kc-giveup \{ to \{ visibility: hidden; pointer-events: none; \} \}/,
    );
  });

  it('keeps the cat still under reduced motion', () => {
    const css = loadingScreenCss('/brand/');
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {'));
    expect(block.slice(0, block.indexOf('}\n    }'))).toContain(
      '.splash-cat-art { animation: none; }',
    );
  });

  it("follows the player's own light or dark choice, dark when none is stored", () => {
    const run = (stored: string | null) => {
      const attrs: Record<string, string> = {};
      new Function('localStorage', 'document', colorModeScript('mmorpg:ui.color_mode'))(
        { getItem: () => stored },
        { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } },
      );
      return attrs['data-splash-theme'];
    };
    expect(run('light')).toBe('light');
    expect(run('dark')).toBe('dark');
    expect(run(null)).toBe('dark');
    // Device: the screen follows prefers-color-scheme.
    expect(run('device')).toBeUndefined();
    const css = loadingScreenCss('/brand/');
    expect(css).toContain('html[data-splash-theme="light"] #splash');
    expect(css).toContain('html:not([data-splash-theme]) #splash');
  });
});

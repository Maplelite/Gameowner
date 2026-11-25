import { expect } from 'vitest';
import type { Page } from 'playwright';

/** The layout check of the game's own website (packages/site), shared by its browser tests. */

/**
 * Nothing scrolls sideways, every visible header, nav, button and form box is inside the screen,
 * and no two of them overlap.
 */
export async function checkLayout(
  page: Page,
  where: string,
  /** Only these (the open menu drawer, which covers the page on purpose). */
  only?: string[],
): Promise<void> {
  // Run in the page (a function, never a string: the page's policy refuses evaluating strings).
  const report = await page.evaluate((only) => {
    interface Box {
      getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      textContent: string | null;
    }
    const g = globalThis as unknown as {
      document: {
        documentElement: { clientWidth: number; scrollWidth: number };
        querySelectorAll(selector: string): ArrayLike<Box>;
      };
      getComputedStyle(el: Box): { visibility: string };
      scrollX: number;
      scrollY: number;
    };
    const doc = g.document.documentElement;
    const width = doc.clientWidth;
    const selectors = only ?? [
      '.site-head .brand',
      '.site-head .menu-toggle',
      '.site-nav a',
      'main .btn',
      'main button',
      'main input',
      'main select',
      'main h1',
      'main .chip',
    ];
    const seen = new Set<Box>();
    const boxes: { name: string; x: number; y: number; w: number; h: number }[] = [];
    for (const sel of selectors) {
      for (const el of Array.from(g.document.querySelectorAll(sel))) {
        if (seen.has(el)) continue;
        seen.add(el);
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || g.getComputedStyle(el).visibility === 'hidden') {
          continue;
        }
        boxes.push({
          name: `${sel} "${(el.textContent ?? '').trim().slice(0, 30)}"`,
          x: r.left + g.scrollX,
          y: r.top + g.scrollY,
          w: r.width,
          h: r.height,
        });
      }
    }
    const outside = boxes.filter((b) => b.x < -0.5 || b.x + b.w > width + 0.5).map((b) => b.name);
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (w > 0.5 && h > 0.5) overlaps.push(`${a.name} / ${b.name}`);
      }
    }
    return { scroll: doc.scrollWidth - width, outside, overlaps, count: boxes.length };
  }, only);
  expect(report.scroll, `${where}: sideways scroll`).toBeLessThanOrEqual(0);
  expect(report.outside, `${where}: off screen`).toEqual([]);
  expect(report.overlaps, `${where}: overlapping`).toEqual([]);
  expect(report.count, `${where}: boxes measured`).toBeGreaterThan(2);
}

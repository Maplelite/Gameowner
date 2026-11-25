import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  revealWhenReady,
  splashControl,
  type SplashDoc,
  type SplashNode,
} from '../src/ui/splash.js';

function page() {
  const parts: Record<string, SplashNode> = {};
  const classes: string[] = [];
  let removed = false;
  const part = (): SplashNode => ({
    textContent: '',
    classList: { add: () => undefined },
    setAttribute: () => undefined,
    querySelector: () => null,
    style: { width: '8%' },
    remove: () => undefined,
  });
  for (const s of ['.splash-status', '.splash-name', '.splash-fill']) parts[s] = part();
  const labels: string[] = [];
  const root: SplashNode = {
    textContent: '',
    classList: { add: (c) => void classes.push(c) },
    setAttribute: (_n, v) => void labels.push(v),
    querySelector: (s) => parts[s] ?? null,
    style: { width: '' },
    remove: () => void (removed = true),
  };
  const doc: SplashDoc = { getElementById: (id) => (id === 'splash' && !removed ? root : null) };
  return { doc, parts, classes, labels, removed: () => removed };
}

describe('the loading screen', () => {
  afterEach(() => vi.useRealTimers());

  it('sets the status line and the name, the bar, and fades away then leaves the page', () => {
    vi.useFakeTimers();
    const p = page();
    const s = splashControl(p.doc);
    s.status('Updating');
    s.name('Sample Realm');
    s.progress(0.5);
    expect(p.parts['.splash-status']!.textContent).toBe('Updating');
    expect(p.parts['.splash-name']!.textContent).toBe('Sample Realm');
    expect(p.labels).toEqual(['Loading Sample Realm']);
    expect(p.parts['.splash-fill']!.style.width).toBe('50%');
    s.hide();
    expect(p.classes).toEqual(['gone']);
    expect(p.removed()).toBe(false);
    vi.advanceTimersByTime(500);
    expect(p.removed()).toBe(true);
    // A page without the screen (or after it left) is fine.
    expect(() => s.status('x')).not.toThrow();
    expect(() => splashControl({ getElementById: () => null }).hide()).not.toThrow();
  });
});

describe('showing the app', () => {
  afterEach(() => vi.useRealTimers());
  it("stops the page's no-script give-up as soon as the script has its own bound", () => {
    const keep = vi.fn();
    void revealWhenReady({
      splash: { status() {}, name() {}, progress() {}, hide() {}, keep },
      first: new Promise(() => undefined),
      boundMs: 1000,
    });
    expect(keep).toHaveBeenCalledTimes(1);
    const root = { style: { width: '', animation: 'kc-giveup 0s 20s forwards' } };
    const p = page();
    const real = splashControl({
      getElementById: (id) =>
        id === 'splash' ? (root as unknown as SplashNode) : p.doc.getElementById(id),
    });
    real.keep?.();
    expect(root.style.animation).toBe('none');
  });
  const fake = () => {
    const hidden = vi.fn();
    return { hidden, splash: { status() {}, name() {}, progress() {}, hide: hidden } };
  };

  it('waits for both the check and the first screen', async () => {
    const x = fake();
    let first!: () => void;
    let settled!: (r: 'display') => void;
    void revealWhenReady({
      splash: x.splash,
      first: new Promise((r) => (first = r)),
      settled: new Promise((r) => (settled = r)),
    });
    settled('display');
    await Promise.resolve();
    expect(x.hidden).not.toHaveBeenCalled();
    first();
    await vi.waitFor(() => expect(x.hidden).toHaveBeenCalledTimes(1));
  });

  it('stays while the page is about to reload', async () => {
    vi.useFakeTimers();
    const x = fake();
    const giveUp = vi.fn();
    void revealWhenReady({
      splash: x.splash,
      first: Promise.resolve(),
      settled: Promise.resolve('reloading'),
      giveUp,
      boundMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(x.hidden).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(giveUp).toHaveBeenCalled();
    expect(x.hidden).toHaveBeenCalledTimes(1);
  });

  it('can never stay for ever: the bound shows the app even when nothing answers', async () => {
    vi.useFakeTimers();
    const x = fake();
    void revealWhenReady({
      splash: x.splash,
      first: new Promise(() => undefined),
      settled: new Promise(() => undefined),
      boundMs: 2000,
    });
    await vi.advanceTimersByTimeAsync(2100);
    expect(x.hidden).toHaveBeenCalledTimes(1);
  });

  it('does not give up a start check that already ended with display', async () => {
    vi.useFakeTimers();
    const x = fake();
    const giveUp = vi.fn();
    void revealWhenReady({
      splash: x.splash,
      first: new Promise(() => undefined),
      settled: Promise.resolve('display'),
      giveUp,
      boundMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(1100);
    expect(x.hidden).toHaveBeenCalledTimes(1);
    expect(giveUp).not.toHaveBeenCalled();
  });
});

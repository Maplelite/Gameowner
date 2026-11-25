import { useEffect, useLayoutEffect, useRef } from 'react';
import { create } from 'zustand';
import { HOLD_MS, SLIDE_PX } from '../game/touch.js';
import { useUi } from '../store.js';
import { theme } from './theme.js';

interface TipState {
  /** The tooltip shown, and the middle of the top of what it is for (page pixels). */
  tip: { text: string; x: number; y: number } | null;
}

const useTip = create<TipState>(() => ({ tip: null }));

/** Shows a tooltip over an element (a finger held on it). */
export function showTip(text: string, el: Element): void {
  const rect = el.getBoundingClientRect();
  useTip.setState({ tip: { text, x: rect.left + rect.width / 2, y: rect.top } });
}

export function hideTip(): void {
  if (useTip.getState().tip) useTip.setState({ tip: null });
}

/**
 * Press-and-hold tooltips (B5.9c; design 2.8 and 2.15.2: no hover-only interactions). A
 * finger held still on anything with a tooltip (its `data-tip`, or the `title` a mouse
 * hovers) for `HOLD_MS` shows it over it, until the finger lifts; that hold does not
 * click what is under it, and the browser's own long-press menu never opens on the game.
 * The touch controls' buttons (`data-hold`) show theirs themselves, as they also act on a
 * held finger. A mouse changes nothing: it keeps its hover.
 */
export function HoldTips() {
  const tip = useTip((s) => s.tip);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let held: { id: number; x: number; y: number; timer: number; shown: boolean } | null = null;
    /** A click that ends a hold that showed a tooltip is not a click. */
    let swallowUntil = 0;
    const end = () => {
      if (!held) return;
      window.clearTimeout(held.timer);
      if (held.shown) {
        swallowUntil = performance.now() + 600;
        hideTip();
      }
      held = null;
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      end();
      const at = e.target instanceof Element ? e.target : null;
      if (!at || at.closest('[data-hold]')) return;
      const el = at.closest('[data-tip], [title]');
      const text = el?.getAttribute('data-tip') || el?.getAttribute('title');
      if (!el || !text) return;
      const timer = window.setTimeout(() => {
        if (!held) return;
        held.shown = true;
        showTip(text, el);
      }, HOLD_MS);
      held = { id: e.pointerId, x: e.clientX, y: e.clientY, timer, shown: false };
    };
    const move = (e: PointerEvent) => {
      if (held?.id !== e.pointerId || held.shown) return;
      if (Math.hypot(e.clientX - held.x, e.clientY - held.y) > SLIDE_PX) end();
    };
    const up = (e: PointerEvent) => {
      if (held?.id === e.pointerId) end();
    };
    const click = (e: MouseEvent) => {
      if (performance.now() > swallowUntil) return;
      swallowUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    };
    // A finger held on the game or its windows opens no menu of the browser's.
    const menu = (e: Event) => {
      if (held || (e as PointerEvent).pointerType === 'touch') e.preventDefault();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('click', click, true);
    window.addEventListener('contextmenu', menu, true);
    return () => {
      end();
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('click', click, true);
      window.removeEventListener('contextmenu', menu, true);
    };
  }, []);
  // Kept on the screen: moved in from an edge once its size is known.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    el.style.translate = '0 0';
    const rect = el.getBoundingClientRect();
    const dx =
      rect.left < 8 ? 8 - rect.left : rect.right > innerWidth - 8 ? innerWidth - 8 - rect.right : 0;
    const dy = rect.top < 8 ? 8 - rect.top : 0;
    const scale = useUi.getState().uiSize / 100;
    el.style.translate = `${dx / scale}px ${dy / scale}px`;
  }, [tip]);
  if (!tip) return null;
  // Page pixels to the overlay's own (it is zoomed by the interface size).
  const scale = useUi.getState().uiSize / 100;
  return (
    <div
      id="hold-tip"
      ref={box}
      role="tooltip"
      style={{
        position: 'absolute',
        left: tip.x / scale,
        top: tip.y / scale - 8,
        transform: 'translate(-50%, -100%)',
        maxWidth: 'min(260px, calc(100% - 16px))',
        width: 'max-content',
        boxSizing: 'border-box',
        padding: '6px 10px',
        font: `600 13px ${theme.readFont}`,
        whiteSpace: 'pre-line',
        color: theme.text,
        background: theme.panel,
        border: `1px solid ${theme.edge}`,
        borderRadius: 4,
        pointerEvents: 'none',
        userSelect: 'none',
        zIndex: 10,
      }}
    >
      {tip.text}
    </div>
  );
}

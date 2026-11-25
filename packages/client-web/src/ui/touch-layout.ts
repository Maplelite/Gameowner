import { useSyncExternalStore, type CSSProperties } from 'react';
import { isTouchDevice } from '../platform/browser.js';
import { useUi } from '../store.js';
import { safe } from './theme.js';

/**
 * Whether the touch controls and the phone layout show (B5.9c; owner, pc-layout-and-keys:
 * phones keep the phone layout, PC the classic one): the player's choice in the settings
 * window, else the device's (its main pointer a finger). The phone prompt and the phone's
 * background rule still ask the device itself, so forcing touch on changes neither.
 */
export function touchLayout(): boolean {
  return useUi.getState().touchControls ?? isTouchDevice();
}

/** Draws the component again when the touch layout comes or goes. */
export function useTouchLayout(): boolean {
  return useSyncExternalStore(watch, touchLayout);
}

function watch(fn: () => void): () => void {
  const stop = useUi.subscribe((s, was) => {
    if (s.touchControls !== was.touchControls) fn();
  });
  // A tablet with a keyboard and mouse attached changes its main pointer.
  let query: MediaQueryList | undefined;
  try {
    query = window.matchMedia('(pointer: coarse)');
    query.addEventListener('change', fn);
  } catch {
    query = undefined;
  }
  return () => {
    stop();
    query?.removeEventListener('change', fn);
  };
}

/**
 * Phone-sized windows (B5.9c): in the touch layout a window opens across the top under the
 * menu buttons, is never wider than the screen's safe area nor taller than what is left
 * below it, and its body scrolls (a finger drags it; nothing hovers). It stays put, as a
 * finger never drags a window. The bag and equipment windows use it, and the player
 * windows of B6.12 are meant to; the settings window has its own (B2.19b).
 */
export const PHONE_WINDOW: CSSProperties = {
  top: `calc(${safe.top} + 40px)`,
  right: safe.right,
  left: safe.left,
  display: 'flex',
  flexDirection: 'column',
  maxHeight: `calc(100% - ${safe.top} - 40px - ${safe.bottom})`,
};

/** A phone-sized window's body: it scrolls inside the window, never the page. */
export const PHONE_BODY: CSSProperties = {
  minHeight: 0,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  touchAction: 'pan-y',
};

import { useSyncExternalStore } from 'react';
import { keyName } from '../controls.js';
import { t } from '../game/api.js';
import { actionButton, usePad } from '../game/pad.js';
import { keyBindings, padBindings } from '../store.js';

/** What each key types on this keyboard, where the browser says (Chrome's Keyboard API). */
let layout: ReadonlyMap<string, string> | undefined;
let askedLayout = false;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  for (const fn of [...listeners]) fn();
};
keyBindings.onChange(changed);
// The controller's layout, and whether it was the last thing used, change the names the HUD
// shows (B5.9g): button names when a controller was used last, else key names.
padBindings.onChange(changed);
usePad.subscribe((s, was) => {
  if (s.using !== was.using || s.style !== was.style) changed();
});

function askLayout(): void {
  if (askedLayout) return;
  askedLayout = true;
  try {
    const keyboard = (
      navigator as { keyboard?: { getLayoutMap?(): Promise<ReadonlyMap<string, string>> } }
    ).keyboard;
    void keyboard
      ?.getLayoutMap?.()
      .then((map) => {
        layout = map;
        changed();
      })
      .catch(() => {});
  } catch {
    // Names on a US keyboard.
  }
}

function watch(fn: () => void): () => void {
  askLayout();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Draws the component again when a key binding (or the keyboard's layout) changes. */
export function useKeys(): void {
  useSyncExternalStore(watch, () => version);
}

/** A key's name in the player's language and keyboard, or "None". */
export function keyLabel(code: string | undefined): string {
  return code ? keyName(code, t, layout) : t('core.settings.no_key');
}

/**
 * The name of the first key an action has now (the portal button's "(E)"); when a controller
 * was used last and a button does the action, that button's name ("A", "LT+X").
 */
export function actionKey(action: string): string {
  const pad = usePad.getState();
  if (pad.using) {
    const button = actionButton(padBindings.layout, action, pad.style, t);
    if (button !== undefined) return button;
  }
  return keyLabel(keyBindings.keys(action)[0]);
}

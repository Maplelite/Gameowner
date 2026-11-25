import { isTouch } from '../touch.js';

/** Where the map editor shows its 3D view. */
export type View3D = 'beside' | 'panel' | 'off';

export const VIEW3D_CHOICES: { id: View3D; label: string }[] = [
  { id: 'beside', label: 'Beside the map' },
  { id: 'panel', label: 'In the side panel' },
  { id: 'off', label: 'Off' },
];

/** Remembered layout choices of the map editor, kept in this browser only. */
export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(`mapEditor.${key}`);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(`mapEditor.${key}`, value);
  } catch {
    /* private window or blocked storage: the choice just is not remembered */
  }
}

export function readView3D(): View3D {
  const v = readPref('view3d');
  if (v === 'panel' || v === 'off' || v === 'beside') return v;
  // A touch screen starts with the 3D view off, so the map has the whole screen.
  return isTouch() ? 'off' : 'beside';
}

export function readFlag(key: string, fallback: boolean): boolean {
  const v = readPref(key);
  return v === null ? fallback : v === '1';
}

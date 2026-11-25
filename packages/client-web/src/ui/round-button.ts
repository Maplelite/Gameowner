import type { CSSProperties } from 'react';
import { control } from './theme.js';

/**
 * The look of a round HUD button on a phone (Menu, Shop, Chat, Party): a plain solid circle in
 * the controls' pair (`control`), so its label reads over any world in either theme.
 */
export const roundButton: CSSProperties = {
  boxSizing: 'border-box',
  display: 'grid',
  placeItems: 'center',
  padding: 0,
  borderRadius: '50%',
  color: control.ink,
  background: control.fill,
  border: `2px solid ${control.ink}`,
  cursor: 'pointer',
};

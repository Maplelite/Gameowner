import type { SizeRange } from './splitSizes.js';

/** The width ranges the studio's panels share, so the same kind of panel behaves alike. */

/** A list of names beside the work area (the map list, the Database's tab list). */
export const NAV_SIZE: SizeRange = { default: 240, min: 120, max: 520 };

/** The form or editor beside a list. */
export const EDITOR_SIZE: SizeRange = { default: 480, min: 300, max: 1000 };

/** A narrow settings column beside a wide one. */
export const SIDE_SIZE: SizeRange = { default: 340, min: 180, max: 700 };

/** The map editor's tools and tiles palette, left of the map. */
export const MAP_TOOLS_SIZE: SizeRange = { default: 260, min: 160, max: 520 };

/** The map editor's side panel (properties, minimap, "On this map"), right of the map. */
export const MAP_SIDE_SIZE: SizeRange = { default: 240, min: 160, max: 720 };

/** The map editor's 3D view beside the map. */
export const MAP_3D_SIZE: SizeRange = { default: 365, min: 200, max: 1200 };

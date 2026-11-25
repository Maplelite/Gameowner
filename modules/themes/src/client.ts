/**
 * The browser half of themes: the colours, fonts and premade themes, as plain data. No
 * server code, so client-web and the editor can bundle it.
 */
export * from './colours.js';
export * from './fonts.js';
export * from './premade.js';
export * from './vars.js';
export { THEME_STRINGS } from './strings.js';
export { COLOUR_CHOICES, themeChoose, themeChosen } from './messages.js';
export type { ThemePayload } from './service.js';

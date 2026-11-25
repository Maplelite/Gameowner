/**
 * The colours a theme sets (B4.10), each as `#rrggbb`. A theme has one set for light and one
 * for dark. Plain data with no server code, so the game and the editor bundle it.
 */
export const COLOUR_KEYS = [
  'panel',
  'field',
  'line',
  'edge',
  'text',
  'muted',
  'accent',
  'accent_edge',
  'on_accent',
  'notice',
  'highlight',
  'danger',
  'good',
  'button',
  'button_text',
  'button_edge',
  'menu',
  'menu_text',
  'bar_hp',
  'bar_mp',
  'bar_exp',
] as const;
export type ColourKey = (typeof COLOUR_KEYS)[number];
export type Colours = Record<ColourKey, string>;

/** How the editor groups and names the colours (the order is the screen's). */
export const COLOUR_GROUPS: { id: string; label: string; keys: ColourKey[] }[] = [
  { id: 'windows', label: 'Windows', keys: ['panel', 'field', 'line', 'edge', 'text', 'muted'] },
  {
    id: 'highlights',
    label: 'Highlights',
    keys: ['accent', 'accent_edge', 'on_accent', 'notice', 'highlight', 'danger', 'good'],
  },
  { id: 'buttons', label: 'Buttons', keys: ['button', 'button_text', 'button_edge'] },
  { id: 'menus', label: 'Menus', keys: ['menu', 'menu_text'] },
  { id: 'bars', label: 'Bars', keys: ['bar_hp', 'bar_mp', 'bar_exp'] },
];

export const COLOUR_LABELS: Record<ColourKey, string> = {
  panel: 'Window background',
  field: 'Title bars and fields',
  line: 'Thin lines',
  edge: 'Window borders',
  text: 'Text',
  muted: 'Quiet text',
  accent: 'Titles and picks',
  accent_edge: 'Pick border',
  on_accent: 'Text on a pick',
  notice: 'Notices',
  highlight: 'Highlight (hover, holding)',
  danger: 'Warnings and too little',
  good: 'Good news and enough',
  button: 'Button',
  button_text: 'Button text',
  button_edge: 'Button border',
  menu: 'Menu bar',
  menu_text: 'Menu text',
  bar_hp: 'HP bar',
  bar_mp: 'MP bar',
  bar_exp: 'EXP bar',
};

export const HEX = /^#[0-9a-fA-F]{6}$/;

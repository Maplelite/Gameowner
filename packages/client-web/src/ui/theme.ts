/**
 * The windows' look as CSS variables (set on `#ui` in index.html), so the artist's skin
 * (owner, ui-skin) can replace them without rewriting a window: plain shapes until then,
 * a pixel font for titles and numbers, a clear font for reading.
 */
export const theme = {
  text: 'var(--ui-text)',
  muted: 'var(--ui-muted)',
  panel: 'var(--ui-panel)',
  field: 'var(--ui-field)',
  line: 'var(--ui-line)',
  edge: 'var(--ui-edge)',
  accent: 'var(--ui-accent)',
  accentEdge: 'var(--ui-accent-edge)',
  onAccent: 'var(--ui-on-accent)',
  notice: 'var(--ui-notice)',
  highlight: 'var(--ui-highlight)',
  danger: 'var(--ui-danger)',
  good: 'var(--ui-good)',
  button: 'var(--ui-button)',
  buttonText: 'var(--ui-button-text)',
  buttonEdge: 'var(--ui-button-edge)',
  menu: 'var(--ui-menu)',
  menuText: 'var(--ui-menu-text)',
  barHp: 'var(--ui-bar-hp)',
  barMp: 'var(--ui-bar-mp)',
  barExp: 'var(--ui-bar-exp)',
  titleFont: 'var(--ui-font-title)',
  readFont: 'var(--ui-font-read)',
} as const;

/**
 * The one pair every touch control and round HUD button is drawn in (owner, 14 November: the
 * buttons could hardly be read in either theme): a solid fill and the ink of its label and
 * ring, the theme's button pair, which contrasts in light and in dark. A label on a control
 * never takes the page's text colour, and the fill is never see-through, so the world never
 * shows through a button. Pressed or lit, a control swaps the two.
 */
export const control = {
  fill: 'var(--ui-button, var(--ui-field))',
  ink: 'var(--ui-button-text, var(--ui-text))',
} as const;

/**
 * Text drawn straight on the world, with no box under it (the phone HUD's level, the gold, the
 * chat lines), carries a solid outline one pixel all round in a colour that contrasts with its
 * ink, so it reads on any ground in light and in dark (owner, 14 November). A soft blur alone
 * does not: the ground shows between the glyphs.
 */
export const outline = (colour: string): string =>
  [
    '1px 1px 0',
    '-1px -1px 0',
    '1px -1px 0',
    '-1px 1px 0',
    '0 1px 0',
    '0 -1px 0',
    '1px 0 0',
    '-1px 0 0',
  ]
    .map((o) => `${o} ${colour}`)
    .join(', ');

/**
 * The pair for HUD text on the world: the controls' ink over a one-pixel outline in their fill,
 * the pair that contrasts in every theme (the accent over the panel falls under 4.5 to 1 in
 * some light themes), so the level and the gold read as clearly as a button's label.
 */
export const onWorld = {
  ink: control.ink,
  halo: outline(control.fill),
} as const;

/** A token at a share of its strength, over what is behind it (a see-through panel). */
export const mix = (token: string, percent: number): string =>
  `color-mix(in srgb, ${token} ${percent}%, transparent)`;

/** Clear of a notch or rounded corner (the safe-area insets), at every interface size. */
export const safe = {
  top: 'max(12px, var(--safe-top))',
  right: 'max(12px, var(--safe-right))',
  bottom: 'max(12px, var(--safe-bottom))',
  left: 'max(12px, var(--safe-left))',
} as const;

/** The look every in-game window shares (GameWindow): a clear frame, a title bar, a close button. */
export const windowLook = {
  frame: {
    boxSizing: 'border-box',
    font: `13px ${theme.readFont}`,
    color: theme.text,
    background: theme.panel,
    border: `2px solid ${theme.edge}`,
    borderRadius: 8,
    boxShadow: '0 6px 18px rgba(0, 0, 0, 0.55)',
    userSelect: 'none',
  },
  titleBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    padding: '6px 8px 6px 12px',
    background: theme.field,
    borderBottom: `2px solid ${theme.edge}`,
    borderRadius: '6px 6px 0 0',
    cursor: 'move',
  },
  title: { font: `600 15px ${theme.titleFont}`, color: theme.accent },
  close: {
    minWidth: 26,
    padding: '2px 8px',
    font: `700 14px ${theme.readFont}`,
    color: theme.buttonText,
    background: theme.button,
    border: `1px solid ${theme.buttonEdge}`,
    borderRadius: 4,
    cursor: 'pointer',
  },
} as const;

import { useEffect, useState, type CSSProperties } from 'react';
import { t } from '../game/api.js';
import {
  BAR_EDGE,
  BAR_GAP,
  barScale,
  barShape,
  barSlots,
  closeBarMenu,
  END_COLUMN,
  tapSlot,
  toggleTakeOff,
  useBarMenu,
} from '../game/bar-menu.js';
import { useHud, type HudSlot } from '../game/hud.js';
import { useInventory } from '../game/inventory.js';
import { toggleSkills } from '../game/player-windows.js';
import { slotExists } from '../game/touch.js';
import { useUi } from '../store.js';
import { GameWindow } from './GameWindow.js';
import { slotName, slotTip, useBarItem } from './Hud.js';
import { useScreen } from './layout.js';
import { roundButton } from './round-button.js';
import { theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';
import { useWindows } from './windows.js';

/**
 * What the window's frame takes, in interface pixels: the room the bars do not get. Across, the
 * frame's 2-pixel border each side and the body's 8 of padding each side; down, the same and
 * the title bar on a touch screen (6 of padding above and below, a 34-pixel close button and a
 * 2-pixel line under it), GameWindow and windowLook in ui/theme.ts.
 */
const CHROME = { w: 2 * 2 + 2 * 8, h: 2 * 2 + 2 * 8 + (6 + 34 + 6 + 2) };

/**
 * The bar menu (B5.9k, owner: "when adding something to hotbar show a menu that displays all 3
 * of them and all 5 buttons for each. Tapping the specific hot bar button equips it on that
 * button and remove previous if any."): on a touch screen, the three skill bars as they sit
 * around the Action button, each button showing what it holds. A tap puts the thing in hand
 * there, or in take-off mode empties it.
 */
export function BarMenu() {
  const open = useBarMenu((s) => s.open);
  const touch = useTouchLayout();
  // A computer has no menu: turning the touch layout off closes it.
  useEffect(() => {
    if (open && !touch) closeBarMenu(true);
  }, [open, touch]);
  if (!open || !touch) return null;
  return <BarMenuWindow />;
}

/** Closes it; closed by the player, the window it came from opens again. */
function close(): void {
  const others = useWindows.getState().order.some((n) => n !== 'bar-menu');
  const back = closeBarMenu(others);
  if (back === 'skills') toggleSkills(true);
  if (back === 'bag') useInventory.getState().toggle('bag', true);
}

function BarMenuWindow() {
  const held = useBarMenu((s) => s.held);
  const takeOff = useBarMenu((s) => s.takeOff);
  const size = useHud((s) => s.hotbarSize);
  const bars = barSlots(size);
  const uiScale = useUi((s) => s.uiSize) / 100;
  // The room the window has: the arranger's height for it, else the screen below its top.
  const arranged = useWindows((s) => s.arranged['bar-menu']);
  const screen = useScreen();
  const roomH = (arranged?.h ?? screen.h - screen.safe.top - 40 - screen.safe.bottom) - CHROME.h;
  const roomW = screen.w - screen.safe.left - screen.safe.right - CHROME.w;
  const { scale } = barScale({ w: roomW, h: roomH }, bars.length, uiScale);
  // Escape closes it, as the X does.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const title = held
    ? t('core.hud.bar_menu.put', { name: held.name })
    : t('core.hud.bar_menu.take');
  return (
    <GameWindow
      id="bar-menu"
      name="bar-menu"
      title={title}
      closeId="bar-menu-close"
      closeLabel={t('core.hud.bar_menu.close')}
      home={{ top: 48, left: '50%', transform: 'translateX(-50%)' }}
      onClose={close}
    >
      <div style={{ display: 'flex', alignItems: 'stretch', gap: BAR_GAP }}>
        {bars.map((slots, n) => (
          <Bar key={n} bar={n} slots={slots} scale={scale} size={size} takeOff={takeOff} />
        ))}
        <div
          style={{
            flex: 'none',
            width: END_COLUMN,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <button
            type="button"
            id="bar-menu-off"
            aria-pressed={takeOff}
            disabled={!held}
            onClick={toggleTakeOff}
            style={{
              minHeight: 36,
              padding: '6px 8px',
              font: `600 13px ${theme.readFont}`,
              color: takeOff ? theme.onAccent : theme.buttonText,
              background: takeOff ? theme.danger : theme.button,
              border: `1px solid ${takeOff ? theme.danger : theme.buttonEdge}`,
              borderRadius: 6,
              cursor: held ? 'pointer' : 'default',
            }}
          >
            {t('core.hud.bar_menu.off')}
          </button>
          <p style={{ margin: 0, font: `12px ${theme.readFont}`, color: theme.muted }}>
            {takeOff ? t('core.hud.bar_menu.tap_off') : t('core.hud.bar_menu.tap_put')}
          </p>
        </div>
      </div>
    </GameWindow>
  );
}

/** One bar on its own panel, the five buttons where the arc's stand around Action. */
function Bar(props: {
  bar: number;
  slots: number[];
  scale: number;
  size: number;
  takeOff: boolean;
}) {
  const shape = barShape();
  const s = props.scale;
  const circle = (c: { x: number; y: number; d: number }): CSSProperties => ({
    position: 'absolute',
    left: (c.x - c.d / 2) * s,
    top: (c.y - c.d / 2) * s,
    width: c.d * s,
    height: c.d * s,
  });
  return (
    <div
      className="bar-menu-bar"
      data-bar={props.bar}
      aria-label={t('core.hud.bar_menu.bar', { bar: props.bar + 1 })}
      role="group"
      style={{
        flex: 'none',
        padding: BAR_EDGE - 1,
        background: theme.field,
        border: `1px solid ${theme.edge}`,
        borderRadius: 10,
      }}
    >
      <div style={{ position: 'relative', width: shape.w * s, height: shape.h * s }}>
        <div
          className="bar-menu-action"
          aria-hidden="true"
          style={{
            ...circle(shape.action),
            boxSizing: 'border-box',
            borderRadius: '50%',
            border: `2px dashed ${theme.line}`,
            opacity: 0.6,
          }}
        />
        <div
          className="bar-menu-label"
          style={{
            position: 'absolute',
            left: shape.label.x * s,
            top: shape.label.y * s,
            width: shape.label.w * s,
            height: shape.label.h * s,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'flex-end',
            gap: 4,
            font: `700 ${Math.max(9, 11 * s)}px ${theme.titleFont}`,
            color: theme.text,
            whiteSpace: 'nowrap',
          }}
        >
          {t('core.hud.touch.slot')}
          <span
            style={{
              boxSizing: 'border-box',
              width: 22 * s,
              height: 22 * s,
              display: 'grid',
              placeItems: 'center',
              borderRadius: '50%',
              border: `2px solid ${theme.accent}`,
              background: 'rgba(14, 16, 22, 0.55)',
            }}
          >
            {props.bar + 1}
          </span>
        </div>
        {props.slots.map((slot, i) => (
          <BarButton
            key={slot}
            slot={slot}
            exists={slotExists(slot, props.size)}
            style={circle(shape.buttons[i]!)}
            scale={s}
            takeOff={props.takeOff}
          />
        ))}
      </div>
    </div>
  );
}

/** One button: what its slot holds now, a tap puts the thing in hand there or empties it. */
function BarButton(props: {
  slot: number;
  exists: boolean;
  style: CSSProperties;
  scale: number;
  takeOff: boolean;
}) {
  const held: HudSlot | undefined = useHud((s) => s.slots.find((x) => x.slot === props.slot));
  const skill = useHud((s) => (held?.kind === 'skill' ? s.skills[held.ref] : undefined));
  const item = useBarItem(held);
  const [down, setDown] = useState(false);
  const filled = held !== undefined && held.kind !== 'empty';
  const name = slotName(held, skill, item?.name).slice(0, 8);
  return (
    <button
      type="button"
      className="bar-menu-button"
      data-slot={props.slot}
      data-kind={held?.kind ?? 'empty'}
      data-ref={held && held.kind !== 'empty' ? held.ref : ''}
      data-exists={props.exists ? 'true' : 'false'}
      data-shape="round"
      aria-label={slotTip(props.slot, held, skill, item?.name)}
      disabled={!props.exists}
      onPointerDown={() => setDown(true)}
      onPointerUp={() => setDown(false)}
      onPointerLeave={() => setDown(false)}
      onPointerCancel={() => setDown(false)}
      onClick={() => tapSlot(props.slot, held, props.exists)}
      style={{
        ...roundButton,
        ...props.style,
        font: `600 ${Math.max(9, 11 * props.scale)}px ${theme.readFont}`,
        overflow: 'hidden',
        border: `2px solid ${
          props.takeOff && filled ? theme.danger : filled ? theme.accentEdge : theme.line
        }`,
        opacity: !props.exists ? 0.25 : filled ? 1 : 0.6,
        outline: down ? `2px solid ${theme.accent}` : 'none',
        // The browser's square tap highlight would cover the circle: the ring shows the press.
        WebkitTapHighlightColor: 'transparent',
        cursor: props.exists ? 'pointer' : 'default',
      }}
    >
      <span style={{ lineHeight: 1.1, textAlign: 'center', padding: 2 }}>{name}</span>
      {item && item.count > 0 && (
        <span
          style={{
            position: 'absolute',
            right: '12%',
            bottom: '8%',
            font: `700 ${Math.max(9, 10 * props.scale)}px ${theme.readFont}`,
            color: theme.accent,
          }}
        >
          {item.count}
        </span>
      )}
    </button>
  );
}

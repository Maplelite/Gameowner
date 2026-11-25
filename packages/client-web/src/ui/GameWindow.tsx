import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../game/api.js';
import { safe, windowLook } from './theme.js';
import { dragByTitle, MENU_CLEAR, spotLeft, spotTop } from './window-drag.js';
import { PHONE_WINDOW, useTouchLayout } from './touch-layout.js';
import { opened } from './window-arrange.js';
import { closers, useWindows } from './windows.js';

/** Where a phone's window opens, and the body that scrolls inside whatever room is left (B5.9e). */
const PHONE_TOP = `calc(${safe.top} + 40px)`;
const BODY: CSSProperties = {
  flex: '1 1 auto',
  minHeight: 0,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  touchAction: 'pan-y',
};

/**
 * The frame every in-game window shares: a title bar with the name and a close button,
 * dragged by the bar with a mouse or a finger (the place is kept per window, per device and
 * per orientation; B5.9e), brought to the front by a click, closed by Escape when it is in
 * front. It is never taller than the screen: its body scrolls. On a phone it opens at the
 * top, the width of the screen.
 */
export function GameWindow(props: {
  /** The element id (tests and styles). */
  id: string;
  /** The key the window's place is kept under. */
  name: string;
  title: string;
  titleId?: string;
  closeId?: string;
  closeLabel?: string;
  width?: number;
  /** On a phone: the widest it opens (it fits the screen and is never full width). */
  phoneWidth?: number;
  /** Where it opens until the player moves it. */
  home: CSSProperties;
  onClose(): void;
  /** Extra attributes on the frame (data-*). */
  attrs?: Record<string, string | number>;
  children: ReactNode;
}) {
  const phone = useTouchLayout();
  const ref = useRef<HTMLDivElement>(null);
  const spot = useWindows((s) => s.spots[props.name]);
  // Where the arranger put it, so it overlaps no other window and, where it can, no HUD.
  const arranged = useWindows((s) => s.arranged[props.name]);
  const layer = useWindows((s) => s.order.indexOf(props.name));
  const close = useRef(props.onClose);
  close.current = props.onClose;
  // Before the first paint: it opens in its free place, never first on top of another.
  useLayoutEffect(() => {
    useWindows.getState().open(props.name);
    closers.set(props.name, () => close.current());
    const stop = opened(props.name, ref.current!);
    return () => {
      stop();
      closers.delete(props.name);
      useWindows.getState().close(props.name);
    };
  }, [props.name]);
  const drag = dragByTitle(props.name, () => ref.current);
  // A window never opens under the menu bar: its top stays below it.
  const below = (top: string | number | undefined) =>
    top === undefined
      ? MENU_CLEAR
      : `max(${MENU_CLEAR}, ${typeof top === 'number' ? `${top}px` : top})`;
  // Where it is: where the player put it, else where it opens. Its top (an expression) also
  // limits its height, so it never runs below the screen: the inside scrolls.
  const left = spot ? spotLeft(spot.x, phone ? props.phoneWidth : props.width) : undefined;
  const top = arranged
    ? `${arranged.y}px`
    : spot
      ? spotTop(spot.y)
      : phone
        ? PHONE_TOP
        : below(props.home.top);
  // On a phone the arranger gives only the top (below the Menu button) and the height.
  const place: CSSProperties = phone
    ? props.phoneWidth
      ? {
          ...PHONE_WINDOW,
          right: 'auto',
          width: `min(${props.phoneWidth}px, calc(100% - 24px))`,
          ...(left ? { left } : {}),
          top,
        }
      : { ...PHONE_WINDOW, top }
    : arranged
      ? { left: spotLeft(arranged.x, props.width), top, right: 'auto', transform: 'none' }
      : spot
        ? { left, top, transform: 'none' }
        : { ...props.home, top };
  const frame = (
    <div
      id={props.id}
      ref={ref}
      role="dialog"
      aria-label={props.title}
      {...Object.fromEntries(Object.entries(props.attrs ?? {}).map(([k, v]) => [`data-${k}`, v]))}
      style={{
        ...windowLook.frame,
        position: 'absolute',
        pointerEvents: 'auto',
        width: phone ? undefined : props.width,
        ...place,
        display: 'flex',
        flexDirection: 'column',
        maxHeight: arranged ? `${arranged.h}px` : `calc(100% - ${top} - ${safe.bottom})`,
        zIndex: 10 + Math.max(0, layer),
      }}
      onPointerDownCapture={() => useWindows.getState().raise(props.name)}
    >
      <div
        style={{ ...windowLook.titleBar, flex: 'none', touchAction: 'none' }}
        onPointerDown={drag}
      >
        <strong id={props.titleId} style={windowLook.title}>
          {props.title}
        </strong>
        <button
          type="button"
          id={props.closeId}
          style={{ ...windowLook.close, ...(phone ? { minHeight: 34, minWidth: 40 } : {}) }}
          aria-label={props.closeLabel ?? t('inventory.ui.close')}
          title={props.closeLabel ?? t('inventory.ui.close')}
          onClick={props.onClose}
        >
          X
        </button>
      </div>
      <div style={{ padding: 8, ...BODY }}>{props.children}</div>
    </div>
  );
  const host = typeof document === 'undefined' ? null : document.getElementById('windows');
  return host ? createPortal(frame, host) : frame;
}

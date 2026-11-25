import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  clampSize,
  hasSize,
  readSize,
  resetSize,
  writeSize,
  type SavedSize,
  type SizeRange,
} from './splitSizes.js';

/** Pixels one arrow key moves a handle; Shift moves it five times as far. */
const STEP = 16;

/** The smallest width the panel beside the dragged one may be squeezed to. */
const OTHER_MIN = 240;

/** The width one dragged panel has: remembered per account under `id`, folded or not. */
export function useSplitState(id: string, range: SizeRange, firstSize?: () => number | null) {
  const [saved, setSaved] = useState<SavedSize>(() => readSize(id, range));
  const live = useRef(saved);
  live.current = saved;

  const set = useCallback(
    (next: SavedSize) => {
      const clean = { size: clampSize(next.size, range), folded: next.folded };
      setSaved(clean);
      live.current = clean;
    },
    [range],
  );
  const keep = () => writeSize(id, live.current, range);

  // A different panel id (or account) reads its own saved size.
  const firstRef = useRef(firstSize);
  firstRef.current = firstSize;
  useEffect(() => {
    const own = hasSize(id) ? readSize(id, range) : null;
    set(own ?? { size: firstRef.current?.() ?? range.default, folded: false });
  }, [id, range, set]);

  // A panel whose first size depends on the room it has asks for it here.
  const first = () => firstSize?.() ?? range.default;
  const reset = () => {
    resetSize(id);
    set({ size: first(), folded: false });
  };
  const fold = () => {
    set({ ...live.current, folded: !live.current.folded });
    keep();
  };
  return { saved, live, set, keep, reset, fold, width: saved.folded ? 0 : saved.size };
}

/** One grid track for a dragged panel: its width, but never so wide the rest is squeezed out. */
export function trackWidth(width: number, otherMin = OTHER_MIN): string {
  return width === 0 ? '0px' : `min(${width}px, max(0px, calc(100% - ${otherMin}px)))`;
}

/**
 * The handle between two panels (E11): drag with mouse or touch, arrow keys, Home and End when
 * it has focus, Enter or a double-click to reset, and a button on it to fold the panel away.
 * `box` is the element the panel sits in; `side` says which edge of it the panel is on.
 */
export function SplitHandle({
  label,
  side,
  range,
  box,
  state,
  className,
  style,
}: {
  label: string;
  side: 'start' | 'end';
  range: SizeRange;
  box: RefObject<HTMLElement | null>;
  state: ReturnType<typeof useSplitState>;
  className?: string;
  style?: CSSProperties;
}) {
  const { saved, live, set, keep, reset, fold, width } = state;
  const dragTo = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const w = side === 'start' ? clientX - rect.left : rect.right - clientX;
    set({ size: w, folded: false });
  };
  const grow = (d: number) => {
    set({ size: live.current.size + (side === 'start' ? d : -d), folded: false });
    keep();
  };
  const size = (to: number) => {
    set({ size: to, folded: false });
    keep();
  };
  // The arrow that points the way the panel will move when pressed.
  const FoldIcon = (side === 'start') === !saved.folded ? ChevronLeft : ChevronRight;
  return (
    <div
      className={`split-handle ${className ?? ''}`.trim()}
      style={style}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize the ${label}`}
      aria-valuemin={range.min}
      aria-valuemax={range.max}
      aria-valuenow={width}
      title={`Drag to resize the ${label}. Double-click to reset.`}
      tabIndex={0}
      data-folded={saved.folded}
      data-side={side}
      onPointerDown={(e) => {
        if (e.target instanceof Element && e.target.closest('button')) return;
        // No text selection or native drag may start under the pointer and cancel the drag.
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) dragTo(e.clientX);
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) keep();
      }}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        // Keys on the fold button belong to the button (Enter folds, it does not reset).
        if (e.target !== e.currentTarget) return;
        const step = e.shiftKey ? STEP * 5 : STEP;
        if (e.key === 'ArrowLeft') grow(-step);
        else if (e.key === 'ArrowRight') grow(step);
        else if (e.key === 'Home') size(range.min);
        else if (e.key === 'End') size(range.max);
        else if (e.key === 'Enter') reset();
        else return;
        e.preventDefault();
      }}
    >
      <button
        type="button"
        className="split-fold"
        title={saved.folded ? `Show the ${label}` : `Fold the ${label} away`}
        aria-label={saved.folded ? `Show the ${label}` : `Fold the ${label} away`}
        aria-expanded={!saved.folded}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={fold}
      >
        <FoldIcon aria-hidden="true" size={12} />
      </button>
    </div>
  );
}

/**
 * Two panels with a handle between them (E11). The panel on the `side` has a fixed width the
 * person drags (mouse, touch or arrow keys on the focused handle); the other fills the rest.
 * A double-click on the handle puts the width back, the button on it folds the panel away and
 * back, and both choices are remembered per editor account under `id`.
 */
export function Split({
  id,
  label,
  side = 'start',
  size: range,
  className,
  children,
}: {
  /** Names the panel in saved sizes; unique in the editor. */
  id: string;
  /** What the panel is called in the handle's hints ("map list"). */
  label: string;
  /** Which of the two children has the dragged width. */
  side?: 'start' | 'end';
  size: SizeRange;
  className?: string;
  children: [ReactNode, ReactNode];
}) {
  const box = useRef<HTMLDivElement>(null);
  const state = useSplitState(id, range);
  const { saved, width } = state;
  const w = trackWidth(width);
  const columns = side === 'start' ? `${w} 10px minmax(0, 1fr)` : `minmax(0, 1fr) 10px ${w}`;
  return (
    <div
      ref={box}
      className={`split ${className ?? ''}`.trim()}
      data-split={id}
      data-folded={saved.folded}
      style={{ gridTemplateColumns: columns }}
    >
      <div className="split-panel" data-folded={saved.folded && side === 'start'}>
        {children[0]}
      </div>
      <SplitHandle label={label} side={side} range={range} box={box} state={state} />
      <div className="split-panel" data-folded={saved.folded && side === 'end'}>
        {children[1]}
      </div>
    </div>
  );
}

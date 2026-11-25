import { pingMs } from '../game/world.js';
import { useLayoutEffect, useRef } from 'react';
import { onFrameNumbers, useUi, type UiState } from '../store.js';
import { useLayout, useSlotProps } from './layout.js';
import { mix, theme } from './theme.js';

const panel: React.CSSProperties = {
  // Its place is the HUD layout's slot `fps`, clear of every other element.
  boxSizing: 'border-box',
  overflow: 'hidden',
  padding: '6px 10px',
  font: '12px ui-monospace, Menlo, monospace',
  lineHeight: 1.45,
  color: theme.text,
  background: mix(theme.panel, 72),
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
};

/** One reading per line, short enough for a phone held upright. */
const line: React.CSSProperties = { whiteSpace: 'nowrap' };
const small: React.CSSProperties = {
  ...line,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  fontSize: 10,
  color: theme.muted,
};

/** A number to one decimal, or a dash before the first frames are in. */
const ms = (v: number) => (v > 0 ? v.toFixed(1) : '-');

/** The overlay's lines of numbers, each from the store. */
const LINES: ((state: UiState) => string)[] = [
  ({ frame: f }) => `${f.fps} fps · 1% low ${Math.round(f.low)}`,
  ({ frame: f }) => `worst ${ms(f.worstMs)} ms`,
  ({ frame: f }) => `${f.cpuMs.toFixed(1)} ms cpu · p95 ${ms(f.cpuP95Ms)} ms`,
  ({ frame: f, bakes }) => `${f.drawCalls} draws · ${bakes} bakes`,
  ({ characters }) => `${characters} characters`,
  // The connection: the time to the server and back (owner, 15 November: lag with one player).
  () => {
    const p = pingMs();
    return `ping ${p === undefined ? '-' : Math.round(p)} ms`;
  },
  ({ frame: f }) => {
    const capped = f.rate !== f.effectiveRate ? ` (of ${f.rate})` : '';
    const screen = f.refreshHz > 0 ? `${Math.round(f.refreshHz)} Hz` : '? Hz';
    const ratio = `${Number(f.pixelRatio.toFixed(2))}x/${Number(f.devicePixelRatio.toFixed(2))}x`;
    return `cap ${f.effectiveRate}${capped} · ${screen} · ${ratio}`;
  },
];

/** On a phone: three short lines that fit beside the controls. */
const PHONE_LINES: ((state: UiState) => string)[] = [
  ({ frame: f }) => `${f.fps} fps · 1% low ${Math.round(f.low)}`,
  ({ frame: f }) => `cpu ${f.cpuMs.toFixed(1)} · p95 ${ms(f.cpuP95Ms)}`,
  () => {
    const p = pingMs();
    return `ping ${p === undefined ? '-' : Math.round(p)} ms`;
  },
];

/** Sets the lines' text from the store, each only when it changes. */
function lineText(box: HTMLElement, list: typeof LINES): (state: UiState) => void {
  const lines = box.children;
  const shown: string[] = [];
  return (state) => {
    for (let i = 0; i < list.length; i++) {
      const text = list[i]!(state);
      if (shown[i] === text) continue;
      shown[i] = text;
      lines[i]!.textContent = text;
    }
  };
}

/**
 * The frame-rate overlay (B2.19), so the owner can check the frame rate on a phone: frames
 * in the last second and the 1% low of the last 10 seconds (a steady 60 keeps it near 60),
 * the worst frame, CPU time per frame, draw calls and bakes, the characters on screen, the
 * rate drawn at with the screen's refresh rate, and the pixel ratio drawn at of the
 * screen's. The client README says how to read it.
 *
 * The numbers change twice a second (and as looks bake): they are set on the lines straight
 * from the store, so nothing redraws for them, and nothing runs for them while the overlay
 * is hidden (it is not there).
 */
export function FrameOverlay() {
  const gl = useUi((s) => s.gl);
  const phone = useLayout().profile === 'phone';
  const list = phone ? PHONE_LINES : LINES;
  const box = useRef<HTMLDivElement>(null);
  const slot = useSlotProps('fps');
  // Before the first paint, so the numbers show as soon as the overlay does.
  useLayoutEffect(() => onFrameNumbers(lineText(box.current!, list)), [list]);
  return (
    <div
      id="frame-overlay"
      ref={box}
      data-slot={slot?.['data-slot']}
      style={{
        ...panel,
        ...(phone && { padding: '3px 6px', fontSize: 10, lineHeight: 1.3 }),
        ...slot?.style,
        ...(!phone && { width: 'max-content', height: undefined, right: undefined }),
      }}
    >
      {list.map((_, i) => (
        <div key={i} style={line} />
      ))}
      {gl && !phone && <div style={small}>{gl}</div>}
    </div>
  );
}

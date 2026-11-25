import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { formatNumber, t, useStrings } from '../game/api.js';
import { pixelsUrl, useGuild } from '../game/guild.js';
import { mix, theme } from './theme.js';
import { GameWindow } from './GameWindow.js';
import {
  hexOf,
  rgbOf,
  SYMBOL_PALETTE,
  SymbolCanvas,
  TOOLS,
  type Rgb,
  type Tool,
} from '../game/symbol-canvas.js';

const SIZE = 16;
const BYTES = SIZE * SIZE * 4;

const small: CSSProperties = {
  padding: '3px 6px',
  font: `600 12px ${theme.readFont}`,
  color: theme.buttonText,
  background: theme.button,
  border: `1px solid ${theme.buttonEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
};
const on: CSSProperties = { ...small, background: theme.accent, color: theme.onAccent };
const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' };

/** The pixels of the guild's symbol now, or a clear canvas. */
function current(): Uint8Array {
  const { client, state } = useGuild.getState();
  const b64 = state.symbol && client ? client.symbolOf(state.symbol) : '';
  if (!b64) return new Uint8Array(BYTES);
  return Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
}

/**
 * The guild symbol editor (B7.7, b77i and b77j; design 16.4): a 16x16 canvas zoomed with a
 * grid, the pencil, eraser, fill, colour picker, line, boxes and ellipse, mirrors, clear,
 * undo and redo; 32 colours, any colour and the recent ones; a preview at 1x and 2x beside a
 * name on dark and light; Save with the fee and the wait, and Cancel that asks first when
 * something changed. The server checks it all again.
 */
export function SymbolEditor() {
  useStrings();
  const client = useGuild((s) => s.client)!;
  const state = useGuild((s) => s.state);
  const [canvas] = useState(() => new SymbolCanvas(current()));
  const [tool, setTool] = useState<Tool>('pencil');
  const [color, setColor] = useState('#ac3232');
  const [recent, setRecent] = useState<string[]>([]);
  const [grid, setGrid] = useState(true);
  const [mirror, setMirror] = useState({ x: false, y: false });
  const [, redraw] = useState(0);
  const [asking, setAsking] = useState(false);
  const undo = useRef<Uint8Array[]>([]);
  const redo = useRef<Uint8Array[]>([]);
  const start = useRef<{ x: number; y: number; before: Uint8Array } | null>(null);
  const saved = useRef(canvas.px.slice());
  const box = useRef<HTMLCanvasElement>(null);
  canvas.mirrorX = mirror.x;
  canvas.mirrorY = mirror.y;
  const dirty = !canvas.px.every((v, i) => v === saved.current[i]);

  // The zoomed canvas, drawn again on every change.
  useEffect(() => {
    const g = box.current?.getContext('2d');
    if (!g) return;
    const z = box.current!.width / SIZE;
    g.clearRect(0, 0, z * SIZE, z * SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        // A light and dark check shows the clear pixels.
        g.fillStyle = (x + y) % 2 === 0 ? '#3a3d48' : '#2a2c34';
        g.fillRect(x * z, y * z, z, z);
        const c = canvas.at(x, y);
        if (c) {
          g.fillStyle = hexOf(...c);
          g.fillRect(x * z, y * z, z, z);
        }
      }
    }
    if (grid) {
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.lineWidth = 1;
      for (let i = 1; i < SIZE; i++) {
        g.beginPath();
        g.moveTo(i * z + 0.5, 0);
        g.lineTo(i * z + 0.5, SIZE * z);
        g.moveTo(0, i * z + 0.5);
        g.lineTo(SIZE * z, i * z + 0.5);
        g.stroke();
      }
    }
  });

  const cell = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(SIZE - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * SIZE))),
      y: Math.min(SIZE - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * SIZE))),
    };
  };
  const ink = (): Rgb | null => (tool === 'eraser' ? null : rgbOf(color));
  const used = (hex: string) => setRecent((r) => [hex, ...r.filter((h) => h !== hex)].slice(0, 8));
  const shape = (x: number, y: number) => {
    const s = start.current!;
    canvas.px.set(s.before);
    if (tool === 'line') canvas.line(s.x, s.y, x, y, ink());
    else if (tool === 'rect' || tool === 'rectFill') {
      canvas.rect(s.x, s.y, x, y, ink(), tool === 'rectFill');
    } else if (tool === 'ellipse') canvas.ellipse(s.x, s.y, x, y, ink());
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = cell(e);
    if (tool === 'picker') {
      const c = canvas.at(x, y);
      if (c) {
        setColor(hexOf(...c));
        setTool('pencil');
      }
      return;
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    undo.current.push(canvas.px.slice());
    redo.current = [];
    if (tool !== 'eraser') used(color);
    if (tool === 'fill') canvas.fill(x, y, ink());
    else if (tool === 'pencil' || tool === 'eraser') canvas.plot(x, y, ink());
    start.current = { x, y, before: canvas.px.slice() };
    if (tool !== 'fill' && tool !== 'pencil' && tool !== 'eraser') shape(x, y);
    redraw((n) => n + 1);
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const s = start.current;
    if (!s) return;
    const { x, y } = cell(e);
    if (tool === 'pencil' || tool === 'eraser') {
      canvas.line(s.x, s.y, x, y, ink());
      s.x = x;
      s.y = y;
    } else if (tool !== 'fill') shape(x, y);
    redraw((n) => n + 1);
  };
  const up = () => {
    start.current = null;
  };
  const step = (from: { current: Uint8Array[] }, to: { current: Uint8Array[] }) => {
    const prev = from.current.pop();
    if (!prev) return;
    to.current.push(canvas.px.slice());
    canvas.px.set(prev);
    redraw((n) => n + 1);
  };
  const close = () => useGuild.getState().drawSymbol(false);
  const key = canvas.px.join(',');
  const url = useMemo(() => pixelsUrl(canvas.px), [canvas.px, key]);
  const waitHours = Math.ceil(state.symbolWait / 3600);
  const zoom = 10;

  return (
    <GameWindow
      id="guild-symbol-window"
      name="guild-symbol-window"
      title={t('guilds.ui.symbol')}
      width={300}
      phoneWidth={320}
      home={{ left: 330, top: 160 }}
      onClose={() => (dirty ? setAsking(true) : close())}
    >
      <div style={{ display: 'grid', gap: 6 }}>
        <div id="guild-symbol-tools" role="toolbar" style={row}>
          {TOOLS.map((id) => (
            <button
              key={id}
              type="button"
              data-tool={id}
              aria-pressed={tool === id}
              style={tool === id ? on : small}
              onClick={() => setTool(id)}
            >
              {t(`guilds.ui.tool.${id}`)}
            </button>
          ))}
        </div>
        <div style={row}>
          <button
            type="button"
            id="guild-symbol-mirror-x"
            aria-pressed={mirror.x}
            style={mirror.x ? on : small}
            onClick={() => setMirror((m) => ({ ...m, x: !m.x }))}
          >
            {t('guilds.ui.mirror_x')}
          </button>
          <button
            type="button"
            id="guild-symbol-mirror-y"
            aria-pressed={mirror.y}
            style={mirror.y ? on : small}
            onClick={() => setMirror((m) => ({ ...m, y: !m.y }))}
          >
            {t('guilds.ui.mirror_y')}
          </button>
          <button
            type="button"
            id="guild-symbol-grid"
            aria-pressed={grid}
            style={grid ? on : small}
            onClick={() => setGrid((g) => !g)}
          >
            {t('guilds.ui.grid')}
          </button>
        </div>
        <canvas
          id="guild-symbol-canvas"
          ref={box}
          width={SIZE * zoom}
          height={SIZE * zoom}
          style={{
            width: SIZE * zoom,
            height: SIZE * zoom,
            maxWidth: '100%',
            justifySelf: 'center',
            imageRendering: 'pixelated',
            touchAction: 'none',
            cursor: 'crosshair',
            border: `1px solid ${theme.edge}`,
          }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
        <div style={row}>
          <button
            type="button"
            id="guild-symbol-undo"
            style={small}
            disabled={undo.current.length === 0}
            onClick={() => step(undo, redo)}
          >
            {t('guilds.ui.undo')}
          </button>
          <button
            type="button"
            id="guild-symbol-redo"
            style={small}
            disabled={redo.current.length === 0}
            onClick={() => step(redo, undo)}
          >
            {t('guilds.ui.redo')}
          </button>
          <button
            type="button"
            id="guild-symbol-clear"
            style={small}
            onClick={() => {
              undo.current.push(canvas.px.slice());
              redo.current = [];
              canvas.clear();
              redraw((n) => n + 1);
            }}
          >
            {t('guilds.ui.clear')}
          </button>
          <label style={{ ...row, marginLeft: 'auto' }}>
            {t('guilds.ui.colour')}
            <input
              id="guild-symbol-rgb"
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              style={{ width: 28, height: 22, padding: 0, border: 'none', background: 'none' }}
            />
          </label>
        </div>
        <div
          id="guild-symbol-palette"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(16, minmax(0, 1fr))', gap: 2 }}
        >
          {SYMBOL_PALETTE.map((hex) => (
            <Swatch key={hex} hex={hex} chosen={hex === color} onPick={setColor} />
          ))}
        </div>
        {recent.length > 0 && (
          <div id="guild-symbol-recent" style={row}>
            <span style={{ color: theme.muted }}>{t('guilds.ui.recent')}</span>
            {recent.map((hex) => (
              <Swatch key={hex} hex={hex} chosen={hex === color} onPick={setColor} size={16} />
            ))}
          </div>
        )}
        <div id="guild-symbol-preview" aria-label={t('guilds.ui.preview')} style={row}>
          {['#16171d', '#e8e6df'].map((bg) => (
            <div
              key={bg}
              style={{
                ...row,
                flex: 1,
                justifyContent: 'center',
                padding: 4,
                background: bg,
                borderRadius: 4,
              }}
            >
              {[1, 2].map((scale) => (
                <img
                  key={scale}
                  src={url}
                  alt=""
                  data-scale={scale}
                  style={{ width: 16 * scale, height: 16 * scale, imageRendering: 'pixelated' }}
                />
              ))}
              <span
                style={{
                  font: `600 10px ${theme.readFont}`,
                  color: '#c9d6ff',
                  background: 'rgba(12, 14, 20, 0.62)',
                  borderRadius: 3,
                  padding: '0 4px',
                }}
              >
                {state.name}
              </span>
            </div>
          ))}
        </div>
        <span id="guild-symbol-terms" style={{ color: theme.muted }}>
          {state.symbolWait > 0
            ? t('guilds.ui.symbol_wait', { hours: waitHours })
            : state.symbolFee > 0
              ? t('guilds.ui.symbol_terms', {
                  fee: formatNumber(state.symbolFee),
                  hours: state.symbolHours,
                })
              : t('guilds.ui.symbol_free', { hours: state.symbolHours })}
        </span>
        {asking ? (
          <div id="guild-symbol-discard" style={row}>
            <span>{t('guilds.ui.discard')}</span>
            <button type="button" id="guild-symbol-discard-yes" style={on} onClick={close}>
              {t('guilds.ui.yes')}
            </button>
            <button
              type="button"
              id="guild-symbol-discard-no"
              style={small}
              onClick={() => setAsking(false)}
            >
              {t('guilds.ui.no')}
            </button>
          </div>
        ) : (
          <div style={row}>
            <button
              type="button"
              id="guild-symbol-save"
              style={on}
              disabled={!dirty || state.symbolWait > 0}
              onClick={() => {
                client.setSymbol(canvas.px);
                saved.current = canvas.px.slice();
                close();
              }}
            >
              {t('guilds.ui.save')}
            </button>
            <button
              type="button"
              id="guild-symbol-cancel"
              style={small}
              onClick={() => (dirty ? setAsking(true) : close())}
            >
              {t('guilds.ui.cancel')}
            </button>
          </div>
        )}
      </div>
    </GameWindow>
  );
}

function Swatch(props: { hex: string; chosen: boolean; onPick(hex: string): void; size?: number }) {
  return (
    <button
      type="button"
      data-color={props.hex}
      aria-label={props.hex}
      aria-pressed={props.chosen}
      onClick={() => props.onPick(props.hex)}
      style={{
        width: props.size ?? '100%',
        aspectRatio: '1',
        minWidth: 0,
        padding: 0,
        background: props.hex,
        border: `2px solid ${props.chosen ? theme.accent : mix(theme.panel, 70)}`,
        borderRadius: 2,
        cursor: 'pointer',
      }}
    />
  );
}

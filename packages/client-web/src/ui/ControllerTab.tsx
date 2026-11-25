import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  PAD_ONLY_ACTIONS,
  clonePadLayout,
  emptyPadLayout,
  samePadLayout,
  slotAction,
  withSlot,
  type DpadMode,
  type PadLayout,
} from '@mmorpg/client-core';
import { t, useStrings } from '../game/api.js';
import { buttonName, slotName, usePad, type PadStyle } from '../game/pad.js';
import { keyBindings, padBindings, useUi, type KeysPage } from '../store.js';
import { actionIcon } from './pad-icons.js';
import { theme } from './theme.js';

/**
 * The Key Bindings window's Controller tab (B5.9g), like MapleStory classic's: the
 * controller as labelled slot boxes in the shape of a controller (lines join them), the L
 * and R quick slots above, and below them a tile for every action. A tile is dragged onto a
 * slot, or picked and then the slot (a phone, a controller). Default, Clear all, Confirm and
 * Cancel at the foot; nothing is kept until Confirm.
 */

const DRAG = 'application/x-mmorpg-pad';

/** The two pages under the Keys tab. */
const PAGES: readonly KeysPage[] = ['keyboard', 'controller'];

/** The tabs of the key bindings page: Keyboard/Mouse (the key list) and Controller. */
export function KeysPages({ keyboard }: { keyboard: React.ReactNode }) {
  const page = useUi((s) => s.keysPage);
  useStrings();
  return (
    <>
      <div role="tablist" aria-label={t('core.pad.title')} style={pageTabs}>
        {PAGES.map((id) => (
          <button
            key={id}
            id={`keys-page-${id}`}
            type="button"
            role="tab"
            aria-selected={page === id}
            style={page === id ? pageTabOn : pageTab}
            onClick={() => useUi.getState().setKeysPage(id)}
          >
            {t(`core.pad.tab.${id}`)}
          </button>
        ))}
      </div>
      {page === 'keyboard' ? keyboard : <ControllerTab />}
    </>
  );
}

const pageTabs: React.CSSProperties = { display: 'flex', gap: 4 };
const pageTab: React.CSSProperties = {
  flex: '1 1 0',
  minHeight: 32,
  padding: '4px 10px',
  font: `600 13px ${theme.readFont}`,
  color: theme.muted,
  background: 'transparent',
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
  cursor: 'pointer',
};
const pageTabOn: React.CSSProperties = {
  ...pageTab,
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
};

/** The width of the controller's picture, and of the settings window that holds it. */
export const CONTROLLER_WIDTH = 760;

const SW = 74;
const SH = 52;

/** The base slots of the controller picture, by their top-left corner in a 760 x 320 box. */
const BASE_AT: Record<string, [number, number]> = {
  lt: [14, 0],
  lb: [14, 58],
  rt: [672, 0],
  rb: [672, 58],
  back: [290, 0],
  start: [396, 0],
  up: [120, 150],
  left: [40, 208],
  right: [200, 208],
  down: [120, 266],
  // The face buttons: Y on top, X left, B right, A below.
  y: [550, 150],
  x: [470, 208],
  b: [630, 208],
  a: [550, 266],
  l3: [284, 240],
  r3: [386, 240],
};

/** The lines of the picture: [x1, y1, x2, y2] in the same box. */
const LINES: [number, number, number, number][] = [
  [51, 52, 51, 58],
  [709, 52, 709, 58],
  [51, 110, 51, 132],
  [709, 110, 709, 132],
  [327, 52, 327, 132],
  [433, 52, 433, 132],
  [51, 132, 709, 132],
  [157, 132, 157, 150],
  [587, 132, 587, 150],
  [321, 228, 321, 240],
  [423, 228, 423, 240],
];

/** The cross of a quick set: face buttons, or the D-pad. */
const CROSS_FACE = [
  ['', 'y', ''],
  ['x', '', 'b'],
  ['', 'a', ''],
] as const;
const CROSS_DPAD = [
  ['', 'up', ''],
  ['left', '', 'right'],
  ['', 'down', ''],
] as const;

interface Info {
  id: string;
  label: string;
  group: string;
}

/** Every action the palette lists: the key list's, then the controller's own. */
function paletteActions(): Info[] {
  return [
    ...keyBindings.actions.map((a) => ({
      id: a.id,
      label: a.label,
      group: a.group ?? 'core.settings.group.game',
    })),
    ...PAD_ONLY_ACTIONS,
  ];
}

function grouped(list: Info[]): [string, Info[]][] {
  const groups = new Map<string, Info[]>();
  for (const a of list) groups.set(a.group, [...(groups.get(a.group) ?? []), a]);
  return [...groups];
}

const small: React.CSSProperties = {
  minHeight: 32,
  padding: '4px 14px',
  font: `600 13px ${theme.readFont}`,
  color: theme.text,
  background: 'transparent',
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const hint: React.CSSProperties = { margin: 0, font: `12px ${theme.readFont}`, color: theme.muted };

/** The Controller tab. */
export function ControllerTab() {
  useStrings();
  // The layout in use now; a change from outside (the game's defaults arriving) redraws.
  const version = useSyncExternalStore(
    (fn) => padBindings.onChange(fn),
    () => padBindings.version,
  );
  const style = usePad((s) => s.style);
  const [draft, setDraft] = useState<PadLayout>(() => clonePadLayout(padBindings.layout));
  const base = useRef<PadLayout>(clonePadLayout(padBindings.layout));
  const [picked, setPicked] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Nothing changed by hand yet: the page follows the layout in use.
  useEffect(() => {
    if (samePadLayout(draft, base.current)) {
      base.current = clonePadLayout(padBindings.layout);
      setDraft(clonePadLayout(padBindings.layout));
    }
    // Only a change of the layout in use (version) re-reads it.
  }, [version]);

  const actions = paletteActions();
  const labelOf = (id: string) => {
    const a = actions.find((x) => x.id === id);
    return a ? t(a.label) : id;
  };
  const dirty = !samePadLayout(draft, padBindings.layout);
  const put = (slot: string, action: string) => {
    setDraft((d) => withSlot(d, slot, action));
    setNote(null);
  };
  const drop = (slot: string, e: React.DragEvent) => {
    e.preventDefault();
    let data: { action?: string; from?: string } = {};
    try {
      data = JSON.parse(e.dataTransfer.getData(DRAG)) as typeof data;
    } catch {
      return;
    }
    if (typeof data.action !== 'string') return;
    // A slot dragged onto another: the two change places.
    if (data.from && data.from !== slot) {
      setDraft((d) => withSlot(withSlot(d, slot, data.action!), data.from!, slotAction(d, slot)));
    } else if (!data.from) {
      put(slot, data.action);
    }
    setNote(null);
  };
  const press = (slot: string) => {
    if (picked !== null) {
      put(slot, picked);
      setPicked(null);
      setSelected(null);
      return;
    }
    setSelected(selected === slot ? null : slot);
  };
  const slotProps = (slot: string) => ({
    slot,
    action: slotAction(draft, slot),
    label: (id: string) =>
      id.startsWith('hotbar.') ? t('core.pad.hotbar_short', { n: id.slice(7) }) : labelOf(id),
    name: slotName(draft, slot, style, t),
    style,
    selected: selected === slot,
    armed: picked !== null,
    onPress: () => press(slot),
    onDrop: (e: React.DragEvent) => drop(slot, e),
  });

  return (
    <div id="controller-tab" style={{ display: 'grid', gap: 12 }}>
      <p style={hint}>{t('core.pad.hint')}</p>
      <div style={{ overflowX: 'auto' }}>
        <div style={{ width: CONTROLLER_WIDTH, display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start' }}>
            <QuickPanel set="l" title={t('core.pad.quick_l')} slotProps={slotProps} style={style} />
            <QuickPanel set="r" title={t('core.pad.quick_r')} slotProps={slotProps} style={style} />
          </div>
          <div id="controller-picture" style={{ position: 'relative', height: 320 }}>
            {LINES.map((l, i) => (
              <Line key={i} line={l} />
            ))}
            {Object.entries(BASE_AT).map(([button, [x, y]]) => (
              <div key={button} style={{ position: 'absolute', left: x, top: y }}>
                <SlotBox {...slotProps(`base.${button}`)} />
              </div>
            ))}
            <Stick x={321} y={200} label={t('core.pad.left_stick')} />
            <Stick x={423} y={200} label={t('core.pad.right_stick')} />
          </div>
          <div
            role="radiogroup"
            aria-label={t('core.pad.dpad_mode')}
            style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}
          >
            <strong style={{ font: `600 13px ${theme.readFont}` }}>
              {t('core.pad.dpad_mode')}
            </strong>
            {(['auto', 'fixed'] as DpadMode[]).map((mode) => (
              <label key={mode} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="radio"
                  name="pad-dpad"
                  value={mode}
                  checked={draft.dpad === mode}
                  onChange={() => {
                    setDraft((d) => ({ ...clonePadLayout(d), dpad: mode }));
                    setNote(null);
                  }}
                />
                {t(`core.pad.dpad.${mode}`)}
              </label>
            ))}
          </div>
        </div>
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        <strong style={{ font: `600 13px ${theme.readFont}` }}>{t('core.pad.palette')}</strong>
        <p id="pad-pick-hint" role="status" style={{ ...hint, minHeight: 16 }}>
          {picked !== null ? t('core.pad.picked', { action: labelOf(picked) }) : ''}
          {picked === null && selected !== null && slotAction(draft, selected) !== '' && (
            <button
              id="pad-clear-slot"
              type="button"
              style={{ ...small, minHeight: 24, padding: '0 10px' }}
              onClick={() => {
                put(selected, '');
                setSelected(null);
              }}
            >
              {t('core.pad.clear_slot')}
            </button>
          )}
        </p>
        {grouped(actions).map(([heading, list]) => (
          <fieldset
            key={heading}
            style={{ margin: 0, padding: 0, border: 'none', display: 'grid', gap: 6 }}
          >
            <legend style={{ padding: 0, font: `600 12px ${theme.readFont}`, color: theme.muted }}>
              {t(heading)}
            </legend>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))',
                gap: 6,
              }}
            >
              {list.map((a) => (
                <Tile
                  key={a.id}
                  id={a.id}
                  label={t(a.label)}
                  picked={picked === a.id}
                  onPick={() => {
                    setPicked(picked === a.id ? null : a.id);
                    setSelected(null);
                  }}
                />
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          id="pad-default"
          type="button"
          style={small}
          onClick={() => {
            setDraft(clonePadLayout(padBindings.gameDefaults));
            setPicked(null);
            setNote(null);
          }}
        >
          {t('core.pad.default')}
        </button>
        <button
          id="pad-clear-all"
          type="button"
          style={small}
          onClick={() => {
            setDraft((d) => ({ ...emptyPadLayout(), dpad: d.dpad }));
            setPicked(null);
            setNote(null);
          }}
        >
          {t('core.pad.clear_all')}
        </button>
        <span style={{ flex: '1 1 0' }} />
        <button
          id="pad-confirm"
          type="button"
          style={{
            ...small,
            color: theme.onAccent,
            background: theme.accent,
            border: `1px solid ${theme.accentEdge}`,
            opacity: dirty ? 1 : 0.6,
          }}
          disabled={!dirty}
          onClick={() => {
            padBindings.replace(draft);
            base.current = clonePadLayout(padBindings.layout);
            setDraft(clonePadLayout(padBindings.layout));
            setPicked(null);
            setSelected(null);
            setNote(t('core.pad.saved'));
          }}
        >
          {t('core.pad.confirm')}
        </button>
        <button
          id="pad-cancel"
          type="button"
          style={small}
          onClick={() => {
            setDraft(clonePadLayout(padBindings.layout));
            setPicked(null);
            setSelected(null);
            setNote(null);
          }}
        >
          {t('core.pad.cancel')}
        </button>
      </div>
      {note && (
        <p id="pad-note" role="status" style={{ ...hint, color: theme.notice }}>
          {note}
        </p>
      )}
    </div>
  );
}

/** A line of the picture, drawn as a thin box turned to the angle. */
function Line({ line: [x1, y1, x2, y2] }: { line: [number, number, number, number] }) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  return (
    <div
      aria-hidden
      style={{
        position: 'absolute',
        left: x1,
        top: y1,
        width: length,
        height: 2,
        marginTop: -1,
        background: theme.edge,
        transformOrigin: '0 50%',
        transform: `rotate(${angle}deg)`,
      }}
    />
  );
}

/** A stick, named by what it does ("Move", "Cursor"). */
function Stick({ x, y, label }: { x: number; y: number; label: string }) {
  return (
    <div
      className="pad-stick"
      style={{
        position: 'absolute',
        left: x - 28,
        top: y - 28,
        width: 56,
        height: 56,
        boxSizing: 'border-box',
        display: 'grid',
        placeItems: 'center',
        font: `600 11px ${theme.readFont}`,
        color: theme.text,
        background: theme.field,
        border: `2px solid ${theme.edge}`,
        borderRadius: '50%',
      }}
    >
      {label}
    </div>
  );
}

/** The L or R quick slots: two crosses, the face buttons and the D-pad. */
function QuickPanel(props: {
  set: 'l' | 'r';
  title: string;
  style: PadStyle;
  slotProps: (slot: string) => SlotProps;
}) {
  const cross = (rows: readonly (readonly string[])[]) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 54px)', gap: 4 }}>
      {rows
        .flat()
        .map((button, i) =>
          button === '' ? (
            <div key={i} />
          ) : (
            <SlotBox
              key={i}
              {...props.slotProps(`${props.set}.${button}`)}
              compact
              title={buttonName(button, props.style, t)}
            />
          ),
        )}
    </div>
  );
  return (
    <div
      id={`pad-quick-${props.set}`}
      style={{
        display: 'grid',
        gap: 6,
        padding: 8,
        border: `1px solid ${theme.line}`,
        borderRadius: 6,
      }}
    >
      <strong style={{ font: `600 12px ${theme.readFont}` }}>{props.title}</strong>
      <div style={{ display: 'flex', gap: 14 }}>
        {cross(CROSS_FACE)}
        {cross(CROSS_DPAD)}
      </div>
    </div>
  );
}

interface SlotProps {
  slot: string;
  action: string;
  label(id: string): string;
  name: string;
  style: PadStyle;
  selected: boolean;
  armed: boolean;
  onPress(): void;
  onDrop(e: React.DragEvent): void;
}

/** One slot: its button's name, the action's icon and its short name. */
function SlotBox(props: SlotProps & { compact?: boolean; title?: string }) {
  const Icon = props.action ? actionIcon(props.action) : null;
  const label = props.action ? props.label(props.action) : t('core.pad.empty');
  const [over, setOver] = useState(false);
  const [set, button] = props.slot.split('.') as [string, string];
  const where =
    set === 'base'
      ? t('core.pad.slot', { button: buttonName(button, props.style, t) })
      : t(set === 'l' ? 'core.pad.slot_l' : 'core.pad.slot_r', {
          button: buttonName(button, props.style, t),
        });
  return (
    <button
      type="button"
      className="pad-slot"
      data-slot={props.slot}
      data-action={props.action}
      aria-label={`${where}: ${label}`}
      aria-pressed={props.selected}
      title={label}
      draggable={props.action !== ''}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, JSON.stringify({ action: props.action, from: props.slot }));
        e.dataTransfer.effectAllowed = 'copyMove';
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        props.onDrop(e);
      }}
      onClick={props.onPress}
      style={{
        width: props.compact ? 54 : SW,
        height: props.compact ? 50 : SH,
        boxSizing: 'border-box',
        display: 'grid',
        gridTemplateRows: 'auto 1fr auto',
        justifyItems: 'center',
        alignItems: 'center',
        padding: '2px 2px 3px',
        overflow: 'hidden',
        font: `600 9px ${theme.readFont}`,
        color: props.action ? theme.text : theme.muted,
        background: over || props.armed ? theme.line : theme.field,
        border: props.selected
          ? `2px solid ${theme.accent}`
          : `1px ${props.armed ? 'dashed' : 'solid'} ${over ? theme.accent : theme.edge}`,
        borderRadius: 4,
        cursor: 'pointer',
      }}
    >
      <span style={{ color: theme.accent, whiteSpace: 'nowrap' }}>
        {props.compact ? props.title : props.name}
      </span>
      {Icon ? <Icon size={16} aria-hidden /> : <span style={{ height: 16 }} />}
      <span
        style={{
          maxWidth: '100%',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </span>
    </button>
  );
}

/** An action in the palette: dragged onto a slot, or picked and then the slot. */
function Tile(props: { id: string; label: string; picked: boolean; onPick(): void }) {
  const Icon = actionIcon(props.id);
  return (
    <button
      type="button"
      className="pad-tile"
      data-action={props.id}
      aria-pressed={props.picked}
      title={props.label}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, JSON.stringify({ action: props.id }));
        e.dataTransfer.effectAllowed = 'copyMove';
      }}
      onClick={props.onPick}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        minHeight: 32,
        padding: '3px 8px',
        minWidth: 0,
        font: `600 12px ${theme.readFont}`,
        color: props.picked ? theme.onAccent : theme.text,
        background: props.picked ? theme.accent : theme.field,
        border: `1px solid ${props.picked ? theme.accentEdge : theme.edge}`,
        borderRadius: 4,
        cursor: 'grab',
        textAlign: 'left',
      }}
    >
      <Icon size={16} aria-hidden style={{ flex: '0 0 auto' }} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {props.label}
      </span>
    </button>
  );
}

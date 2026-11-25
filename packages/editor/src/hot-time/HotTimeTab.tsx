import { useEffect, useState, type CSSProperties } from 'react';
import {
  BOOSTS,
  clashes,
  defaultWeek,
  type Boost,
  type Slot,
} from '@mmorpg/module-hot-time/calendar';
import { editorApi, errorText } from '../api.js';

/**
 * The hot time calendar (owner, 18 November: "Make the hot time scheduler easy to use"): a week
 * in UTC, a column for each day and a row for each hour. Click an empty hour to add a hot time
 * there, drag one to another hour or day, and set its length and boosts in the side panel. Two
 * hot times with the same boost may not overlap: the clash shows at once, and publishing refuses
 * it. The default week (four a day, an hour each) fills an empty calendar in one click.
 */

const TYPE = 'hot-time.slot';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOUR_PX = 22;
const LABELS: Record<Boost, string> = {
  exp: 'EXP',
  drops: 'Drops',
  craft: 'Crafting EXP',
  gold: 'Gold',
};
const COLOURS: Record<Boost, string> = {
  exp: '#4f8cff',
  drops: '#3fb26b',
  craft: '#c07a2c',
  gold: '#d4b02a',
};

interface Edited {
  row: Slot;
  /** The revision it was read at (0: new). */
  revision: number;
  dirty: boolean;
}

const hhmm = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const minuteOf = (text: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) < 24 && Number(m[2]) < 60 ? v : null;
};
const boostsOf = (s: Slot) =>
  BOOSTS.filter((b) => s[b] > 0)
    .map((b) => `+${s[b]}% ${LABELS[b]}`)
    .join(', ');

export function HotTimeTab({ canEdit }: { canEdit: boolean }) {
  const [slots, setSlots] = useState<Edited[] | null>(null);
  const [removed, setRemoved] = useState<Edited[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);

  const load = async () => {
    const r = await editorApi.get<{ rows: { row: Slot; revision: number }[] }>(`/content/${TYPE}`);
    setSlots(r.rows.map((s) => ({ row: s.row, revision: s.revision, dirty: false })));
    setRemoved([]);
  };
  useEffect(() => {
    load().catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, []);

  if (!slots) return <p className="muted">{message?.text ?? 'Loading the hot time calendar…'}</p>;

  const rows = slots.map((s) => s.row);
  const clashing = new Set(clashes(rows).flatMap(([a, b]) => [a.id, b.id]));
  const clashText = clashes(rows).map(
    ([a, b, k]) =>
      `${DAYS[a.day]} ${hhmm(a.start)} and ${DAYS[b.day]} ${hhmm(b.start)} both give ${LABELS[k]} at the same time.`,
  );
  const nextId = () =>
    Math.max(0, ...slots.map((s) => s.row.id), ...removed.map((s) => s.row.id)) + 1;
  const change = (id: number, patch: Partial<Slot>) =>
    setSlots(
      slots.map((s) => (s.row.id === id ? { ...s, row: { ...s.row, ...patch }, dirty: true } : s)),
    );
  const add = (day: number, hour: number) => {
    if (!canEdit) return;
    const id = nextId();
    setSlots([
      ...slots,
      {
        row: { id, day, start: hour * 60, minutes: 60, exp: 50, drops: 0, craft: 0, gold: 0 },
        revision: 0,
        dirty: true,
      },
    ]);
    setChosen(id);
  };
  const remove = (id: number) => {
    const s = slots.find((x) => x.row.id === id);
    if (!s) return;
    if (s.revision > 0) setRemoved([...removed, s]);
    setSlots(slots.filter((x) => x.row.id !== id));
    setChosen(null);
  };
  const fillDefault = () => {
    const base = nextId();
    setSlots(
      defaultWeek().map((row, i) => ({ row: { ...row, id: base + i }, revision: 0, dirty: true })),
    );
    setRemoved([...removed, ...slots.filter((s) => s.revision > 0)]);
    setChosen(null);
  };
  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      for (const r of removed) {
        await editorApi.del(`/content/${TYPE}/${r.row.id}?revision=${r.revision}`);
      }
      const out: Edited[] = [];
      for (const s of slots) {
        if (!s.dirty) {
          out.push(s);
          continue;
        }
        const put = await editorApi.put<{ revision: number }>(`/content/${TYPE}/${s.row.id}`, {
          row: s.row,
          revision: s.revision,
        });
        out.push({ row: s.row, revision: put.revision, dirty: false });
      }
      setSlots(out);
      setRemoved([]);
      setMessage({
        kind: 'ok',
        text: 'Saved as a draft; publish to give the calendar to the game.',
      });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
    setBusy(false);
  };
  const dirty = removed.length > 0 || slots.some((s) => s.dirty);
  const picked = slots.find((s) => s.row.id === chosen)?.row;

  /** A slot's blocks: one, or two when it runs past Saturday night into Sunday. */
  const blocks = (s: Slot): { day: number; from: number; to: number }[] => {
    const out: { day: number; from: number; to: number }[] = [];
    let day = s.day;
    let from = s.start;
    let left = s.minutes;
    while (left > 0) {
      const to = Math.min(1440, from + left);
      out.push({ day, from, to });
      left -= to - from;
      day = (day + 1) % 7;
      from = 0;
    }
    return out;
  };

  const column: CSSProperties = {
    position: 'relative',
    height: 24 * HOUR_PX,
    borderLeft: '1px solid var(--line, #3334)',
  };

  return (
    <section
      id="hot-time-tab"
      aria-label="Hot time"
      style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10, minWidth: 0 }}
    >
      <h3>Hot time calendar</h3>
      <p className="hint">
        Hot times start and end by themselves every week, at these times in UTC, so every player
        sees the same moment. Click an empty hour to add one, drag one to move it, and set its
        length and boosts on the right. Two hot times with the same boost may not overlap. Players
        see a banner and a chat line when one starts and ends, a pill on the screen while it is on,
        and the week on the website&apos;s Events page.
      </p>
      {canEdit && (
        <div className="actions">
          <button
            type="button"
            id="hot-time-default"
            disabled={busy}
            onClick={() => {
              if (
                slots.length === 0 ||
                window.confirm('Replace the calendar with the default week?')
              ) {
                fillDefault();
              }
            }}
          >
            Default week (4 a day)
          </button>
          <button
            type="button"
            className="primary"
            id="hot-time-save"
            disabled={busy || !dirty || clashing.size > 0}
            onClick={() => void save()}
          >
            Save calendar
          </button>
        </div>
      )}
      {clashText.length > 0 && (
        <ul id="hot-time-clashes" role="alert" className="error">
          {clashText.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div
          id="hot-time-week"
          style={{ flex: '1 1 320px', minWidth: 0, maxWidth: '100%', overflowX: 'auto' }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `44px repeat(7, minmax(70px, 1fr))`,
              minWidth: 44 + 7 * 70,
            }}
          >
            <div />
            {DAYS.map((d) => (
              <div key={d} style={{ textAlign: 'center', fontWeight: 600 }}>
                {d}
              </div>
            ))}
            <div style={{ position: 'relative', height: 24 * HOUR_PX }}>
              {Array.from({ length: 24 }, (_, h) => (
                <div
                  key={h}
                  style={{
                    position: 'absolute',
                    top: h * HOUR_PX - 6,
                    right: 4,
                    fontSize: 10,
                    opacity: 0.7,
                  }}
                >
                  {hhmm(h * 60)}
                </div>
              ))}
            </div>
            {DAYS.map((_, day) => (
              <div key={day} style={column} data-day={day}>
                {Array.from({ length: 24 }, (_, hour) => (
                  <div
                    key={hour}
                    data-cell={`${day}-${hour}`}
                    title={
                      canEdit ? `Add a hot time on ${DAYS[day]} at ${hhmm(hour * 60)}` : undefined
                    }
                    onClick={() => add(day, hour)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragging === null) return;
                      const s = slots.find((x) => x.row.id === dragging)?.row;
                      if (s) change(dragging, { day, start: hour * 60 + (s.start % 60) });
                      setDragging(null);
                    }}
                    style={{
                      position: 'absolute',
                      top: hour * HOUR_PX,
                      left: 0,
                      right: 0,
                      height: HOUR_PX,
                      borderTop: '1px solid var(--line, #3332)',
                      cursor: canEdit ? 'copy' : 'default',
                    }}
                  />
                ))}
                {slots.flatMap((s) =>
                  blocks(s.row)
                    .filter((b) => b.day === day)
                    .map((b, i) => {
                      const kinds = BOOSTS.filter((k) => s.row[k] > 0);
                      return (
                        <button
                          key={`${s.row.id}-${i}`}
                          type="button"
                          data-slot-id={s.row.id}
                          draggable={canEdit}
                          onDragStart={() => setDragging(s.row.id)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setChosen(s.row.id);
                          }}
                          title={`${DAYS[s.row.day]} ${hhmm(s.row.start)}, ${s.row.minutes} min: ${boostsOf(s.row) || 'no boost'}`}
                          style={{
                            position: 'absolute',
                            top: (b.from / 60) * HOUR_PX,
                            height: Math.max(8, ((b.to - b.from) / 60) * HOUR_PX - 1),
                            left: 2,
                            right: 2,
                            padding: '0 3px',
                            overflow: 'hidden',
                            fontSize: 10,
                            lineHeight: '11px',
                            textAlign: 'left',
                            color: '#fff',
                            background:
                              kinds.length > 0
                                ? `linear-gradient(90deg, ${kinds.map((k) => COLOURS[k]).join(', ')})`
                                : '#777',
                            border: clashing.has(s.row.id)
                              ? '2px solid #e5484d'
                              : chosen === s.row.id
                                ? '2px solid #fff'
                                : '1px solid #0006',
                            borderRadius: 3,
                            cursor: canEdit ? 'grab' : 'pointer',
                          }}
                        >
                          {kinds.map((k) => LABELS[k]).join(' + ') || 'none'}
                        </button>
                      );
                    }),
                )}
              </div>
            ))}
          </div>
        </div>
        <aside
          id="hot-time-panel"
          style={{
            flex: '0 1 240px',
            minWidth: 200,
            display: 'grid',
            gap: 8,
            alignContent: 'start',
          }}
        >
          {!picked && (
            <p className="muted">
              {slots.length === 0
                ? 'No hot times yet. Click an hour, or use the default week.'
                : 'Choose a hot time to change it.'}
            </p>
          )}
          {picked && (
            <>
              <h4 style={{ margin: 0 }}>
                {DAYS[picked.day]} {hhmm(picked.start)} UTC
              </h4>
              <label style={{ display: 'grid', gap: 2 }}>
                Day
                <select
                  aria-label="Day"
                  value={picked.day}
                  disabled={!canEdit}
                  onChange={(e) => change(picked.id, { day: Number(e.target.value) })}
                >
                  {DAYS.map((d, i) => (
                    <option key={d} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <StartInput
                key={`${picked.id}-${picked.start}`}
                value={picked.start}
                disabled={!canEdit}
                onChange={(start) => change(picked.id, { start })}
              />
              <label style={{ display: 'grid', gap: 2 }}>
                Length (minutes)
                <input
                  type="number"
                  aria-label="Length in minutes"
                  min={1}
                  max={1440}
                  value={picked.minutes}
                  disabled={!canEdit}
                  onChange={(e) =>
                    change(picked.id, {
                      minutes: Math.min(1440, Math.max(1, Math.floor(Number(e.target.value) || 1))),
                    })
                  }
                />
              </label>
              {BOOSTS.map((b) => (
                <label key={b} style={{ display: 'grid', gap: 2 }}>
                  {LABELS[b]} bonus (%)
                  <input
                    type="number"
                    aria-label={`${LABELS[b]} bonus in percent`}
                    min={0}
                    max={1000}
                    value={picked[b]}
                    disabled={!canEdit}
                    onChange={(e) =>
                      change(picked.id, {
                        [b]: Math.min(1000, Math.max(0, Math.floor(Number(e.target.value) || 0))),
                      })
                    }
                  />
                </label>
              ))}
              {canEdit && (
                <button type="button" id="hot-time-remove" onClick={() => remove(picked.id)}>
                  Remove this hot time
                </button>
              )}
            </>
          )}
        </aside>
      </div>
      {message && (
        <p role="status" className={message.kind === 'ok' ? 'ok' : 'error'}>
          {message.text}
        </p>
      )}
    </section>
  );
}

/** The start time as HH:MM, taken when it reads as a time. */
function StartInput({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled: boolean;
  onChange: (minute: number) => void;
}) {
  const [text, setText] = useState(hhmm(value));
  const ok = minuteOf(text) !== null;
  return (
    <label style={{ display: 'grid', gap: 2 }}>
      Starts at (UTC, HH:MM)
      <input
        aria-label="Start time"
        value={text}
        disabled={disabled}
        aria-invalid={!ok}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const m = minuteOf(text);
          if (m !== null) onChange(m);
          else setText(hhmm(value));
        }}
      />
    </label>
  );
}

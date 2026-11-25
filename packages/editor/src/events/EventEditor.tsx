import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, editorApi, errorText } from '../api.js';
import { ObjectThumb, type ObjectSetRow } from '../assets/ObjectSets.js';
import type { PlayAccess } from '../map/MapsPanel.js';
import { UsedBy } from '../UsedBy.js';
import { CommandsEditor } from './CommandsEditor.js';
import { ConditionPicker, RefSelect, type FormContext } from './CommandForm.js';
import { issuesByCommand, type Cmd } from './commandList.js';
import {
  deleteRow,
  listRows,
  newPage,
  nextId,
  saveRow,
  useLookups,
  useRegistry,
  type Listed,
  type MapEventRow,
  type PageRow,
} from './data.js';
import { StringsProvider } from './DialogText.js';
import { startTestPlay, stopTestPlay, type RunningPlay } from './testPlay.js';

const PRIORITIES = ['below', 'same', 'above'] as const;
const TRIGGERS = ['action', 'touch', 'autorun', 'parallel', 'none'] as const;
const TRIGGER_HINT: Record<(typeof TRIGGERS)[number], string> = {
  action: 'the player uses it (E, a click or a tap)',
  touch: 'the player steps into it',
  autorun: 'starts by itself while the page is active',
  parallel: 'runs beside the player while the page is active',
  none: 'only an NPC or another event runs it',
};

/** The editor's copy of a page: its row, revision, and whether it changed. */
interface PageState extends Listed<PageRow> {
  dirty: boolean;
}

const OBJECT = /^object:([^/]+)\/(.+)$/;

/** A page's look as a picture: an object of its set, or a plain frame for a sprite. */
function LookPreview({ look, sets }: { look: string; sets: ObjectSetRow[] }) {
  const m = OBJECT.exec(look);
  const set = m ? sets.find((s) => s.key === m[1]) : undefined;
  const object = set?.objects.find((o) => o.id === m![2]);
  if (set && object) return <ObjectThumb set={set} object={object} size={56} />;
  return (
    <span className="look-frame" aria-label="Look preview">
      {look === '' ? 'nothing drawn' : look.startsWith('object:') ? 'unknown object' : 'sprite'}
    </span>
  );
}

function PageForm({
  page,
  onChange,
  ctx,
  sets,
  readOnly,
}: {
  page: PageRow;
  onChange(p: PageRow): void;
  ctx: FormContext;
  sets: ObjectSetRow[];
  readOnly: boolean;
}) {
  const set = (change: Partial<PageRow>) => onChange({ ...page, ...change });
  const cond = page.conditions;
  const setCond = (change: Partial<PageRow['conditions']>) =>
    set({ conditions: { ...cond, ...change } });
  const l = ctx.lookups;
  const sw = l.switches.map((s) => ({ id: s.row.id, name: s.row.name }));
  const objectMatch = OBJECT.exec(page.look);
  const kind = page.look === '' ? 'none' : objectMatch ? 'object' : 'sprite';
  const chosen = objectMatch ? sets.find((s) => s.key === objectMatch[1]) : undefined;
  return (
    <fieldset className="page-form" disabled={readOnly}>
      <section className="page-conditions" aria-label="Conditions">
        <h4>Conditions</h4>
        <RefSelect
          label="Switch is on"
          value={cond.switch}
          options={sw}
          nullable
          onChange={(v) => setCond({ switch: v })}
        />
        <RefSelect
          label="and switch is on"
          value={cond.switch2}
          options={sw}
          nullable
          onChange={(v) => setCond({ switch2: v })}
        />
        <RefSelect
          label="Variable"
          value={cond.variable}
          options={l.variables.map((v) => ({ id: v.row.id, name: v.row.name }))}
          nullable
          onChange={(v) => setCond({ variable: v })}
        />
        {cond.variable !== null && (
          <label>
            is at least
            <input
              type="number"
              aria-label="Variable at least"
              value={cond.variable_min}
              onChange={(e) => setCond({ variable_min: Number(e.target.value) })}
            />
          </label>
        )}
        <label>
          Self switch is on
          <select
            aria-label="Self switch"
            value={cond.self_switch ?? ''}
            onChange={(e) =>
              setCond({
                self_switch: (e.target.value || null) as PageRow['conditions']['self_switch'],
              })
            }
          >
            <option value="">none</option>
            {['A', 'B', 'C', 'D'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <RefSelect
          label="Player carries item"
          value={cond.item}
          options={l.items}
          nullable
          onChange={(v) => setCond({ item: v })}
        />
        <ConditionPicker
          label="Another condition"
          value={cond.when}
          registry={ctx.registry}
          onChange={(v) => setCond({ when: v })}
        />
      </section>

      <section className="page-look" aria-label="Look">
        <h4>Look</h4>
        <div className="look-row">
          <LookPreview look={page.look} sets={sets} />
          <label>
            Kind
            <select
              aria-label="Look kind"
              value={kind}
              onChange={(e) => {
                const k = e.target.value;
                if (k === 'none') set({ look: '' });
                else if (k === 'object') {
                  const first = sets.find((s) => s.objects.length > 0);
                  set({ look: first ? `object:${first.key}/${first.objects[0]!.id}` : 'object:' });
                } else set({ look: 'sheet:' });
              }}
            >
              <option value="none">Nothing drawn</option>
              <option value="object">An object</option>
              <option value="sprite">A sprite</option>
            </select>
          </label>
        </div>
        {kind === 'object' && (
          <>
            <label>
              Object set
              <select
                aria-label="Object set"
                value={objectMatch?.[1] ?? ''}
                onChange={(e) => {
                  const s = sets.find((x) => x.key === e.target.value);
                  if (s?.objects[0]) set({ look: `object:${s.key}/${s.objects[0].id}` });
                }}
              >
                {sets.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.name || s.key}
                  </option>
                ))}
              </select>
            </label>
            <div className="object-palette" role="listbox" aria-label="Look objects">
              {(chosen?.objects ?? []).map((o) => (
                <button
                  key={o.id}
                  type="button"
                  role="option"
                  aria-selected={objectMatch?.[2] === o.id}
                  aria-label={o.label || o.id}
                  title={o.label || o.id}
                  onClick={() => set({ look: `object:${chosen!.key}/${o.id}` })}
                >
                  <ObjectThumb set={chosen!} object={o} size={40} />
                </button>
              ))}
            </div>
          </>
        )}
        {kind === 'sprite' && (
          <label>
            Sprite (like an NPC's: sheet:name, or paper-doll layers)
            <input
              aria-label="Sprite"
              value={page.look}
              onChange={(e) => set({ look: e.target.value })}
            />
          </label>
        )}
      </section>

      <section className="page-rules" aria-label="Behaviour">
        <h4>Behaviour</h4>
        <label className="inline">
          <input
            type="checkbox"
            aria-label="Solid"
            checked={page.solid}
            onChange={(e) => set({ solid: e.target.checked })}
          />
          Solid (blocks the players it is active for)
        </label>
        <label>
          Priority
          <select
            aria-label="Priority"
            value={page.priority}
            onChange={(e) => set({ priority: e.target.value as PageRow['priority'] })}
          >
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          Trigger
          <select
            aria-label="Trigger"
            value={page.trigger}
            onChange={(e) => set({ trigger: e.target.value as PageRow['trigger'] })}
          >
            {TRIGGERS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <p className="hint">{TRIGGER_HINT[page.trigger]}</p>
        {(page.trigger === 'autorun' || page.trigger === 'parallel') && (
          <label>
            Runs for
            <select
              aria-label="Runs for"
              value={page.runs_for}
              onChange={(e) => set({ runs_for: e.target.value as PageRow['runs_for'] })}
            >
              <option value="player">each player it is active for</option>
              <option value="map">the map (everyone's values only)</option>
            </select>
          </label>
        )}
        <label>
          Reach in pixels (0: the game's setting)
          <input
            type="number"
            aria-label="Reach"
            min={0}
            value={page.range}
            onChange={(e) => set({ range: Math.max(0, Number(e.target.value) || 0) })}
          />
        </label>
      </section>
    </fieldset>
  );
}

/**
 * The event editor (B6.9b): an event's pages as tabs (add, copy, delete, reorder), each
 * page's conditions, look, collision, trigger and command list. Rows save at the revision they
 * were read at; the event is leased with its map, which the map editor holds. A test run
 * starts a test play at the event's tile.
 */
export function EventEditor({
  eventId,
  mapId,
  readOnly = false,
  access = { play: false, playUrl: '' },
  speaker = '',
  onClose,
  onChanged,
  beforeTest,
  onTestPlay,
}: {
  eventId: number;
  mapId: number;
  readOnly?: boolean;
  access?: PlayAccess;
  /** The NPC's name when an NPC runs this event: who speaks in the dialogue preview. */
  speaker?: string;
  onClose(): void;
  /** The event or its pages were saved or removed (the map editor redraws its markers). */
  onChanged?(): void;
  /** Runs before a test run: the map editor saves its layers. */
  beforeTest?(): Promise<void>;
  onTestPlay?(play: RunningPlay | null): void;
}) {
  const { registry, error: registryError } = useRegistry();
  const lookups = useLookups();
  const [event, setEvent] = useState<Listed<MapEventRow> | null>(null);
  const [eventDirty, setEventDirty] = useState(false);
  const [pages, setPages] = useState<PageState[]>([]);
  const [removed, setRemoved] = useState<Listed<PageRow>[]>([]);
  const [current, setCurrent] = useState(0);
  const [sets, setSets] = useState<ObjectSetRow[]>([]);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [issues, setIssues] = useState<{ key: string | undefined; message: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [play, setPlay] = useState<RunningPlay | null>(null);
  const [asking, setAsking] = useState(false);
  const claimed = useRef(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [ev, ps, os] = await Promise.all([
          editorApi.get<{ row: MapEventRow | null; revision: number }>(
            `/content/events.event/${eventId}`,
          ),
          listRows<PageRow>('events.page', { event: eventId }),
          listRows<ObjectSetRow>('core-world.object-set'),
        ]);
        if (!live) return;
        if (!ev.row) throw new Error(`Event ${eventId} is not in the drafts.`);
        setEvent({ key: String(eventId), row: ev.row, revision: ev.revision });
        setPages(ps.sort((a, b) => a.row.page - b.row.page).map((p) => ({ ...p, dirty: false })));
        setSets(os.map((r) => r.row));
      } catch (err) {
        if (live) setMessage({ kind: 'error', text: errorText(err) });
      }
    })();
    return () => {
      live = false;
    };
  }, [eventId]);

  const dirty = eventDirty || removed.length > 0 || pages.some((p) => p.dirty);
  const page = pages[current];
  const editPage = (change: (p: PageRow) => PageRow) =>
    setPages((all) =>
      all.map((p, i) => (i === current ? { ...p, row: change(p.row), dirty: true } : p)),
    );

  const claimId = async () => {
    const base = await nextId('events.page');
    claimed.current = Math.max(base, claimed.current + 1);
    return claimed.current;
  };
  const numberFree = () => Math.min(99, Math.max(0, ...pages.map((p) => p.row.page)) + 1);

  const addPage = async (copyOf?: PageRow) => {
    if (pages.length >= 99)
      return setMessage({ kind: 'error', text: 'An event has 99 pages at most.' });
    const id = await claimId();
    const row = copyOf
      ? { ...structuredClone(copyOf), id, page: numberFree() }
      : newPage(id, eventId, numberFree());
    setPages((all) => [...all, { key: String(id), row, revision: 0, dirty: true }]);
    setCurrent(pages.length);
  };

  const deletePage = () => {
    if (!page) return;
    if (page.revision > 0) setRemoved((r) => [...r, page]);
    setPages((all) => all.filter((_, i) => i !== current));
    setCurrent(Math.max(0, current - 1));
  };

  /** Swaps the page's number with its neighbour's: the higher number wins when both hold. */
  const shiftPage = (dir: -1 | 1) => {
    const other = current + dir;
    if (!page || other < 0 || other >= pages.length) return;
    setPages((all) => {
      const next = [...all];
      const a = next[current]!;
      const b = next[other]!;
      next[current] = { ...b, row: { ...b.row, page: a.row.page }, dirty: true };
      next[other] = { ...a, row: { ...a.row, page: b.row.page }, dirty: true };
      return next;
    });
    setCurrent(other);
  };

  const save = useCallback(async (): Promise<boolean> => {
    if (!event) return false;
    setBusy(true);
    setMessage(null);
    try {
      let ev = event;
      if (eventDirty) {
        const revision = await saveRow('events.event', ev.row.id, ev.row, ev.revision);
        ev = { ...ev, revision };
        setEvent(ev);
        setEventDirty(false);
      }
      // Gone pages first: a page number a new page takes may be one just removed.
      for (const r of removed) await deleteRow('events.page', r.row.id, r.revision);
      setRemoved([]);
      const next: PageState[] = [];
      for (const p of pages) {
        if (!p.dirty) next.push(p);
        else {
          const revision = await saveRow('events.page', p.row.id, p.row, p.revision);
          next.push({ ...p, revision, dirty: false });
        }
      }
      setPages(next);
      setMessage({ kind: 'ok', text: 'Saved.' });
      onChanged?.();
      return true;
    } catch (err) {
      const text =
        err instanceof ApiError && err.code === 'invalid'
          ? `Not saved: ${((err.body.issues as { path: string; message: string }[]) ?? [])
              .map((i) => `${i.path} ${i.message}`)
              .join('; ')}`
          : errorText(err);
      setMessage({ kind: 'error', text });
      return false;
    } finally {
      setBusy(false);
    }
  }, [event, eventDirty, removed, pages, onChanged]);

  const check = async () => {
    setMessage(null);
    try {
      const res = await editorApi.post<{
        issues: { severity: string; contentType?: string; key?: string; message: string }[];
      }>('/validate', {});
      const mine = new Set(pages.map((p) => String(p.row.id)));
      setIssues(
        res.issues
          .filter(
            (i) =>
              (i.contentType === 'events.page' && i.key !== undefined && mine.has(i.key)) ||
              (i.contentType === 'events.event' && i.key === String(eventId)),
          )
          .map((i) => ({
            key: i.contentType === 'events.page' ? i.key : undefined,
            message: i.message,
          })),
      );
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const testRun = async () => {
    if (!event) return;
    setMessage(null);
    try {
      const started = await startTestPlay(
        access,
        { map: mapId, x: event.row.x, y: event.row.y },
        async () => {
          if (dirty && !(await save()))
            throw new Error('The event did not save, so it cannot be played.');
          await beforeTest?.();
        },
      );
      setPlay(started);
      onTestPlay?.(started);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const stop = async () => {
    if (!play) return;
    try {
      await stopTestPlay(play.id);
      setPlay(null);
      onTestPlay?.(null);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const ctx = useMemo<FormContext | null>(
    () =>
      registry && page
        ? {
            lookups,
            registry,
            prefix: `events.text.page${page.row.id}`,
            speaker: speaker || event?.row.name || '',
            portrait: <LookPreview look={page.row.look} sets={sets} />,
          }
        : null,
    [registry, lookups, page, speaker, event, sets],
  );

  if (!event) {
    return (
      <div className="modal" role="dialog" aria-label="Event editor">
        <div className="modal-card event-editor">
          {message ? <p className="error">{message.text}</p> : <p className="muted">Loading…</p>}
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  }
  const row = event.row;
  const setRow = (change: Partial<MapEventRow>) => {
    setEvent({ ...event, row: { ...row, ...change } });
    setEventDirty(true);
  };
  const byLine = issues && page ? issues.filter((i) => i.key === String(page.row.id)) : [];
  const lineIssues = issuesByCommand(byLine.map((i) => i.message));
  const general = (issues ?? []).filter((i) => !/command \d+/.test(i.message));

  return (
    <StringsProvider>
      <div className="modal" role="dialog" aria-label="Event editor">
        <div className="modal-card event-editor" data-event={row.id} data-unsaved={dirty}>
          <header className="event-head">
            <h3>Event {row.id}</h3>
            <label>
              Name (string key; shown on the button)
              <input
                aria-label="Event name"
                value={row.name}
                onChange={(e) => setRow({ name: e.target.value })}
              />
            </label>
            <label>
              x
              <input
                type="number"
                aria-label="Event x"
                value={row.x}
                onChange={(e) => setRow({ x: Number(e.target.value) })}
              />
            </label>
            <label>
              y
              <input
                type="number"
                aria-label="Event y"
                value={row.y}
                onChange={(e) => setRow({ y: Number(e.target.value) })}
              />
            </label>
            <label>
              Square
              <input
                type="number"
                aria-label="Event square"
                min={1}
                value={row.size}
                onChange={(e) => setRow({ size: Math.max(1, Number(e.target.value) || 32) })}
              />
            </label>
            <label>
              Self switches belong to
              <select
                aria-label="Self switches"
                value={row.self_scope}
                onChange={(e) =>
                  setRow({ self_scope: e.target.value as MapEventRow['self_scope'] })
                }
              >
                <option value="player">each player</option>
                <option value="global">everyone</option>
              </select>
            </label>
          </header>

          <div className="page-tabs" role="tablist" aria-label="Pages">
            {pages.map((p, i) => (
              <button
                key={p.key}
                type="button"
                role="tab"
                aria-selected={i === current}
                data-page={p.row.page}
                onClick={() => setCurrent(i)}
              >
                Page {p.row.page}
                {p.dirty ? ' *' : ''}
              </button>
            ))}
            <button type="button" disabled={readOnly} onClick={() => void addPage()}>
              New page
            </button>
            <button
              type="button"
              disabled={readOnly || !page}
              onClick={() => page && void addPage(page.row)}
            >
              Copy page
            </button>
            <button type="button" disabled={readOnly || !page} onClick={deletePage}>
              Delete page
            </button>
            <button
              type="button"
              disabled={readOnly || current === 0}
              onClick={() => shiftPage(-1)}
              title="Swap its number with the page before"
            >
              Page earlier
            </button>
            <button
              type="button"
              disabled={readOnly || current >= pages.length - 1}
              onClick={() => shiftPage(1)}
              title="Swap its number with the page after"
            >
              Page later
            </button>
          </div>
          <p className="hint">
            The highest-numbered page whose conditions hold is the one a player meets.
          </p>

          {registryError && (
            <p className="error" role="alert">
              The command list is not available: {registryError}
            </p>
          )}
          {!page && <p className="muted">This event has no pages: players never see it.</p>}
          {page && ctx && (
            <>
              <PageForm
                page={page.row}
                onChange={(p) => editPage(() => p)}
                ctx={ctx}
                sets={sets}
                readOnly={readOnly}
              />
              <h4>Commands</h4>
              <CommandsEditor
                key={page.row.id}
                value={page.row.commands}
                onChange={(commands: Cmd[]) => editPage((p) => ({ ...p, commands }))}
                ctx={ctx}
                issues={lineIssues}
                readOnly={readOnly}
              />
            </>
          )}
          {general.length > 0 && (
            <ul className="issues" aria-label="Problems">
              {general.map((i, n) => (
                <li key={n}>{i.message}</li>
              ))}
            </ul>
          )}
          {issues && issues.length === 0 && (
            <p className="ok" role="status">
              The check found no problems with this event.
            </p>
          )}
          {message && (
            <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
              {message.text}
            </p>
          )}
          {play && (
            <div className="test-play-bar" role="status" data-test-play={play.id}>
              <span>
                Test play running on the drafts as saved
                {play.errors > 0 ? `, with ${play.errors} problems publish would refuse.` : '.'}
              </span>
              <a href={play.link} target="_blank" rel="noreferrer">
                Open the game
              </a>
              <button type="button" onClick={() => void stop()}>
                Stop test play
              </button>
            </div>
          )}

          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={readOnly || busy || !dirty}
              onClick={() => void save()}
            >
              Save
            </button>
            <button type="button" onClick={() => void check()}>
              Check
            </button>
            {access.play && (
              <button
                type="button"
                onClick={() => void testRun()}
                title="Start a test play at this event's tile"
              >
                Test run
              </button>
            )}
            {asking ? (
              <>
                <span>Close without saving?</span>
                <button type="button" className="danger" onClick={onClose}>
                  Discard changes
                </button>
                <button type="button" onClick={() => setAsking(false)}>
                  Keep editing
                </button>
              </>
            ) : (
              <button type="button" onClick={() => (dirty ? setAsking(true) : onClose())}>
                Close
              </button>
            )}
          </div>
          <UsedBy type="events.event" rowKey={String(row.id)} />
        </div>
      </div>
    </StringsProvider>
  );
}

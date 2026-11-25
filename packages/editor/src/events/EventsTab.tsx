import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, errorText } from '../api.js';
import { UsedBy, usageOf, type Usage } from '../UsedBy.js';
import { CommandsEditor } from './CommandsEditor.js';
import type { FormContext } from './CommandForm.js';
import { issuesByCommand, type Cmd } from './commandList.js';
import {
  deleteRow,
  listRows,
  nextId,
  saveRow,
  useLookups,
  useRegistry,
  type CommonRow,
  type Listed,
  type SwitchRow,
  type VariableRow,
} from './data.js';
import { StringsProvider } from './DialogText.js';
import { editorApi } from '../api.js';

type Section = 'common' | 'switch' | 'variable';

/** Switches and variables: id, name and scope, with where each is used. */
function Defs<T extends { id: number; name: string; scope: 'player' | 'global' }>({
  type,
  noun,
  blank,
  extra,
  onChanged,
}: {
  type: string;
  noun: string;
  blank(id: number): T;
  /** A column after scope (a variable's initial value). */
  extra?: { field: keyof T & string; label: string };
  onChanged(): void;
}) {
  const [rows, setRows] = useState<Listed<T>[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  // One save after another for a row, each with the revision the last one returned.
  const chain = useRef(Promise.resolve());
  // The revision each row was last saved at here; a row not saved since it was listed or made
  // is at the revision it was listed with. A delete goes at it.
  const saved = useRef(new Map<number, number>());

  const load = useCallback(
    () =>
      listRows<T>(type)
        .then((r) => setRows(r.sort((a, b) => a.row.id - b.row.id)))
        .catch((err: unknown) => setMessage(errorText(err))),
    [type],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const patch = (id: number, change: Partial<T>, save: boolean) => {
    setRows((all) =>
      (all ?? []).map((r) => (r.row.id === id ? { ...r, row: { ...r.row, ...change } } : r)),
    );
    if (!save) return;
    chain.current = chain.current.then(async () => {
      try {
        const current = await listRows<T>(type, { id });
        const mine = current[0];
        if (!mine) return;
        const next = { ...mine.row, ...change };
        if (JSON.stringify(next) === JSON.stringify(mine.row)) return;
        saved.current.set(id, await saveRow(type, id, next, mine.revision));
        setMessage(null);
        onChanged();
      } catch (err) {
        setMessage(errorText(err));
      }
    });
  };

  const add = async () => {
    try {
      const id = await nextId(type);
      const row = blank(id);
      const revision = await saveRow(type, id, row, 0);
      saved.current.set(id, revision);
      setRows((all) => [...(all ?? []), { key: String(id), row, revision }]);
      setSelected(id);
      onChanged();
    } catch (err) {
      setMessage(errorText(err));
    }
  };

  // After the saves queued before it (a name left by pressing Delete saves first).
  const remove = (r: Listed<T>) => {
    chain.current = chain.current.then(async () => {
      try {
        await deleteRow(type, r.row.id, saved.current.get(r.row.id) ?? r.revision);
        setRows((all) => (all ?? []).filter((x) => x.row.id !== r.row.id));
        setSelected(null);
        setConfirm(null);
        onChanged();
      } catch (err) {
        setMessage(errorText(err));
      }
    });
  };

  return (
    <section className="defs" aria-label={`${noun}s`}>
      <header>
        <h3>{noun}s</h3>
        <button type="button" onClick={() => void add()}>
          New {noun.toLowerCase()}
        </button>
      </header>
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      {rows === null ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="muted">No {noun.toLowerCase()}s yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Id</th>
              <th>Name</th>
              <th>Belongs to</th>
              {extra && <th>{extra.label}</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.key}
                data-id={r.row.id}
                aria-selected={selected === r.row.id}
                className={selected === r.row.id ? 'selected' : ''}
              >
                <td>{r.row.id}</td>
                <td>
                  <input
                    aria-label={`${noun} ${r.row.id} name`}
                    value={r.row.name}
                    onChange={(e) => patch(r.row.id, { name: e.target.value } as Partial<T>, false)}
                    onBlur={(e) => patch(r.row.id, { name: e.target.value } as Partial<T>, true)}
                  />
                </td>
                <td>
                  <select
                    aria-label={`${noun} ${r.row.id} scope`}
                    value={r.row.scope}
                    onChange={(e) =>
                      patch(r.row.id, { scope: e.target.value } as unknown as Partial<T>, true)
                    }
                  >
                    <option value="player">each player</option>
                    <option value="global">the whole server</option>
                  </select>
                </td>
                {extra && (
                  <td>
                    <input
                      type="number"
                      aria-label={`${noun} ${r.row.id} ${extra.label}`}
                      value={Number(r.row[extra.field])}
                      onChange={(e) =>
                        patch(
                          r.row.id,
                          { [extra.field]: Number(e.target.value) } as Partial<T>,
                          false,
                        )
                      }
                      onBlur={(e) =>
                        patch(
                          r.row.id,
                          { [extra.field]: Number(e.target.value) } as Partial<T>,
                          true,
                        )
                      }
                    />
                  </td>
                )}
                <td>
                  <button
                    type="button"
                    className="small"
                    onClick={() => {
                      setSelected(r.row.id);
                      setConfirm(null);
                      setUsage(null);
                      usageOf(type, String(r.row.id))
                        .then(setUsage)
                        .catch(() => setUsage(null));
                    }}
                  >
                    Where used
                  </button>
                  {confirm === r.row.id ? (
                    <button type="button" className="small danger" onClick={() => remove(r)}>
                      Confirm delete
                    </button>
                  ) : (
                    <button type="button" className="small" onClick={() => setConfirm(r.row.id)}>
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {selected !== null && (
        <>
          <UsedBy key={selected} type={type} rowKey={String(selected)} />
          {usage && usage.uses.length === 0 && (
            <p className="muted">
              Nothing names {noun.toLowerCase()} {selected}.
            </p>
          )}
        </>
      )}
      {confirm !== null && (
        <p className="notice">
          Deleting it leaves any command or page that names it pointing at nothing; publish reports
          them.
        </p>
      )}
    </section>
  );
}

/** One common event: a name and a command list, as an event page's but with no map. */
function CommonEditor({
  common,
  ctx,
  onSaved,
  onClose,
}: {
  common: Listed<CommonRow>;
  ctx: FormContext;
  onSaved(): void;
  onClose(): void;
}) {
  const [row, setRow] = useState(common.row);
  const [revision, setRevision] = useState(common.revision);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [issues, setIssues] = useState<string[] | null>(null);
  const [confirm, setConfirm] = useState(false);

  const save = async () => {
    try {
      setRevision(await saveRow('events.common', row.id, row, revision));
      setDirty(false);
      setMessage({ kind: 'ok', text: 'Saved.' });
      onSaved();
    } catch (err) {
      setMessage({
        kind: 'error',
        text:
          err instanceof ApiError && err.code === 'invalid'
            ? `Not saved: ${((err.body.issues as { path: string; message: string }[]) ?? [])
                .map((i) => `${i.path} ${i.message}`)
                .join('; ')}`
            : errorText(err),
      });
    }
  };
  const check = async () => {
    try {
      const res = await editorApi.post<{
        issues: { contentType?: string; key?: string; message: string }[];
      }>('/validate', {});
      setIssues(
        res.issues
          .filter((i) => i.contentType === 'events.common' && i.key === String(row.id))
          .map((i) => i.message),
      );
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };
  const remove = async () => {
    try {
      await deleteRow('events.common', row.id, revision);
      onSaved();
      onClose();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };
  return (
    <section className="common-editor" aria-label={`Common event ${row.id}`} data-unsaved={dirty}>
      <header>
        <h3>Common event {row.id}</h3>
        <label>
          Name
          <input
            aria-label="Common event name"
            value={row.name}
            onChange={(e) => {
              setRow({ ...row, name: e.target.value });
              setDirty(true);
            }}
          />
        </label>
      </header>
      <CommandsEditor
        value={row.commands}
        ctx={{ ...ctx, prefix: `events.text.common${row.id}`, speaker: '' }}
        issues={issuesByCommand(issues ?? [])}
        onChange={(commands: Cmd[]) => {
          setRow((r) => ({ ...r, commands }));
          setDirty(true);
        }}
      />
      {issues && issues.length === 0 && <p className="ok">The check found no problems.</p>}
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
          {message.text}
        </p>
      )}
      <div className="actions">
        <button type="button" className="primary" disabled={!dirty} onClick={() => void save()}>
          Save
        </button>
        <button type="button" onClick={() => void check()}>
          Check
        </button>
        {confirm ? (
          <button type="button" className="danger" onClick={() => void remove()}>
            Confirm delete
          </button>
        ) : (
          <button type="button" onClick={() => setConfirm(true)}>
            Delete
          </button>
        )}
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <UsedBy type="events.common" rowKey={String(row.id)} />
    </section>
  );
}

function Commons({ ctx, onChanged }: { ctx: FormContext; onChanged(): void }) {
  const [rows, setRows] = useState<Listed<CommonRow>[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(
    () =>
      listRows<CommonRow>('events.common')
        .then((r) => setRows(r.sort((a, b) => a.row.id - b.row.id)))
        .catch((err: unknown) => setMessage(errorText(err))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const add = async () => {
    try {
      const id = await nextId('events.common');
      const row: CommonRow = { id, name: `Common event ${id}`, commands: [] };
      const revision = await saveRow('events.common', id, row, 0);
      setRows((all) => [...(all ?? []), { key: String(id), row, revision }]);
      setOpen(id);
      onChanged();
    } catch (err) {
      setMessage(errorText(err));
    }
  };
  const shown = rows?.find((r) => r.row.id === open);
  return (
    <section className="commons" aria-label="Common events">
      <header>
        <h3>Common events</h3>
        <button type="button" onClick={() => void add()}>
          New common event
        </button>
      </header>
      <p className="hint">
        A command list that belongs to no map. An NPC runs one when talked to, and any list calls
        one with Call Common Event.
      </p>
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      {rows === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <ul className="map-list">
          {rows.map((r) => (
            <li key={r.key} data-common={r.row.id} className={open === r.row.id ? 'selected' : ''}>
              <span>
                #{r.row.id} {r.row.name}{' '}
                <span className="muted">({r.row.commands.length} commands)</span>
              </span>{' '}
              <button type="button" className="small" onClick={() => setOpen(r.row.id)}>
                Open
              </button>
            </li>
          ))}
          {rows.length === 0 && <li className="muted">No common events yet.</li>}
        </ul>
      )}
      {shown && (
        <CommonEditor
          key={shown.row.id}
          common={shown}
          ctx={ctx}
          onSaved={() => {
            void load();
            onChanged();
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

/**
 * The Events tab (B6.9b): common events, switches and variables as lists with names and where
 * each is used. Events on maps are edited from the map editor's canvas.
 */
export function EventsTab() {
  const [section, setSection] = useState<Section>('common');
  const { registry, error } = useRegistry();
  const lookups = useLookups();
  const ctx = useMemo<FormContext | null>(
    () => (registry ? { lookups, registry, prefix: 'events.text', speaker: '' } : null),
    [registry, lookups],
  );
  return (
    <StringsProvider>
      <div className="events-tab">
        <nav aria-label="Event lists" className="subnav">
          {(
            [
              ['common', 'Common events'],
              ['switch', 'Switches'],
              ['variable', 'Variables'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-current={section === id}
              onClick={() => setSection(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        {error && (
          <p className="error" role="alert">
            The command list is not available: {error}
          </p>
        )}
        {section === 'common' && ctx && <Commons ctx={ctx} onChanged={lookups.reload} />}
        {section === 'switch' && (
          <Defs<SwitchRow>
            type="events.switch"
            noun="Switch"
            blank={(id) => ({ id, name: `Switch ${id}`, scope: 'player' })}
            onChanged={lookups.reload}
          />
        )}
        {section === 'variable' && (
          <Defs<VariableRow>
            type="events.variable"
            noun="Variable"
            blank={(id) => ({ id, name: `Variable ${id}`, scope: 'player', initial: 0 })}
            extra={{ field: 'initial', label: 'Starts at' }}
            onChanged={lookups.reload}
          />
        )}
      </div>
    </StringsProvider>
  );
}

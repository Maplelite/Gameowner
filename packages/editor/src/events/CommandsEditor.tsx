import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { initialValue } from '../SchemaForm.js';
import { CommandForm, type FormContext } from './CommandForm.js';
import {
  addElse,
  copyOf,
  describeLine,
  hasElse,
  History,
  indentOf,
  insertCommand,
  move,
  paste,
  remove,
  setParams,
  type Cmd,
} from './commandList.js';
import type { RegistryEntry } from './data.js';
import { KEY, useStrings } from './DialogText.js';

/** What a new command starts with where its schema's defaults are not enough. */
const SEEDS: Record<string, Record<string, unknown>> = {
  'events.show-text': { pages: [''] },
  'events.choices': { choices: ['', ''] },
};

/** Copies and cuts, shared by every list in the editor, so a page can be pasted into another. */
let clipboard: Cmd[] | null = null;

const CATEGORY_ORDER = ['Message', 'Flow', 'State', 'Items', 'Movement', 'Script'];

const byCategory = (a: string, b: string) => {
  const ia = CATEGORY_ORDER.indexOf(a);
  const ib = CATEGORY_ORDER.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
};

/** The picker's name for a command: "events.show-text" reads "Show Text". */
export const commandLabel = (name: string) =>
  name
    .replace(/^[a-z]+\./, '')
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** The groups of the command picker, from the registry (a module's commands come with it). */
function Picker({
  commands,
  onPick,
  onClose,
}: {
  commands: RegistryEntry[];
  onPick(entry: RegistryEntry): void;
  onClose(): void;
}) {
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const map = new Map<string, RegistryEntry[]>();
    for (const c of commands) {
      if (c.closer) continue;
      if (f && !`${c.name} ${commandLabel(c.name)} ${c.description}`.toLowerCase().includes(f))
        continue;
      map.set(c.category, [...(map.get(c.category) ?? []), c]);
    }
    return [...map.entries()].sort(([a], [b]) => byCategory(a, b));
  }, [commands, filter]);
  return (
    <div className="modal" role="dialog" aria-label="Insert command">
      <div className="modal-card picker">
        <header>
          <h3>Insert command</h3>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </header>
        <input
          aria-label="Find a command"
          placeholder="Find a command"
          autoFocus
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className="picker-groups">
          {groups.map(([category, list]) => (
            <section key={category} aria-label={category}>
              <h4>{category}</h4>
              <ul>
                {list.map((c) => (
                  <li key={c.name}>
                    <button
                      type="button"
                      className="pick"
                      data-command={c.name}
                      title={c.description}
                      onClick={() => onPick(c)}
                    >
                      {commandLabel(c.name)}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {groups.length === 0 && <p className="muted">No command matches.</p>}
        </div>
      </div>
    </div>
  );
}

/**
 * The command list editor, RPG Maker style (B6.9b): an indented list with insert, edit, copy,
 * cut, paste, delete, move up and down and undo. A command's form is built from its
 * parameter schema (the dialogue commands add a preview of the dialogue box). Publish
 * problems show on the line they concern. It owns the undo stack of the list it is given;
 * mount it again (a key) for another list.
 */
export function CommandsEditor({
  value,
  onChange,
  ctx,
  issues,
  readOnly = false,
}: {
  value: Cmd[];
  onChange(list: Cmd[]): void;
  ctx: FormContext;
  /** Problems by line (0-based), from the publish check. */
  issues?: Map<number, string[]>;
  readOnly?: boolean;
}) {
  const history = useRef(new History<Cmd[]>(value));
  const strings = useStrings();
  // A string key reads as its text in the list.
  const read = (t: string) => (KEY.test(t) ? (strings.textOf(t) ?? t) : t);
  const [, setTick] = useState(0);
  const list = history.current.value;
  const [selected, setSelected] = useState(0);
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<{ index: number; params: Record<string, unknown> } | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const entries = useMemo(
    () => new Map(ctx.registry.commands.map((c) => [c.name, c])),
    [ctx.registry],
  );

  const apply = (next: Cmd[]) => {
    history.current.set(next);
    setTick((t) => t + 1);
    onChange(next);
  };
  const jump = (next: Cmd[]) => {
    setTick((t) => t + 1);
    onChange(next);
  };
  const at = Math.min(selected, list.length);
  const current = at < list.length ? list[at] : undefined;
  const editable = (c: Cmd | undefined) =>
    c !== undefined && entries.has(c.command) && !entries.get(c.command)!.closer;

  const edit = (index: number) => {
    const c = list[index];
    if (readOnly || !c || !editable(c)) return;
    setEditing({ index, params: structuredClone(c.params) });
  };

  const insertPicked = (entry: RegistryEntry) => {
    const params = {
      ...(initialValue(entry.params) as Record<string, unknown>),
      ...SEEDS[entry.name],
    };
    const next = insertCommand(list, at, entry.name, params);
    apply(next);
    setPicking(false);
    setNotice(null);
    // The first line of what was inserted: open its form to fill in.
    if (Object.keys(entry.params.fields).length > 0) {
      setSelected(at);
      setEditing({ index: at, params: structuredClone(params) });
    }
  };

  const del = () => {
    if (!current) return;
    const res = remove(list, at);
    if (res.refused) return setNotice(res.refused);
    setNotice(null);
    apply(res.list);
    setSelected(Math.min(at, res.list.length));
  };
  const copy = (cut: boolean) => {
    if (!current) return;
    const clip = copyOf(list, at);
    if (!clip) return setNotice('Pick the command that opens this branch to copy it.');
    clipboard = clip;
    setNotice(null);
    if (cut) del();
    else setTick((t) => t + 1);
  };
  const pasteHere = () => {
    if (!clipboard) return;
    apply(paste(list, at, clipboard));
  };
  const step = (dir: -1 | 1) => {
    if (!current) return;
    const next = move(list, at, dir);
    if (next.every((c, i) => c === list[i])) return;
    apply(next);
    // Blocks move whole, so the line is looked for where it landed.
    setSelected(Math.max(0, next.indexOf(current)));
  };
  const undo = () => {
    jump(history.current.undo());
    setSelected((s) => Math.min(s, history.current.value.length));
  };
  const redo = () => jump(history.current.redo());

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected(Math.min(list.length, at + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected(Math.max(0, at - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (current) edit(at);
      else if (!readOnly) setPicking(true);
    } else if (readOnly) {
      return;
    } else if (e.key === 'Delete') {
      e.preventDefault();
      del();
    } else if (e.key === 'Insert') {
      e.preventDefault();
      setPicking(true);
    } else if (mod && key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
      e.preventDefault();
      redo();
    } else if (mod && key === 'c') {
      e.preventDefault();
      copy(false);
    } else if (mod && key === 'x') {
      e.preventDefault();
      copy(true);
    } else if (mod && key === 'v') {
      e.preventDefault();
      pasteHere();
    }
  };

  const editEntry = editing ? entries.get(list[editing.index]?.command ?? '') : undefined;
  const h = history.current;
  return (
    <div className="commands-editor">
      <div className="command-bar" role="toolbar" aria-label="Command list">
        <button type="button" disabled={readOnly} onClick={() => setPicking(true)} title="Insert">
          Insert
        </button>
        <button
          type="button"
          disabled={readOnly || !editable(current)}
          onClick={() => edit(at)}
          title="Enter"
        >
          Edit
        </button>
        <button type="button" disabled={!current} onClick={() => copy(false)} title="Ctrl+C">
          Copy
        </button>
        <button
          type="button"
          disabled={readOnly || !current}
          onClick={() => copy(true)}
          title="Ctrl+X"
        >
          Cut
        </button>
        <button
          type="button"
          disabled={readOnly || clipboard === null}
          onClick={pasteHere}
          title="Ctrl+V"
        >
          Paste
        </button>
        <button type="button" disabled={readOnly || !current} onClick={del} title="Delete">
          Delete
        </button>
        <button type="button" disabled={readOnly || !current} onClick={() => step(-1)}>
          Move up
        </button>
        <button type="button" disabled={readOnly || !current} onClick={() => step(1)}>
          Move down
        </button>
        <button type="button" disabled={readOnly || !h.canUndo} onClick={undo} title="Ctrl+Z">
          Undo
        </button>
        <button type="button" disabled={readOnly || !h.canRedo} onClick={redo} title="Ctrl+Y">
          Redo
        </button>
      </div>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <div
        className="command-list"
        role="listbox"
        aria-label="Commands"
        tabIndex={0}
        onKeyDown={onKey}
      >
        {list.map((c, i) => {
          const problems = issues?.get(i);
          const entry = entries.get(c.command);
          return (
            <div
              key={i}
              role="option"
              aria-selected={i === at}
              data-line={i}
              data-command={c.command}
              className={`cmd-line${i === at ? ' selected' : ''}${problems ? ' has-issue' : ''}${entry?.closer ? ' closer' : ''}${entry ? '' : ' unknown'}`}
              style={{ paddingLeft: 8 + indentOf(c) * 20 }}
              onClick={() => setSelected(i)}
              onDoubleClick={() => edit(i)}
            >
              <span className="cmd-text">
                {entry ? describeLine(c, commandLabel, read) : `${c.command} (no module offers it)`}
              </span>
              {c.command === 'events.if' && !hasElse(list, i) && !readOnly && (
                <button
                  type="button"
                  className="small"
                  onClick={(e) => {
                    e.stopPropagation();
                    apply(addElse(list, i));
                  }}
                >
                  Add else
                </button>
              )}
              {problems?.map((m, k) => (
                <span key={k} className="cmd-issue" role="alert">
                  {m}
                </span>
              ))}
            </div>
          );
        })}
        <div
          role="option"
          aria-selected={at === list.length}
          data-line={list.length}
          className={`cmd-line end-line${at === list.length ? ' selected' : ''}`}
          onClick={() => setSelected(list.length)}
          onDoubleClick={() => !readOnly && setPicking(true)}
        >
          <span className="muted">@&gt; (double click to insert at the end)</span>
        </div>
      </div>

      {picking && (
        <Picker
          commands={ctx.registry.commands}
          onPick={insertPicked}
          onClose={() => setPicking(false)}
        />
      )}

      {editing && editEntry && (
        <div className="modal" role="dialog" aria-label={`Edit ${commandLabel(editEntry.name)}`}>
          <div className="modal-card">
            <header>
              <h3>{commandLabel(editEntry.name)}</h3>
            </header>
            <CommandForm
              entry={editEntry}
              params={editing.params}
              ctx={ctx}
              onChange={(params) => setEditing({ ...editing, params })}
            />
            <div className="actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  apply(setParams(list, editing.index, editing.params));
                  setEditing(null);
                }}
              >
                OK
              </button>
              <button type="button" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

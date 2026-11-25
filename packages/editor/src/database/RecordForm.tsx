import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, editorApi, errorText } from '../api.js';
import { useStrings } from '../events/DialogText.js';
import type { TypeSchema } from '../RowEditor.js';
import { Field } from '../SchemaForm.js';
import { usageOf, type Use } from '../UsedBy.js';
import { useUnsaved } from '../ui/unsaved.js';
import {
  closedText,
  conflictText,
  deletedText,
  discardText,
  holdLeaving,
  sameRecord,
  savedText,
  usesText,
  whenLeaving,
} from './record.js';

type Rec = Record<string, unknown>;
interface Stored<T> {
  row: T;
  revision: number;
}
interface Conflict<T> {
  theirs: Stored<T> | null;
}
type Message = { kind: 'ok' | 'error'; text: string; issues?: { path: string; message: string }[] };

/**
 * One form for every kind of row (P5, block p5a): the kind's own fields (`children`), its
 * name in the Text table, "Every field", and OK, Cancel and Apply, with Delete for a saved
 * row. It knows when it has changes not applied: Apply is greyed without them, leaving asks
 * first (Apply changes, Discard changes or Keep editing), and so does closing the page. A
 * delete asks first and says which rows still name it; a conflict offers theirs or mine.
 */
export function RecordForm<T extends object>(props: {
  type: string;
  noun: string;
  start: Stored<T>;
  schema: TypeSchema;
  keyOf(row: T): string;
  heading(row: T, name: string): string;
  picture?: ReactNode;
  nameKey?: string;
  newKey?: boolean;
  canEdit: boolean;
  canDelete?: boolean;
  check?(row: T): string | undefined;
  onApplied(saved: Stored<T>): void;
  onClose(note?: string): void;
  children(row: T, set: (patch: Partial<T>) => void): ReactNode;
}) {
  const { type, noun, schema, keyOf, canEdit } = props;
  const canDelete = props.canDelete ?? true;
  const strings = useStrings();
  const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);
  const hasName = props.nameKey !== undefined && 'name' in schema.schema.fields;
  const textName = (r: T) => {
    const n = (r as Rec).name;
    return hasName && n ? (strings.textOf(String(n)) ?? '') : '';
  };

  const [row, setRow] = useState<T>(props.start.row);
  const [revision, setRevision] = useState(props.start.revision);
  const [typedName, setTypedName] = useState<string | null>(null);
  /** The row and name as they were when the form opened or was last applied. */
  const [base, setBase] = useState<{ row: T; name: string | null }>({
    row: props.start.row,
    name: null,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [conflict, setConflict] = useState<Conflict<T> | null>(null);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const [deleting, setDeleting] = useState<{ uses: Use[] | null } | null>(null);

  const isNew = revision === 0;
  const name = typedName ?? textName(row);
  const baseName = base.name ?? textName(base.row);
  const changed = !sameRecord(row, base.row) || name !== baseName;
  const key = keyOf(row);
  const called = name || key;
  const set = (patch: Partial<T>) => setRow((r) => ({ ...r, ...patch }));

  // While there are changes not applied, leaving asks first: another row, New, Cancel, the page.
  const dirty = canEdit && changed;
  useUnsaved(dirty);
  useEffect(() => {
    if (!dirty) return;
    holdLeaving((then) => setLeaving(() => then));
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      holdLeaving(null);
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty]);

  /** Applies the form; true when it worked (the form stays open on the saved row). */
  const apply = async (at = revision): Promise<boolean> => {
    const problem = props.check?.(row);
    if (problem) {
      setMessage({ kind: 'error', text: problem });
      return false;
    }
    setBusy(true);
    setMessage(null);
    setConflict(null);
    try {
      const next = { ...row } as Rec;
      // The name lives in the Text table (translated there): its key is made the first time.
      if (hasName && name.trim()) {
        const textKey = String(next.name || props.nameKey);
        next.name = textKey;
        if (strings.textOf(textKey) !== name) await strings.put(textKey, name);
      }
      const saved = await editorApi.put<Stored<T>>(
        `/content/${type}/${encodeURIComponent(keyOf(next as unknown as T))}`,
        { row: next, revision: at },
      );
      setRow(saved.row);
      setRevision(saved.revision);
      setBase({ row: saved.row, name: hasName ? name : null });
      setMessage({ kind: 'ok', text: savedText() });
      props.onApplied(saved);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'conflict') {
        setConflict({ theirs: (err.body.theirs as Stored<T> | null | undefined) ?? null });
      } else {
        setMessage({
          kind: 'error',
          text: errorText(err),
          issues:
            err instanceof ApiError && err.code === 'invalid'
              ? ((err.body.issues as { path: string; message: string }[]) ?? [])
              : undefined,
        });
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const ok = async () => {
    if (!changed && !isNew) {
      props.onClose();
      return;
    }
    if (await apply()) props.onClose(closedText(called));
  };

  const remove = async () => {
    setBusy(true);
    try {
      await editorApi.del(`/content/${type}/${encodeURIComponent(key)}?revision=${revision}`);
      holdLeaving(null);
      setDeleting(null);
      props.onClose(deletedText(called));
    } catch (err) {
      setDeleting(null);
      if (err instanceof ApiError && err.code === 'conflict') {
        setConflict({ theirs: (err.body.theirs as Stored<T> | null | undefined) ?? null });
      } else {
        setMessage({ kind: 'error', text: errorText(err) });
      }
    } finally {
      setBusy(false);
    }
  };

  const loadTheirs = () => {
    const theirs = conflict?.theirs;
    setConflict(null);
    if (!theirs) {
      holdLeaving(null);
      props.onClose();
      return;
    }
    setRow(theirs.row);
    setRevision(theirs.revision);
    setTypedName(null);
    setBase({ row: theirs.row, name: null });
    setMessage(null);
  };

  return (
    <section className="item-editor" aria-label={isNew ? `New ${noun}` : `${Noun} ${key}`}>
      <header className="item-head">
        {props.picture}
        <div>
          <h2>{isNew ? `New ${noun}` : props.heading(row, name)}</h2>
          <span className="muted">#{key}</span>
        </div>
      </header>
      {isNew && props.newKey && (
        <label>
          Key
          <input
            aria-label="Row key"
            value={String((row as Rec)[schema.key] ?? '')}
            disabled={!canEdit}
            placeholder="lowercase letters, digits and _"
            onChange={(e) => set({ [schema.key]: e.target.value } as Partial<T>)}
          />
        </label>
      )}
      {hasName && (
        <fieldset className="item-section">
          <legend>Name</legend>
          <label>
            {`${Noun} name`}
            <input
              aria-label={`${Noun} name`}
              value={name}
              disabled={!canEdit}
              placeholder={type === 'crafting.recipe' ? 'Empty: the product’s name' : ''}
              onChange={(e) => setTypedName(e.target.value)}
            />
          </label>
        </fieldset>
      )}
      {props.children(row, set)}
      <details className="item-section">
        <summary>Every field</summary>
        <p className="hint">All of it, as the game stores it.</p>
        {Object.entries(schema.schema.fields)
          .filter(([k]) => k !== schema.key)
          .map(([k, spec]) => (
            <Field
              key={k}
              name={k}
              path={`${type}-${k}`}
              spec={spec}
              value={(row as Rec)[k]}
              readOnly={!canEdit}
              onChange={(v) => set({ [k]: v } as Partial<T>)}
            />
          ))}
      </details>
      {conflict && (
        <div className="notice record-conflict" role="alert">
          <p>{conflictText(noun, conflict.theirs)}</p>
          <div className="record-actions">
            <button type="button" disabled={busy} onClick={loadTheirs}>
              {conflict.theirs ? 'Load theirs' : 'Close'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void apply(conflict.theirs?.revision ?? 0)}
            >
              Keep mine
            </button>
          </div>
        </div>
      )}
      <div className="record-actions sticky">
        {canEdit ? (
          <>
            <button type="button" className="primary" disabled={busy} onClick={() => void ok()}>
              OK
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => whenLeaving(() => props.onClose())}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || (!changed && !isNew)}
              onClick={() => void apply()}
            >
              Apply
            </button>
            {!isNew && canDelete && (
              <button
                type="button"
                className="danger record-delete"
                disabled={busy}
                onClick={() => {
                  setDeleting({ uses: null });
                  usageOf(type, key)
                    .then((u) => setDeleting((d) => d && { uses: u.uses }))
                    .catch(() => undefined);
                }}
              >
                {`Delete ${noun}`}
              </button>
            )}
          </>
        ) : (
          <button type="button" onClick={() => props.onClose()}>
            Close
          </button>
        )}
        {message && (
          <p
            className={`record-status ${message.kind}`}
            role={message.kind === 'error' ? 'alert' : 'status'}
          >
            {message.text}
          </p>
        )}
      </div>
      {message?.issues && message.issues.length > 0 && (
        <ul className="issues">
          {message.issues.map((i, n) => (
            <li key={n}>
              <b>{i.path || 'row'}</b>: {i.message}
            </li>
          ))}
        </ul>
      )}
      {leaving && (
        <LeaveDialog
          text={discardText(baseName || keyOf(base.row), isNew, noun)}
          busy={busy}
          onApply={async () => {
            const then = leaving;
            setLeaving(null);
            if (await apply()) then();
          }}
          onDiscard={() => {
            const then = leaving;
            setLeaving(null);
            holdLeaving(null);
            then();
          }}
          onKeep={() => setLeaving(null)}
        />
      )}
      {deleting && (
        <DeleteDialog
          title={`Delete ${noun} ${called}?`}
          uses={deleting.uses}
          busy={busy}
          onDelete={() => void remove()}
          onKeep={() => setDeleting(null)}
        />
      )}
    </section>
  );
}

/** Escape does what `onEscape` says while the dialog is up. */
function useEscape(onEscape: () => void): void {
  const run = useRef(onEscape);
  run.current = onEscape;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        run.current();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
}

/** The leave question: Apply changes, Discard changes, or Keep editing (first, and Escape). */
function LeaveDialog(props: {
  text: string;
  busy: boolean;
  onApply(): void;
  onDiscard(): void;
  onKeep(): void;
}) {
  useEscape(props.onKeep);
  return (
    <div className="dialog-backdrop" onClick={props.onKeep}>
      <div
        className="dialog record-dialog"
        role="alertdialog"
        aria-label="Discard changes?"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>Discard changes?</h2>
        <p>{props.text}</p>
        <div className="actions">
          <button type="button" className="primary" disabled={props.busy} onClick={props.onApply}>
            Apply changes
          </button>
          <button type="button" disabled={props.busy} onClick={props.onDiscard}>
            Discard changes
          </button>
          <button type="button" autoFocus onClick={props.onKeep}>
            Keep editing
          </button>
        </div>
      </div>
    </div>
  );
}

/** Delete asks first, with the rows that still name this one. */
function DeleteDialog(props: {
  title: string;
  uses: Use[] | null;
  busy: boolean;
  onDelete(): void;
  onKeep(): void;
}) {
  useEscape(props.onKeep);
  const uses = props.uses;
  return (
    <div className="dialog-backdrop" onClick={props.onKeep}>
      <div
        className="dialog record-dialog"
        role="alertdialog"
        aria-label={props.title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{props.title}</h2>
        {uses && <p>{usesText(uses.length)}</p>}
        {uses && uses.length > 0 && (
          <ul className="record-uses">
            {uses.slice(0, 5).map((u) => (
              <li key={`${u.type}|${u.key}|${u.path}`}>{`${u.type} ${u.key}`}</li>
            ))}
            {uses.length > 5 && <li>{`and ${uses.length - 5} more`}</li>}
          </ul>
        )}
        <p className="hint">Drafts only: players keep the published game until you publish.</p>
        <div className="actions">
          <button type="button" className="danger" disabled={props.busy} onClick={props.onDelete}>
            Delete
          </button>
          <button type="button" autoFocus onClick={props.onKeep}>
            Keep it
          </button>
        </div>
      </div>
    </div>
  );
}

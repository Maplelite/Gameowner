import { useEffect, useMemo, useState } from 'react';
import { Split } from '../ui/Split.js';
import { useDraftUnsaved } from '../ui/unsaved.js';
import { EDITOR_SIZE } from '../ui/sizes.js';
import { ApiError, editorApi, errorText } from '../api.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { defaultsOf, IconPicker, ItemIcon } from '../items/ItemsTab.js';
import type { TypeSchema } from '../RowEditor.js';
import { Field } from '../SchemaForm.js';

/**
 * The Tokens tab (owner, 7 November, B6.3b): the game's currencies other than gold (honor,
 * guild points, event coins), each with its icon, its cap and where it comes from. The list
 * shows every token; picking one opens it to edit, New token opens the creator. The name,
 * the description and "where it comes from" are kept in the Text table. The items that give
 * the token (a use with the "give tokens" effect) are listed beside it, so the designer sees
 * where it comes from without hunting. Everything else of a token is under "Every field".
 */

const TYPE = 'items.token';

type Token = Record<string, unknown> & {
  key: string;
  name: string;
  description: string;
  icon: string;
  cap: number;
  source: string;
  sort_order: number;
};
interface Stored<R> {
  key: string;
  row: R;
  revision: number;
}
interface UseRow {
  key: string;
  effects: { type: string; params: { token?: string; amount?: number } }[];
}
interface ItemRow {
  id: number;
  name: string;
  use: string;
}

export function TokensTab({ canEdit }: { canEdit: boolean }) {
  return (
    <StringsProvider>
      <Tokens canEdit={canEdit} />
    </StringsProvider>
  );
}

/** A key for a token named in words: lowercase letters, digits and _. */
export const keyOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[0-9]+/, '');

function Tokens({ canEdit }: { canEdit: boolean }) {
  const strings = useStrings();
  const [rows, setRows] = useState<Stored<Token>[] | null>(null);
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [givers, setGivers] = useState<Map<string, ItemRow[]>>(new Map());
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<{ row: Token; revision: number } | null>(null);
  // A new editor for each token opened; saving keeps the editor (and its message).
  const [session, setSession] = useState(0);
  const openToken = (row: Token, revision: number) => {
    setSession((n) => n + 1);
    setOpen({ row, revision });
  };
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    editorApi
      .get<{ rows: Stored<Token>[] }>(`/content/${TYPE}`)
      .then((r) => setRows(r.rows))
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
    editorApi
      .get<TypeSchema>(`/types/${TYPE}/schema`)
      .then(setSchema)
      .catch((err: unknown) => setError(errorText(err)));
    // The items whose use gives a token: where a token comes from, found in the game's data.
    void Promise.all([
      editorApi.get<{ rows: Stored<UseRow>[] }>('/content/items.use'),
      editorApi.get<{ rows: Stored<ItemRow>[] }>('/content/items.item'),
    ])
      .then(([uses, items]) => {
        const byUse = new Map<string, string[]>();
        for (const u of uses.rows) {
          for (const e of u.row.effects) {
            if (e.type !== 'inventory.token' || !e.params.token) continue;
            byUse.set(u.row.key, [...(byUse.get(u.row.key) ?? []), e.params.token]);
          }
        }
        const out = new Map<string, ItemRow[]>();
        for (const i of items.rows) {
          for (const token of byUse.get(i.row.use) ?? []) {
            out.set(token, [...(out.get(token) ?? []), i.row]);
          }
        }
        setGivers(out);
      })
      .catch(() => {});
  }, []);

  const nameOf = (r: Token) => (r.name ? (strings.textOf(r.name) ?? r.name) : r.key);
  const itemName = (i: ItemRow) => (i.name ? (strings.textOf(i.name) ?? i.name) : `Item ${i.id}`);
  const comesFrom = (r: Token) =>
    [
      r.source ? (strings.textOf(r.source) ?? r.source) : '',
      ...(givers.get(r.key) ?? []).map((i) => `${itemName(i)} (item)`),
    ]
      .filter(Boolean)
      .join(' · ');
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (rows ?? [])
      .filter((s) => !q || s.row.key.includes(q) || nameOf(s.row).toLowerCase().includes(q))
      .sort((a, b) => a.row.sort_order - b.row.sort_order || a.row.key.localeCompare(b.row.key));
  }, [rows, filter, strings]);

  const create = () => {
    if (!schema) return;
    openToken({ ...defaultsOf(schema.schema), key: '' } as Token, 0);
  };

  return (
    <Split id="db.tokens" label="token editor" className="items-tab" side="end" size={EDITOR_SIZE}>
      <section className="items-list" aria-label="Tokens">
        <div className="items-tools">
          <input
            type="search"
            aria-label="Find a token"
            placeholder="Find by name or key"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {canEdit && (
            <button type="button" className="primary" disabled={!schema} onClick={create}>
              New token
            </button>
          )}
        </div>
        <p className="hint">
          Currencies other than gold: honor, guild points, event coins. Each has a cap a player
          cannot go over; what comes in past it is lost.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {rows === null ? (
          <p className="muted">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="muted">No tokens here yet. New token makes one.</p>
        ) : (
          <table className="items-table">
            <thead>
              <tr>
                <th aria-label="Icon" />
                <th>Name</th>
                <th>Cap</th>
                <th>Where it comes from</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr
                  key={s.key}
                  data-token={s.row.key}
                  className={open?.row.key === s.row.key ? 'selected' : ''}
                  onClick={() => openToken(structuredClone(s.row), s.revision)}
                >
                  <td>
                    <ItemIcon icon={s.row.icon} size={32} />
                  </td>
                  <td>
                    <b>{nameOf(s.row)}</b>
                    <span className="muted"> {s.row.key}</span>
                  </td>
                  <td data-cap={s.row.cap}>{s.row.cap > 0 ? s.row.cap : 'No cap'}</td>
                  <td className="muted">{comesFrom(s.row) || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {open && schema && (
        <TokenEditor
          key={session}
          start={open.row}
          revision={open.revision}
          schema={schema}
          rows={rows ?? []}
          givers={(givers.get(open.row.key) ?? []).map(itemName)}
          canEdit={canEdit}
          onSaved={(row, revision) => {
            setOpen({ row, revision });
            void load();
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </Split>
  );
}

function TokenEditor({
  start,
  revision,
  schema,
  rows,
  givers,
  canEdit,
  onSaved,
  onClose,
}: {
  start: Token;
  revision: number;
  schema: TypeSchema;
  rows: Stored<Token>[];
  givers: string[];
  canEdit: boolean;
  onSaved(row: Token, revision: number): void;
  onClose(): void;
}) {
  const strings = useStrings();
  const [row, setRow] = useState<Token>(start);
  const markSaved = useDraftUnsaved(row);
  // Typed text, or the Text table's (which may load after the editor opens).
  const [typed, setTyped] = useState<{ name?: string; description?: string; source?: string }>({});
  const text = (field: 'name' | 'description' | 'source') =>
    typed[field] ?? (row[field] ? (strings.textOf(row[field]) ?? '') : '');
  const name = text('name');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const isNew = revision === 0;
  const set = (patch: Partial<Token>) => setRow((r) => ({ ...r, ...patch }));
  const key = isNew ? row.key || keyOf(name) : row.key;
  const taken = isNew && rows.some((s) => s.row.key === key);

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (!/^[a-z][a-z0-9_]*$/.test(key)) {
        throw new Error('The key needs lowercase letters, digits and _, starting with a letter.');
      }
      if (taken) throw new Error(`A token with the key ${key} exists already.`);
      const next: Token = { ...row, key };
      // The words live in the Text table (translated there): keys are made.
      for (const field of ['name', 'description', 'source'] as const) {
        const value = text(field);
        if (!value.trim()) continue;
        const textKey = (next[field] as string) || `items.token.${key}.${field}`;
        next[field] = textKey;
        if (strings.textOf(textKey) !== value) await strings.put(textKey, value);
      }
      const saved = await editorApi.put<{ row: Token; revision: number }>(
        `/content/${TYPE}/${key}`,
        { row: next, revision },
      );
      setRow(saved.row);
      markSaved(saved.row);
      setMessage({ kind: 'ok', text: 'Saved. Publish to put it in the game.' });
      onSaved(saved.row, saved.revision);
    } catch (err) {
      const text =
        err instanceof ApiError && err.code === 'conflict'
          ? 'Someone else saved this token since you opened it. Open it again to see theirs.'
          : errorText(err);
      setMessage({ kind: 'error', text });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="item-editor" aria-label={isNew ? 'Token creator' : `Token ${row.key}`}>
      <header className="item-head">
        <ItemIcon icon={row.icon} size={64} />
        <div>
          <h2>{isNew ? 'New token' : name || row.key}</h2>
          <span className="muted">{key || 'no key yet'}</span>
        </div>
        <button type="button" className="small" onClick={onClose}>
          Close
        </button>
      </header>

      <fieldset className="item-section">
        <legend>Name and info</legend>
        <label>
          Name
          <input
            aria-label="Token name"
            value={name}
            disabled={!canEdit}
            placeholder="What players see, such as Honor"
            onChange={(e) => setTyped((t) => ({ ...t, name: e.target.value }))}
          />
        </label>
        {isNew && (
          <label>
            Key
            <input
              aria-label="Token key"
              value={key}
              disabled={!canEdit}
              placeholder="Made from the name: honor"
              onChange={(e) => set({ key: e.target.value })}
            />
          </label>
        )}
        {taken && (
          <p className="error" role="alert">
            A token with the key {key} exists already.
          </p>
        )}
        <label>
          Description
          <textarea
            aria-label="Token description"
            rows={2}
            value={text('description')}
            disabled={!canEdit}
            placeholder="What it is for"
            onChange={(e) => setTyped((t) => ({ ...t, description: e.target.value }))}
          />
        </label>
        <label>
          Where it comes from
          <textarea
            aria-label="Token source"
            rows={2}
            value={text('source')}
            disabled={!canEdit}
            placeholder="Shown to players: Won in battles, guild quests"
            onChange={(e) => setTyped((t) => ({ ...t, source: e.target.value }))}
          />
        </label>
        {givers.length > 0 && (
          <p className="hint" data-givers>
            Given by these items: {givers.join(', ')}.
          </p>
        )}
        <div className="item-row">
          <label>
            Cap
            <input
              aria-label="Token cap"
              type="number"
              min={0}
              value={row.cap}
              disabled={!canEdit}
              onChange={(e) => set({ cap: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
            />
          </label>
          <label>
            Order in the list
            <input
              aria-label="Token order"
              type="number"
              value={row.sort_order}
              disabled={!canEdit}
              onChange={(e) => set({ sort_order: Math.floor(Number(e.target.value) || 0) })}
            />
          </label>
        </div>
        <p className="hint">
          The most a player can hold; anything past it is lost and the player is told. 0 means no
          cap.
        </p>
      </fieldset>

      <fieldset className="item-section">
        <legend>Icon</legend>
        <IconPicker value={row.icon} disabled={!canEdit} onChange={(icon) => set({ icon })} />
      </fieldset>

      <details className="item-section">
        <summary>Every field</summary>
        <p className="hint">All of the token, as the game stores it.</p>
        {Object.entries(schema.schema.fields)
          .filter(([k]) => k !== 'key')
          .map(([k, spec]) => (
            <Field
              key={k}
              name={k}
              path={k}
              spec={spec}
              value={row[k]}
              readOnly={!canEdit}
              onChange={(v) => set({ [k]: v } as Partial<Token>)}
            />
          ))}
      </details>

      {canEdit && (
        <div className="actions sticky">
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            {isNew ? 'Create token' : 'Save token'}
          </button>
          {message && (
            <span className={message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>
              {message.text}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

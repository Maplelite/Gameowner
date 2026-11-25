import { useEffect, useMemo, useState } from 'react';
import type { BuilderLook, LpcLibrary } from '@mmorpg/render-core';
import { ApiError, editorApi, errorText } from '../api.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { bodyTypesOfIndex, creationBodyTypes, useLpcLibrary } from '../sprites/lpc-art.js';
import { Split } from '../ui/Split.js';
import { EDITOR_SIZE } from '../ui/sizes.js';
import { useDraftUnsaved } from '../ui/unsaved.js';
import { builderLookOf, rowOfLook } from './BuildLook.js';
import { fitForSave, loadedBareLook, LookBuilder, LookThumb } from './LookBuilder.js';
import { LOOK_TYPE, refreshSavedLooks, type SavedLook } from './saved-looks.js';

/**
 * The Looks tab (B4.6b): characters built in the look builder and kept by name. NPCs,
 * monsters, item art and costume previews pick a look from here (`look:<key>`), so one look
 * serves many. A list with pictures, a search, New look, and the builder as the form; the
 * typed code is in the builder.
 */

interface Stored {
  key: string;
  row: SavedLook;
  revision: number;
}

export function LooksTab({ canEdit }: { canEdit: boolean }) {
  return (
    <StringsProvider>
      <Looks canEdit={canEdit} />
    </StringsProvider>
  );
}

function Looks({ canEdit }: { canEdit: boolean }) {
  const strings = useStrings();
  const library = useLpcLibrary();
  const [rows, setRows] = useState<Stored[] | null>(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<{ row: SavedLook; revision: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    editorApi
      .get<{ rows: Stored[] }>(`/content/${LOOK_TYPE}`)
      .then((r) => setRows(r.rows))
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
  }, []);

  const nameOf = (r: SavedLook) => (r.name && strings.textOf(r.name)) || r.key;
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (rows ?? [])
      .filter(
        (s) =>
          !q ||
          s.key.includes(q) ||
          nameOf(s.row).toLowerCase().includes(q) ||
          s.row.body_type.includes(q),
      )
      .sort((a, b) => a.key.localeCompare(b.key));
  }, [rows, filter, strings]);

  const create = async () => {
    if (!library) return;
    const used = new Set((rows ?? []).map((s) => s.key));
    let n = 1;
    while (used.has(`look-${n}`)) n++;
    // The body and head are in the art's parts, which load first: a new look starts on them.
    const base = await loadedBareLook(library, 'male');
    setOpen({ row: rowOfLook(`look-${n}`, '', base) as SavedLook, revision: 0 });
  };

  return (
    <Split id="db.looks" label="look editor" className="items-tab" side="end" size={EDITOR_SIZE}>
      <section className="items-list" aria-label="Looks">
        <div className="items-tools">
          <input
            type="search"
            aria-label="Find a look"
            placeholder="Find by name, key or body"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {canEdit && (
            <button
              type="button"
              className="primary"
              disabled={!library}
              onClick={() => void create()}
            >
              New look
            </button>
          )}
        </div>
        <p className="hint">
          Characters built from the art, kept by name. An NPC, a monster, an item or a costume picks
          one by name, so one look can serve many.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {rows === null ? (
          <p className="muted">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="muted">No looks here yet. New look makes one.</p>
        ) : (
          <table className="items-table">
            <thead>
              <tr>
                <th aria-label="Picture" />
                <th>Name</th>
                <th>Body</th>
                <th>Parts</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr
                  key={s.key}
                  data-look={s.key}
                  className={open?.row.key === s.key ? 'selected' : ''}
                  onClick={() => setOpen({ row: structuredClone(s.row), revision: s.revision })}
                >
                  <td>{library && <LookThumb library={library} look={builderLookOf(s.row)} />}</td>
                  <td>
                    <b>{nameOf(s.row)}</b>
                    <span className="muted"> {s.key}</span>
                  </td>
                  <td>{s.row.body_type}</td>
                  <td>{s.row.layers.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {open && library && (
        <LookEditor
          key={open.row.key}
          library={library}
          start={open.row}
          revision={open.revision}
          canEdit={canEdit}
          onSaved={(row, revision) => {
            setOpen({ row, revision });
            void load();
            void refreshSavedLooks();
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </Split>
  );
}

function LookEditor({
  library,
  start,
  revision,
  canEdit,
  onSaved,
  onClose,
}: {
  library: LpcLibrary;
  start: SavedLook;
  revision: number;
  canEdit: boolean;
  onSaved(row: SavedLook, revision: number): void;
  onClose(): void;
}) {
  const strings = useStrings();
  const row = start;
  const [key, setKey] = useState(start.key);
  const [typedName, setName] = useState<string | null>(null);
  const name = typedName ?? (row.name ? (strings.textOf(row.name) ?? '') : '');
  const [built, setBuilt] = useState<BuilderLook>(() => builderLookOf(start));
  const markSaved = useDraftUnsaved(built, [key, typedName]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const isNew = revision === 0;

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const nameKey = name.trim() ? `paperdoll.look.${key}.name` : '';
      if (nameKey && strings.textOf(nameKey) !== name.trim())
        await strings.put(nameKey, name.trim());
      // What is saved leaves out a part that does not fit the body type.
      const next = {
        ...row,
        ...rowOfLook(key, nameKey, await fitForSave(library, built)),
      } as SavedLook;
      const saved = await editorApi.put<{ row: SavedLook; revision: number }>(
        `/content/${LOOK_TYPE}/${key}`,
        { row: next, revision },
      );
      markSaved(built);
      setMessage({ kind: 'ok', text: 'Saved. Publish to put it in the game.' });
      onSaved(saved.row, saved.revision);
    } catch (err) {
      setMessage({
        kind: 'error',
        text:
          err instanceof ApiError && err.code === 'conflict'
            ? isNew
              ? `There is already a look named ${key}; choose another key.`
              : 'Someone else saved this look since you opened it. Open it again to see theirs.'
            : errorText(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="item-editor" aria-label={isNew ? 'Look creator' : `Look ${start.key}`}>
      <header className="item-head">
        <LookThumb library={library} look={built} size={64} />
        <div>
          <h2>{isNew ? 'New look' : name || start.key}</h2>
          <span className="muted">
            {key} · {built.bodyType}
          </span>
        </div>
        <button type="button" className="small" onClick={onClose}>
          Close
        </button>
      </header>

      <fieldset className="item-section">
        <legend>Name</legend>
        <label>
          Key
          <input
            aria-label="Look key"
            value={key}
            disabled={!canEdit || !isNew}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        <p className="hint">
          NPCs and monsters name it as <code>look:{key || 'key'}</code>. Lowercase letters, digits,
          - and _.
        </p>
        <label>
          Name
          <input
            aria-label="Look name"
            value={name}
            disabled={!canEdit}
            placeholder="What the list shows"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      </fieldset>

      <LookBuilder
        library={library}
        start={built}
        onChange={setBuilt}
        canEdit={canEdit}
        bodyTypes={bodyTypesOfIndex(library.manifest)}
        playerBodyTypes={creationBodyTypes(library.manifest)}
      />

      {canEdit && (
        <div className="actions sticky">
          <button
            type="button"
            className="primary"
            disabled={busy || !/^[a-z0-9][a-z0-9_-]*$/.test(key)}
            onClick={() => void save()}
          >
            {isNew ? 'Create look' : 'Save look'}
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

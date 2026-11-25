import { useEffect, useState } from 'react';
import { editorApi, errorText } from '../api.js';
import { FormulaInput } from '../FormulaInput.js';
import type { SheetColumn, SheetView } from './grid.js';
import { reportOf } from './ImportPanel.js';
import { ReportView, type BulkReport } from './Report.js';

/** One field a template sets: a formula, or a pattern with formulas in braces. */
interface FieldLine {
  path: string;
  source: string;
}

interface PartDraft {
  type: string;
  baseKey: string;
  /** Fields of the base row, as JSON text. */
  base: string;
  fields: FieldLine[];
  texts: FieldLine[];
  existing: 'fields' | 'replace';
}

interface Definition {
  levels: { from: number; to: number; step: number };
  parts: {
    type: string;
    baseKey?: string;
    base: Record<string, unknown>;
    fields: Record<string, string>;
    texts: Record<string, string>;
    existing: 'fields' | 'replace';
  }[];
}

interface Stored {
  name: string;
  definition: Definition;
}

type Preview = BulkReport & {
  texts: { key: string; text: string; status: string }[];
  revisions?: Record<string, number>;
  /** The definition this preview was made from: Save runs exactly that. */
  previewed?: Definition;
};

const emptyPart = (type: string): PartDraft => ({
  type,
  baseKey: '',
  base: '{}',
  fields: [],
  texts: [],
  existing: 'fields',
});

function definitionOf(levels: Definition['levels'], parts: PartDraft[]): Definition {
  return {
    levels,
    parts: parts.map((p) => {
      let base: Record<string, unknown>;
      try {
        base = JSON.parse(p.base || '{}') as Record<string, unknown>;
      } catch {
        throw new Error(`${p.type}: the base fields are not valid JSON`);
      }
      return {
        type: p.type,
        ...(p.baseKey && { baseKey: p.baseKey }),
        base,
        fields: Object.fromEntries(p.fields.filter((f) => f.path).map((f) => [f.path, f.source])),
        texts: Object.fromEntries(p.texts.filter((f) => f.path).map((f) => [f.path, f.source])),
        existing: p.existing,
      };
    }),
  };
}

const draftsOf = (d: Definition): PartDraft[] =>
  d.parts.map((p) => ({
    type: p.type,
    baseKey: p.baseKey ?? '',
    base: JSON.stringify(p.base ?? {}, null, 1),
    fields: Object.entries(p.fields ?? {}).map(([path, source]) => ({ path, source })),
    texts: Object.entries(p.texts ?? {}).map(([path, source]) => ({ path, source })),
    existing: p.existing ?? 'fields',
  }));

const settable = (c: SheetColumn) =>
  !c.json && ['number', 'boolean', 'string', 'enum'].includes(c.spec.kind);

function FieldRow({
  part,
  n,
  line,
  columns,
  text,
  onChange,
  onRemove,
}: {
  part: number;
  /** Its place in the part's list, for an id while no field is chosen. */
  n: number;
  line: FieldLine;
  columns: SheetColumn[];
  text?: boolean;
  onChange(line: FieldLine): void;
  onRemove(): void;
}) {
  const column = columns.find((c) => c.path === line.path);
  const kind = column?.spec.kind;
  const id = `template-${part}-${text ? 'text' : 'field'}-${line.path || `new-${n}`}`;
  return (
    <div className="template-field">
      <select
        aria-label={text ? 'Text field' : 'Field'}
        value={line.path}
        onChange={(e) => onChange({ ...line, path: e.target.value })}
      >
        <option value="">Choose a field</option>
        {columns
          .filter((c) => (text ? c.spec.kind === 'string' && c.spec.text === true : settable(c)))
          .map((c) => (
            <option key={c.path} value={c.path}>
              {c.path}
            </option>
          ))}
      </select>
      {!text && (kind === 'number' || kind === 'boolean') ? (
        <FormulaInput
          id={id}
          context={kind === 'number' ? 'editor.template' : 'editor.template_flag'}
          value={line.source}
          onChange={(source) => onChange({ ...line, source })}
        />
      ) : (
        <input
          id={id}
          aria-label={`Pattern for ${line.path || 'the field'}`}
          placeholder={text ? 'Slime (level {level})' : 'slime_{level}'}
          value={line.source}
          onChange={(e) => onChange({ ...line, source: e.target.value })}
        />
      )}
      <button type="button" className="small" onClick={onRemove}>
        Remove
      </button>
    </div>
  );
}

/**
 * Templates (B4.2b): one pattern that makes a family of rows across levels, such as a monster
 * at levels 1 to 30 with its stats from formulas of the level. A preview shows every row it
 * makes with the same checks an import has; saving writes them all, or none. Templates can be
 * kept and run again when the formulas or the base row change.
 */
export function TemplatePanel({
  type,
  types,
  canEdit,
  onSaved,
}: {
  type: string;
  types: string[];
  canEdit: boolean;
  onSaved(report: BulkReport): void;
}) {
  const [levels, setLevels] = useState({ from: 1, to: 10, step: 1 });
  const [parts, setParts] = useState<PartDraft[]>([emptyPart(type)]);
  const [sheets, setSheets] = useState<Record<string, SheetView>>({});
  const [stored, setStored] = useState<Stored[]>([]);
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStored = () =>
    editorApi
      .get<{ templates: Stored[] }>('/templates')
      .then((r) => setStored(r.templates))
      .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  useEffect(() => void loadStored(), []);

  // Each part's columns and rows, for the field and base-row choices.
  useEffect(() => {
    for (const p of parts) {
      if (sheets[p.type]) continue;
      editorApi
        .get<SheetView>(`/sheets/${encodeURIComponent(p.type)}`)
        .then((v) => setSheets((s) => ({ ...s, [p.type]: v })))
        .catch((err: unknown) =>
          setMessage({ kind: 'error', text: `${p.type}: ${errorText(err)}` }),
        );
    }
  }, [parts.map((p) => p.type).join()]);

  const setPart = (i: number, change: Partial<PartDraft>) => {
    setParts((ps) => ps.map((p, n) => (n === i ? { ...p, ...change } : p)));
    setPreview(null);
  };

  const definition = (): Definition | null => {
    try {
      return definitionOf(levels, parts);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
      return null;
    }
  };

  const runPreview = async () => {
    const d = definition();
    if (!d) return;
    setBusy(true);
    setMessage(null);
    try {
      const answer = await editorApi.post<Preview>('/templates/preview', { definition: d });
      setPreview({ ...answer, previewed: d });
    } catch (err) {
      setPreview(null);
      setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    const d = preview?.previewed;
    if (!d) return;
    setBusy(true);
    setMessage(null);
    try {
      const saved = await editorApi.post<Preview>('/templates/run', {
        definition: d,
        expect: preview?.revisions ?? {},
      });
      setPreview(saved);
      onSaved(saved);
    } catch (err) {
      const refused = reportOf(err);
      if (refused) setPreview({ texts: [], ...refused });
      else setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const keep = async () => {
    const d = definition();
    if (!d || !name.trim()) return;
    try {
      await editorApi.put(`/templates/${encodeURIComponent(name.trim())}`, { definition: d });
      setMessage({ kind: 'ok', text: `Kept as ${name.trim()}.` });
      await loadStored();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const shownPaths = [...new Set(parts.flatMap((p) => p.fields.map((f) => f.path)))].filter(
    Boolean,
  );

  return (
    <section className="template-panel" aria-label="Template">
      <h3>Make rows from a template</h3>
      <p className="hint">
        One row per level. Number fields take a formula of <code>level</code>, <code>index</code> (0
        for the first level), <code>count</code>, <code>base(field)</code> (the base row&apos;s
        value) and <code>prev(field)</code> (the level before); text takes a pattern with formulas
        in braces, such as <code>slime_{'{level}'}</code>. The key field needs one.
      </p>
      <div className="template-stored">
        <label className="inline">
          Kept templates
          <select
            aria-label="Kept templates"
            value=""
            onChange={(e) => {
              const t = stored.find((s) => s.name === e.target.value);
              if (!t) return;
              setName(t.name);
              setLevels({ ...t.definition.levels, step: t.definition.levels.step || 1 });
              setParts(draftsOf(t.definition));
              setPreview(null);
            }}
          >
            <option value="">Load one…</option>
            {stored.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <input
          aria-label="Template name"
          placeholder="Name, to keep it"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="button" disabled={!canEdit || !name.trim()} onClick={() => void keep()}>
          Keep
        </button>
        {stored.some((s) => s.name === name.trim()) && (
          <button
            type="button"
            disabled={!canEdit}
            onClick={() =>
              void editorApi
                .del(`/templates/${encodeURIComponent(name.trim())}`)
                .then(loadStored)
                .then(() => setName(''))
            }
          >
            Forget
          </button>
        )}
      </div>
      <div className="template-levels">
        {(['from', 'to', 'step'] as const).map((k) => (
          <label key={k} className="inline">
            {k === 'from' ? 'Levels from' : k === 'to' ? 'to' : 'step'}
            <input
              type="number"
              aria-label={k === 'from' ? 'First level' : k === 'to' ? 'Last level' : 'Level step'}
              value={levels[k]}
              min={k === 'step' ? 1 : undefined}
              onChange={(e) => {
                setLevels({ ...levels, [k]: Number(e.target.value) });
                setPreview(null);
              }}
            />
          </label>
        ))}
      </div>
      {parts.map((p, i) => {
        const view = sheets[p.type];
        const columns = view?.columns ?? [];
        return (
          <fieldset key={i} className="object template-part">
            <legend>
              {i === 0 ? (
                p.type
              ) : (
                <select
                  aria-label="Part type"
                  value={p.type}
                  onChange={(e) => setPart(i, { type: e.target.value, fields: [], texts: [] })}
                >
                  {types.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              )}
            </legend>
            <label className="inline">
              Start from row
              <select
                aria-label="Base row"
                value={p.baseKey}
                onChange={(e) => setPart(i, { baseKey: e.target.value })}
              >
                <option value="">none (defaults)</option>
                {(view?.rows ?? []).map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.key}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Base fields (JSON, on top of that row)
              <textarea
                className="json"
                rows={2}
                aria-label="Base fields"
                value={p.base}
                onChange={(e) => setPart(i, { base: e.target.value })}
              />
            </label>
            {p.fields.map((f, n) => (
              <FieldRow
                key={`f${n}`}
                part={i}
                n={n}
                line={f}
                columns={columns}
                onChange={(line) =>
                  setPart(i, { fields: p.fields.map((x, m) => (m === n ? line : x)) })
                }
                onRemove={() => setPart(i, { fields: p.fields.filter((_, m) => m !== n) })}
              />
            ))}
            {p.texts.map((f, n) => (
              <FieldRow
                key={`t${n}`}
                part={i}
                n={n}
                line={f}
                columns={columns}
                text
                onChange={(line) =>
                  setPart(i, { texts: p.texts.map((x, m) => (m === n ? line : x)) })
                }
                onRemove={() => setPart(i, { texts: p.texts.filter((_, m) => m !== n) })}
              />
            ))}
            <div className="actions">
              <button
                type="button"
                className="small"
                onClick={() => setPart(i, { fields: [...p.fields, { path: '', source: '' }] })}
              >
                Add a field
              </button>
              <button
                type="button"
                className="small"
                onClick={() => setPart(i, { texts: [...p.texts, { path: '', source: '' }] })}
              >
                Add text
              </button>
              <label className="inline">
                Rows already there
                <select
                  aria-label="Rows already there"
                  value={p.existing}
                  onChange={(e) => setPart(i, { existing: e.target.value as 'fields' | 'replace' })}
                >
                  <option value="fields">set only these fields</option>
                  <option value="replace">make again from the base</option>
                </select>
              </label>
              {i > 0 && (
                <button
                  type="button"
                  className="small"
                  onClick={() => {
                    setParts(parts.filter((_, n) => n !== i));
                    setPreview(null);
                  }}
                >
                  Remove this part
                </button>
              )}
            </div>
          </fieldset>
        );
      })}
      <div className="actions">
        <button
          type="button"
          className="small"
          onClick={() => {
            setParts([...parts, emptyPart(types.find((t) => t !== type) ?? type)]);
            setPreview(null);
          }}
        >
          Add rows of another type
        </button>
        <button type="button" disabled={busy} onClick={() => void runPreview()}>
          Preview
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !canEdit || !preview?.ok || preview.saved}
          onClick={() => void run()}
        >
          Save {preview ? preview.summary.new + preview.summary.changed : ''} rows
        </button>
      </div>
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
          {message.text}
        </p>
      )}
      {preview && (
        <>
          <ReportView report={preview} label="Template report" />
          {preview.rows.length > 0 && (
            <div className="sheet-scroll">
              <table className="report-rows preview-rows" aria-label="Template rows">
                <thead>
                  <tr>
                    <th>Level</th>
                    <th>Type</th>
                    <th>Key</th>
                    <th>Status</th>
                    {shownPaths.map((path) => (
                      <th key={path}>{path}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 300).map((r, i) => (
                    <tr key={i} data-status={r.status}>
                      <td>{r.line}</td>
                      <td>{r.type}</td>
                      <td>{r.key}</td>
                      <td>
                        <span className={`status ${r.status}`}>{r.status.replace('_', ' ')}</span>
                      </td>
                      {shownPaths.map((path) => {
                        const v = path
                          .split('.')
                          .reduce<unknown>(
                            (at, k) =>
                              at && typeof at === 'object'
                                ? (at as Record<string, unknown>)[k]
                                : undefined,
                            r.row,
                          );
                        return <td key={path}>{v === undefined ? '' : JSON.stringify(v)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {preview.texts.length > 0 && (
            <p className="muted">
              Text in the default language:{' '}
              {preview.texts.filter((t) => t.status !== 'same').length} to write (
              {preview.texts
                .slice(0, 3)
                .map((t) => `${t.key} “${t.text}”`)
                .join(', ')}
              {preview.texts.length > 3 ? ', …' : ''}).
            </p>
          )}
        </>
      )}
    </section>
  );
}

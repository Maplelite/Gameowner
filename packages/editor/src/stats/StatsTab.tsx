import { useEffect, useState } from 'react';
import { Split } from '../ui/Split.js';
import { SIDE_SIZE } from '../ui/sizes.js';
import { call, editorApi, errorText } from '../api.js';
import { RowEditor, type TypeSchema } from '../RowEditor.js';

const TYPE = 'characters.stat-def';

interface StatDef {
  key: string;
  kind: 'base' | 'derived' | 'rating';
  default_value: number;
  min: number | null;
  max: number | null;
  formula: string;
  ap_cost: number;
}

interface Preview {
  problems: { key: string; message: string }[];
  stats: { key: string; kind: string; base: number; value: number }[];
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * The stat panel (design 5.2.2, 21): the stat definitions with their formulas, one opened in
 * the generated form, beside a test character whose level and base stats can be set and whose
 * values follow the drafts as they are saved.
 */
export function StatsTab() {
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [rows, setRows] = useState<{ key: string; row: StatDef; status: string }[]>([]);
  const [open, setOpen] = useState<string | null | undefined>(undefined);
  const [level, setLevel] = useState(1);
  const [base, setBase] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const loadRows = async () => {
    const r = await editorApi.get<{ rows: { key: string; row: StatDef; status: string }[] }>(
      `/content/${TYPE}`,
    );
    setRows(r.rows);
    setVersion((v) => v + 1);
  };

  useEffect(() => {
    Promise.all([editorApi.get<TypeSchema>(`/types/${TYPE}/schema`), loadRows()])
      .then(([s]) => setSchema(s))
      .catch((err: unknown) => setError(errorText(err)));
  }, []);

  // The preview follows the drafts, the level and the base values.
  useEffect(() => {
    if (!schema) return;
    const timer = setTimeout(() => {
      call<Preview>('POST', '/characters/stats/preview', { level, base })
        .then((p) => {
          setPreview(p);
          setError(null);
        })
        .catch((err: unknown) => setError(errorText(err)));
    }, 150);
    return () => clearTimeout(timer);
  }, [schema, level, base, version]);

  if (!schema) return <p className="muted center">{error ?? 'Loading…'}</p>;
  const baseStats = rows.filter((r) => r.row.kind !== 'derived');

  return (
    <Split id="db.stats" label="test character" side="end" size={SIDE_SIZE} className="stats-tab">
      <section className="stat-defs" aria-label="Stat definitions">
        <header className="rows-head">
          <h2>Stats</h2>
          <button type="button" className="primary" onClick={() => setOpen(null)}>
            New stat
          </button>
        </header>
        <table className="stat-table">
          <thead>
            <tr>
              <th>Key</th>
              <th>Kind</th>
              <th>Default</th>
              <th>Range</th>
              <th>Formula</th>
              <th>AP</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, row, status }) => (
              <tr key={key} data-stat={key} className={status !== 'same' ? 'changed' : undefined}>
                <td className="mono">{key}</td>
                <td>{row.kind}</td>
                <td>{row.kind === 'derived' ? '' : fmt(row.default_value)}</td>
                <td className="muted">
                  {row.min ?? '−∞'} … {row.max ?? '∞'}
                </td>
                <td className="mono formula-cell">{row.formula}</td>
                <td>{row.ap_cost || ''}</td>
                <td>
                  <button type="button" className="small" onClick={() => setOpen(key)}>
                    Edit {key}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {open !== undefined && (
          <RowEditor
            key={open ?? ''}
            type={schema}
            rowKey={open}
            onChanged={(key) => {
              void loadRows();
              setOpen(key ?? undefined);
            }}
          />
        )}
      </section>

      <section className="stat-preview" aria-label="Test character">
        <h2>Test character</h2>
        <p className="hint">Values from the drafts, before publishing.</p>
        <label className="inline">
          Level
          <input
            type="number"
            aria-label="Level"
            min={1}
            value={level}
            onChange={(e) => setLevel(Math.max(1, Math.round(Number(e.target.value) || 1)))}
          />
        </label>
        <div className="base-inputs">
          {baseStats.map(({ key, row }) => (
            <label key={key} className="inline">
              {key}
              <input
                type="number"
                aria-label={`Base ${key}`}
                value={base[key] ?? row.default_value}
                onChange={(e) => setBase({ ...base, [key]: Number(e.target.value) || 0 })}
              />
            </label>
          ))}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {preview && preview.problems.length > 0 && (
          <ul className="issues" aria-label="Stat problems">
            {preview.problems.map((p) => (
              <li key={`${p.key}:${p.message}`} className="error">
                {p.key}: {p.message}
              </li>
            ))}
          </ul>
        )}
        <table className="preview-table" aria-label="Preview">
          <tbody>
            {preview?.stats.map((s) => (
              <tr key={s.key} data-stat={s.key} data-value={s.value}>
                <td className="mono">{s.key}</td>
                <td className="muted">{s.kind}</td>
                <td className="value">{fmt(s.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </Split>
  );
}

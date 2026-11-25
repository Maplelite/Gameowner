import { useEffect, useMemo, useState } from 'react';
import { Split } from '../ui/Split.js';
import { NAV_SIZE } from '../ui/sizes.js';
import { editorApi, errorText } from '../api.js';

interface StringRow {
  key: string;
  usedBy: string[];
  fallback: string | null;
  text: string | null;
  missing: boolean;
}

interface StringsView {
  defaultLocale: string;
  locales: string[];
  locale: string;
  rows: StringRow[];
}

interface Missing {
  locale: string;
  keys: string[];
}

const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** One string's text in the locale, saved when the field is left or Enter is pressed. */
function TextField({
  row,
  locale,
  onSaved,
  onError,
}: {
  row: StringRow;
  locale: string;
  onSaved(): void;
  onError(text: string): void;
}) {
  const [value, setValue] = useState(row.text ?? '');
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(row.text ?? ''), [row.text]);
  const save = () => {
    if (value === (row.text ?? '') || saving) return;
    setSaving(true);
    editorApi
      .put(`/strings/${locale}/${encodeURIComponent(row.key)}`, { text: value })
      .then(onSaved)
      .catch((err: unknown) => onError(errorText(err)))
      .finally(() => setSaving(false));
  };
  return (
    <textarea
      aria-label={`Text of ${row.key}`}
      rows={1}
      value={value}
      placeholder={row.fallback ?? ''}
      disabled={saving}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          save();
        }
      }}
    />
  );
}

/**
 * The Text panel (design 2.26.6): every string the game shows, from modules and from
 * content text fields, translated per locale, with what is missing in each locale.
 */
export function TextTab() {
  const [view, setView] = useState<StringsView | null>(null);
  const [missing, setMissing] = useState<Missing[]>([]);
  const [locale, setLocale] = useState<string | null>(null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState('');
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = async (pick = locale) => {
    const q = pick ? `?locale=${encodeURIComponent(pick)}` : '';
    const [v, m] = await Promise.all([
      editorApi.get<StringsView>(`/strings${q}`),
      editorApi.get<{ locales: Missing[] }>('/strings/missing'),
    ]);
    setView(v);
    setLocale(v.locale);
    setMissing(m.locales);
  };

  useEffect(() => {
    load(null).catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, []);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (view?.rows ?? []).filter(
      (r) =>
        (!onlyMissing || r.missing) &&
        (!q ||
          r.key.toLowerCase().includes(q) ||
          (r.text ?? r.fallback ?? '').toLowerCase().includes(q)),
    );
  }, [view, onlyMissing, search]);

  if (!view) return <p className="muted center">{message?.text ?? 'Loading…'}</p>;
  const locales = view.locales.includes(view.locale)
    ? view.locales
    : [...view.locales, view.locale];

  return (
    <Split id="db.text" label="missing translations list" size={NAV_SIZE} className="text-tab">
      <section className="missing-summary" aria-label="Missing translations">
        <h2>Missing translations</h2>
        <ul>
          {missing.map((m) => (
            <li key={m.locale} data-locale={m.locale} data-missing={m.keys.length}>
              <details>
                <summary>
                  <b>{m.locale}</b>{' '}
                  {m.keys.length === 0
                    ? 'nothing missing'
                    : m.keys.length === 1
                      ? '1 missing'
                      : `${m.keys.length} missing`}
                </summary>
                {m.keys.length > 0 && (
                  <ul className="missing-keys">
                    {m.keys.map((k) => (
                      <li key={k} title={k}>
                        {k}
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            </li>
          ))}
        </ul>
      </section>

      <section className="strings" aria-label="Strings">
        <header className="rows-head">
          <label className="inline">
            Locale
            <select
              aria-label="Locale"
              value={view.locale}
              onChange={(e) => void load(e.target.value)}
            >
              {locales.map((l) => (
                <option key={l} value={l}>
                  {l}
                  {l === view.defaultLocale ? ' (default)' : ''}
                </option>
              ))}
            </select>
          </label>
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              if (!LOCALE.test(adding)) {
                setMessage({ kind: 'error', text: 'A locale looks like fr, pt-BR or zh-Hant.' });
                return;
              }
              setAdding('');
              setMessage(null);
              void load(adding);
            }}
          >
            <input
              aria-label="New locale"
              placeholder="Add a locale (fr)"
              value={adding}
              onChange={(e) => setAdding(e.target.value.trim())}
            />
            <button type="submit">Add</button>
          </form>
          <input
            type="search"
            aria-label="Search strings"
            placeholder="Search keys and text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <label className="inline">
            <input
              type="checkbox"
              checked={onlyMissing}
              onChange={(e) => setOnlyMissing(e.target.checked)}
            />
            Missing only
          </label>
        </header>
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
            {message.text}
          </p>
        )}
        <p className="hint">
          {view.locale === view.defaultLocale
            ? 'Default text. Content keys need text here, or players see the key.'
            : `Text in ${view.locale}. Empty falls back to ${view.defaultLocale}, shown faded.`}
        </p>
        <table className="strings-table">
          <thead>
            <tr>
              <th>Key</th>
              <th>Used by</th>
              <th>{view.locale === view.defaultLocale ? 'Registered default' : 'Fallback'}</th>
              <th>Text</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} data-key={r.key} className={r.missing ? 'missing' : undefined}>
                <td className="mono">{r.key}</td>
                <td className="muted">{r.usedBy.join(', ')}</td>
                <td className="muted">{r.fallback ?? '—'}</td>
                <td>
                  <TextField
                    row={r}
                    locale={view.locale}
                    onSaved={() => {
                      setMessage({ kind: 'ok', text: `Saved ${r.key} (${view.locale}).` });
                      void load(view.locale);
                    }}
                    onError={(text) => setMessage({ kind: 'error', text })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="muted">No strings match.</p>}
      </section>
    </Split>
  );
}

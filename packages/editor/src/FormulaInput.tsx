import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormulaReport } from '@mmorpg/module-editor';
import { editorApi, errorText } from './api.js';

interface ContextInfo {
  name: string;
  returns: 'number' | 'boolean';
  variables: Record<string, 'number' | 'boolean'>;
  functions: {
    name: string;
    params: ('number' | 'boolean' | 'key')[];
    variadic: boolean;
    returns: 'number' | 'boolean';
    scope: 'context' | 'global';
  }[];
  keys: Record<string, string[]>;
}

interface Suggestion {
  /** Replaces the partial word before the caret. */
  insert: string;
  label: string;
  detail: string;
}

const contexts = new Map<string, Promise<ContextInfo>>();

/** A context's names, fetched once per page. */
function loadContext(name: string): Promise<ContextInfo> {
  let p = contexts.get(name);
  if (!p) {
    p = editorApi.get<ContextInfo>(`/formulas/${encodeURIComponent(name)}`);
    p.catch(() => contexts.delete(name));
    contexts.set(name, p);
  }
  return p;
}

function signature(f: ContextInfo['functions'][number]): string {
  const params = f.params.join(', ') + (f.variadic ? ', …' : '');
  return `${f.name}(${params}) → ${f.returns}`;
}

/** What to offer at the caret: keys inside a key function's call, else names. */
function suggestionsAt(info: ContextInfo, before: string): { partial: string; list: Suggestion[] } {
  const call = /([A-Za-z_][\w.]*)\(\s*([A-Za-z_]\w*)?$/.exec(before);
  const keys = call && info.keys[call[1]!];
  if (call && keys) {
    const partial = call[2] ?? '';
    return {
      partial,
      list: keys
        .filter((k) => k.startsWith(partial) && k !== partial)
        .map((k) => ({ insert: k, label: k, detail: `${call[1]} key` })),
    };
  }
  const word = /[A-Za-z_][\w.]*$/.exec(before);
  if (!word) return { partial: '', list: [] };
  const partial = word[0];
  const names: Suggestion[] = [
    ...Object.entries(info.variables).map(([v, type]) => ({ insert: v, label: v, detail: type })),
    ...info.functions.map((f) => ({
      insert: `${f.name}(`,
      label: f.name,
      detail: signature(f),
    })),
  ];
  return {
    partial,
    list: names.filter((n) => n.label.startsWith(partial) && n.label !== partial).slice(0, 12),
  };
}

/**
 * The formula field (design 2.19.1, 21): checked as it is typed with the error marked at
 * its position, names completed from the context, what the formula reads, and a test
 * panel that runs it with chosen values.
 */
export function FormulaInput({
  id,
  context,
  value,
  onChange,
  readOnly,
}: {
  id: string;
  context: string;
  value: string;
  onChange(value: string): void;
  readOnly?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [info, setInfo] = useState<ContextInfo | null>(null);
  const [report, setReport] = useState<FormulaReport | null>(null);
  const [caret, setCaret] = useState(value.length);
  const [focused, setFocused] = useState(false);
  const [selected, setSelected] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    loadContext(context)
      .then(setInfo)
      .catch((err: unknown) => setProblem(errorText(err)));
  }, [context]);

  // Check a moment after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      editorApi
        .post<FormulaReport>('/formulas/check', { context, source: value })
        .then((r) => {
          setReport(r);
          setProblem(null);
        })
        .catch((err: unknown) => setProblem(errorText(err)));
    }, 250);
    return () => clearTimeout(timer);
  }, [context, value]);

  const suggest = useMemo(
    () =>
      info && focused && !dismissed && !readOnly
        ? suggestionsAt(info, value.slice(0, caret))
        : { partial: '', list: [] },
    [info, focused, dismissed, readOnly, value, caret],
  );

  const accept = (s: Suggestion) => {
    const start = caret - suggest.partial.length;
    const next = value.slice(0, start) + s.insert + value.slice(caret);
    const at = start + s.insert.length;
    onChange(next);
    setCaret(at);
    requestAnimationFrame(() => ref.current?.setSelectionRange(at, at));
  };

  const error = report?.errors[0];
  return (
    <div className="formula">
      <div className="formula-box">
        <textarea
          ref={ref}
          id={id}
          className="formula-input"
          spellCheck={false}
          rows={2}
          value={value}
          readOnly={readOnly}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          onChange={(e) => {
            onChange(e.target.value);
            setCaret(e.target.selectionStart);
            setDismissed(false);
            setSelected(0);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (suggest.list.length === 0) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const n = suggest.list.length;
              setSelected((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
            } else if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              accept(suggest.list[Math.min(selected, suggest.list.length - 1)]!);
            } else if (e.key === 'Escape') {
              setDismissed(true);
            }
          }}
        />
        {suggest.list.length > 0 && (
          <ul className="suggest" role="listbox" aria-label="Suggestions">
            {suggest.list.map((s, i) => (
              <li
                key={s.label}
                role="option"
                aria-selected={i === selected}
                onMouseDown={(e) => {
                  e.preventDefault();
                  accept(s);
                }}
              >
                <code>{s.label}</code> <span className="muted">{s.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && (
        <p className="formula-error" id={`${id}-error`} role="alert">
          <code className="formula-source">
            {value.slice(0, error.position)}
            <mark className="formula-error-mark">{value[error.position] ?? ' '}</mark>
            {value.slice(error.position + 1)}
          </code>
          <span>
            Column {error.position + 1}: {error.message}
          </span>
        </p>
      )}
      {problem && <p className="error">{problem}</p>}
      {report?.dependencies && <Dependencies deps={report.dependencies} />}
      {report?.dependencies && info && (
        <TestPanel context={context} source={value} info={info} deps={report.dependencies} />
      )}
    </div>
  );
}

function Dependencies({ deps }: { deps: NonNullable<FormulaReport['dependencies']> }) {
  const items = [
    ...deps.variables,
    ...Object.entries(deps.keys).flatMap(([fn, keys]) => keys.map((k) => `${fn}(${k})`)),
    ...deps.functions.filter((f) => !(f in deps.keys)).map((f) => `${f}()`),
  ];
  if (items.length === 0) return <p className="deps muted">Reads nothing: a constant.</p>;
  return (
    <p className="deps">
      <span className="muted">Reads </span>
      {items.map((i) => (
        <code key={i} className="chip">
          {i}
        </code>
      ))}
    </p>
  );
}

/** Runs the formula with values the designer picks for what it reads. */
function TestPanel({
  context,
  source,
  info,
  deps,
}: {
  context: string;
  source: string;
  info: ContextInfo;
  deps: NonNullable<FormulaReport['dependencies']>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<string | null>(null);
  const others = info.functions.filter(
    (f) => f.scope === 'context' && deps.functions.includes(f.name) && !(f.name in deps.keys),
  );
  const num = (k: string) => {
    const n = Number(values[k] ?? 0);
    return Number.isFinite(n) ? n : 0;
  };
  const input = (k: string, label: string, type: 'number' | 'boolean') => (
    <label key={k}>
      {label}
      {type === 'boolean' ? (
        <input
          type="checkbox"
          checked={values[k] === 'true'}
          onChange={(e) => setValues({ ...values, [k]: String(e.target.checked) })}
        />
      ) : (
        <input
          type="number"
          step="any"
          value={values[k] ?? ''}
          placeholder="0"
          onChange={(e) => setValues({ ...values, [k]: e.target.value })}
        />
      )}
    </label>
  );
  const run = async () => {
    const value = (k: string, type: string) => (type === 'boolean' ? values[k] === 'true' : num(k));
    const test = {
      variables: Object.fromEntries(
        deps.variables.map((v) => [v, value(`v:${v}`, info.variables[v] ?? 'number')]),
      ),
      keys: Object.fromEntries(
        Object.entries(deps.keys).map(([fn, keys]) => [
          fn,
          Object.fromEntries(keys.map((k) => [k, num(`k:${fn}:${k}`)])),
        ]),
      ),
      results: Object.fromEntries(others.map((f) => [f.name, value(`f:${f.name}`, f.returns)])),
    };
    try {
      const r = await editorApi.post<FormulaReport>('/formulas/check', { context, source, test });
      setResult(r.runtimeError ? `Error: ${r.runtimeError}` : `= ${String(r.value)}`);
    } catch (err) {
      setResult(errorText(err));
    }
  };
  return (
    <details className="test-panel">
      <summary>Test</summary>
      <div className="test-inputs">
        {deps.variables.map((v) => input(`v:${v}`, v, info.variables[v] ?? 'number'))}
        {Object.entries(deps.keys).flatMap(([fn, keys]) =>
          keys.map((k) => input(`k:${fn}:${k}`, `${fn}(${k})`, 'number')),
        )}
        {others.map((f) => input(`f:${f.name}`, `${f.name}()`, f.returns))}
      </div>
      <button type="button" className="small" onClick={() => void run()}>
        Run
      </button>
      {result && (
        <output className="test-result" aria-label="Test result">
          {result}
        </output>
      )}
    </details>
  );
}

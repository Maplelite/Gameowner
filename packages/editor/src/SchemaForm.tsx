import { createContext, useContext, useState, type ReactNode } from 'react';
import type { FieldSpec } from '@mmorpg/module-editor';
import { FormulaInput } from './FormulaInput.js';

/**
 * Draws a secret field (B4.2c) by its path: the settings screen gives the box that sets,
 * replaces or clears it. A secret's value never reaches a form.
 */
export const SecretSlot = createContext<((path: string, id: string) => ReactNode) | null>(null);

/**
 * A note under a field by its path (B3.1c): the settings screen gives what a module says
 * there, such as a redirect address to copy into a provider's console.
 */
export const NoteSlot = createContext<((path: string) => ReactNode) | null>(null);

function FieldNote({ path }: { path: string }) {
  const slot = useContext(NoteSlot);
  return slot ? <>{slot(path)}</> : null;
}

function SecretInput({ id, path }: { id: string; path: string }) {
  const slot = useContext(SecretSlot);
  return slot ? (
    <>{slot(path, id)}</>
  ) : (
    <span id={id} className="muted">
      A secret, entered in the Settings tab.
    </span>
  );
}

/** A value a field starts with: its default, else the emptiest valid-looking value. */
export function initialValue(spec: FieldSpec): unknown {
  if (spec.default !== undefined) return structuredClone(spec.default);
  if (spec.optional) return undefined;
  if (spec.nullable) return null;
  return emptyOf(spec);
}

function emptyOf(spec: FieldSpec): unknown {
  switch (spec.kind) {
    case 'string':
      return '';
    case 'number':
      return spec.min !== undefined && spec.min > 0 ? spec.min : 0;
    case 'boolean':
      return false;
    case 'enum':
      return spec.values[0] ?? '';
    case 'literal':
      return spec.value;
    case 'array':
      return [];
    case 'object':
      return Object.fromEntries(Object.entries(spec.fields).map(([k, f]) => [k, initialValue(f)]));
    case 'record':
      return {};
    case 'bytes':
      return '';
    case 'json':
      return null;
  }
}

interface FieldProps {
  name: string;
  path: string;
  spec: FieldSpec;
  value: unknown;
  onChange(value: unknown): void;
  readOnly?: boolean;
}

/** A labelled field; nullable and optional fields get a "none" switch. */
/** A key as words: `minClientBuild` reads "Min client build", `max_hp` "Max hp". */
/** Settings whose label is a plain sentence, not the key as words (the owner's wording). */
const LABELS: Record<string, string> = {
  website: 'Website at the front of this address',
  // pvp (C1): the PvP numbers in plain words.
  pvpDeathExpPercent: 'EXP lost on a death to another player (% of the usual death loss)',
  redDeathExpPercent: 'EXP a red name loses on such a death (% of the usual death loss)',
  warnOnEnter: 'Warn players when they enter or leave PvP land',
  honorPerKill: 'Honor for defeating a player (at full share)',
  honorLossPercent: 'Honor the defeated player loses (% of what the winner gains)',
  redHonorLossPercent: 'Honor a defeated red name loses (% of what the winner gains)',
  contestHours: 'Hours between changes of control on contested land',
};

export function fieldWords(key: string): string {
  if (LABELS[key]) return LABELS[key];
  // The words of a weapon type's and a job's two damage stats (B5.1e).
  if (key === 'primary_stat') return 'Main stat';
  if (key === 'secondary_stat') return 'Second stat';
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : key;
}

export function Field({ name, path, spec, value, onChange, readOnly }: FieldProps) {
  const id = `field-${path}`;
  const secret = spec.kind === 'string' && spec.secret === true;
  const empty = !secret && (value === null || value === undefined);
  const canBeEmpty = !secret && (spec.nullable || spec.optional);
  const inner = { ...spec, nullable: false, optional: false };
  const block = spec.kind === 'object' || spec.kind === 'array' || spec.kind === 'record';
  return (
    <div className={block ? 'field block' : 'field'}>
      <div className="field-head">
        {/* Words for people; the key stays the field's name for search and tests. */}
        <label htmlFor={id} aria-label={name} title={name}>
          {fieldWords(name)}
        </label>
        {canBeEmpty && !readOnly && (
          <label className="none">
            <input
              type="checkbox"
              checked={empty}
              onChange={(e) =>
                onChange(e.target.checked ? (spec.nullable ? null : undefined) : emptyOf(inner))
              }
            />
            none
          </label>
        )}
      </div>
      {spec.description && <p className="hint">{spec.description}</p>}
      <FieldNote path={path} />
      {empty && canBeEmpty ? (
        <span className="muted">none</span>
      ) : (
        <Input
          id={id}
          path={path}
          spec={inner}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
        />
      )}
    </div>
  );
}

function Input({
  id,
  path,
  spec,
  value,
  onChange,
  readOnly,
}: {
  id: string;
  path: string;
  spec: FieldSpec;
  value: unknown;
  onChange(value: unknown): void;
  readOnly?: boolean;
}) {
  switch (spec.kind) {
    case 'string':
      if (spec.secret) return <SecretInput id={id} path={path} />;
      if (spec.formula) {
        return (
          <FormulaInput
            id={id}
            context={spec.formula}
            value={String(value ?? '')}
            readOnly={readOnly}
            onChange={onChange}
          />
        );
      }
      if (spec.pattern === '^#[0-9a-fA-F]{6}$') {
        // A colour: a picker beside the hex code.
        return (
          <span className="colour-field">
            <input
              type="color"
              aria-label={`${path} colour`}
              value={/^#[0-9a-fA-F]{6}$/.test(String(value)) ? String(value) : '#000000'}
              disabled={readOnly}
              onChange={(e) => onChange(e.target.value)}
            />
            <input
              id={id}
              type="text"
              value={String(value ?? '')}
              readOnly={readOnly}
              pattern={spec.pattern}
              size={8}
              onChange={(e) => onChange(e.target.value)}
            />
          </span>
        );
      }
      return (
        <>
          <input
            id={id}
            type="text"
            value={String(value ?? '')}
            readOnly={readOnly}
            minLength={spec.min}
            maxLength={spec.max}
            pattern={spec.pattern}
            placeholder={spec.text ? 'string key, e.g. mygame.monster.slime' : undefined}
            onChange={(e) => onChange(e.target.value)}
          />
          {spec.text && <span className="hint">String key: its text is set in the Text tab.</span>}
        </>
      );
    case 'number':
      return (
        <NumberInput id={id} spec={spec} value={value} onChange={onChange} readOnly={readOnly} />
      );
    case 'boolean':
      return (
        <input
          id={id}
          type="checkbox"
          checked={Boolean(value)}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
    case 'enum':
      return (
        <select
          id={id}
          value={String(value)}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.value)}
        >
          {spec.values.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      );
    case 'literal':
      return <code id={id}>{JSON.stringify(spec.value)}</code>;
    case 'object': {
      const obj = (value ?? {}) as Record<string, unknown>;
      return (
        <fieldset id={id} className="object">
          {Object.entries(spec.fields).map(([k, f]) => (
            <Field
              key={k}
              name={k}
              path={`${path}.${k}`}
              spec={f}
              value={obj[k]}
              readOnly={readOnly}
              onChange={(v) => onChange({ ...obj, [k]: v })}
            />
          ))}
        </fieldset>
      );
    }
    case 'array': {
      const list = Array.isArray(value) ? value : [];
      return (
        <div id={id} className="list">
          {list.map((item, i) => (
            <div className="list-item" key={i}>
              <Field
                name={`${i + 1}`}
                path={`${path}.${i}`}
                spec={spec.item}
                value={item}
                readOnly={readOnly}
                onChange={(v) => onChange(list.map((x, j) => (j === i ? v : x)))}
              />
              {!readOnly && (
                <button
                  type="button"
                  className="small"
                  onClick={() => onChange(list.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          {!readOnly && (
            <button
              type="button"
              className="small"
              onClick={() => onChange([...list, initialValue(spec.item)])}
            >
              Add
            </button>
          )}
        </div>
      );
    }
    case 'record': {
      const rec = (value ?? {}) as Record<string, unknown>;
      const entries = Object.entries(rec);
      return (
        <div id={id} className="list">
          {entries.map(([k, v], i) => (
            <div className="list-item" key={i}>
              <input
                aria-label={`${path} key ${i + 1}`}
                value={k}
                readOnly={readOnly}
                onChange={(e) =>
                  onChange(
                    Object.fromEntries(
                      entries.map(([kk, vv], j) => [j === i ? e.target.value : kk, vv]),
                    ),
                  )
                }
              />
              <Input
                id={`${id}-${i}`}
                path={`${path}.${k}`}
                spec={spec.value}
                value={v}
                readOnly={readOnly}
                onChange={(nv) => onChange({ ...rec, [k]: nv })}
              />
              {!readOnly && (
                <button
                  type="button"
                  className="small"
                  onClick={() => onChange(Object.fromEntries(entries.filter((_, j) => j !== i)))}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          {!readOnly && (
            <button
              type="button"
              className="small"
              onClick={() => {
                let k = 'key';
                for (let n = 2; k in rec; n++) k = `key${n}`;
                onChange({ ...rec, [k]: initialValue(spec.value) });
              }}
            >
              Add
            </button>
          )}
        </div>
      );
    }
    case 'bytes': {
      const size = typeof value === 'string' ? Math.floor((value.length * 3) / 4) : 0;
      return (
        <span id={id} className="muted">
          {size} bytes, edited with its own tool
        </span>
      );
    }
    case 'json':
      return <JsonInput id={id} value={value} onChange={onChange} readOnly={readOnly} />;
  }
}

/** Keeps what is typed until it is a number, so "-" and "1." can be typed. */
function NumberInput({
  id,
  spec,
  value,
  onChange,
  readOnly,
}: {
  id: string;
  spec: Extract<FieldSpec, { kind: 'number' }>;
  value: unknown;
  onChange(value: unknown): void;
  readOnly?: boolean;
}) {
  const [text, setText] = useState(String(value ?? ''));
  // An outside change (a loaded row) resets the text in the same render, so an edit made
  // right after it is not lost to a late reset.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (Number(text) !== value) setText(String(value ?? ''));
  }
  return (
    <input
      id={id}
      type="number"
      value={text}
      readOnly={readOnly}
      min={spec.min}
      max={spec.max}
      step={spec.step ?? (spec.int ? 1 : 'any')}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(n);
      }}
    />
  );
}

/** JSON text for shapes the form cannot draw (condition trees); invalid JSON is not applied. */
function JsonInput({
  id,
  value,
  onChange,
  readOnly,
}: {
  id: string;
  value: unknown;
  onChange(value: unknown): void;
  readOnly?: boolean;
}) {
  const [text, setText] = useState(JSON.stringify(value ?? null, null, 2));
  const [bad, setBad] = useState(false);
  // As for numbers: an outside change replaces the text in the same render, unless the
  // text already means that value or is invalid JSON the designer is still typing.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    let current: unknown;
    let valid = true;
    try {
      current = JSON.parse(text);
    } catch {
      valid = false;
    }
    if (valid && JSON.stringify(current) !== JSON.stringify(value ?? null)) {
      setText(JSON.stringify(value ?? null, null, 2));
    }
  }
  return (
    <>
      <textarea
        id={id}
        className="json"
        value={text}
        readOnly={readOnly}
        rows={Math.min(12, text.split('\n').length + 1)}
        onChange={(e) => {
          setText(e.target.value);
          try {
            onChange(JSON.parse(e.target.value));
            setBad(false);
          } catch {
            setBad(true);
          }
        }}
      />
      {bad && <span className="error">Not valid JSON yet; the last valid value is kept.</span>}
    </>
  );
}

/**
 * A titled group of a form's own fields, in the place a person looks for them (owner, 19
 * November: "make sure everything exists and is where it should be- all options exist that are
 * in game"). Each key the game reads gets its field here, not only under Every field; keys the
 * type does not have are skipped.
 */
export function FieldGroup(props: {
  title: string;
  hint?: string;
  keys: readonly string[];
  fields: Record<string, FieldSpec>;
  row: Record<string, unknown>;
  readOnly?: boolean;
  onChange(key: string, value: unknown): void;
}) {
  const keys = props.keys.filter((k) => props.fields[k]);
  if (keys.length === 0) return null;
  return (
    <details className="item-section" open data-group={props.title}>
      <summary>{props.title}</summary>
      {props.hint && <p className="hint">{props.hint}</p>}
      {keys.map((k) => (
        <Field
          key={k}
          name={k}
          path={k}
          spec={props.fields[k]!}
          value={props.row[k]}
          readOnly={props.readOnly}
          onChange={(v) => props.onChange(k, v)}
        />
      ))}
    </details>
  );
}

import type { ReactNode } from 'react';
import type { FieldSpec } from '@mmorpg/module-editor';
import { Field, initialValue } from '../SchemaForm.js';
import { DialogPreview, DialogText } from './DialogText.js';
import { labelOf, type Lookups, type Registry, type RegistryEntry } from './data.js';

type Params = Record<string, unknown>;

/** What the forms need to know about the list they edit. */
export interface FormContext {
  lookups: Lookups;
  registry: Registry;
  /** What new string keys start with, e.g. `events.text.page.12`. */
  prefix: string;
  /** The speaker's name and picture for the dialogue preview. */
  speaker: string;
  portrait?: ReactNode;
}

/** A choice from a list of named things; "none" when it may be empty. */
export function RefSelect({
  label,
  value,
  options,
  onChange,
  nullable = false,
}: {
  label: string;
  value: number | null;
  options: { id: number; name: string }[];
  onChange(id: number | null): void;
  nullable?: boolean;
}) {
  const known = value === null || options.some((o) => o.id === value);
  return (
    <div className="field">
      <div className="field-head">
        <label>
          {label}
          <select
            aria-label={label}
            value={value === null ? '' : String(value)}
            onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
          >
            {(nullable || value === null) && <option value="">none</option>}
            {!known && <option value={value}>{value} (not there)</option>}
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {labelOf(o.id, o.name)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

/** Fields that name a switch, a variable or another row get a picker with names. */
const PICKS: Record<string, 'switch' | 'variable' | 'common'> = {
  'events.control-switch.id': 'switch',
  'events.control-variable.id': 'variable',
  'events.control-variable.variable': 'variable',
  'events.input-number.variable': 'variable',
  'events.call-common.id': 'common',
};

type PickKind = 'switch' | 'variable' | 'common' | 'item' | 'shop';

function optionsFor(kind: PickKind, l: Lookups): { id: number; name: string }[] {
  switch (kind) {
    case 'switch':
      return l.switches.map((s) => ({ id: s.row.id, name: s.row.name }));
    case 'variable':
      return l.variables.map((s) => ({ id: s.row.id, name: s.row.name }));
    case 'common':
      return l.commons.map((s) => ({ id: s.row.id, name: s.row.name }));
    case 'item':
      return l.items;
    case 'shop':
      return l.shops;
  }
}

/** Which picker a number field gets: by the command's table, else by a field's own name. */
function pickOf(command: string, field: string, spec: FieldSpec): PickKind | undefined {
  if (spec.kind !== 'number') return undefined;
  const named = PICKS[`${command}.${field}`];
  if (named) return named;
  return field === 'item' ? 'item' : field === 'shop' ? 'shop' : undefined;
}

/** Any field of a command's parameters, with a picker where it names a row. */
function ParamField({
  command,
  name,
  spec,
  value,
  onChange,
  ctx,
  path = name,
}: {
  command: string;
  name: string;
  spec: FieldSpec;
  value: unknown;
  onChange(v: unknown): void;
  ctx: FormContext;
  path?: string;
}) {
  const pick = pickOf(command, name, spec);
  if (pick) {
    return (
      <RefSelect
        label={name}
        value={typeof value === 'number' ? value : null}
        options={optionsFor(pick, ctx.lookups)}
        nullable={Boolean(spec.nullable)}
        onChange={onChange}
      />
    );
  }
  return <Field name={name} path={`cmd.${path}`} spec={spec} value={value} onChange={onChange} />;
}

/** A condition from the registry (a quest state, a class): the name and its own parameters. */
export function ConditionPicker({
  value,
  registry,
  onChange,
  label = 'Condition',
}: {
  value: unknown;
  registry: Registry;
  onChange(value: unknown): void;
  label?: string;
}) {
  const node = value as { condition?: string; params?: unknown } | null;
  const simple = node === null || (typeof node === 'object' && 'condition' in node);
  const entry = registry.conditions.find((c) => c.name === node?.condition);
  if (!simple) {
    return (
      <Field
        name={label}
        path={`cond.${label}`}
        spec={{ kind: 'json' }}
        value={value}
        onChange={onChange}
      />
    );
  }
  return (
    <div className="field block">
      <div className="field-head">
        <label>
          {label}
          <select
            aria-label={label}
            value={node?.condition ?? ''}
            onChange={(e) => {
              const next = registry.conditions.find((c) => c.name === e.target.value);
              onChange(
                next
                  ? { condition: next.name, params: initialValue(next.params) }
                  : e.target.value === ''
                    ? null
                    : { condition: e.target.value, params: {} },
              );
            }}
          >
            <option value="">none</option>
            {node?.condition && !entry && <option value={node.condition}>{node.condition}</option>}
            {registry.conditions.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {entry?.description && <p className="hint">{entry.description}</p>}
      {entry && (
        <Field
          name="parameters"
          path={`cond.${entry.name}`}
          spec={entry.params}
          value={node?.params}
          onChange={(p) => onChange({ condition: entry.name, params: p })}
        />
      )}
    </div>
  );
}

const OPS = ['=', '!=', '>', '>=', '<', '<='];

/** The test of an If branch: only the fields of the kind picked show. */
function ConditionForm({
  value,
  onChange,
  ctx,
}: {
  value: Params;
  onChange(v: Params): void;
  ctx: FormContext;
}) {
  const set = (change: Params) => onChange({ ...value, ...change });
  const kind = String(value.kind ?? 'switch');
  const l = ctx.lookups;
  const op = (
    <label>
      Compare
      <select
        aria-label="Compare"
        value={String(value.op ?? '>=')}
        onChange={(e) => set({ op: e.target.value })}
      >
        {OPS.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
  const number = (field: string, label: string) => (
    <label>
      {label}
      <input
        type="number"
        aria-label={label}
        value={String(value[field] ?? 0)}
        onChange={(e) => set({ [field]: Number(e.target.value) })}
      />
    </label>
  );
  const on = (
    <label className="inline">
      <input
        type="checkbox"
        aria-label="Is on"
        checked={value.on !== false}
        onChange={(e) => set({ on: e.target.checked })}
      />
      Is on
    </label>
  );
  return (
    <fieldset className="object">
      <legend>Test</legend>
      <label>
        Kind
        <select aria-label="Kind" value={kind} onChange={(e) => set({ kind: e.target.value })}>
          {['switch', 'self-switch', 'variable', 'gold', 'level', 'item', 'condition'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      {kind === 'switch' && (
        <>
          <RefSelect
            label="Switch"
            value={(value.id as number | null) ?? null}
            options={optionsFor('switch', l)}
            onChange={(id) => set({ id })}
          />
          {on}
        </>
      )}
      {kind === 'self-switch' && (
        <>
          <label>
            Letter
            <select
              aria-label="Letter"
              value={String(value.letter ?? 'A')}
              onChange={(e) => set({ letter: e.target.value })}
            >
              {['A', 'B', 'C', 'D'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          {on}
        </>
      )}
      {kind === 'variable' && (
        <>
          <RefSelect
            label="Variable"
            value={(value.id as number | null) ?? null}
            options={optionsFor('variable', l)}
            onChange={(id) => set({ id })}
          />
          {op}
          <RefSelect
            label="Against variable"
            value={(value.value_variable as number | null) ?? null}
            options={optionsFor('variable', l)}
            nullable
            onChange={(id) => set({ value_variable: id })}
          />
          {value.value_variable == null && number('value', 'Against number')}
        </>
      )}
      {(kind === 'gold' || kind === 'level') && (
        <>
          {op}
          {number('value', 'Value')}
        </>
      )}
      {kind === 'item' && (
        <>
          <RefSelect
            label="Item"
            value={(value.item as number | null) ?? null}
            options={l.items}
            onChange={(item) => set({ item })}
          />
          {number('quantity', 'Quantity')}
        </>
      )}
      {kind === 'condition' && (
        <ConditionPicker
          value={value.when ?? null}
          registry={ctx.registry}
          onChange={(when) => set({ when })}
        />
      )}
    </fieldset>
  );
}

const SPEAKERS = ['self', 'none'];

/** The form of one command, built from its parameter schema, with the dialogue commands' own. */
export function CommandForm({
  entry,
  params,
  onChange,
  ctx,
}: {
  entry: RegistryEntry;
  params: Params;
  onChange(p: Params): void;
  ctx: FormContext;
}) {
  const fields = entry.params.fields;
  const set = (change: Params) => onChange({ ...params, ...change });

  if (entry.name === 'events.show-text' || entry.name === 'events.choices') {
    const pages = ((entry.name === 'events.show-text' ? params.pages : [params.text]) ??
      []) as string[];
    const choices = (params.choices ?? []) as string[];
    const name = String(params.name ?? '');
    const speakerName = params.speaker === 'none' ? '' : name || ctx.speaker;
    return (
      <div className="command-form">
        <p className="hint">{entry.description}</p>
        {entry.name === 'events.show-text' ? (
          <div className="field block">
            <div className="field-head">
              <label>Pages</label>
            </div>
            {pages.map((page, i) => (
              <div className="list-item" key={i}>
                <DialogText
                  label={`Page ${i + 1}`}
                  value={page}
                  prefix={ctx.prefix}
                  onChange={(v) => set({ pages: pages.map((p, j) => (j === i ? v : p)) })}
                />
                {pages.length > 1 && (
                  <button
                    type="button"
                    className="small"
                    onClick={() => set({ pages: pages.filter((_, j) => j !== i) })}
                  >
                    Remove page
                  </button>
                )}
              </div>
            ))}
            {pages.length < 10 && (
              <button
                type="button"
                className="small"
                onClick={() => set({ pages: [...pages, ''] })}
              >
                Add page
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="field block">
              <div className="field-head">
                <label>Question (optional)</label>
              </div>
              <DialogText
                label="Question"
                value={String(params.text ?? '')}
                prefix={ctx.prefix}
                onChange={(v) => set({ text: v })}
              />
            </div>
            <div className="field block">
              <div className="field-head">
                <label>Choices (2 to 6)</label>
              </div>
              {choices.map((c, i) => (
                <div className="list-item" key={i}>
                  <DialogText
                    label={`Choice ${i + 1}`}
                    value={c}
                    rows={1}
                    prefix={ctx.prefix}
                    onChange={(v) => set({ choices: choices.map((x, j) => (j === i ? v : x)) })}
                  />
                  {choices.length > 2 && (
                    <button
                      type="button"
                      className="small"
                      onClick={() => set({ choices: choices.filter((_, j) => j !== i) })}
                    >
                      Remove choice
                    </button>
                  )}
                </div>
              ))}
              {choices.length < 6 && (
                <button
                  type="button"
                  className="small"
                  onClick={() => set({ choices: [...choices, ''] })}
                >
                  Add choice
                </button>
              )}
            </div>
            <label>
              Cancel choice (-1: closing the box ends the talk)
              <input
                type="number"
                aria-label="Cancel choice"
                min={-1}
                max={choices.length - 1}
                value={Number(params.cancel ?? -1)}
                onChange={(e) => set({ cancel: Number(e.target.value) })}
              />
            </label>
          </>
        )}
        <label>
          Speaker
          <select
            aria-label="Speaker"
            value={String(params.speaker ?? 'self')}
            onChange={(e) => set({ speaker: e.target.value })}
          >
            {SPEAKERS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Name shown (empty: the speaker's own)
          <input
            aria-label="Name shown"
            value={name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <DialogPreview
          speaker={speakerName}
          portrait={params.speaker === 'none' ? null : ctx.portrait}
          pages={entry.name === 'events.show-text' ? pages : pages.filter((p) => p !== '')}
          choices={entry.name === 'events.choices' ? choices : []}
        />
      </div>
    );
  }

  if (entry.name === 'events.if') {
    return (
      <div className="command-form">
        <p className="hint">{entry.description}</p>
        <ConditionForm
          value={(params.condition ?? {}) as Params}
          onChange={(condition) => set({ condition })}
          ctx={ctx}
        />
      </div>
    );
  }

  const names = Object.keys(fields);
  return (
    <div className="command-form">
      <p className="hint">{entry.description}</p>
      {names.length === 0 && <p className="muted">This command has no settings.</p>}
      {names.map((name) => (
        <ParamField
          key={name}
          command={entry.name}
          name={name}
          spec={fields[name]!}
          value={params[name]}
          ctx={ctx}
          onChange={(v) => set({ [name]: v })}
        />
      ))}
    </div>
  );
}

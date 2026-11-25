import { useEffect, useMemo, useState } from 'react';
import type { FieldSpec, FormulaReport } from '@mmorpg/module-editor';
import { ApiError, editorApi, errorText } from '../api.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { FormulaInput } from '../FormulaInput.js';
import { defaultsOf, ItemIcon } from '../items/ItemsTab.js';
import type { TypeSchema } from '../RowEditor.js';
import { Field, FieldGroup } from '../SchemaForm.js';
import { Split } from '../ui/Split.js';
import { useDraftUnsaved } from '../ui/unsaved.js';
import { EDITOR_SIZE } from '../ui/sizes.js';
import { LevelsTable } from './LevelsTable.js';
import {
  bindSlots,
  clearColumn,
  effectSlots,
  fitLevels,
  hasColumn,
  levelRow,
  setCell,
  valueAt,
  type LevelRow,
  type Slot,
} from './levels.js';

/**
 * The Skills tab (owner, 7 November: "Update editor as you go"; B5.13 healer kit). Every
 * skill listed with its icon, name, kind, job, levels, cost and cooldown, a search and a kind
 * filter; picking one opens a plain-words form: name and description (kept in the Text
 * table), category, target, cost, cooldown, cast time and levels, the heals and shields with
 * their formulas, Heal power and Tick power (the caster stats they grow with), the status
 * ticks a skill puts on, the revive share, "Levels" (E19): a table of what each level changes
 * (damage, hits, monsters hit, range, costs, cooldown, cast time, each buff's length and
 * amount, each heal's amount, and any other number a cast reads), and "What it does": the
 * numbers at a chosen skill level and Spirit, worked out by the server's formula check, never
 * in the page. Everything else is under "Every field". New skill starts from the type's
 * defaults.
 *
 * To make a whole class (B5.10): the job a skill belongs to is picked here, "Damage" sets the
 * hit's weapon percent, and "Statuses it puts on" adds a damage over time or a buff with its
 * own numbers (a new status is made when the skill is saved), next to the heal, shield and
 * revive the healer kit has.
 */

const TYPE = 'skills.skill';
const STATUS_TYPE = 'status-effects.status';
/** A status's fields shown with it beyond its numbers (the audit of 19 November). */
const STATUS_MORE = [
  'stacking',
  'max_stacks',
  'dispel',
  'cancellable',
  'damage_kind',
  'damage_element',
  'expire_on_death',
  'aura_radius',
  'aura_status',
  'aura_targets',
  'states',
  'ends_on',
];
const HEAL = 'combat.heal';
const SHIELD = 'combat.shield';
const APPLY = 'status-effects.apply';
const POWER = 'combat.power';
const TICK = 'status-effects.tick';

interface Effect {
  type: string;
  params: Record<string, unknown>;
}
type Skill = Record<string, unknown> & {
  id: number;
  name: string;
  description: string;
  icon: string;
  job: number;
  category: string;
  max_level: number;
  levels: LevelRow[];
  cost: { mp: number; hp: number } & Record<string, unknown>;
  timing: { cooldown_ms: number } & Record<string, unknown>;
  casting: { windup_ms: number } & Record<string, unknown>;
  targeting: { filter: string; range: number } & Record<string, unknown>;
  damage: { percent: number | null } & Record<string, unknown>;
  spawn: { kind: string } & Record<string, unknown>;
  movement: { kind: string };
  chain: { jumps: number };
  charge: { max_ms: number };
  channel: { pulse_ms: number };
  transform: { status: string; replaces: unknown[] };
  trigger: { on: string };
  effects: Effect[];
  power: { heal_stat: string; tick_stat: string };
  revive: { hp_percent: number };
};
interface Stored<T> {
  key: string;
  row: T;
  revision: number;
}
interface Modifier {
  stat: string;
  stage: string;
  value: number;
}
type Status = Record<string, unknown> & {
  key: string;
  name: string;
  category: string;
  duration_ms: number;
  tick_ms: number;
  modifiers: Modifier[];
  tick_damage: number;
  tick_heal: number;
  tick_damage_formula: string;
  tick_heal_formula: string;
};

const KINDS = [
  'Attack',
  'Heal',
  'Revive',
  'Buff',
  'Passive',
  'Toggle',
  'Movement',
  'Projectile',
  'Zone',
  'Chain',
  'Charge',
  'Channel',
  'Transformation',
  'Trigger',
];

/** The plain kind of a skill, from what it is made of. */
export function kindOf(r: Skill): string {
  if (r.category === 'passive') return 'Passive';
  if (r.category === 'toggle') return 'Toggle';
  if (revivesAt(r) !== 0) return 'Revive';
  if (r.effects.some((e) => e.type === HEAL || e.type === SHIELD)) return 'Heal';
  if (r.transform.status || r.transform.replaces.length > 0) return 'Transformation';
  if (r.trigger.on !== 'none') return 'Trigger';
  if (r.movement.kind !== 'none') return 'Movement';
  if (r.chain.jumps > 0) return 'Chain';
  if (r.charge.max_ms > 0) return 'Charge';
  if (r.channel.pulse_ms > 0) return 'Channel';
  if (r.spawn.kind === 'projectile') return 'Projectile';
  if (r.spawn.kind === 'zone') return 'Zone';
  if (r.category === 'buff') return 'Buff';
  return 'Attack';
}

/** The revive share at a level (its level column over the skill's own), 0 for no revive. */
function revivesAt(r: Skill, level = r.max_level): number {
  const share = levelRow(r.levels, level).revive_percent;
  return Math.min(100, Math.max(0, share ?? r.revive.hp_percent));
}

/** Whether the skill wakes the fallen at any level. */
const revivesSomewhere = (r: Skill) =>
  r.revive.hp_percent > 0 || r.levels.some((l) => (l.revive_percent ?? 0) > 0);

/** A status's stat bonus at a potency (the percent a level gives, E19), as status-effects does. */
function scaled(m: Modifier, potency: number): number {
  const v =
    m.stage === 'multiplier' ? 1 + (m.value - 1) * (potency / 100) : (m.value * potency) / 100;
  return Math.round(v * 100) / 100;
}

/** A param that is a number, or `@column` of the level table. */
function bound(value: unknown, row: Record<string, number>): number {
  if (typeof value === 'string' && value.startsWith('@')) return row[value.slice(1)] ?? 0;
  return typeof value === 'number' ? value : Number(value) || 0;
}

/** A new row’s nested groups filled with their fields’ defaults (`defaultsOf` stops at the top). */
function complete(spec: FieldSpec, value: unknown): unknown {
  if (spec.kind !== 'object') return value;
  const out = { ...((value && typeof value === 'object' ? value : {}) as Record<string, unknown>) };
  for (const [k, f] of Object.entries(spec.fields)) {
    if (out[k] === undefined && 'default' in f && f.default !== undefined) {
      out[k] = structuredClone(f.default);
    }
    if (f.kind === 'object') out[k] = complete(f, out[k]);
  }
  return out;
}

export function SkillsTab({ canEdit }: { canEdit: boolean }) {
  return (
    <StringsProvider>
      <Skills canEdit={canEdit} />
    </StringsProvider>
  );
}

function Skills({ canEdit }: { canEdit: boolean }) {
  const strings = useStrings();
  const [rows, setRows] = useState<Stored<Skill>[] | null>(null);
  const [jobs, setJobs] = useState<Map<number, string>>(new Map());
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('');
  const [open, setOpen] = useState<{ row: Skill; revision: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    editorApi
      .get<{ rows: Stored<Skill>[] }>(`/content/${TYPE}`)
      .then((r) => setRows(r.rows))
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
    editorApi
      .get<TypeSchema>(`/types/${TYPE}/schema`)
      .then(setSchema)
      .catch((err: unknown) => setError(errorText(err)));
    editorApi
      .get<{ rows: Stored<{ id: number; name: string }>[] }>('/content/classes.job')
      .then((r) => setJobs(new Map(r.rows.map((j) => [j.row.id, j.row.name]))))
      .catch(() => {});
  }, []);

  const nameOf = (r: Skill) => (r.name ? (strings.textOf(r.name) ?? r.name) : `Skill ${r.id}`);
  const jobName = (id: number) => {
    const key = jobs.get(id);
    return id === 0 || key === undefined ? 'Any job' : (strings.textOf(key) ?? key);
  };
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (rows ?? [])
      .filter((s) => !kind || kindOf(s.row) === kind)
      .filter(
        (s) =>
          !q ||
          String(s.row.id).includes(q) ||
          nameOf(s.row).toLowerCase().includes(q) ||
          jobName(s.row.job).toLowerCase().includes(q),
      )
      .sort((a, b) => a.row.id - b.row.id);
  }, [rows, filter, kind, strings, jobs]);

  const create = () => {
    if (!schema) return;
    const used = new Set((rows ?? []).map((s) => s.row.id));
    let id = Math.max(0, ...used) + 1;
    while (used.has(id)) id++;
    const row = complete(schema.schema, defaultsOf(schema.schema)) as Skill;
    setOpen({ row: { ...row, id }, revision: 0 });
  };

  return (
    <Split id="db.skills" label="skill editor" className="items-tab" side="end" size={EDITOR_SIZE}>
      <section className="items-list" aria-label="Skills">
        <div className="items-tools">
          <input
            type="search"
            aria-label="Find a skill"
            placeholder="Find by name, id or job"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <select
            aria-label="Skill kind filter"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <option value="">All kinds</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          {canEdit && (
            <button type="button" className="primary" disabled={!schema} onClick={create}>
              New skill
            </button>
          )}
        </div>
        <p className="hint">
          Every skill of the game: attacks, heals, revives, buffs and passives. Pick one to change
          it.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {rows === null ? (
          <p className="muted">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="muted">No skills here yet. New skill makes one.</p>
        ) : (
          <table className="items-table">
            <thead>
              <tr>
                <th aria-label="Icon" />
                <th>Name</th>
                <th>Kind</th>
                <th>Job</th>
                <th>Levels</th>
                <th>Cost</th>
                <th>Cooldown</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr
                  key={s.key}
                  data-skill={s.row.id}
                  className={open?.row.id === s.row.id ? 'selected' : ''}
                  onClick={() => setOpen({ row: structuredClone(s.row), revision: s.revision })}
                >
                  <td>{s.row.icon ? <ItemIcon icon={s.row.icon} size={32} /> : null}</td>
                  <td>
                    <b>{nameOf(s.row)}</b>
                    <span className="muted"> #{s.row.id}</span>
                  </td>
                  <td>{kindOf(s.row)}</td>
                  <td>{jobName(s.row.job)}</td>
                  <td>{s.row.max_level}</td>
                  <td>{costText(s.row)}</td>
                  <td>{s.row.timing.cooldown_ms ? `${s.row.timing.cooldown_ms / 1000} s` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {open && schema && (
        <SkillEditor
          key={open.row.id}
          start={open.row}
          revision={open.revision}
          schema={schema}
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

const costText = (r: Skill) =>
  [r.cost.mp ? `${r.cost.mp} MP` : '', r.cost.hp ? `${r.cost.hp} HP` : '']
    .filter(Boolean)
    .join(', ') || '–';

/** A number field in the form. */
function Num({
  label,
  value,
  onChange,
  disabled,
  min = 0,
  step,
}: {
  label: string;
  value: number;
  onChange(v: number): void;
  disabled: boolean;
  min?: number;
  step?: number;
}) {
  return (
    <label>
      {label}
      <input
        aria-label={label}
        type="number"
        min={min}
        {...(step ? { step } : {})}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
      />
    </label>
  );
}

function SkillEditor({
  start,
  revision,
  schema,
  canEdit,
  onSaved,
  onClose,
}: {
  start: Skill;
  revision: number;
  schema: TypeSchema;
  canEdit: boolean;
  onSaved(row: Skill, revision: number): void;
  onClose(): void;
}) {
  const strings = useStrings();
  const [row, setRow] = useState<Skill>(start);
  const markSaved = useDraftUnsaved(row);
  const [typedName, setName] = useState<string | null>(null);
  const [typedDescription, setDescription] = useState<string | null>(null);
  const name = typedName ?? (row.name ? (strings.textOf(row.name) ?? '') : '');
  const description =
    typedDescription ?? (row.description ? (strings.textOf(row.description) ?? '') : '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [stats, setStats] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<Map<string, Stored<Status>>>(new Map());
  // Statuses changed here, saved with the skill.
  const [statusEdits, setStatusEdits] = useState<Record<string, Status>>({});
  // Statuses this skill adds that are not saved yet; they are made when the skill is saved.
  const [fresh, setFresh] = useState<string[]>([]);
  const [jobs, setJobs] = useState<{ id: number; name: string }[]>([]);
  const isNew = revision === 0;
  const set = (patch: Partial<Skill>) => setRow((r) => ({ ...r, ...patch }));

  // The status type's fields, for the parts of a status beyond its numbers (stacking, auras).
  const [statusFields, setStatusFields] = useState<Record<string, FieldSpec>>({});
  useEffect(() => {
    editorApi
      .get<TypeSchema>(`/types/${STATUS_TYPE}/schema`)
      .then((t) => setStatusFields(t.schema.fields))
      .catch(() => {});
    editorApi
      .get<{ rows: { key: string }[] }>('/content/characters.stat-def')
      .then((r) => setStats(r.rows.map((x) => x.key)))
      .catch(() => {});
    editorApi
      .get<{ rows: Stored<Status>[] }>(`/content/${STATUS_TYPE}`)
      .then((r) => setStatuses(new Map(r.rows.map((s) => [s.key, s]))))
      .catch(() => {});
    editorApi
      .get<{ rows: Stored<{ id: number; name: string }>[] }>('/content/classes.job')
      .then((r) =>
        setJobs(
          r.rows.map((j) => ({ id: j.row.id, name: j.row.name })).sort((a, b) => a.id - b.id),
        ),
      )
      .catch(() => {});
  }, []);

  const statusOf = (key: string): Status | undefined => statusEdits[key] ?? statuses.get(key)?.row;
  const editStatus = (key: string, patch: Partial<Status>) => {
    const base = statusOf(key);
    if (base) setStatusEdits((e) => ({ ...e, [key]: { ...base, ...patch } }));
  };
  /** A key for a new status of this skill that no status has yet. */
  const freeStatusKey = (suffix: string) => {
    let key = `skill_${row.id}_${suffix}`;
    for (let n = 2; statuses.has(key) || fresh.includes(key); n++)
      key = `skill_${row.id}_${suffix}${n}`;
    return key;
  };
  /** Adds a status of its own to the skill: put on the target (or on the caster for a buff). */
  const addStatus = (kind: 'dot' | 'buff') => {
    const key = freeStatusKey(kind);
    const base = {
      key,
      name: '',
      description: '',
      icon: '',
      duration_ms: kind === 'dot' ? 6000 : 30_000,
      tick_ms: kind === 'dot' ? 1000 : 0,
      tick_damage: kind === 'dot' ? 5 : 0,
      tick_heal: 0,
      tick_damage_formula: '',
      tick_heal_formula: '',
      look: { tint: '', effect: kind === 'dot' ? 'poison' : '' },
    };
    const status: Status =
      kind === 'dot'
        ? { ...base, category: 'damage_over_time', modifiers: [] }
        : {
            ...base,
            category: 'buff',
            modifiers: [
              { stat: stats.includes('str') ? 'str' : (stats[0] ?? ''), stage: 'flat', value: 10 },
            ],
          };
    setStatusEdits((e) => ({ ...e, [key]: status }));
    setFresh((f) => [...f, key]);
    set({
      effects: [...row.effects, { type: APPLY, params: { status: key } }],
      ...(kind === 'buff'
        ? { category: 'buff', targeting: { ...row.targeting, filter: 'self' } }
        : {}),
    });
  };
  /** The level table without the columns of the effects `gone` picks (E19). */
  const levelsWithout = (gone: (effect: number) => boolean) =>
    effectSlots(row, statusOf)
      .filter((x) => gone(x.effect))
      .reduce((levels, x) => clearColumn(levels, x.column), row.levels);
  const removeStatus = (key: string) => {
    const goes = (i: number) =>
      row.effects[i]?.type === APPLY && row.effects[i]?.params.status === key;
    set({
      effects: row.effects.filter((_, i) => !goes(i)),
      levels: levelsWithout(goes),
    });
    if (fresh.includes(key)) {
      setFresh((f) => f.filter((k) => k !== key));
      setStatusEdits((e) => {
        const { [key]: _gone, ...rest } = e;
        return rest;
      });
    }
  };
  const setModifier = (key: string, index: number, patch: Partial<Modifier>) => {
    const s = statusOf(key);
    if (s) {
      editStatus(key, {
        modifiers: s.modifiers.map((m, i) => (i === index ? { ...m, ...patch } : m)),
      });
    }
  };
  const applied = [
    ...new Set(
      row.effects
        .filter((e) => e.type === APPLY && typeof e.params.status === 'string')
        .map((e) => String(e.params.status)),
    ),
  ].filter((k) => statuses.has(k) || fresh.includes(k));

  const heals = row.effects
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.type === HEAL || e.type === SHIELD);

  // Levels (E19): the numbers of the skill's effects a level can set, and the skill as it is
  // saved and previewed, each of those reading its column when a level sets it.
  const slots = effectSlots(row, statusOf);
  const effective = bindSlots(row, slots);
  const statusName = (key: string) => {
    const s = statusOf(key);
    return s?.name ? (strings.textOf(s.name) ?? key) : key;
  };
  /** The slot of an effect's param, if the table can set it per level. */
  const slotOf = (effect: number, param: Slot['param']) =>
    slots.find((x) => x.effect === effect && x.param === param);
  const perLevel = (slot: Slot | undefined) => !!slot && hasColumn(row.levels, slot.column);
  /** "Changes per level" on: level 1 starts at the number it has now; off: level 1's stays. */
  const setPerLevel = (slot: Slot, on: boolean) => {
    if (on) {
      set({ levels: setCell(row.levels, 1, slot.column, slot.base) });
      return;
    }
    const first = valueAt(row.levels, slot.column, 1, slot.base);
    const effects = row.effects.map((e, j) => {
      if (j !== slot.effect) return e;
      const params = { ...e.params };
      if (slot.param === 'amount') params.amount = first;
      else if (
        slot.param === 'duration_ms' &&
        first === statusOf(String(params.status))?.duration_ms
      )
        delete params.duration_ms;
      else if (slot.param === 'potency' && first === 100) delete params.potency;
      else params[slot.param] = first;
      return { ...e, params };
    });
    set({ effects, levels: clearColumn(row.levels, slot.column) });
  };
  const setEffect = (i: number, params: Record<string, unknown>) =>
    set({ effects: row.effects.map((e, j) => (j === i ? { ...e, params } : e)) });
  const addEffect = (type: string) =>
    set({
      effects: [...row.effects, { type, params: { amount: 0, formula: '' } }],
      targeting:
        row.targeting.filter === 'enemy' ? { ...row.targeting, filter: 'ally' } : row.targeting,
      damage: { ...row.damage, percent: 0 },
    });
  const removeEffect = (i: number) =>
    set({ effects: row.effects.filter((_, j) => j !== i), levels: levelsWithout((j) => j === i) });

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      // Each number a level sets reads its column; the table has no more rows than levels.
      const bound = bindSlots(row, slots);
      const next = { ...bound, levels: fitLevels(bound.levels, bound.max_level) };
      if (name.trim()) {
        next.name = next.name || `skills.skill.${row.id}.name`;
        if (strings.textOf(next.name) !== name) await strings.put(next.name, name);
      }
      if (description.trim()) {
        next.description = next.description || `skills.skill.${row.id}.description`;
        if (strings.textOf(next.description) !== description) {
          await strings.put(next.description, description);
        }
      }
      for (const [key, edited] of Object.entries(statusEdits)) {
        const stored = statuses.get(key);
        if (!stored && !fresh.includes(key)) continue;
        // A new status gets a name from the skill's, so the buff bar and tooltips have one.
        const made =
          stored || !name.trim()
            ? edited
            : { ...edited, name: edited.name || `${STATUS_TYPE}.${key}.name` };
        if (!stored && name.trim() && made.name) await strings.put(made.name, name);
        const saved = await editorApi.put<{ row: Status; revision: number }>(
          `/content/${STATUS_TYPE}/${key}`,
          { row: made, revision: stored?.revision ?? 0 },
        );
        setStatuses((m) => new Map(m).set(key, { key, row: saved.row, revision: saved.revision }));
      }
      setStatusEdits({});
      setFresh([]);
      const saved = await editorApi.put<{ row: Skill; revision: number }>(
        `/content/${TYPE}/${row.id}`,
        { row: next, revision },
      );
      setRow(saved.row);
      markSaved(saved.row);
      setMessage({ kind: 'ok', text: 'Saved. Publish to put it in the game.' });
      onSaved(saved.row, saved.revision);
    } catch (err) {
      const text =
        err instanceof ApiError && err.code === 'conflict'
          ? 'Someone else saved this skill since you opened it. Open it again to see theirs.'
          : errorText(err);
      setMessage({ kind: 'error', text });
    } finally {
      setBusy(false);
    }
  };

  const fields = schema.schema.fields;
  const categories = (fields.category as Extract<FieldSpec, { kind: 'enum' }> | undefined)?.values;
  const filters = ['enemy', 'ally', 'party', 'any', 'self'];
  const merged = { ...row, name: name || row.name };
  // As the server decides: only a skill at enemies (not a dash) can need a target; on unless
  // it is a ground skill (a zone), a teleport, a toggle or a transformation.
  const transforms = !!row.transform.status || row.transform.replaces.length > 0;
  const atEnemies =
    row.targeting.filter === 'enemy' &&
    row.movement.kind !== 'dash' &&
    row.category !== 'toggle' &&
    !transforms;
  // A projectile never hits its own caster, so its box is shown off and cannot be ticked.
  const projectile = row.spawn.kind === 'projectile';
  const needsTarget =
    typeof row.targeting.needs_target === 'boolean'
      ? row.targeting.needs_target
      : row.spawn.kind !== 'zone' &&
        row.movement.kind === 'none' &&
        row.category !== 'toggle' &&
        !row.transform.status &&
        row.transform.replaces.length === 0;
  return (
    <section className="item-editor" aria-label={isNew ? 'Skill creator' : `Skill ${row.id}`}>
      <header className="item-head">
        {row.icon ? <ItemIcon icon={row.icon} size={64} /> : null}
        <div>
          <h2>{isNew ? 'New skill' : name || `Skill ${row.id}`}</h2>
          <span className="muted">
            #{row.id} · {kindOf(merged)}
          </span>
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
            aria-label="Skill name"
            value={name}
            disabled={!canEdit}
            placeholder="What players see"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Description
          <textarea
            aria-label="Skill description"
            rows={3}
            value={description}
            disabled={!canEdit}
            placeholder="The tooltip's text"
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="item-row">
          <label>
            Category
            <select
              aria-label="Skill category"
              value={row.category}
              disabled={!canEdit}
              onChange={(e) => set({ category: e.target.value })}
            >
              {(categories ?? ['active', 'passive', 'buff', 'toggle']).map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label>
            Target
            <select
              aria-label="Skill target"
              value={row.targeting.filter}
              disabled={!canEdit}
              onChange={(e) => set({ targeting: { ...row.targeting, filter: e.target.value } })}
            >
              {filters.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          {atEnemies && (
            <label title="Off: the skill can be used with nobody to aim at (when the game requires a target).">
              <input
                type="checkbox"
                aria-label="Skill needs a target"
                checked={needsTarget}
                disabled={!canEdit}
                onChange={(e) =>
                  set({ targeting: { ...row.targeting, needs_target: e.target.checked } })
                }
              />{' '}
              Needs a target
            </label>
          )}
          {row.targeting.filter === 'ally' && (
            <label
              title={
                projectile
                  ? 'A projectile cannot hit its caster: it goes to the nearest friend it can hit.'
                  : 'A skill for one friend goes to you when no friend is selected. Off: it goes to the nearest friend it can hit, and does nothing when there is none.'
              }
            >
              <input
                type="checkbox"
                aria-label="Skill can be used on yourself"
                checked={!projectile && row.targeting.can_target_self !== false}
                disabled={!canEdit || projectile}
                onChange={(e) =>
                  set({ targeting: { ...row.targeting, can_target_self: e.target.checked } })
                }
              />{' '}
              Can be used on yourself
            </label>
          )}
          <Num
            label="Skill range"
            value={row.targeting.range}
            disabled={!canEdit}
            onChange={(range) => set({ targeting: { ...row.targeting, range } })}
          />
          <label>
            Job
            <select
              aria-label="Skill job"
              value={row.job}
              disabled={!canEdit}
              onChange={(e) => set({ job: Number(e.target.value) })}
            >
              {[...new Set([row.job, ...jobs.map((j) => j.id)])].map((id) => {
                const j = jobs.find((x) => x.id === id);
                const text = j?.name ? (strings.textOf(j.name) ?? j.name) : '';
                return (
                  <option key={id} value={id}>
                    #{id} {text || (id === 0 ? 'Beginner' : 'unnamed job')}
                  </option>
                );
              })}
            </select>
          </label>
          <label
            title={
              row.book || row.lend_only
                ? `Off: this skill is ${row.book ? 'taught by its skill book' : 'only lent by a trial'}.`
                : 'On: every character of this job has it in the skill window from the start (or from reaching the job), at level 0, ready for points. Off: it shows once it can be raised.'
            }
          >
            <input
              type="checkbox"
              aria-label="Skill learned from the start"
              checked={Boolean(row.learned) && !row.book && !row.lend_only}
              disabled={!canEdit || Boolean(row.book) || Boolean(row.lend_only)}
              onChange={(e) => set({ learned: e.target.checked })}
            />{' '}
            Learned from the start
          </label>
        </div>
      </fieldset>

      <fieldset className="item-section">
        <legend>Damage</legend>
        <p className="hint">
          What each hit does to an enemy, as a percent of the weapon’s damage (100 is a plain hit, 0
          deals none and only runs the effects). Allies are never damaged.
        </p>
        <div className="item-row">
          <Num
            label="Skill damage percent"
            value={
              row.damage.percent ?? (['ally', 'party'].includes(row.targeting.filter) ? 0 : 100)
            }
            disabled={!canEdit}
            onChange={(percent) => set({ damage: { ...row.damage, percent } })}
          />
          <Num
            label="Skill hits"
            value={Number(row.damage.hits ?? 1)}
            min={1}
            disabled={!canEdit}
            onChange={(hits) => set({ damage: { ...row.damage, hits: Math.max(1, hits) } })}
          />
          <label>
            Kind
            <select
              aria-label="Skill damage kind"
              value={String(row.damage.kind ?? 'weapon')}
              disabled={!canEdit}
              onChange={(e) => set({ damage: { ...row.damage, kind: e.target.value } })}
            >
              <option value="weapon">the weapon’s</option>
              <option value="physical">physical</option>
              <option value="magic">magic</option>
            </select>
          </label>
        </div>
      </fieldset>

      <fieldset className="item-section">
        <legend>Cost and timing</legend>
        <div className="item-row">
          <Num
            label="Skill MP cost"
            value={row.cost.mp}
            disabled={!canEdit}
            onChange={(mp) => set({ cost: { ...row.cost, mp } })}
          />
          <Num
            label="Skill cooldown"
            value={row.timing.cooldown_ms}
            disabled={!canEdit}
            onChange={(cooldown_ms) => set({ timing: { ...row.timing, cooldown_ms } })}
          />
          <Num
            label="Skill cast time"
            value={row.casting.windup_ms}
            disabled={!canEdit}
            onChange={(windup_ms) => set({ casting: { ...row.casting, windup_ms } })}
          />
        </div>
        <p className="hint">
          Cooldown and cast time are in milliseconds. Levels below can change them at each level.
        </p>
      </fieldset>

      <fieldset className="item-section">
        <legend>Heals and shields</legend>
        <p className="hint">
          A heal or shield is its amount plus its formula. In a formula, heal_power is the caster’s
          Heal power stat, skill_level the level it is cast at, level the caster’s level,
          target_max_hp the target’s HP, and c.stat(key) any stat of the caster.
        </p>
        {heals.length === 0 && <p className="muted">This skill does not heal or shield.</p>}
        {heals.map(({ e, i }, n) => {
          const label = `${e.type === HEAL ? 'Heal' : 'Shield'} ${n + 1}`;
          const slot = slotOf(i, 'amount');
          const byLevel = perLevel(slot);
          return (
            <div key={i} className="item-row" role="group" aria-label={label}>
              <strong>{label}</strong>
              <Num
                label={`${label} amount`}
                value={
                  byLevel && slot
                    ? valueAt(row.levels, slot.column, 1, slot.base)
                    : Number(effective.effects[i]?.params.amount ?? 0) || 0
                }
                disabled={!canEdit || byLevel}
                onChange={(amount) => setEffect(i, { ...e.params, amount })}
              />
              {slot && (
                <label className="check">
                  <input
                    type="checkbox"
                    aria-label={`${label} amount changes per level`}
                    checked={byLevel}
                    disabled={!canEdit}
                    onChange={(ev) => setPerLevel(slot, ev.target.checked)}
                  />
                  Changes per level (in Levels)
                </label>
              )}
              {e.type === HEAL && (
                <>
                  <Num
                    label={`${label} percent of max HP`}
                    value={Number(e.params.percent ?? 0)}
                    disabled={!canEdit}
                    onChange={(percent) => setEffect(i, { ...e.params, percent })}
                  />
                  <Num
                    label={`${label} over ms`}
                    value={Number(e.params.over_ms ?? 0)}
                    disabled={!canEdit}
                    onChange={(over_ms) => setEffect(i, { ...e.params, over_ms })}
                  />
                </>
              )}
              <div className="wide">
                <label htmlFor={`skill-effect-${i}-formula`}>{label} formula</label>
                <FormulaInput
                  id={`skill-effect-${i}-formula`}
                  context={POWER}
                  value={String(e.params.formula ?? '')}
                  readOnly={!canEdit}
                  onChange={(formula) => setEffect(i, { ...e.params, formula })}
                />
              </div>
              {canEdit && (
                <button type="button" className="small" onClick={() => removeEffect(i)}>
                  Remove
                </button>
              )}
            </div>
          );
        })}
        {canEdit && (
          <div className="item-row">
            <button type="button" className="small" onClick={() => addEffect(HEAL)}>
              Add a heal
            </button>
            <button type="button" className="small" onClick={() => addEffect(SHIELD)}>
              Add a shield
            </button>
          </div>
        )}
      </fieldset>

      <fieldset className="item-section">
        <legend>Heal power and Tick power</legend>
        <p className="hint">
          The caster stat this skill’s heals and shields grow with (heal_power), and the one its
          damage and heal ticks grow with (tick_power). Empty uses the game’s own, Spirit in the
          opening game.
        </p>
        <div className="item-row">
          {(
            [
              ['Heal power stat', 'heal_stat'],
              ['Tick power stat', 'tick_stat'],
            ] as const
          ).map(([label, key]) => (
            <label key={key}>
              {label}
              <select
                aria-label={label}
                value={row.power[key]}
                disabled={!canEdit}
                onChange={(e) => set({ power: { ...row.power, [key]: e.target.value } })}
              >
                <option value="">The game’s own</option>
                {stats.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="item-section">
        <legend>Statuses it puts on</legend>
        <p className="hint">
          A damage over time hurts the target every tick; a buff raises the caster’s stats for a
          while. Tick damage can grow with the Tick power stat through its formula. Its length, and
          a buff’s amount (a percent of its stats: 150 gives half again), can change at each level
          in Levels.
        </p>
        {applied.length === 0 && <p className="muted">This skill puts no status on anyone.</p>}
        {applied.map((key) => {
          const s = statusOf(key)!;
          // The first entry that puts it on: its length and amount can change per level (E19).
          const entry = row.effects.findIndex((e) => e.type === APPLY && e.params.status === key);
          const growing = [
            [slotOf(entry, 'duration_ms'), 'length'],
            [slotOf(entry, 'potency'), 'amount'],
          ] as const;
          return (
            <div key={key} className="item-row" role="group" aria-label={`Status ${key}`}>
              <strong>Status {key}</strong>
              <Num
                label={`${key} lasts (seconds)`}
                value={s.duration_ms / 1000}
                min={1}
                step={0.5}
                disabled={!canEdit}
                onChange={(sec) =>
                  editStatus(key, { duration_ms: Math.max(1, Math.round(sec * 1000)) })
                }
              />
              <div className="level-switches">
                {growing.map(([slot, what]) =>
                  slot ? (
                    <label key={what} className="check">
                      <input
                        type="checkbox"
                        aria-label={`${key} ${what} changes per level`}
                        checked={perLevel(slot)}
                        disabled={!canEdit}
                        onChange={(ev) => setPerLevel(slot, ev.target.checked)}
                      />
                      {what === 'length' ? 'Length' : 'Amount'} changes per level (in Levels)
                    </label>
                  ) : null,
                )}
              </div>
              <Num
                label={`${key} tick every (ms)`}
                value={s.tick_ms}
                disabled={!canEdit}
                onChange={(tick_ms) => editStatus(key, { tick_ms })}
              />
              <Num
                label={`${key} damage per tick`}
                value={s.tick_damage}
                disabled={!canEdit}
                onChange={(tick_damage) => editStatus(key, { tick_damage })}
              />
              <div className="wide">
                <label htmlFor={`skill-status-${key}-damage`}>{key} damage tick formula</label>
                <FormulaInput
                  id={`skill-status-${key}-damage`}
                  context={TICK}
                  value={s.tick_damage_formula}
                  readOnly={!canEdit}
                  onChange={(tick_damage_formula) => editStatus(key, { tick_damage_formula })}
                />
              </div>
              <Num
                label={`${key} heal per tick`}
                value={s.tick_heal}
                disabled={!canEdit}
                onChange={(tick_heal) => editStatus(key, { tick_heal })}
              />
              <div className="wide">
                <label htmlFor={`skill-status-${key}-heal`}>{key} heal tick formula</label>
                <FormulaInput
                  id={`skill-status-${key}-heal`}
                  context={TICK}
                  value={s.tick_heal_formula}
                  readOnly={!canEdit}
                  onChange={(tick_heal_formula) => editStatus(key, { tick_heal_formula })}
                />
              </div>
              {s.modifiers.map((m, i) => (
                <div
                  key={i}
                  className="wide item-row"
                  role="group"
                  aria-label={`${key} stat ${i + 1}`}
                >
                  <label>
                    Stat it changes
                    <select
                      aria-label={`${key} stat ${i + 1} name`}
                      value={m.stat}
                      disabled={!canEdit}
                      onChange={(e) => setModifier(key, i, { stat: e.target.value })}
                    >
                      {[...new Set([m.stat, ...stats])].map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    How
                    <select
                      aria-label={`${key} stat ${i + 1} how`}
                      value={m.stage}
                      disabled={!canEdit}
                      onChange={(e) => setModifier(key, i, { stage: e.target.value })}
                    >
                      <option value="flat">adds</option>
                      <option value="percent">adds percent</option>
                      <option value="multiplier">multiplies</option>
                    </select>
                  </label>
                  <Num
                    label={`${key} stat ${i + 1} amount`}
                    value={m.value}
                    disabled={!canEdit}
                    min={-100000}
                    onChange={(value) => setModifier(key, i, { value })}
                  />
                  {canEdit && (
                    <button
                      type="button"
                      className="small"
                      onClick={() =>
                        editStatus(key, { modifiers: s.modifiers.filter((_, j) => j !== i) })
                      }
                    >
                      Remove stat
                    </button>
                  )}
                </div>
              ))}
              {canEdit && s.category !== 'damage_over_time' && stats.length > 0 && (
                <button
                  type="button"
                  className="small"
                  onClick={() =>
                    editStatus(key, {
                      modifiers: [...s.modifiers, { stat: stats[0]!, stage: 'flat', value: 10 }],
                    })
                  }
                >
                  Add a stat to {key}
                </button>
              )}
              <div className="wide">
                <FieldGroup
                  title={`How ${key} behaves`}
                  hint="Stacking, who can remove it, its damage's kind, an aura it spreads, and when it ends."
                  keys={STATUS_MORE}
                  fields={statusFields}
                  row={s as unknown as Record<string, unknown>}
                  readOnly={!canEdit}
                  onChange={(k, v) => editStatus(key, { [k]: v } as Partial<Status>)}
                />
              </div>
              {canEdit && (
                <button type="button" className="small" onClick={() => removeStatus(key)}>
                  Take {key} off this skill
                </button>
              )}
            </div>
          );
        })}
        {canEdit && (
          <div className="item-row">
            <button type="button" className="small" onClick={() => addStatus('dot')}>
              Add a damage over time
            </button>
            <button type="button" className="small" onClick={() => addStatus('buff')}>
              Add a buff
            </button>
          </div>
        )}
      </fieldset>

      <fieldset className="item-section">
        <legend>Revive</legend>
        <p className="hint">
          Wakes a fallen friend in reach where they lie, with this share of their HP (0 is not a
          revive). The target must be an ally or party skill.
        </p>
        <Num
          label="Revive share"
          value={row.revive.hp_percent}
          disabled={!canEdit}
          onChange={(hp_percent) =>
            set({
              revive: { hp_percent: Math.min(100, hp_percent) },
              ...(hp_percent > 0 && !['ally', 'party'].includes(row.targeting.filter)
                ? { targeting: { ...row.targeting, filter: 'ally' } }
                : {}),
            })
          }
        />
      </fieldset>

      <LevelsTable
        row={row}
        slots={slots}
        statusName={statusName}
        revives={revivesSomewhere(row)}
        canEdit={canEdit}
        onLevels={(levels) => set({ levels })}
        onMaxLevel={(max_level) => set({ max_level })}
      />

      <FieldGroup
        title="Learning it"
        hint="Its highest level, the SP each level costs, the character level it needs, and the skills to learn first."
        keys={['master_level', 'sp_per_level', 'required_level', 'prerequisites']}
        fields={fields}
        row={row as unknown as Record<string, unknown>}
        readOnly={!canEdit}
        onChange={(k, v) => set({ [k]: v } as Partial<Skill>)}
      />

      <Preview skill={effective} statuses={statuses} edits={statusEdits} />

      <details className="item-section">
        <summary>Every field</summary>
        <p className="hint">All of the skill, as the game stores it.</p>
        {Object.entries(fields)
          .filter(([k]) => k !== 'id')
          .map(([k, spec]) => (
            <Field
              key={k}
              name={k}
              path={k}
              spec={spec}
              value={row[k]}
              readOnly={!canEdit}
              onChange={(v) => set({ [k]: v } as Partial<Skill>)}
            />
          ))}
      </details>

      {canEdit && (
        <div className="actions sticky">
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            {isNew ? 'Create skill' : 'Save skill'}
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

/** One line of the preview: what it is and the number the server worked out. */
interface Line {
  id: string;
  text: string;
}

/**
 * "What it does" at a chosen skill level and Spirit. The numbers come from the server’s
 * formula check (`/formulas/check`) with the chosen values; the page does no maths on a
 * formula.
 */
function Preview({
  skill,
  statuses,
  edits,
}: {
  skill: Skill;
  statuses: Map<string, Stored<Status>>;
  edits: Record<string, Status>;
}) {
  const [level, setLevel] = useState(1);
  const [spirit, setSpirit] = useState(10);
  const [lines, setLines] = useState<Line[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const at = Math.min(Math.max(1, level), Math.max(1, skill.max_level));

  // What the preview shows depends on the skill's own settings, so it reruns as they change.
  const input = JSON.stringify({ skill, edits, at, spirit });
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      const row = levelRow(skill.levels, at);
      const run = async (context: string, source: string, heal: boolean): Promise<number> => {
        if (!source.trim()) return 0;
        const power = heal ? skill.power.heal_stat : skill.power.tick_stat;
        const report = await editorApi.post<FormulaReport>('/formulas/check', {
          context,
          source,
          test: {
            variables: {
              heal_power: spirit,
              tick_power: spirit,
              skill_level: at,
              level: at,
            },
            keys: { 'c.stat': { spirit, ...(power ? { [power]: spirit } : {}) } },
          },
        });
        if (report.errors.length > 0) throw new Error(report.errors[0]!.message);
        return typeof report.value === 'number' ? report.value : 0;
      };
      const work = async () => {
        const out: Line[] = [];
        for (const [i, e] of skill.effects.entries()) {
          if (e.type === HEAL || e.type === SHIELD) {
            const extra = await run(POWER, String(e.params.formula ?? ''), true);
            const total = Math.round(bound(e.params.amount, row) + Math.max(0, extra));
            const percent = Number(e.params.percent ?? 0);
            const over = Number(e.params.over_ms ?? 0);
            out.push({
              id: `${e.type === HEAL ? 'heal' : 'shield'}-${i}`,
              text:
                e.type === HEAL
                  ? `Heals ${total} HP${percent ? ` and ${percent}% of the target’s maximum` : ''}${over ? ` over ${over / 1000} s` : ''}`
                  : `Shields ${total} damage`,
            });
          } else if (e.type === APPLY && typeof e.params.status === 'string') {
            const key = e.params.status;
            const s = edits[key] ?? statuses.get(key)?.row;
            if (!s) continue;
            const damage = s.tick_damage + (await run(TICK, s.tick_damage_formula, false));
            const heal = s.tick_heal + (await run(TICK, s.tick_heal_formula, false));
            // The level's length and amount (E19) over the status's own.
            const length =
              e.params.duration_ms === undefined ? s.duration_ms : bound(e.params.duration_ms, row);
            const potency = e.params.potency === undefined ? 100 : bound(e.params.potency, row);
            if (damage > 0) {
              out.push({
                id: `tick-damage-${key}`,
                text: `${key}: ${Math.round(damage)} damage a tick`,
              });
            }
            if (s.modifiers.length > 0) {
              out.push({
                id: `modifiers-${key}`,
                text: `${key}: ${s.modifiers
                  .map((m) => {
                    const v = scaled(m, potency);
                    return `${m.stage === 'multiplier' ? 'x' : v >= 0 ? '+' : ''}${v}${m.stage === 'percent' ? '%' : ''} ${m.stat}`;
                  })
                  .join(', ')} for ${length / 1000} s`,
              });
            }
            if (heal > 0) {
              out.push({
                id: `tick-heal-${key}`,
                text: `${key}: heals ${Math.round(heal)} a tick`,
              });
            }
          }
        }
        const share = revivesAt(skill, at);
        if (share > 0) {
          out.push({
            id: 'revive',
            text: `Wakes a fallen ally with ${Math.round(share)}% of their HP`,
          });
        }
        return out;
      };
      work()
        .then((out) => {
          if (!live) return;
          setLines(out);
          setProblem(null);
        })
        .catch((err: unknown) => live && setProblem(errorText(err)));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [input]);

  return (
    <fieldset className="item-section" aria-label="What it does">
      <legend>What it does</legend>
      <div className="item-row">
        <Num
          label="Preview skill level"
          value={level}
          min={1}
          disabled={false}
          onChange={setLevel}
        />
        <Num label="Preview Spirit" value={spirit} disabled={false} onChange={setSpirit} />
      </div>
      <p className="hint">
        Worked out by the server from the formulas as they are typed; Spirit stands for the Heal
        power and Tick power stats.
      </p>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {lines.length === 0 && !problem && (
        <p className="muted">Nothing to show: no heal, shield, status tick or revive.</p>
      )}
      <ul className="preview-lines" aria-live="polite">
        {lines.map((l) => (
          <li key={l.id} data-preview={l.id}>
            {l.text}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

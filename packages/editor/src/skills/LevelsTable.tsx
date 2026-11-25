import { useState } from 'react';
import {
  ALWAYS_SHOWN,
  CAST_COLUMNS,
  columnNameKey,
  effectColumn,
  inSeconds,
  plainNumber,
  type CastColumn,
} from '@mmorpg/module-skills/columns';
import { useStrings } from '../events/DialogText.js';
import {
  castBase,
  clearColumn,
  fillColumn,
  fillValues,
  fromShown,
  hasColumn,
  referencedColumns,
  setCell,
  toShown,
  valueAt,
  type Fill,
  type LevelRow,
  type SkillLike,
  type Slot,
} from './levels.js';

/** One column of the table. */
interface Column {
  key: string;
  /** The plain name, from the Text table (`skills.column.<key>`). */
  label: string;
  /** What it belongs to: the status or the heal a slot column sets. */
  of?: string;
  /** Level 1's value when no level sets one; none for a column only a row names. */
  base?: number;
  removable: boolean;
}

/** The Fill helper's fields as typed. */
interface FillForm {
  key: string;
  start: string;
  change: string;
  how: Fill['how'];
  stop: string;
}

/**
 * The Skills tab's "Levels" section (E19, owner: "adding skill levels dont allow you to add do
 * anything at skill levels"): a row per level, 1 to the skill's levels, and a column for each
 * number a level can change, by its plain name. An empty cell keeps the number of the level
 * above, shown grey; level 1's grey number is the skill's own. "Fill" sets level 1 and a
 * change per level down a column; "Add a column" offers every other number a cast reads.
 * Times show in seconds and are kept in milliseconds. Many columns scroll inside the table.
 */
export function LevelsTable({
  row,
  slots,
  statusName,
  revives,
  canEdit,
  onLevels,
  onMaxLevel,
}: {
  row: SkillLike;
  slots: readonly Slot[];
  /** A status's name as the editor shows it. */
  statusName(key: string): string;
  /** The skill wakes the fallen at some level: its revive share has a column. */
  revives: boolean;
  canEdit: boolean;
  onLevels(levels: LevelRow[]): void;
  onMaxLevel(levels: number): void;
}) {
  const strings = useStrings();
  const [extra, setExtra] = useState<string[]>([]);
  const [fill, setFill] = useState<FillForm | null>(null);
  const levels = row.levels;
  const max = Math.max(1, row.max_level);

  const name = (key: string): string => {
    const k = columnNameKey(key);
    const text = strings.textOf(k.key);
    if (text === undefined) return key;
    return text.replace(/\{n\}/g, String(k.params?.n ?? ''));
  };
  const named = (key: string) => strings.textOf(columnNameKey(key).key) !== undefined;
  const referenced = new Set(referencedColumns(row));
  const heals = row.effects.flatMap((e, i) =>
    e.type === 'combat.heal' || e.type === 'combat.shield' ? [i] : [],
  );

  const columns: Column[] = [];
  const seen = new Set<string>();
  const push = (c: Column) => {
    if (seen.has(c.key)) return;
    seen.add(c.key);
    columns.push(c);
  };
  const cast = (key: CastColumn, removable: boolean) =>
    push({ key, label: name(key), base: castBase(row, key), removable });
  for (const key of ALWAYS_SHOWN) cast(key, false);
  for (const s of slots) {
    const piece = s.param === 'duration_ms' ? 'ms' : s.param === 'potency' ? 'percent' : 'amount';
    const n = heals.indexOf(s.effect) + 1;
    push({
      key: s.column,
      label: named(s.column) ? name(s.column) : name(effectColumn(s.kind, 1, piece)),
      of:
        s.status !== undefined
          ? statusName(s.status)
          : `${s.kind === 'heal' ? 'Heal' : 'Shield'} ${n}`,
      base: s.base,
      removable: false,
    });
  }
  if (revives) cast('revive_percent', false);
  for (const key of CAST_COLUMNS) {
    if (hasColumn(levels, key) || extra.includes(key)) cast(key, !referenced.has(key));
  }
  const others = new Set([...referenced, ...levels.flatMap((r) => Object.keys(r))]);
  for (const key of [...others].sort()) {
    push({ key, label: name(key), removable: !referenced.has(key) });
  }
  const offered = CAST_COLUMNS.filter((k) => !seen.has(k));

  const shownText = (key: string, value: number | undefined) =>
    value === undefined ? '' : plainNumber(toShown(key, value));
  const heading = (c: Column) => `${c.label}${inSeconds(c.key) ? ' (s)' : ''}`;

  const openFill = (c: Column) => {
    const first = valueAt(levels, c.key, 1, c.base ?? 0);
    setFill({ key: c.key, start: shownText(c.key, first), change: '0', how: 'add', stop: '' });
  };
  const applyFill = () => {
    if (!fill) return;
    const seconds = inSeconds(fill.key) && fill.how === 'add';
    const spec: Fill = {
      start: fromShown(fill.key, Number(fill.start) || 0),
      change: (Number(fill.change) || 0) * (seconds ? 1000 : 1),
      how: fill.how,
      ...(fill.stop.trim() === '' ? {} : { stop: fromShown(fill.key, Number(fill.stop) || 0) }),
    };
    onLevels(fillColumn(levels, fill.key, fillValues(fill.key, spec, max)));
    setFill(null);
  };
  const filling = fill ? columns.find((c) => c.key === fill.key) : undefined;

  return (
    <fieldset className="item-section levels-section" aria-label="Levels">
      <legend>Levels</legend>
      <p className="hint">
        What each level of the skill changes. An empty cell keeps the number of the level above,
        shown grey; level 1’s grey numbers are the skill’s own, set above. Fill sets level 1 and a
        change for each level after it. Times are in seconds.
      </p>
      <div className="item-row">
        <label>
          Skill levels
          <input
            aria-label="Skill levels"
            type="number"
            min={1}
            value={row.max_level}
            disabled={!canEdit}
            onChange={(e) => onMaxLevel(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
          />
        </label>
        {canEdit && (
          <label>
            Add a column
            <select
              aria-label="Add a column"
              value=""
              onChange={(e) => {
                const key = e.target.value;
                if (key) setExtra((x) => [...x, key]);
              }}
            >
              <option value="">Choose…</option>
              {offered.map((k) => (
                <option key={k} value={k}>
                  {name(k)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="level-table-wrap">
        <table className="level-table">
          <thead>
            <tr>
              <th scope="col" className="level-number">
                Level
              </th>
              {columns.map((c) => (
                <th key={c.key} scope="col" data-column={c.key}>
                  <span className="level-head">{heading(c)}</span>
                  {c.of && <span className="level-of muted">{c.of}</span>}
                  {canEdit && (
                    <span className="level-tools">
                      <button
                        type="button"
                        className="small"
                        aria-label={`Fill ${heading(c)}${c.of ? ` of ${c.of}` : ''}`}
                        onClick={() => openFill(c)}
                      >
                        Fill
                      </button>
                      {c.removable && (
                        <button
                          type="button"
                          className="small"
                          aria-label={`Remove ${heading(c)}`}
                          title="Take this column out of every level"
                          onClick={() => {
                            onLevels(clearColumn(levels, c.key));
                            setExtra((x) => x.filter((k) => k !== c.key));
                            if (fill?.key === c.key) setFill(null);
                          }}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: max }, (_, i) => i + 1).map((level) => (
              <tr key={level} data-level={level}>
                <th scope="row" className="level-number">
                  {level}
                </th>
                {columns.map((c) => {
                  const own = levels[level - 1]?.[c.key];
                  const above =
                    level === 1 ? c.base : valueAt(levels, c.key, level - 1, c.base ?? NaN);
                  return (
                    <td key={c.key}>
                      <input
                        type="number"
                        step="any"
                        aria-label={`${heading(c)}${c.of ? ` of ${c.of}` : ''}, level ${level}`}
                        value={shownText(c.key, own)}
                        placeholder={
                          above === undefined || Number.isNaN(above) ? '' : shownText(c.key, above)
                        }
                        disabled={!canEdit}
                        onChange={(e) => {
                          const v = e.target.value;
                          onLevels(
                            setCell(
                              levels,
                              level,
                              c.key,
                              v === '' ? undefined : fromShown(c.key, Number(v)),
                            ),
                          );
                        }}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {fill && filling && (
        <div className="item-row level-fill" role="group" aria-label="Fill a column">
          <strong className="wide">
            Fill {heading(filling)}
            {filling.of ? ` of ${filling.of}` : ''}
          </strong>
          <label>
            Level 1
            <input
              aria-label="Fill level 1"
              type="number"
              step="any"
              value={fill.start}
              onChange={(e) => setFill({ ...fill, start: e.target.value })}
            />
          </label>
          <label>
            Change per level
            <input
              aria-label="Fill change per level"
              type="number"
              step="any"
              value={fill.change}
              onChange={(e) => setFill({ ...fill, change: e.target.value })}
            />
          </label>
          <label>
            How
            <select
              aria-label="Fill how"
              value={fill.how}
              onChange={(e) => setFill({ ...fill, how: e.target.value as Fill['how'] })}
            >
              <option value="add">adds this number</option>
              <option value="percent">adds this percent of the level above</option>
            </select>
          </label>
          <label>
            Stop at
            <input
              aria-label="Fill stop at"
              type="number"
              step="any"
              placeholder="no limit"
              value={fill.stop}
              onChange={(e) => setFill({ ...fill, stop: e.target.value })}
            />
          </label>
          <button type="button" className="primary small" onClick={applyFill}>
            Fill the column
          </button>
          <button type="button" className="small" onClick={() => setFill(null)}>
            Cancel
          </button>
        </div>
      )}
    </fieldset>
  );
}

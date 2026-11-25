import { useEffect, useMemo, useRef, useState } from 'react';
import { Split } from '../ui/Split.js';
import { EDITOR_SIZE, NAV_SIZE } from '../ui/sizes.js';
import { call, editorApi, errorText } from '../api.js';
import { RowEditor, type TypeSchema } from '../RowEditor.js';

interface Job {
  id: number;
  name: string;
  tier: number;
  parent: number | null;
}

interface StatRange {
  key: string;
  job: number;
  stat: string;
  min: number;
  max: number;
}

type Draft<T> = { key: string; row: T; revision: number };

/** A skill as the job screen needs it: its name and the job whose window tab it sits in. */
interface SkillLine {
  id: number;
  name: string;
  job: number;
  category: string;
  max_level: number;
}

interface Spread {
  min: number;
  avg: number;
  max: number;
}

interface Preview {
  lineage: { id: number; name: string; tier: number; at: number }[];
  stats: string[];
  levels: {
    level: number;
    job: number;
    expToNext: number;
    totalExp: number;
    ap: number;
    stats: Record<string, Spread>;
  }[];
}

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** The game's text for string keys, in the browser's language with the default as fallback. */
function useStrings(): Record<string, string> {
  const [strings, setStrings] = useState<Record<string, string>>({});
  useEffect(() => {
    const locale = navigator.language.split('-')[0] || 'en';
    call<{ strings: Record<string, string> }>('GET', `/strings/${locale}`)
      .then((r) => setStrings(r.strings))
      .catch(() => {});
  }, []);
  return strings;
}

/**
 * One stat's range. Both values are kept here and saved together when a field is left, one
 * save after another with the revision the last one returned, so quick edits never conflict.
 */
function RangeRow({
  type,
  label,
  draft,
  onChanged,
  onError,
}: {
  type: string;
  label: string;
  draft: Draft<StatRange>;
  onChanged(): void;
  onError(text: string): void;
}) {
  const { row } = draft;
  const [values, setValues] = useState({ min: String(row.min), max: String(row.max) });
  const revision = useRef(draft.revision);
  const saved = useRef({ min: row.min, max: row.max });
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    revision.current = Math.max(revision.current, draft.revision);
  }, [draft.revision]);

  const save = () => {
    const min = Number(values.min);
    const max = Number(values.max);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return;
    queue.current = queue.current.then(async () => {
      if (saved.current.min === min && saved.current.max === max) return;
      try {
        const r = await editorApi.put<{ revision: number }>(
          `/content/${type}/${encodeURIComponent(row.key)}`,
          { row: { ...row, min, max }, revision: revision.current },
        );
        revision.current = r.revision;
        saved.current = { min, max };
        onChanged();
      } catch (err) {
        onError(errorText(err));
      }
    });
  };

  return (
    <tr data-stat={row.stat}>
      <td className="mono">{row.stat}</td>
      {(['min', 'max'] as const).map((field) => (
        <td key={field}>
          <input
            type="number"
            step="any"
            aria-label={`${label} ${field} of ${row.stat}`}
            value={values[field]}
            onChange={(e) => setValues({ ...values, [field]: e.target.value })}
            onBlur={save}
          />
        </td>
      ))}
      <td>
        <button
          type="button"
          className="small"
          onClick={() =>
            void editorApi
              .del(`/content/${type}/${encodeURIComponent(row.key)}?revision=${revision.current}`)
              .then(onChanged)
              .catch((err: unknown) => onError(errorText(err)))
          }
        >
          Remove
        </button>
      </td>
    </tr>
  );
}

/** A job's per-stat ranges (growth per level, or AP gain per point), edited in place. */
function RangeTable({
  type,
  title,
  job,
  rows,
  statKeys,
  onChanged,
  onError,
}: {
  type: 'classes.growth' | 'classes.ap-gain';
  title: string;
  job: number;
  rows: Draft<StatRange>[];
  statKeys: string[];
  onChanged(): void;
  onError(text: string): void;
}) {
  const mine = rows.filter((r) => r.row.job === job);
  const [adding, setAdding] = useState('');
  const save = (row: StatRange, revision: number) =>
    editorApi
      .put(`/content/${type}/${encodeURIComponent(row.key)}`, { row, revision })
      .then(onChanged)
      .catch((err: unknown) => onError(errorText(err)));
  const free = statKeys.filter((s) => !mine.some((r) => r.row.stat === s));
  const label = type === 'classes.growth' ? 'Growth' : 'AP gain';
  return (
    <section className="range-table" aria-label={title}>
      <h3>{title}</h3>
      <table>
        <thead>
          <tr>
            <th>Stat</th>
            <th>Min</th>
            <th>Max</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {mine.map((draft) => (
            <RangeRow
              key={draft.row.key}
              type={type}
              label={label}
              draft={draft}
              onChanged={onChanged}
              onError={onError}
            />
          ))}
        </tbody>
      </table>
      {free.length > 0 && (
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (!adding) return;
            void save({ key: `${job}.${adding}`, job, stat: adding, min: 0, max: 0 }, 0);
            setAdding('');
          }}
        >
          <select
            aria-label={`${label} stat to add`}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
          >
            <option value="">Add a stat…</option>
            {free.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <button type="submit" className="small" disabled={!adding}>
            Add
          </button>
        </form>
      )}
    </section>
  );
}

/**
 * The class panel (design 6, 5.1): the job tree, a job's form with its growth and AP-gain
 * tables, and the job lived level by level from the drafts, advancements included.
 */
/**
 * The skills of one job (B5.10): the ones that sit in its skill window tab, each with a way
 * to take it out, and a list to add any other skill. A job's skills are paid for with its
 * tier's skill points; new skills are made in the Skills tab, where the job is picked.
 */
function JobSkills({
  job,
  skills,
  text,
  onChanged,
  onError,
}: {
  job: number;
  skills: Draft<SkillLine>[];
  text(key: string): string;
  onChanged(): void;
  onError(text: string): void;
}) {
  const mine = skills.filter((s) => s.row.job === job).sort((a, b) => a.row.id - b.row.id);
  const others = skills.filter((s) => s.row.job !== job).sort((a, b) => a.row.id - b.row.id);
  const label = (s: SkillLine) => text(s.name) || `Skill ${s.id}`;
  const move = async (s: Draft<SkillLine>, to: number) => {
    try {
      await editorApi.put(`/content/skills.skill/${s.row.id}`, {
        row: { ...s.row, job: to },
        revision: s.revision,
      });
      onChanged();
    } catch (err) {
      onError(errorText(err));
    }
  };
  return (
    <section className="job-skills" aria-label="Skills of this job">
      <h3>Skills of this job</h3>
      {mine.length === 0 ? (
        <p className="muted">No skills yet. Add one below, or make one in the Skills tab.</p>
      ) : (
        <ul>
          {mine.map((s) => (
            <li key={s.key} data-skill={s.row.id}>
              {label(s.row)}{' '}
              <span className="muted">
                #{s.row.id} · up to level {s.row.max_level}
              </span>{' '}
              <button type="button" className="small" onClick={() => void move(s, 0)}>
                Take out of this job
              </button>
            </li>
          ))}
        </ul>
      )}
      <label>
        Add a skill
        <select
          aria-label="Add a skill to this job"
          value=""
          onChange={(e) => {
            const picked = skills.find((s) => String(s.row.id) === e.target.value);
            if (picked) void move(picked, job);
          }}
        >
          <option value="">Choose a skill…</option>
          {others.map((s) => (
            <option key={s.key} value={s.row.id}>
              #{s.row.id} {label(s.row)}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

export function ClassesTab() {
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [jobs, setJobs] = useState<Draft<Job>[]>([]);
  const [growth, setGrowth] = useState<Draft<StatRange>[]>([]);
  const [gains, setGains] = useState<Draft<StatRange>[]>([]);
  const [statKeys, setStatKeys] = useState<string[]>([]);
  const [open, setOpen] = useState<number | null | undefined>(undefined);
  const [toLevel, setToLevel] = useState(30);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [skills, setSkills] = useState<Draft<SkillLine>[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const strings = useStrings();
  const text = (key: string) => (key ? (strings[key] ?? key) : '');

  const load = async () => {
    const rows = <T,>(type: string) =>
      editorApi.get<{ rows: Draft<T>[] }>(`/content/${type}`).then((r) => r.rows);
    const [j, g, a, s, sk] = await Promise.all([
      rows<Job>('classes.job'),
      rows<StatRange>('classes.growth'),
      rows<StatRange>('classes.ap-gain'),
      rows<{ key: string }>('characters.stat-def'),
      rows<SkillLine>('skills.skill'),
    ]);
    setSkills(sk);
    setJobs(j);
    setGrowth(g);
    setGains(a);
    setStatKeys(s.map((r) => r.row.key).sort());
    setVersion((v) => v + 1);
  };

  useEffect(() => {
    Promise.all([editorApi.get<TypeSchema>('/types/classes.job/schema'), load()])
      .then(([s]) => setSchema(s))
      .catch((err: unknown) => setError(errorText(err)));
  }, []);

  const children = useMemo(() => {
    const map = new Map<number | null, Job[]>();
    for (const { row } of jobs) {
      const parent = jobs.some((j) => j.row.id === row.parent) ? row.parent : null;
      map.set(
        parent,
        [...(map.get(parent) ?? []), row].sort((a, b) => a.id - b.id),
      );
    }
    return map;
  }, [jobs]);

  useEffect(() => {
    if (typeof open !== 'number') {
      setPreview(null);
      return;
    }
    const timer = setTimeout(() => {
      call<Preview>('POST', '/classes/preview', { job: open, toLevel })
        .then((p) => {
          setPreview(p);
          setError(null);
        })
        .catch((err: unknown) => setError(errorText(err)));
    }, 150);
    return () => clearTimeout(timer);
  }, [open, toLevel, version]);

  if (!schema) return <p className="muted center">{error ?? 'Loading…'}</p>;

  const tree = (parent: number | null): React.ReactNode => {
    const list = children.get(parent);
    if (!list?.length) return null;
    return (
      <ul>
        {list.map((j) => (
          <li key={j.id}>
            <button
              type="button"
              className="job-node"
              aria-label={`Job ${j.id}`}
              title={`#${j.id} ${text(j.name) || 'unnamed'}, tier ${j.tier}`}
              aria-current={open === j.id}
              onClick={() => setOpen(j.id)}
            >
              <span className="muted">#{j.id}</span> {text(j.name) || 'unnamed'}{' '}
              <span className="muted">tier {j.tier}</span>
            </button>
            {tree(j.id)}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <Split id="db.classes" label="job list" size={NAV_SIZE} className="classes-tab">
      <section className="job-tree" aria-label="Jobs">
        <header className="rows-head">
          <h2>Jobs</h2>
          <button type="button" className="primary" onClick={() => setOpen(null)}>
            New job
          </button>
        </header>
        {jobs.length === 0 ? (
          <p className="muted">No jobs yet. Job 0 is the base class.</p>
        ) : (
          tree(null)
        )}
      </section>

      <Split
        id="db.classes.preview"
        label="level preview"
        side="end"
        size={EDITOR_SIZE}
        className="classes-inner"
      >
        <section className="job-detail" aria-label="Job">
          {open !== undefined && (
            <RowEditor
              key={open ?? 'new'}
              type={schema}
              rowKey={open === null ? null : String(open)}
              onChanged={(key) => {
                void load();
                setOpen(key === null ? undefined : Number(key));
              }}
            />
          )}
          {typeof open === 'number' && (
            <div className="job-ranges">
              <RangeTable
                type="classes.growth"
                title="Growth per level"
                job={open}
                rows={growth}
                statKeys={statKeys}
                onChanged={() => void load()}
                onError={setError}
              />
              <RangeTable
                type="classes.ap-gain"
                title="AP gain per point"
                job={open}
                rows={gains}
                statKeys={statKeys}
                onChanged={() => void load()}
                onError={setError}
              />
            </div>
          )}
          {typeof open === 'number' && (
            <JobSkills
              job={open}
              skills={skills}
              text={text}
              onChanged={() => void load()}
              onError={setError}
            />
          )}
          {open === undefined && <p className="muted">Pick a job in the tree.</p>}
        </section>

        <section className="job-preview" aria-label="Level by level">
          <h2>Level by level</h2>
          <p className="hint">From the drafts: growth as average (lowest to highest).</p>
          <label className="inline">
            To level
            <input
              type="number"
              aria-label="To level"
              min={1}
              max={1000}
              value={toLevel}
              onChange={(e) => setToLevel(Math.min(1000, Math.max(1, Number(e.target.value) || 1)))}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {preview && (
            <>
              <p className="lineage" aria-label="Lineage">
                {preview.lineage.map((j, i) => (
                  <span key={j.id}>
                    {i > 0 && ' → '}
                    {text(j.name) || `#${j.id}`} <span className="muted">(level {j.at})</span>
                  </span>
                ))}
              </p>
              <table className="preview-levels" aria-label="Levels">
                <thead>
                  <tr>
                    <th>Lv</th>
                    <th>Job</th>
                    <th>EXP to next</th>
                    <th>AP</th>
                    {preview.stats.map((s) => (
                      <th key={s}>{s}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.levels.map((l) => (
                    <tr key={l.level} data-level={l.level}>
                      <td>{l.level}</td>
                      <td>#{l.job}</td>
                      <td>{l.expToNext}</td>
                      <td>{l.ap}</td>
                      {preview.stats.map((s) => {
                        const v = l.stats[s]!;
                        return (
                          <td key={s} data-stat={s} data-avg={v.avg}>
                            {num(v.avg)}
                            {v.min !== v.max && (
                              <span className="muted">
                                {' '}
                                ({num(v.min)}–{num(v.max)})
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      </Split>
    </Split>
  );
}

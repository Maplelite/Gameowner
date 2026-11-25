import { useEffect, useMemo, useState } from 'react';
import { Split } from '../ui/Split.js';
import { EDITOR_SIZE } from '../ui/sizes.js';
import { editorApi, errorText } from '../api.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { defaultsOf, ItemIcon } from '../items/ItemsTab.js';
import type { TypeSchema } from '../RowEditor.js';
import { RecordForm } from '../database/RecordForm.js';
import { whenLeaving } from '../database/record.js';
import {
  byTier,
  oddsOf,
  slotsOf,
  type Scroll,
  type SlotTable,
  type Support,
  type SupportKind,
} from './odds.js';

/**
 * The Enhancement tab (B6.5): scroll families, scroll slots by gear kind and tier, and
 * support items (protection, luck and the rest), with a preview of the odds at each level.
 * Each row also has "Every field", so nothing is out of reach. The odds shown here are the
 * ones the server rolls; players only ever see the odds of the one item they are about to
 * scroll.
 */

const SCROLL = 'enhancement.scroll';
const SLOTS = 'enhancement.slots';
const SUPPORT = 'enhancement.support';
const ITEM = 'items.item';

interface Stored<T> {
  key: string;
  row: T;
  revision: number;
}
interface Item {
  id: number;
  name: string;
  icon: string;
  kind: string;
  equip_type: string;
  tier: number;
  look: { part: string }[];
  [k: string]: unknown;
}

type Part = 'scrolls' | 'slots' | 'supports';
const PARTS: { id: Part; label: string; about: string }[] = [
  {
    id: 'scrolls',
    label: 'Scroll families',
    about:
      'Scrolls raise one stat of a piece of gear. A family is the scrolls of one stat: the safe ones and the risky ones.',
  },
  {
    id: 'slots',
    label: 'Slots',
    about: 'How many scrolls each kind of gear takes, by its tier.',
  },
  {
    id: 'supports',
    label: 'Support items',
    about:
      'Protection, luck and the like: used up together with a scroll, or alone on a piece of gear.',
  },
];

const KIND_WORDS: Record<SupportKind, string> = {
  protect: 'Protection: a failure does not use a slot',
  luck: 'Luck: adds to the success chance',
  safeguard: 'Safeguard: a failure cannot destroy the gear',
  restore: 'Restoration: gives back a used slot (used alone)',
  reset: 'Reset: takes every scroll off (used alone)',
};

const pct = (n: number) => `${Number(n.toFixed(2))}%`;
const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

export function EnhancementTab({ canEdit }: { canEdit: boolean }) {
  return (
    <StringsProvider>
      <Enhancement canEdit={canEdit} />
    </StringsProvider>
  );
}

function Enhancement({ canEdit }: { canEdit: boolean }) {
  const strings = useStrings();
  const [part, setPart] = useState<Part>('scrolls');
  const [scrolls, setScrolls] = useState<Stored<Scroll>[] | null>(null);
  const [slots, setSlots] = useState<Stored<SlotTable>[] | null>(null);
  const [supports, setSupports] = useState<Stored<Support>[] | null>(null);
  const [items, setItems] = useState<Stored<Item>[]>([]);
  const [stats, setStats] = useState<{ key: string; scrollable: boolean }[]>([]);
  const [schemas, setSchemas] = useState<Record<string, TypeSchema>>({});
  const [error, setError] = useState<string | null>(null);

  const fail = (err: unknown) => setError(errorText(err));
  const load = () => {
    const rows = <T,>(type: string, to: (r: Stored<T>[]) => void) =>
      editorApi
        .get<{ rows: Stored<T>[] }>(`/content/${type}`)
        .then((r) => to(r.rows))
        .catch(fail);
    void rows<Scroll>(SCROLL, setScrolls);
    void rows<SlotTable>(SLOTS, setSlots);
    void rows<Support>(SUPPORT, setSupports);
    void rows<Item>(ITEM, setItems);
    void rows<{ key: string; scrollable: boolean }>('characters.stat-def', (r) =>
      setStats(r.map((s) => ({ key: s.key, scrollable: s.row.scrollable === true }))),
    );
  };
  useEffect(() => {
    load();
    for (const t of [SCROLL, SLOTS, SUPPORT, ITEM]) {
      editorApi
        .get<TypeSchema>(`/types/${t}/schema`)
        .then((s) => setSchemas((all) => ({ ...all, [t]: s })))
        .catch(fail);
    }
  }, []);

  const itemOf = useMemo(() => new Map(items.map((i) => [i.row.id, i.row])), [items]);
  const nameOf = (id: number) => {
    const it = itemOf.get(id);
    return it?.name ? (strings.textOf(it.name) ?? it.name) : `Item ${id}`;
  };
  const gearKinds = useMemo(
    () =>
      [
        ...new Set([
          ...items.filter((i) => i.row.kind === 'equipment').map((i) => i.row.equip_type),
          ...(slots ?? []).flatMap((s) => s.row.equip_types),
        ]),
      ]
        .filter(Boolean)
        .sort(),
    [items, slots],
  );
  const shared: Shared = {
    canEdit,
    scrolls: scrolls ?? [],
    slots: slots ?? [],
    supports: supports ?? [],
    items,
    itemOf,
    nameOf,
    stats,
    gearKinds,
    schemas,
    reload: load,
  };

  const about = PARTS.find((p) => p.id === part)!.about;
  return (
    <div className="enhancement-tab">
      <nav aria-label="Enhancement parts" className="subnav enh-nav">
        {PARTS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-current={part === p.id}
            onClick={() => whenLeaving(() => setPart(p.id))}
          >
            {p.label}
          </button>
        ))}
        <span className="hint">{about}</span>
      </nav>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {scrolls === null || slots === null || supports === null ? (
        <p className="muted">Loading…</p>
      ) : part === 'scrolls' ? (
        <ScrollsPart {...shared} />
      ) : part === 'slots' ? (
        <SlotsPart {...shared} />
      ) : (
        <SupportsPart {...shared} />
      )}
    </div>
  );
}

interface Shared {
  canEdit: boolean;
  scrolls: Stored<Scroll>[];
  slots: Stored<SlotTable>[];
  supports: Stored<Support>[];
  items: Stored<Item>[];
  itemOf: Map<number, Item>;
  nameOf(id: number): string;
  stats: { key: string; scrollable: boolean }[];
  gearKinds: string[];
  schemas: Record<string, TypeSchema>;
  reload(): void;
}

/** What an open row is: the row, and the revision it was opened at (0: new). */
interface Open<T> {
  row: T;
  revision: number;
  /** Which opening this is: the form keeps its state when its row is saved. */
  at: number;
}

let serial = 0;
const stamp = () => ++serial;

/** Gear kinds as chips to tick, plus a box to add one the list does not have. */
function KindsPicker({
  value,
  options,
  disabled,
  onChange,
  label,
}: {
  value: string[];
  options: string[];
  disabled: boolean;
  onChange(v: string[]): void;
  label: string;
}) {
  const [extra, setExtra] = useState('');
  const all = [...new Set([...options, ...value])];
  return (
    <fieldset className="item-section" aria-label={label}>
      <legend>{label}</legend>
      <div className="item-row">
        {all.map((k) => (
          <label key={k} className="check">
            <input
              type="checkbox"
              aria-label={`${label}: ${k}`}
              checked={value.includes(k)}
              disabled={disabled}
              onChange={(e) =>
                onChange(e.target.checked ? [...value, k] : value.filter((x) => x !== k))
              }
            />{' '}
            {k}
          </label>
        ))}
      </div>
      {!disabled && (
        <div className="item-row">
          <input
            aria-label={`Another gear kind for ${label}`}
            value={extra}
            placeholder="another gear kind"
            onChange={(e) => setExtra(e.target.value)}
          />
          <button
            type="button"
            className="small"
            onClick={() => {
              const k = extra.trim();
              if (k && !value.includes(k)) onChange([...value, k]);
              setExtra('');
            }}
          >
            Add kind
          </button>
        </div>
      )}
    </fieldset>
  );
}

function Num({
  label,
  value,
  onChange,
  disabled,
  max = 100,
  step = 1,
}: {
  label: string;
  value: number;
  onChange(n: number): void;
  disabled: boolean;
  max?: number;
  step?: number;
}) {
  return (
    <label>
      {label}
      <input
        aria-label={label}
        type="number"
        min={0}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
      />
    </label>
  );
}

// ------------------------------------------------------------------ scroll families

interface Family {
  id: string;
  family: string;
  stat: string;
  rows: Stored<Scroll>[];
}

const familiesOf = (rows: Stored<Scroll>[]): Family[] => {
  const map = new Map<string, Family>();
  for (const s of rows) {
    const id = `${s.row.family || 'no family'}/${s.row.stat}`;
    let f = map.get(id);
    if (!f)
      map.set(id, (f = { id, family: s.row.family || 'no family', stat: s.row.stat, rows: [] }));
    f.rows.push(s);
  }
  for (const f of map.values()) {
    f.rows.sort((a, b) => b.row.success - a.row.success || a.row.destroy - b.row.destroy);
  }
  return [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
};

function ScrollsPart(p: Shared) {
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<Open<Scroll> | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const families = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return familiesOf(p.scrolls).filter(
      (f) =>
        !q ||
        f.id.toLowerCase().includes(q) ||
        f.rows.some((s) => s.key.includes(q) || p.nameOf(s.row.item).toLowerCase().includes(q)),
    );
  }, [p.scrolls, filter]);
  const family = families.find((f) => f.id === picked) ?? null;
  const schema = p.schemas[SCROLL];

  const newScroll = () => {
    if (!schema) return;
    const used = new Set(p.scrolls.map((s) => s.row.item));
    const free = p.items.find((i) => i.row.kind === 'consumable' && !used.has(i.row.id));
    setBuilding(false);
    setOpen({
      row: {
        ...(defaultsOf(schema.schema) as unknown as Scroll),
        key: '',
        family: family?.family === 'no family' ? '' : (family?.family ?? ''),
        stat: family?.stat ?? p.stats.find((s) => s.scrollable)?.key ?? '',
        fits: family?.rows[0]?.row.fits ?? [],
        item: free?.row.id ?? 0,
        gains: [{ tier: 0, gain: 1 }],
      },
      revision: 0,
      at: stamp(),
    });
  };

  return (
    <Split
      id="db.enhancement.families"
      label="family editor"
      className="items-tab"
      side="end"
      size={EDITOR_SIZE}
    >
      <section className="items-list" aria-label="Scroll families">
        <div className="items-tools">
          <input
            type="search"
            aria-label="Find a scroll family"
            placeholder="Find by family, stat or scroll"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {p.canEdit && (
            <>
              <button
                type="button"
                className="primary"
                onClick={() =>
                  whenLeaving(() => {
                    setOpen(null);
                    setNote(null);
                    setBuilding(true);
                  })
                }
              >
                Family builder
              </button>
              <button type="button" disabled={!schema} onClick={() => whenLeaving(newScroll)}>
                New scroll
              </button>
            </>
          )}
        </div>
        {note && (
          <p className="ok" role="status">
            {note}
          </p>
        )}
        {families.length === 0 ? (
          <p className="muted">No scrolls yet. The family builder makes a whole family.</p>
        ) : (
          <table className="items-table" aria-label="Families">
            <thead>
              <tr>
                <th>Family</th>
                <th>Stat</th>
                <th>Fits</th>
                <th>Scrolls</th>
              </tr>
            </thead>
            <tbody>
              {families.map((f) => (
                <tr
                  key={f.id}
                  data-family={f.id}
                  className={picked === f.id ? 'selected' : ''}
                  onClick={() =>
                    whenLeaving(() => {
                      setPicked(f.id);
                      setOpen(null);
                      setNote(null);
                    })
                  }
                >
                  <td>
                    <b>{f.family}</b>
                  </td>
                  <td>{f.stat}</td>
                  <td className="muted">
                    {[...new Set(f.rows.flatMap((s) => s.row.fits))].join(', ')}
                  </td>
                  <td>{f.rows.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {family && (
          <FamilyPanel
            family={family}
            shared={p}
            selected={open?.row.key}
            onOpen={(s) =>
              whenLeaving(() => {
                setBuilding(false);
                setNote(null);
                setOpen({ row: structuredClone(s.row), revision: s.revision, at: stamp() });
              })
            }
          />
        )}
      </section>
      <>
        {building && (
          <FamilyBuilder
            shared={p}
            onClose={() => setBuilding(false)}
            onBuilt={(id) => {
              setBuilding(false);
              setPicked(id);
              p.reload();
            }}
          />
        )}
        {open && schema && (
          <RecordForm<Scroll>
            key={open.at}
            type={SCROLL}
            noun="scroll"
            start={open}
            schema={schema}
            keyOf={(r) => r.key}
            heading={(r) => r.key}
            newKey
            canEdit={p.canEdit}
            onApplied={(o) => {
              setOpen({ ...o, at: open.at });
              p.reload();
            }}
            onClose={(said) => {
              setOpen(null);
              setNote(said ?? null);
              p.reload();
            }}
          >
            {(row, set) => <ScrollFields row={row} set={set} shared={p} />}
          </RecordForm>
        )}
      </>
    </Split>
  );
}

function ScrollFields({
  row,
  set,
  shared: p,
}: {
  row: Scroll;
  set(patch: Partial<Scroll>): void;
  shared: Shared;
}) {
  const stats = p.stats.filter((s) => s.scrollable || s.key === row.stat);
  const scrollItems = p.items.filter((i) => i.row.kind !== 'equipment' && i.row.kind !== 'costume');
  return (
    <>
      <fieldset className="item-section">
        <legend>The scroll</legend>
        <div className="item-row">
          <label>
            Scroll item
            <select
              aria-label="Scroll item"
              value={row.item}
              disabled={!p.canEdit}
              onChange={(e) => set({ item: Number(e.target.value) })}
            >
              {[...new Set([row.item, ...scrollItems.map((i) => i.row.id)])].map((id) => (
                <option key={id} value={id}>
                  {p.nameOf(id)} #{id}
                </option>
              ))}
            </select>
          </label>
          <label>
            Family
            <input
              aria-label="Family"
              value={row.family}
              disabled={!p.canEdit}
              placeholder="e.g. sword attack"
              onChange={(e) => set({ family: e.target.value })}
            />
          </label>
          <label>
            Stat it adds
            <select
              aria-label="Scroll stat"
              value={row.stat}
              disabled={!p.canEdit}
              onChange={(e) => set({ stat: e.target.value })}
            >
              {[...new Set([row.stat, ...stats.map((s) => s.key)])].map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
        </div>
        {stats.length === 0 && (
          <p className="hint">No stat is marked scrollable yet: mark one in the Stats tab.</p>
        )}
      </fieldset>
      <KindsPicker
        label="Gear it fits"
        value={row.fits}
        options={p.gearKinds}
        disabled={!p.canEdit}
        onChange={(fits) => set({ fits })}
      />
      <fieldset className="item-section">
        <legend>Odds</legend>
        <div className="item-row">
          <Num
            label="Success %"
            value={row.success}
            disabled={!p.canEdit}
            onChange={(success) => set({ success })}
          />
          <Num
            label="Success lost per level"
            value={row.success_step}
            disabled={!p.canEdit}
            onChange={(success_step) => set({ success_step })}
          />
          <Num
            label="Destroy %"
            value={row.destroy}
            disabled={!p.canEdit}
            onChange={(destroy) => set({ destroy })}
          />
          <Num
            label="Destroy gained per level"
            value={row.destroy_step}
            disabled={!p.canEdit}
            onChange={(destroy_step) => set({ destroy_step })}
          />
        </div>
        <div className="item-row">
          <label>
            When it fails
            <select
              aria-label="When it fails"
              value={row.on_fail}
              disabled={!p.canEdit}
              onChange={(e) => set({ on_fail: e.target.value as Scroll['on_fail'] })}
            >
              <option value="lose_slot">The slot is used up</option>
              <option value="keep">The slot is kept</option>
            </select>
          </label>
          <Num
            label="Highest level (0: no limit)"
            max={99}
            value={row.max_level}
            disabled={!p.canEdit}
            onChange={(max_level) => set({ max_level })}
          />
        </div>
      </fieldset>
      <fieldset className="item-section">
        <legend>Gain by gear tier</legend>
        <p className="hint">The gain of the highest tier at or below the gear's.</p>
        {row.gains.map((g, i) => (
          <div className="item-row" key={i}>
            <Num
              label={`Gain ${i + 1} tier`}
              max={99}
              value={g.tier}
              disabled={!p.canEdit}
              onChange={(tier) =>
                set({ gains: row.gains.map((x, j) => (j === i ? { ...x, tier } : x)) })
              }
            />
            <Num
              label={`Gain ${i + 1} amount`}
              max={100000}
              step={0.1}
              value={g.gain}
              disabled={!p.canEdit}
              onChange={(gain) =>
                set({ gains: row.gains.map((x, j) => (j === i ? { ...x, gain } : x)) })
              }
            />
            {p.canEdit && (
              <button
                type="button"
                className="small"
                onClick={() => set({ gains: row.gains.filter((_, j) => j !== i) })}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        {p.canEdit && (
          <button
            type="button"
            className="small"
            onClick={() =>
              set({ gains: [...row.gains, { tier: (row.gains.at(-1)?.tier ?? -1) + 1, gain: 1 }] })
            }
          >
            Add a tier
          </button>
        )}
      </fieldset>
      <Preview scroll={row} shared={p} />
    </>
  );
}

/** A family: its scrolls with their odds, and the odds preview of the picked one. */
function FamilyPanel({
  family,
  shared: p,
  selected,
  onOpen,
}: {
  family: Family;
  shared: Shared;
  selected: string | undefined;
  onOpen(s: Stored<Scroll>): void;
}) {
  const fits = [...new Set(family.rows.flatMap((s) => s.row.fits))];
  return (
    <section className="item-section" aria-label={`Family ${family.family}`}>
      <h3>
        {family.family} · {family.stat}
      </h3>
      <p className="hint">Fits {fits.join(', ') || 'nothing'}.</p>
      <table className="items-table" aria-label="Tiers">
        <thead>
          <tr>
            <th aria-label="Icon" />
            <th>Scroll</th>
            <th>Success</th>
            <th>Per level</th>
            <th>Fail</th>
            <th>Destroy</th>
            <th>Gain</th>
          </tr>
        </thead>
        <tbody>
          {family.rows.map((s) => {
            const o = oddsOf(s.row, 0, 0);
            const it = p.itemOf.get(s.row.item);
            return (
              <tr
                key={s.key}
                data-scroll={s.key}
                className={selected === s.key ? 'selected' : ''}
                onClick={() => onOpen(s)}
              >
                <td>
                  <ItemIcon icon={it?.icon ?? ''} part={it?.look?.[0]?.part} size={32} />
                </td>
                <td>
                  <b>{p.nameOf(s.row.item)}</b>
                  <span className="muted"> {s.key}</span>
                </td>
                <td>{pct(o.success)}</td>
                <td>{s.row.success_step ? `−${pct(s.row.success_step)}` : '–'}</td>
                <td>{pct(o.fail)}</td>
                <td>{s.row.destroy ? pct(s.row.destroy) : '–'}</td>
                <td className="muted">
                  {s.row.gains.map((g) => `T${g.tier}: +${g.gain}`).join(' ')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** The odds at each level for gear of a tier, with the support items you tick. */
function Preview({ scroll, shared: p }: { scroll: Scroll; shared: Shared }) {
  const [tier, setTier] = useState(0);
  const [levels, setLevels] = useState(8);
  const [used, setUsed] = useState<string[]>([]);
  const usable = p.supports
    .map((s) => s.row)
    .filter(
      (s) =>
        ['luck', 'protect', 'safeguard'].includes(s.kind) &&
        (s.scrolls.length === 0 || s.scrolls.includes(scroll.key)),
    );
  const picked = usable.filter((s) => used.includes(s.key));
  const top = scroll.max_level > 0 ? Math.min(levels, scroll.max_level - 1) : levels;
  return (
    <fieldset className="item-section" aria-label="Odds preview">
      <legend>Preview of the odds</legend>
      <div className="item-row">
        <Num label="Preview gear tier" max={99} value={tier} disabled={false} onChange={setTier} />
        <Num
          label="Preview levels"
          max={30}
          value={levels}
          disabled={false}
          onChange={(n) => setLevels(Math.max(1, n))}
        />
      </div>
      {usable.length > 0 && (
        <div className="item-row">
          {usable.map((s) => (
            <label key={s.key} className="check">
              <input
                type="checkbox"
                aria-label={`Preview with ${s.key}`}
                checked={used.includes(s.key)}
                onChange={(e) =>
                  setUsed(e.target.checked ? [...used, s.key] : used.filter((k) => k !== s.key))
                }
              />{' '}
              {p.nameOf(s.item)} ({s.kind})
            </label>
          ))}
        </div>
      )}
      <table className="items-table" aria-label="Odds by level">
        <thead>
          <tr>
            <th>Level</th>
            <th>Success</th>
            <th>Fail</th>
            <th>Destroy on fail</th>
            <th>Ends destroyed</th>
            <th>Gain</th>
            <th>Failure costs</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: top + 1 }, (_, level) => {
            const o = oddsOf(scroll, tier, level, picked);
            return (
              <tr key={level} data-level={level}>
                <td>+{level}</td>
                <td>{pct(o.success)}</td>
                <td>{pct(o.fail)}</td>
                <td>{pct(o.destroy)}</td>
                <td>{pct(o.lose)}</td>
                <td>{o.gain ? `+${o.gain}` : 'no gain at this tier'}</td>
                <td>{o.fail === 0 ? 'cannot fail' : o.usesSlot ? 'a slot' : 'nothing'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </fieldset>
  );
}

// ------------------------------------------------------------------ the family builder

const TIERS = [
  { id: 'lesser', label: 'Lesser', success: 100, gain: 1 },
  { id: 'intermediate', label: 'Intermediate', success: 60, gain: 2 },
  { id: 'greater', label: 'Greater', success: 30, gain: 3 },
  { id: 'master', label: 'Master', success: 10, gain: 5 },
  { id: 'risk', label: 'Risk', success: 10, gain: 7, destroy: 50 },
];
const NEW_ITEM = 0;

/**
 * Makes a whole family from one form: the stat and gear kinds, then the five scrolls with
 * their rates and gains. Each scroll is tied to an item you pick, or to a new consumable
 * item the builder makes (its name goes in the Text table).
 */
function FamilyBuilder({
  shared: p,
  onClose,
  onBuilt,
}: {
  shared: Shared;
  onClose(): void;
  onBuilt(familyId: string): void;
}) {
  const strings = useStrings();
  const [family, setFamily] = useState('');
  const [stat, setStat] = useState(p.stats.find((s) => s.scrollable)?.key ?? p.stats[0]?.key ?? '');
  const [fits, setFits] = useState<string[]>([]);
  const [risk, setRisk] = useState(true);
  const [base, setBase] = useState(1);
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const tiers = TIERS.filter((t) => risk || t.id !== 'risk');
  const consumables = p.items.filter((i) => i.row.kind === 'consumable');
  const taken = new Set(p.scrolls.map((s) => s.row.item));

  const build = async () => {
    setMessage(null);
    const word = slug(family);
    if (!word) return setMessage({ kind: 'error', text: 'Give the family a name.' });
    if (!stat) return setMessage({ kind: 'error', text: 'Pick the stat the scrolls add.' });
    if (fits.length === 0) return setMessage({ kind: 'error', text: 'Pick the gear it fits.' });
    const keys = tiers.map((t) => `${word}_${t.id}`);
    const clash = keys.find((k) => p.scrolls.some((s) => s.key === k));
    if (clash) return setMessage({ kind: 'error', text: `A scroll ${clash} already exists.` });
    const picks = tiers.map((t) => chosen[t.id] ?? NEW_ITEM).filter((id) => id !== NEW_ITEM);
    if (new Set(picks).size !== picks.length) {
      return setMessage({ kind: 'error', text: 'Two tiers use the same item.' });
    }
    const reused = picks.find((id) => taken.has(id));
    if (reused !== undefined) {
      return setMessage({ kind: 'error', text: `Item ${reused} is already another scroll.` });
    }
    setBusy(true);
    try {
      const itemSchema = p.schemas[ITEM];
      const used = new Set(p.items.map((i) => i.row.id));
      let next = Math.max(0, ...used);
      for (const t of tiers) {
        let item = chosen[t.id] ?? NEW_ITEM;
        if (item === NEW_ITEM) {
          if (!itemSchema) throw new Error('The item type is still loading. Try again.');
          do next++;
          while (used.has(next));
          used.add(next);
          item = next;
          const nameKey = `items.item.${item}.name`;
          await strings.put(nameKey, `${t.label} ${family.trim()} scroll`);
          await editorApi.put(`/content/${ITEM}/${item}`, {
            row: {
              ...defaultsOf(itemSchema.schema),
              id: item,
              kind: 'consumable',
              name: nameKey,
              max_stack: 100,
            },
            revision: 0,
          });
        }
        const row: Scroll = {
          key: `${word}_${t.id}`,
          family: family.trim(),
          item,
          stat,
          fits,
          success: t.success,
          success_step: 0,
          on_fail: 'lose_slot',
          destroy: t.destroy ?? 0,
          destroy_step: 0,
          gains: [0, 1, 2, 3].map((tier) => ({ tier, gain: t.gain * base * (tier + 1) })),
          max_level: 0,
        };
        await editorApi.put(`/content/${SCROLL}/${row.key}`, { row, revision: 0 });
      }
      onBuilt(`${family.trim()}/${stat}`);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
      p.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="item-editor" aria-label="Family builder">
      <header className="item-head">
        <div>
          <h2>Family builder</h2>
          <span className="muted">Makes the scrolls of one stat in one go.</span>
        </div>
        <button type="button" className="small" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="item-row">
        <label>
          Family name
          <input
            aria-label="Family name"
            value={family}
            placeholder="e.g. sword attack"
            onChange={(e) => setFamily(e.target.value)}
          />
        </label>
        <label>
          Stat it adds
          <select aria-label="Builder stat" value={stat} onChange={(e) => setStat(e.target.value)}>
            {p.stats.map((s) => (
              <option key={s.key} value={s.key}>
                {s.key}
                {s.scrollable ? '' : ' (not scrollable yet)'}
              </option>
            ))}
          </select>
        </label>
        <Num
          label="Gain of the lesser scroll"
          max={100000}
          step={0.1}
          value={base}
          disabled={false}
          onChange={setBase}
        />
      </div>
      <KindsPicker
        label="Builder gear"
        value={fits}
        options={p.gearKinds}
        disabled={false}
        onChange={setFits}
      />
      <label className="check">
        <input
          type="checkbox"
          aria-label="With a risk scroll"
          checked={risk}
          onChange={(e) => setRisk(e.target.checked)}
        />{' '}
        With a risk scroll (10% success, 50% to destroy the gear on failure)
      </label>
      <table className="items-table" aria-label="Builder scrolls">
        <thead>
          <tr>
            <th>Scroll</th>
            <th>Success</th>
            <th>Item</th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((t) => (
            <tr key={t.id}>
              <td>{t.label}</td>
              <td>
                {t.success}%{t.destroy ? `, ${t.destroy}% destroy` : ''}
              </td>
              <td>
                <select
                  aria-label={`${t.label} scroll item`}
                  value={chosen[t.id] ?? NEW_ITEM}
                  onChange={(e) => setChosen({ ...chosen, [t.id]: Number(e.target.value) })}
                >
                  <option value={NEW_ITEM}>Make a new item</option>
                  {consumables
                    .filter((i) => !taken.has(i.row.id))
                    .map((i) => (
                      <option key={i.row.id} value={i.row.id}>
                        {p.nameOf(i.row.id)} #{i.row.id}
                      </option>
                    ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="actions sticky">
        <button type="button" className="primary" disabled={busy} onClick={() => void build()}>
          Build the family
        </button>
        {message && (
          <span className={message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>
            {message.text}
          </span>
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ slots

function SlotsPart(p: Shared) {
  const strings = useStrings();
  const [open, setOpen] = useState<Open<SlotTable> | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const schema = p.schemas[SLOTS];
  const maxTier = Math.max(3, ...p.items.map((i) => i.row.tier));
  const tiers = Array.from({ length: maxTier + 1 }, (_, t) => t);
  const kinds = [...new Set([...p.gearKinds, ...p.slots.flatMap((s) => s.row.equip_types)])].sort();
  const tables = p.slots.map((s) => s.row);
  const scrolls = p.scrolls.map((s) => s.row);

  // Notes: what the creator probably did not mean.
  const notes: string[] = [];
  for (const k of kinds) {
    const n = slotsOf(tables, k, maxTier);
    if (n > 0 && scrolls.length > 0 && !scrolls.some((s) => s.fits.includes(k))) {
      notes.push(`No scroll fits ${k}, which has slots.`);
    }
  }
  for (const s of scrolls) {
    if (!s.fits.some((k) => slotsOf(tables, k, maxTier) > 0)) {
      notes.push(`Scroll ${s.key} fits no gear that has slots.`);
    }
  }

  const create = () => {
    if (!schema) return;
    setOpen({
      row: {
        ...(defaultsOf(schema.schema) as unknown as SlotTable),
        key: '',
        equip_types: [],
        by_tier: [{ tier: 1, slots: 5 }],
      },
      revision: 0,
      at: stamp(),
    });
  };

  return (
    <Split
      id="db.enhancement.slots"
      label="slot editor"
      className="items-tab"
      side="end"
      size={EDITOR_SIZE}
    >
      <section className="items-list" aria-label="Slot tables">
        {p.canEdit && (
          <div className="items-tools">
            <button
              type="button"
              className="primary"
              disabled={!schema}
              onClick={() => whenLeaving(create)}
            >
              New slot table
            </button>
          </div>
        )}
        {note && (
          <p className="ok" role="status">
            {note}
          </p>
        )}
        {p.slots.length === 0 ? (
          <p className="muted">No slot tables yet: no gear can be scrolled.</p>
        ) : (
          <table className="items-table" aria-label="Slot tables">
            <thead>
              <tr>
                <th>Table</th>
                <th>Gear</th>
                <th>Slots by tier</th>
              </tr>
            </thead>
            <tbody>
              {p.slots.map((s) => (
                <tr
                  key={s.key}
                  data-slots={s.key}
                  className={open?.row.key === s.key ? 'selected' : ''}
                  onClick={() =>
                    whenLeaving(() => {
                      setNote(null);
                      setOpen({ row: structuredClone(s.row), revision: s.revision, at: stamp() });
                    })
                  }
                >
                  <td>
                    <b>{s.row.name ? (strings.textOf(s.row.name) ?? s.row.name) : s.key}</b>
                    <span className="muted"> {s.key}</span>
                  </td>
                  <td>{s.row.equip_types.join(', ')}</td>
                  <td className="muted">
                    {s.row.by_tier.map((e) => `T${e.tier}: ${e.slots}`).join(' ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <h3>Slots by gear kind and tier</h3>
        <table className="items-table" aria-label="Slots by kind">
          <thead>
            <tr>
              <th>Gear</th>
              {tiers.map((t) => (
                <th key={t}>T{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {kinds.map((k) => (
              <tr key={k} data-kind={k}>
                <td>{k}</td>
                {tiers.map((t) => (
                  <td key={t}>{slotsOf(tables, k, t) || '–'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {notes.length > 0 && (
          <ul className="hint" aria-label="Notes">
            {[...new Set(notes)].map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </section>
      {open && schema && (
        <RecordForm<SlotTable>
          key={open.at}
          type={SLOTS}
          noun="slot table"
          start={open}
          schema={schema}
          keyOf={(r) => r.key}
          heading={(r) => r.key}
          newKey
          canEdit={p.canEdit}
          onApplied={(o) => {
            setOpen({ ...o, at: open.at });
            p.reload();
          }}
          onClose={(said) => {
            setOpen(null);
            setNote(said ?? null);
            p.reload();
          }}
        >
          {(row, set) => (
            <>
              <KindsPicker
                label="Slot gear"
                value={row.equip_types}
                options={p.gearKinds}
                disabled={!p.canEdit}
                onChange={(equip_types) => set({ equip_types })}
              />
              <fieldset className="item-section">
                <legend>Slots by tier</legend>
                <p className="hint">
                  The count of the highest tier at or below the gear's. Gear below every tier has no
                  slots.
                </p>
                {row.by_tier.map((e, i) => (
                  <div className="item-row" key={i}>
                    <Num
                      label={`Slots ${i + 1} tier`}
                      max={99}
                      value={e.tier}
                      disabled={!p.canEdit}
                      onChange={(tier) =>
                        set({ by_tier: row.by_tier.map((x, j) => (j === i ? { ...x, tier } : x)) })
                      }
                    />
                    <Num
                      label={`Slots ${i + 1} count`}
                      max={50}
                      value={e.slots}
                      disabled={!p.canEdit}
                      onChange={(slots) =>
                        set({ by_tier: row.by_tier.map((x, j) => (j === i ? { ...x, slots } : x)) })
                      }
                    />
                    {p.canEdit && (
                      <button
                        type="button"
                        className="small"
                        onClick={() => set({ by_tier: row.by_tier.filter((_, j) => j !== i) })}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                {p.canEdit && (
                  <button
                    type="button"
                    className="small"
                    onClick={() =>
                      set({
                        by_tier: [
                          ...row.by_tier,
                          { tier: (row.by_tier.at(-1)?.tier ?? 0) + 1, slots: 5 },
                        ],
                      })
                    }
                  >
                    Add a tier
                  </button>
                )}
              </fieldset>
              {byTier(row.by_tier, maxTier) && (
                <p className="hint">
                  Tier {maxTier} gear gets {byTier(row.by_tier, maxTier)!.slots} slots.
                </p>
              )}
            </>
          )}
        </RecordForm>
      )}
    </Split>
  );
}

// ------------------------------------------------------------------ support items

function SupportsPart(p: Shared) {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Open<Support> | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const schema = p.schemas[SUPPORT];
  const shown = p.supports.filter((s) => {
    const q = filter.trim().toLowerCase();
    return (
      !q ||
      s.key.includes(q) ||
      s.row.kind.includes(q) ||
      p.nameOf(s.row.item).toLowerCase().includes(q)
    );
  });
  const create = () => {
    if (!schema) return;
    const used = new Set([...p.scrolls, ...p.supports].map((s) => s.row.item));
    const free = p.items.find((i) => i.row.kind === 'consumable' && !used.has(i.row.id));
    setOpen({
      row: {
        ...(defaultsOf(schema.schema) as unknown as Support),
        key: '',
        kind: 'protect',
        item: free?.row.id ?? 0,
        amount: 0,
        scrolls: [],
      },
      revision: 0,
      at: stamp(),
    });
  };
  return (
    <Split
      id="db.enhancement.supports"
      label="support editor"
      className="items-tab"
      side="end"
      size={EDITOR_SIZE}
    >
      <section className="items-list" aria-label="Support items">
        <div className="items-tools">
          <input
            type="search"
            aria-label="Find a support item"
            placeholder="Find by name or kind"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {p.canEdit && (
            <button
              type="button"
              className="primary"
              disabled={!schema}
              onClick={() => whenLeaving(create)}
            >
              New support item
            </button>
          )}
        </div>
        {note && (
          <p className="ok" role="status">
            {note}
          </p>
        )}
        {shown.length === 0 ? (
          <p className="muted">No support items yet.</p>
        ) : (
          <table className="items-table" aria-label="Supports">
            <thead>
              <tr>
                <th aria-label="Icon" />
                <th>Item</th>
                <th>Kind</th>
                <th>Amount</th>
                <th>Works with</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => {
                const it = p.itemOf.get(s.row.item);
                return (
                  <tr
                    key={s.key}
                    data-support={s.key}
                    className={open?.row.key === s.key ? 'selected' : ''}
                    onClick={() =>
                      whenLeaving(() => {
                        setNote(null);
                        setOpen({ row: structuredClone(s.row), revision: s.revision, at: stamp() });
                      })
                    }
                  >
                    <td>
                      <ItemIcon icon={it?.icon ?? ''} part={it?.look?.[0]?.part} size={32} />
                    </td>
                    <td>
                      <b>{p.nameOf(s.row.item)}</b>
                      <span className="muted"> {s.key}</span>
                    </td>
                    <td>{s.row.kind}</td>
                    <td>{s.row.amount ? pct(s.row.amount) : '–'}</td>
                    <td className="muted">
                      {s.row.scrolls.length ? s.row.scrolls.join(', ') : 'any scroll'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {open && schema && (
        <RecordForm<Support>
          key={open.at}
          type={SUPPORT}
          noun="support item"
          start={open}
          schema={schema}
          keyOf={(r) => r.key}
          heading={(r) => r.key}
          newKey
          canEdit={p.canEdit}
          onApplied={(o) => {
            setOpen({ ...o, at: open.at });
            p.reload();
          }}
          onClose={(said) => {
            setOpen(null);
            setNote(said ?? null);
            p.reload();
          }}
        >
          {(row, set) => (
            <fieldset className="item-section">
              <legend>The support item</legend>
              <div className="item-row">
                <label>
                  Item
                  <select
                    aria-label="Support item"
                    value={row.item}
                    disabled={!p.canEdit}
                    onChange={(e) => set({ item: Number(e.target.value) })}
                  >
                    {[
                      ...new Set([
                        row.item,
                        ...p.items.filter((i) => i.row.kind !== 'equipment').map((i) => i.row.id),
                      ]),
                    ].map((id) => (
                      <option key={id} value={id}>
                        {p.nameOf(id)} #{id}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Kind
                  <select
                    aria-label="Support kind"
                    value={row.kind}
                    disabled={!p.canEdit}
                    onChange={(e) => set({ kind: e.target.value as SupportKind })}
                  >
                    {(Object.keys(KIND_WORDS) as SupportKind[]).map((k) => (
                      <option key={k} value={k}>
                        {KIND_WORDS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                {(row.kind === 'luck' || row.kind === 'restore') && (
                  <Num
                    label={row.kind === 'luck' ? 'Luck points added' : 'Restore chance %'}
                    value={row.amount}
                    disabled={!p.canEdit}
                    onChange={(amount) => set({ amount })}
                  />
                )}
              </div>
              {(row.kind === 'luck' || row.kind === 'protect' || row.kind === 'safeguard') && (
                <>
                  <p className="hint">Works with these scrolls (none ticked: every scroll).</p>
                  <div className="item-row">
                    {p.scrolls.map((s) => (
                      <label key={s.key} className="check">
                        <input
                          type="checkbox"
                          aria-label={`Works with ${s.key}`}
                          checked={row.scrolls.includes(s.key)}
                          disabled={!p.canEdit}
                          onChange={(e) =>
                            set({
                              scrolls: e.target.checked
                                ? [...row.scrolls, s.key]
                                : row.scrolls.filter((k) => k !== s.key),
                            })
                          }
                        />{' '}
                        {s.key}
                      </label>
                    ))}
                  </div>
                </>
              )}
            </fieldset>
          )}
        </RecordForm>
      )}
    </Split>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { parseMobLook } from '@mmorpg/shared';
import type { FieldSpec } from '@mmorpg/module-editor';
import { ApiError, editorApi, errorText } from '../api.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { defaultsOf, ItemIcon } from '../items/ItemsTab.js';
import type { TypeSchema } from '../RowEditor.js';
import { Field, FieldGroup } from '../SchemaForm.js';
import { AggroAreaChoice } from '../people/AggroArea.js';
import { BuildLookButton } from '../looks/BuildLook.js';
import { LookCodePicker } from '../sprites/LookCodePicker.js';
import { partPicture, useHeroesLibrary } from '../sprites/hero-art.js';
import { resolverOf, useSavedLooks } from '../looks/saved-looks.js';
import { Split } from '../ui/Split.js';
import { useDraftUnsaved } from '../ui/unsaved.js';
import { EDITOR_SIZE } from '../ui/sizes.js';

/**
 * The Monsters section (owner, 7 November, E2: a monster editor and creator like the Items
 * one): every monster with its art, level, HP, EXP, speed, drops and where it spawns;
 * picking one opens it to edit, New monster opens the creator. The art is one of the game's
 * monster sheets (picked from their pictures) or a paper-doll look. Its stats (defense and
 * the like) are a list of stat and value; its drops are made here too (B5.10): items with a
 * chance and an amount, and gold, kept in the monster's own loot table, so a monster is made
 * whole without leaving this screen. Spawn points are placed on a map (the Spawner tool).
 */

const TYPE = 'mobs.mob';
const SHEETS = '/assets/lpc-monsters/';

type Mob = Record<string, unknown> & {
  id: number;
  name: string;
  description: string;
  sprite: string;
  level: number;
  hp: number;
  exp: number;
  speed: number;
  type: string;
  aggro: string;
  loot_table: string;
  boss: boolean;
  mini_boss: boolean;
  stats: StatLine[];
};
interface Stored<R> {
  key: string;
  row: R;
  revision: number;
}
interface Spawner {
  id: number;
  map: number;
  mob: number;
  count: number;
}
/** One line of a drop table, as the loot module stores it. */
interface Drop {
  item: number;
  chance: number;
  min: number;
  max: number;
  grade: string;
  min_level: number;
  max_level: number;
}
/** A loot table's drops and gold, the part this screen edits. */
type Table = Record<string, unknown> & {
  key: string;
  gold_chance: number;
  gold_min: number;
  gold_max: number;
  entries: Drop[];
};
interface ItemChoice {
  id: number;
  name: string;
  icon: string;
}
interface StatLine {
  stat: string;
  value: number;
}
interface Sheet {
  image: string;
  frame: number;
  rows: Record<string, number>;
  animations: Record<string, { start: number }>;
}

let manifest: Promise<Record<string, Sheet>> | undefined;
export const loadManifest = () =>
  (manifest ??= fetch(`${SHEETS}monsters.json`)
    .then((r) => r.json() as Promise<Record<string, Sheet>>)
    .catch(() => ({})));

/** A monster's art as the game draws it standing: a sheet's frame, or a paper-doll part's. */
export function MobPicture({ sprite, size }: { sprite: string; size: number }) {
  const [sheets, setSheets] = useState<Record<string, Sheet>>({});
  const [part, setPart] = useState<string>();
  const library = useHeroesLibrary();
  const saved = useSavedLooks();
  const look = parseMobLook(sprite, resolverOf(saved));
  useEffect(() => {
    let live = true;
    void loadManifest().then((m) => live && setSheets(m));
    // A paper doll: the picture of the part it wears, drawn from the character rig.
    if ('look' in look && look.look.kind === 'paperdoll' && library) {
      const first = Object.values(look.look.layers)[0]?.part;
      if (first) void partPicture(library, first, 64).then((u) => live && setPart(u));
    }
    return () => {
      live = false;
    };
  }, [sprite, saved, library]);
  let url: string | undefined;
  let frame = 64;
  let x = 0;
  let y = 0;
  if ('look' in look && look.look.kind === 'sheet') {
    const s = sheets[look.look.sheet];
    if (s) {
      url = `${SHEETS}${s.image}`;
      frame = s.frame;
      x = (s.animations.idle?.start ?? 0) * frame;
      y = (s.rows.down ?? 0) * frame;
    }
  } else if (part) {
    return (
      <img
        className="item-icon"
        src={part}
        alt=""
        width={size}
        height={size}
        style={{ imageRendering: 'pixelated' }}
      />
    );
  }
  if (!url) return <span className="item-icon empty" style={{ width: size, height: size }} />;
  return (
    <span className="item-icon" style={{ width: size, height: size }}>
      <span
        style={{
          display: 'block',
          width: frame,
          height: frame,
          backgroundImage: `url(${url})`,
          backgroundPosition: `${-x}px ${-y}px`,
          transform: `scale(${size / frame})`,
          transformOrigin: '0 0',
          imageRendering: 'pixelated',
        }}
      />
    </span>
  );
}

export function MonstersTab({
  canEdit,
  onOpen,
}: {
  canEdit: boolean;
  onOpen(type: string, key: string): void;
}) {
  return (
    <StringsProvider>
      <Monsters canEdit={canEdit} onOpen={onOpen} />
    </StringsProvider>
  );
}

function Monsters({
  canEdit,
  onOpen,
}: {
  canEdit: boolean;
  onOpen(type: string, key: string): void;
}) {
  const strings = useStrings();
  const [rows, setRows] = useState<Stored<Mob>[] | null>(null);
  const [spawners, setSpawners] = useState<Spawner[]>([]);
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<{ row: Mob; revision: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    Promise.all([
      editorApi.get<{ rows: Stored<Mob>[] }>(`/content/${TYPE}`).then((r) => setRows(r.rows)),
      editorApi
        .get<{ rows: Stored<Spawner>[] }>('/content/mobs.spawner')
        .then((r) => setSpawners(r.rows.map((s) => s.row))),
    ]).catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
    editorApi
      .get<TypeSchema>(`/types/${TYPE}/schema`)
      .then(setSchema)
      .catch((err: unknown) => setError(errorText(err)));
  }, []);

  const nameOf = (r: Mob) => (r.name ? (strings.textOf(r.name) ?? r.name) : `Monster ${r.id}`);
  const spawnsOf = (id: number) => spawners.filter((s) => s.mob === id);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (rows ?? [])
      .filter((s) => !q || String(s.row.id).includes(q) || nameOf(s.row).toLowerCase().includes(q))
      .sort((a, b) => a.row.level - b.row.level || a.row.id - b.row.id);
  }, [rows, filter, strings]);

  const create = () => {
    if (!schema) return;
    const used = new Set((rows ?? []).map((s) => s.row.id));
    let id = Math.max(0, ...used) + 1;
    while (used.has(id)) id++;
    setOpen({ row: { ...defaultsOf(schema.schema), id } as Mob, revision: 0 });
  };

  return (
    <Split
      id="db.monsters"
      label="monster editor"
      className="items-tab"
      side="end"
      size={EDITOR_SIZE}
    >
      <section className="items-list" aria-label="Monsters">
        <div className="items-tools">
          <input
            type="search"
            aria-label="Find a monster"
            placeholder="Find by name or id"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {canEdit && (
            <button type="button" className="primary" disabled={!schema} onClick={create}>
              New monster
            </button>
          )}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {rows === null ? (
          <p className="muted">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="muted">No monsters yet. New monster makes one.</p>
        ) : (
          <table className="items-table">
            <thead>
              <tr>
                <th aria-label="Art" />
                <th>Name</th>
                <th>Lv</th>
                <th>HP</th>
                <th>EXP</th>
                <th>Speed</th>
                <th>Drops</th>
                <th>Spawns</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => {
                const spawns = spawnsOf(s.row.id);
                return (
                  <tr
                    key={s.key}
                    data-mob={s.row.id}
                    className={open?.row.id === s.row.id ? 'selected' : ''}
                    onClick={() => setOpen({ row: structuredClone(s.row), revision: s.revision })}
                  >
                    <td>
                      <MobPicture sprite={s.row.sprite} size={40} />
                    </td>
                    <td>
                      <b>{nameOf(s.row)}</b>
                      <span className="muted"> #{s.row.id}</span>
                      {(s.row.boss || s.row.mini_boss) && (
                        <span className="badge">{s.row.boss ? 'boss' : 'mini-boss'}</span>
                      )}
                    </td>
                    <td>{s.row.level}</td>
                    <td>{s.row.hp}</td>
                    <td>{s.row.exp}</td>
                    <td>{s.row.speed}</td>
                    <td className="muted">{s.row.loot_table || 'nothing'}</td>
                    <td className="muted">
                      {spawns.length === 0
                        ? 'nowhere'
                        : `${spawns.reduce((n, p) => n + p.count, 0)} on ${new Set(spawns.map((p) => p.map)).size} map(s)`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {open && schema && (
        <MonsterEditor
          key={open.row.id}
          start={open.row}
          revision={open.revision}
          schema={schema}
          spawns={spawnsOf(open.row.id)}
          sharedWith={(table) =>
            (rows ?? []).filter((m) => m.row.loot_table === table && m.row.id !== open.row.id)
              .length
          }
          canEdit={canEdit}
          onOpen={onOpen}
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

function num(
  label: string,
  value: number,
  disabled: boolean,
  onChange: (n: number) => void,
  min = 0,
) {
  return (
    <label>
      {label}
      <input
        aria-label={`Monster ${label.toLowerCase()}`}
        type="number"
        min={min}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Math.max(min, Number(e.target.value) || 0))}
      />
    </label>
  );
}

/** A new monster's own loot table: nothing in it yet. */
function blankTable(mob: number): Table {
  return {
    key: `mob_${mob}`,
    name: '',
    shared: false,
    families: [],
    min_level: 0,
    max_level: 0,
    includes: [],
    gold_chance: 0,
    gold_min: 0,
    gold_max: 0,
    entries: [],
  };
}

/** A small number field of the drops list. */
function Gold({
  label,
  value,
  ro,
  onChange,
  max,
  least = 0,
  step,
}: {
  label: string;
  value: number;
  ro: boolean;
  onChange(n: number): void;
  max?: number;
  least?: number;
  step?: number;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        aria-label={label}
        min={least}
        {...(max === undefined ? {} : { max })}
        {...(step === undefined ? {} : { step })}
        value={value}
        disabled={ro}
        onChange={(e) => {
          const n = Number(e.target.value) || 0;
          onChange(Math.min(max ?? Infinity, Math.max(least, n)));
        }}
      />
    </label>
  );
}

function MonsterEditor({
  start,
  revision,
  schema,
  spawns,
  sharedWith,
  canEdit,
  onOpen,
  onSaved,
  onClose,
}: {
  start: Mob;
  revision: number;
  schema: TypeSchema;
  spawns: Spawner[];
  sharedWith(table: string): number;
  canEdit: boolean;
  onOpen(type: string, key: string): void;
  onSaved(row: Mob, revision: number): void;
  onClose(): void;
}) {
  const strings = useStrings();
  const [row, setRow] = useState<Mob>(start);
  const markSaved = useDraftUnsaved(row);
  const [rev, setRev] = useState(revision);
  const [typedName, setName] = useState<string | null>(null);
  const [typedDescription, setDescription] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [sheets, setSheets] = useState<string[]>([]);
  const [tables, setTables] = useState<string[]>([]);
  const [items, setItems] = useState<ItemChoice[]>([]);
  const [statKeys, setStatKeys] = useState<string[]>([]);
  // The loot table the drops list edits, with the revision it was read at (0: not made yet).
  const [table, setTable] = useState<{ row: Table; revision: number }>(() => ({
    row: blankTable(start.id),
    revision: 0,
  }));
  const name = typedName ?? (row.name ? (strings.textOf(row.name) ?? '') : '');
  const description =
    typedDescription ?? (row.description ? (strings.textOf(row.description) ?? '') : '');
  const set = (patch: Partial<Mob>) => setRow((r) => ({ ...r, ...patch }));
  const isNew = rev === 0;
  const enumOf = (k: string) =>
    (schema.schema.fields[k] as Extract<FieldSpec, { kind: 'enum' }> | undefined)?.values ?? [];

  useEffect(() => {
    void loadManifest().then((m) => setSheets(Object.keys(m).sort()));
    editorApi
      .get<{ rows: { key: string }[] }>('/content/loot.table')
      .then((r) => setTables(r.rows.map((t) => t.key)))
      .catch(() => {});
    editorApi
      .get<{ rows: { row: { id: number; name: string; icon: string } }[] }>('/content/items.item')
      .then((r) =>
        setItems(
          r.rows
            .map((x) => ({ id: x.row.id, name: x.row.name, icon: x.row.icon }))
            .sort((a, b) => a.id - b.id),
        ),
      )
      .catch(() => {});
    editorApi
      .get<{ rows: { key: string }[] }>('/content/characters.stat-def')
      .then((r) => setStatKeys(r.rows.map((x) => x.key).sort()))
      .catch(() => {});
  }, []);

  // The drops list follows the loot table the monster names; none yet is an empty one.
  useEffect(() => {
    let live = true;
    if (!row.loot_table) {
      setTable({ row: blankTable(row.id), revision: 0 });
      return;
    }
    editorApi
      .get<{ row: Table | null; revision: number }>(
        `/content/loot.table/${encodeURIComponent(row.loot_table)}`,
      )
      .then((r) => {
        if (live && r.row) setTable({ row: r.row, revision: r.revision });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [row.loot_table, row.id]);

  const itemName = (i: ItemChoice | undefined, id: number) =>
    (i?.name ? strings.textOf(i.name) || i.name : '') || `Item ${id}`;
  const setDrops = (patch: Partial<Table>) =>
    setTable((t) => ({ ...t, row: { ...t.row, ...patch } }));
  const setDrop = (index: number, patch: Partial<Drop>) =>
    setDrops({ entries: table.row.entries.map((d, i) => (i === index ? { ...d, ...patch } : d)) });
  const setStat = (index: number, patch: Partial<StatLine>) =>
    set({ stats: row.stats.map((x, i) => (i === index ? { ...x, ...patch } : x)) });

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const next = { ...row };
      if (name.trim()) {
        next.name = next.name || `mobs.mob.${row.id}.name`;
        if (strings.textOf(next.name) !== name) await strings.put(next.name, name);
      }
      if (description.trim()) {
        next.description = next.description || `mobs.mob.${row.id}.description`;
        if (strings.textOf(next.description) !== description) {
          await strings.put(next.description, description);
        }
      }
      // Drops: a monster with any gets its loot table, made now if it has none.
      const t = table.row;
      if (t.entries.length > 0 || t.gold_max > 0 || table.revision > 0) {
        const done = await editorApi.put<{ row: Table; revision: number }>(
          `/content/loot.table/${encodeURIComponent(t.key)}`,
          { row: t, revision: table.revision },
        );
        setTable({ row: done.row, revision: done.revision });
        next.loot_table = t.key;
      }
      const saved = await editorApi.put<{ row: Mob; revision: number }>(
        `/content/${TYPE}/${row.id}`,
        { row: next, revision: rev },
      );
      setRow(saved.row);
      markSaved(saved.row);
      setRev(saved.revision);
      setMessage({ kind: 'ok', text: 'Saved. Publish to put it in the game.' });
      onSaved(saved.row, saved.revision);
    } catch (err) {
      setMessage({
        kind: 'error',
        text:
          err instanceof ApiError && err.code === 'conflict'
            ? 'Someone else saved this monster since you opened it. Open it again to see theirs.'
            : errorText(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const ro = !canEdit;
  return (
    <section className="item-editor" aria-label={isNew ? 'Monster creator' : `Monster ${row.id}`}>
      <header className="item-head">
        <MobPicture sprite={row.sprite} size={72} />
        <div>
          <h2>{isNew ? 'New monster' : name || `Monster ${row.id}`}</h2>
          <span className="muted">
            #{row.id} · level {row.level} · {row.type}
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
            aria-label="Monster name"
            value={name}
            disabled={ro}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Description
          <textarea
            aria-label="Monster description"
            rows={2}
            value={description}
            disabled={ro}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
      </fieldset>

      <fieldset className="item-section">
        <legend>Art</legend>
        <div className="mob-sheets" role="listbox" aria-label="Monster sheets">
          {sheets.map((s) => (
            <button
              key={s}
              type="button"
              role="option"
              title={s}
              aria-selected={row.sprite === `sheet:${s}`}
              disabled={ro}
              onClick={() => set({ sprite: `sheet:${s}` })}
            >
              <MobPicture sprite={`sheet:${s}`} size={44} />
              <span>{s}</span>
            </button>
          ))}
        </div>
        <label>
          Or a paper-doll look (layer=part@palette, separated by spaces)
          <input
            aria-label="Monster look"
            value={row.sprite}
            disabled={ro}
            onChange={(e) => set({ sprite: e.target.value })}
          />
        </label>
        <BuildLookButton sprite={row.sprite} disabled={ro} onChange={(sprite) => set({ sprite })} />
        {!ro && <LookCodePicker code={row.sprite} onChange={(sprite) => set({ sprite })} />}
      </fieldset>

      <fieldset className="item-section">
        <legend>Stats</legend>
        <div className="item-row">
          {num('Level', row.level, ro, (n) => set({ level: n }), 1)}
          {num('HP', row.hp, ro, (n) => set({ hp: n }), 1)}
          {num('EXP', row.exp, ro, (n) => set({ exp: n }))}
          {num('Speed', row.speed, ro, (n) => set({ speed: n }))}
          {num('Touch damage', Number(row.touch_damage ?? 0), ro, (n) => set({ touch_damage: n }))}
        </div>
      </fieldset>

      <fieldset className="item-section">
        <legend>Combat stats</legend>
        <p className="hint">
          What the damage rules read, such as defense: the same stats players have.
        </p>
        {row.stats.length === 0 && (
          <p className="muted">No stats beyond HP: it takes plain hits.</p>
        )}
        {row.stats.map((line, i) => (
          <div key={i} className="item-row" role="group" aria-label={`Monster stat ${i + 1}`}>
            <label>
              Stat
              <select
                aria-label={`Monster stat ${i + 1} name`}
                value={line.stat}
                disabled={ro}
                onChange={(e) => setStat(i, { stat: e.target.value })}
              >
                {[...new Set([line.stat, ...statKeys])].map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Value
              <input
                type="number"
                aria-label={`Monster stat ${i + 1} value`}
                value={line.value}
                disabled={ro}
                onChange={(e) => setStat(i, { value: Number(e.target.value) || 0 })}
              />
            </label>
            {!ro && (
              <button
                type="button"
                className="small"
                onClick={() => set({ stats: row.stats.filter((_, j) => j !== i) })}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        {!ro && (
          <label>
            Add a stat
            <select
              aria-label="Add a monster stat"
              value=""
              onChange={(e) => {
                if (e.target.value) {
                  set({ stats: [...row.stats, { stat: e.target.value, value: 0 }] });
                }
              }}
            >
              <option value="">Choose a stat…</option>
              {statKeys
                .filter((k) => !row.stats.some((x) => x.stat === k))
                .map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
            </select>
          </label>
        )}
      </fieldset>

      <fieldset className="item-section">
        <legend>Behaviour</legend>
        <div className="item-row">
          <label>
            Type
            <select
              aria-label="Monster type"
              value={row.type}
              disabled={ro}
              onChange={(e) => set({ type: e.target.value })}
            >
              {enumOf('type').map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            Aggro
            <select
              aria-label="Monster aggro"
              value={row.aggro}
              disabled={ro}
              onChange={(e) => set({ aggro: e.target.value })}
            >
              {enumOf('aggro').map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          {num('Wander radius', Number(row.wander_radius ?? 0), ro, (n) =>
            set({ wander_radius: n }),
          )}
          {row.aggro_area !== 'region' &&
            num('Aggro radius', Number(row.aggro_radius ?? 0), ro, (n) => set({ aggro_radius: n }))}
        </div>
        <div className="item-row">
          <AggroAreaChoice
            name="Monster"
            kinds={[
              { value: 'around_self', label: 'A circle round where it stands (with the leash)' },
              { value: 'around_home', label: 'A circle fixed round its home spot' },
              { value: 'region', label: 'A map region' },
            ]}
            area={String(row.aggro_area ?? 'around_self')}
            region={Number(row.aggro_region ?? 0)}
            disabled={ro}
            onArea={(aggro_area) => set({ aggro_area })}
            onRegion={(aggro_region) => set({ aggro_region })}
          />
          <label className="check">
            <input
              type="checkbox"
              aria-label="Monster return home"
              checked={row.return_home !== false}
              disabled={ro}
              onChange={(e) => set({ return_home: e.target.checked })}
            />
            Walks back home when a fight ends
          </label>
        </div>
        <p className="hint">
          {row.aggro_area === 'around_home'
            ? 'It attacks what enters the circle round its home spot, follows while that stays inside it, lets go when it leaves, and the leash is not used.'
            : row.aggro_area === 'region'
              ? 'It attacks what enters the region, follows while that stays inside it and lets go when it leaves; the aggro radius and the leash are not used.'
              : 'It looks round wherever it stands, and gives up past its leash. A spawner or a map rule can set a different area.'}{' '}
          Off "walks back home", it stays where the fight ended, heals there and idles.
        </p>
        <div className="item-row">
          <label className="check">
            <input
              type="checkbox"
              checked={row.boss}
              disabled={ro}
              onChange={(e) => set({ boss: e.target.checked, mini_boss: false })}
            />
            Boss
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={row.mini_boss}
              disabled={ro}
              onChange={(e) => set({ mini_boss: e.target.checked, boss: false })}
            />
            Mini-boss
          </label>
        </div>
      </fieldset>

      <fieldset className="item-section">
        <legend>Drops</legend>
        <div className="item-row">
          <label>
            Loot table
            <select
              aria-label="Monster loot table"
              value={row.loot_table}
              disabled={ro}
              onChange={(e) => set({ loot_table: e.target.value })}
            >
              <option value="">nothing</option>
              {[...new Set([row.loot_table, ...tables])].filter(Boolean).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          {row.loot_table && (
            <button
              type="button"
              className="small"
              onClick={() => onOpen('loot.table', row.loot_table)}
            >
              Edit the drops
            </button>
          )}
        </div>
        {row.loot_table && sharedWith(row.loot_table) > 0 && (
          <p className="hint">
            {sharedWith(row.loot_table)} other monster(s) use this table: changing it changes
            theirs.
          </p>
        )}
        <div className="item-row">
          <Gold
            label="Gold chance %"
            value={table.row.gold_chance}
            ro={ro}
            max={100}
            onChange={(gold_chance) => setDrops({ gold_chance })}
          />
          <Gold
            label="Gold least"
            value={table.row.gold_min}
            ro={ro}
            onChange={(gold_min) => setDrops({ gold_min })}
          />
          <Gold
            label="Gold most"
            value={table.row.gold_max}
            ro={ro}
            onChange={(gold_max) => setDrops({ gold_max })}
          />
        </div>
        {table.row.entries.length === 0 && (
          <p className="muted">No item drops yet. Add an item below.</p>
        )}
        <ul className="mob-drops" aria-label="Drops">
          {table.row.entries.map((d, i) => (
            <li key={i} data-drop={i} className="item-row">
              <ItemIcon icon={items.find((x) => x.id === d.item)?.icon ?? ''} size={32} />
              <label>
                Item
                <select
                  aria-label={`Drop ${i + 1} item`}
                  value={d.item}
                  disabled={ro}
                  onChange={(e) => setDrop(i, { item: Number(e.target.value) })}
                >
                  {[...new Set([d.item, ...items.map((x) => x.id)])].map((id) => (
                    <option key={id} value={id}>
                      {itemName(
                        items.find((x) => x.id === id),
                        id,
                      )}
                    </option>
                  ))}
                </select>
              </label>
              <Gold
                label={`Drop ${i + 1} chance %`}
                value={d.chance}
                ro={ro}
                max={100}
                step={0.5}
                onChange={(chance) => setDrop(i, { chance })}
              />
              <Gold
                label={`Drop ${i + 1} least`}
                value={d.min}
                ro={ro}
                least={1}
                onChange={(min) => setDrop(i, { min, max: Math.max(d.max, min) })}
              />
              <Gold
                label={`Drop ${i + 1} most`}
                value={d.max}
                ro={ro}
                least={1}
                onChange={(max) => setDrop(i, { max, min: Math.min(d.min, max) })}
              />
              {!ro && (
                <button
                  type="button"
                  className="small"
                  onClick={() => setDrops({ entries: table.row.entries.filter((_, j) => j !== i) })}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        {!ro && (
          <label>
            Add an item
            <select
              aria-label="Add a drop"
              value=""
              onChange={(e) => {
                if (e.target.value) {
                  setDrops({
                    entries: [
                      ...table.row.entries,
                      {
                        item: Number(e.target.value),
                        chance: 50,
                        min: 1,
                        max: 1,
                        grade: '',
                        min_level: 0,
                        max_level: 0,
                      },
                    ],
                  });
                }
              }}
            >
              <option value="">Choose an item…</option>
              {items.map((x) => (
                <option key={x.id} value={x.id}>
                  {itemName(x, x.id)}
                </option>
              ))}
            </select>
          </label>
        )}
      </fieldset>

      <fieldset className="item-section">
        <legend>Where it spawns</legend>
        {spawns.length === 0 ? (
          <p className="muted">Nowhere yet: place a spawner on a map (Maps, or Content, Mobs).</p>
        ) : (
          <ul className="mob-spawns">
            {spawns.map((s) => (
              <li key={s.id}>
                Map #{s.map}: {s.count} at a time
                <button
                  type="button"
                  className="small"
                  onClick={() => onOpen('mobs.spawner', String(s.id))}
                >
                  Open
                </button>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <FieldGroup
        title="How it fights"
        hint="Its helpers' call range, when it gives up a chase, the distance it keeps, when it flees, contact damage, and its moves."
        keys={[
          'behaviours',
          'basic_weight',
          'assist_radius',
          'reset_ms',
          'keep_distance',
          'flee_hp_percent',
          'touch_ms',
        ]}
        fields={schema.schema.fields}
        row={row as unknown as Record<string, unknown>}
        readOnly={ro}
        onChange={(k, v) => set({ [k]: v } as Partial<Mob>)}
      />
      <FieldGroup
        title="Resistances"
        hint="Less damage from an element, and statuses that never take hold."
        keys={['resistances', 'immunities']}
        fields={schema.schema.fields}
        row={row as unknown as Record<string, unknown>}
        readOnly={ro}
        onChange={(k, v) => set({ [k]: v } as Partial<Mob>)}
      />
      <details className="item-section">
        <summary>Every field</summary>
        {Object.entries(schema.schema.fields)
          .filter(([k]) => k !== 'id')
          .map(([k, spec]) => (
            <Field
              key={k}
              name={k}
              path={k}
              spec={spec}
              value={row[k]}
              readOnly={ro}
              onChange={(v) => set({ [k]: v } as Partial<Mob>)}
            />
          ))}
      </details>

      {canEdit && (
        <div className="actions sticky">
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            {isNew ? 'Create monster' : 'Save monster'}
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

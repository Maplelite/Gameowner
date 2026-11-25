import { useEffect, useId, useMemo, useState } from 'react';
import { Split } from '../ui/Split.js';
import { EDITOR_SIZE } from '../ui/sizes.js';
import { editorApi, errorText } from '../api.js';
import { RecordForm } from '../database/RecordForm.js';
import { whenLeaving } from '../database/record.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { defaultsOf, ItemIcon } from '../items/ItemsTab.js';
import type { TypeSchema } from '../RowEditor.js';

/**
 * The Crafting tab of the Database window (B6.10; owner, 7 November: "Update editor as you
 * go with new stuff"): recipes with their ingredients and product picked by name with
 * icons, professions, gathering nodes with where they stand on the maps, and disassembly
 * tables. Plain-words forms for what people set most; "Every field" holds the rest.
 */

interface Stored<R> {
  key: string;
  row: R;
  revision: number;
}
type Row = Record<string, unknown> & { id: number };
interface Profession extends Row {
  name: string;
  kind: 'crafting' | 'gathering';
  max_level: number;
  xp_per_level: number;
  xp_table: number[];
}
interface Ingredient {
  item: number;
  quantity: number;
}
interface Recipe extends Row {
  name: string;
  profession: number;
  level: number;
  product: number;
  quantity: number;
  ingredients: Ingredient[];
  gold: number;
  craft_ms: number;
  success_percent: number;
  loss_percent: number;
  xp: number;
}
interface Node extends Row {
  name: string;
  profession: number;
  level: number;
  item: number;
  min_amount: number;
  max_amount: number;
  gather_ms: number;
  respawn_seconds: number;
  xp: number;
}
interface Placement extends Row {
  node: number;
  map: number;
  x: number;
  y: number;
  radius: number;
}
interface Table extends Row {
  name: string;
  item: number;
  grade: string;
  min_level: number;
  max_level: number;
  gold: number;
  results: { item: number; min: number; max: number; chance: number }[];
}
interface ItemRow {
  id: number;
  name: string;
  icon: string;
  look: { part: string }[];
}
interface MapRow {
  id: number;
  name: string;
}

const TYPES = {
  recipes: 'crafting.recipe',
  professions: 'crafting.profession',
  nodes: 'crafting.node',
  placements: 'crafting.placement',
  disassembly: 'crafting.disassembly',
} as const;

type Group = 'recipes' | 'professions' | 'nodes' | 'disassembly';
const GROUPS: { id: Group; label: string; about: string; noun: string }[] = [
  {
    id: 'recipes',
    label: 'Recipes',
    noun: 'recipe',
    about:
      'What can be made: the ingredients, the profession and its level, the time and the chance.',
  },
  {
    id: 'professions',
    label: 'Professions',
    noun: 'profession',
    about: 'Smithing, alchemy, mining…: each has levels that grow with use.',
  },
  {
    id: 'nodes',
    label: 'Gathering',
    noun: 'node',
    about:
      'Herbs and ores on the maps: what they give, how long they take and when they come back.',
  },
  {
    id: 'disassembly',
    label: 'Disassembly',
    noun: 'table',
    about: 'What breaking down gear gives back, by item or by grade and level.',
  },
];

const nextId = (ids: number[]) => {
  const used = new Set(ids);
  let id = Math.max(0, ...ids) + 1;
  while (used.has(id)) id++;
  return id;
};

export function CraftingTab({ canEdit }: { canEdit: boolean }) {
  return (
    <StringsProvider>
      <Crafting canEdit={canEdit} />
    </StringsProvider>
  );
}

function Crafting({ canEdit }: { canEdit: boolean }) {
  const strings = useStrings();
  const [group, setGroup] = useState<Group>('recipes');
  const [filter, setFilter] = useState('');
  const [data, setData] = useState<{
    professions: Stored<Profession>[];
    recipes: Stored<Recipe>[];
    nodes: Stored<Node>[];
    placements: Stored<Placement>[];
    disassembly: Stored<Table>[];
  } | null>(null);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [maps, setMaps] = useState<MapRow[]>([]);
  const [grades, setGrades] = useState<string[]>([]);
  const [schemas, setSchemas] = useState<Record<string, TypeSchema>>({});
  const [open, setOpen] = useState<{ row: Row; revision: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** What the last form said as it closed (saved or deleted), until the next action. */
  const [note, setNote] = useState<string | null>(null);

  const load = () =>
    Promise.all(
      Object.entries(TYPES).map(([k, type]) =>
        editorApi
          .get<{ rows: Stored<Row>[] }>(`/content/${type}`)
          .then((r) => [k, r.rows] as const),
      ),
    )
      .then((pairs) => setData(Object.fromEntries(pairs) as never))
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
    editorApi
      .get<{ rows: Stored<ItemRow>[] }>('/content/items.item')
      .then((r) => setItems(r.rows.map((s) => s.row)))
      .catch(() => {});
    editorApi
      .get<{ rows: Stored<MapRow>[] }>('/content/core-world.map')
      .then((r) => setMaps(r.rows.map((s) => s.row)))
      .catch(() => {});
    editorApi
      .get<{ rows: { key: string }[] }>('/content/items.grade')
      .then((r) => setGrades(r.rows.map((s) => s.key)))
      .catch(() => {});
    for (const type of Object.values(TYPES)) {
      editorApi
        .get<TypeSchema>(`/types/${type}/schema`)
        .then((s) => setSchemas((all) => ({ ...all, [type]: s })))
        .catch((err: unknown) => setError(errorText(err)));
    }
  }, []);

  const byItem = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const itemName = (id: number) => {
    const i = byItem.get(id);
    return i?.name ? (strings.textOf(i.name) ?? i.name) : `Item ${id}`;
  };
  const text = (key: string, fallback: string) => (key ? (strings.textOf(key) ?? key) : fallback);
  const profName = (id: number) => {
    const p = data?.professions.find((x) => x.row.id === id);
    return p ? text(p.row.name, `Profession ${id}`) : `Profession ${id}`;
  };
  const mapName = (id: number) => {
    const m = maps.find((x) => x.id === id);
    return m ? text(m.name, `Map ${id}`) : `Map ${id}`;
  };

  const type = TYPES[group === 'nodes' ? 'nodes' : group];
  const schema = schemas[type];
  const info = GROUPS.find((g) => g.id === group)!;
  const rows = (data?.[group === 'nodes' ? 'nodes' : group] ?? []) as Stored<Row>[];
  const q = filter.trim().toLowerCase();
  const nameOf = (g: Group, r: Row): string => {
    if (g === 'recipes') {
      const x = r as Recipe;
      return x.name ? text(x.name, '') : itemName(x.product);
    }
    if (g === 'professions') return text((r as Profession).name, `Profession ${r.id}`);
    if (g === 'nodes') return text((r as Node).name, itemName((r as Node).item));
    const t = r as Table;
    return t.name
      ? text(t.name, '')
      : t.item
        ? itemName(t.item)
        : `${t.grade || 'Any grade'}, levels ${t.min_level} to ${t.max_level}`;
  };
  const shown = rows
    .filter(
      (s) => !q || String(s.row.id).includes(q) || nameOf(group, s.row).toLowerCase().includes(q),
    )
    .sort((a, b) => a.row.id - b.row.id);

  const create = () => {
    if (!schema) return;
    const id = nextId(rows.map((s) => s.row.id));
    const start: Row = { ...defaultsOf(schema.schema), id };
    // A recipe or a node starts on the first profession of its kind, so it is valid at once.
    const first = (kind: string) => data?.professions.find((p) => p.row.kind === kind)?.row.id;
    if (group === 'recipes' && first('crafting')) start.profession = first('crafting');
    if (group === 'nodes' && first('gathering')) start.profession = first('gathering');
    setNote(null);
    setOpen({ row: start, revision: 0 });
  };

  const common = {
    canEdit,
    items,
    byItem,
    itemName,
  };

  return (
    <Split
      id="db.crafting"
      label="recipe editor"
      className="items-tab crafting-tab"
      side="end"
      size={EDITOR_SIZE}
    >
      <section className="items-list" aria-label="Crafting">
        <div className="items-tools">
          <nav aria-label="Crafting groups" className="subnav">
            {GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                aria-current={group === g.id}
                onClick={() =>
                  whenLeaving(() => {
                    setGroup(g.id);
                    setOpen(null);
                    setNote(null);
                    setFilter('');
                  })
                }
              >
                {g.label}
                <span className="count">
                  {(data?.[g.id === 'nodes' ? 'nodes' : g.id] ?? []).length}
                </span>
              </button>
            ))}
          </nav>
          <input
            type="search"
            aria-label="Find in crafting"
            placeholder="Find by name or id"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {canEdit && (
            <button
              type="button"
              className="primary"
              disabled={!schema}
              onClick={() => whenLeaving(create)}
            >
              {`New ${info.noun}`}
            </button>
          )}
        </div>
        <p className="hint">{info.about}</p>
        {note && (
          <p className="ok" role="status">
            {note}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {data === null ? (
          <p className="muted">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="muted">{`Nothing here yet. New ${info.noun} makes one.`}</p>
        ) : (
          <table className="items-table" aria-label={info.label}>
            <thead>
              <tr>
                <th aria-label="Icon" />
                <th>Name</th>
                {group === 'recipes' && (
                  <>
                    <th>Profession</th>
                    <th>Lv</th>
                    <th>Needs</th>
                    <th>Gold</th>
                  </>
                )}
                {group === 'professions' && (
                  <>
                    <th>Kind</th>
                    <th>Top level</th>
                  </>
                )}
                {group === 'nodes' && (
                  <>
                    <th>Profession</th>
                    <th>Lv</th>
                    <th>Gives</th>
                    <th>Placed</th>
                  </>
                )}
                {group === 'disassembly' && (
                  <>
                    <th>Fee</th>
                    <th>Gives</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => {
                const r = s.row;
                const pic =
                  group === 'recipes'
                    ? (r as Recipe).product
                    : group === 'nodes'
                      ? (r as Node).item
                      : group === 'disassembly'
                        ? (r as Table).item
                        : 0;
                const def = byItem.get(pic);
                return (
                  <tr
                    key={s.key}
                    data-crafting={r.id}
                    className={open?.row.id === r.id ? 'selected' : ''}
                    onClick={() =>
                      whenLeaving(() => {
                        setNote(null);
                        setOpen({ row: structuredClone(r), revision: s.revision });
                      })
                    }
                  >
                    <td>
                      {def && <ItemIcon icon={def.icon} part={def.look[0]?.part} size={32} />}
                    </td>
                    <td>
                      <b>{nameOf(group, r)}</b>
                      <span className="muted"> #{r.id}</span>
                    </td>
                    {group === 'recipes' && (
                      <>
                        <td>{profName((r as Recipe).profession)}</td>
                        <td>{(r as Recipe).level}</td>
                        <td className="muted">
                          {(r as Recipe).ingredients
                            .map((i) => `${i.quantity} x ${itemName(i.item)}`)
                            .join(', ') || '–'}
                        </td>
                        <td>{(r as Recipe).gold || '–'}</td>
                      </>
                    )}
                    {group === 'professions' && (
                      <>
                        <td>{(r as Profession).kind}</td>
                        <td>{(r as Profession).max_level}</td>
                      </>
                    )}
                    {group === 'nodes' && (
                      <>
                        <td>{profName((r as Node).profession)}</td>
                        <td>{(r as Node).level}</td>
                        <td className="muted">
                          {rangeText((r as Node).min_amount, (r as Node).max_amount)} x{' '}
                          {itemName((r as Node).item)}
                        </td>
                        <td>{data.placements.filter((p) => p.row.node === r.id).length}</td>
                      </>
                    )}
                    {group === 'disassembly' && (
                      <>
                        <td>{(r as Table).gold || '–'}</td>
                        <td className="muted">
                          {(r as Table).results
                            .map((x) => `${rangeText(x.min, x.max)} x ${itemName(x.item)}`)
                            .join(', ') || '–'}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {open && schema && data && (
        <RecordForm<Row>
          key={`${group}-${open.row.id}`}
          type={type}
          noun={info.noun}
          start={open}
          schema={schema}
          keyOf={(r) => String(r.id)}
          heading={(r, name) => name || nameOf(group, r)}
          nameKey={`${type}.${open.row.id}.name`}
          canEdit={canEdit}
          onApplied={(saved) => {
            // The kinds' forms read the saved row (a node's placements need its revision).
            setOpen(saved);
            void load();
          }}
          onClose={(said) => {
            setOpen(null);
            setNote(said ?? null);
            void load();
          }}
        >
          {(row, set) =>
            group === 'recipes' ? (
              <RecipeForm
                row={row as Recipe}
                set={set}
                professions={data.professions
                  .map((p) => p.row)
                  .filter((p) => p.kind === 'crafting')}
                profName={profName}
                {...common}
              />
            ) : group === 'professions' ? (
              <ProfessionForm row={row as Profession} set={set} canEdit={canEdit} />
            ) : group === 'nodes' ? (
              <NodeForm
                row={row as Node}
                set={set}
                professions={data.professions
                  .map((p) => p.row)
                  .filter((p) => p.kind === 'gathering')}
                profName={profName}
                placements={data.placements.filter((p) => p.row.node === row.id)}
                allPlacementIds={data.placements.map((p) => p.row.id)}
                maps={maps}
                mapName={mapName}
                isNew={open.revision === 0}
                onPlaced={() => void load()}
                {...common}
              />
            ) : (
              <TableForm row={row as Table} set={set} grades={grades} {...common} />
            )
          }
        </RecordForm>
      )}
    </Split>
  );
}

const rangeText = (min: number, max: number) => (min === max ? String(min) : `${min} to ${max}`);

interface Common {
  canEdit: boolean;
  items: ItemRow[];
  byItem: Map<number, ItemRow>;
  itemName(id: number): string;
}

/** A number box that keeps what is typed and reports whole numbers. */
function Num({
  label,
  value,
  onChange,
  min = 0,
  max,
  step = 1,
  disabled,
}: {
  label: string;
  value: number;
  onChange(n: number): void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : 0}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

/** An item picked by name with its icon: type a name, choose from the list. */
function ItemPick({
  label,
  value,
  items,
  byItem,
  itemName,
  onPick,
  disabled,
  allowNone,
}: {
  label: string;
  value: number;
  onPick(id: number): void;
  disabled?: boolean;
  allowNone?: boolean;
} & Pick<Common, 'items' | 'byItem' | 'itemName'>) {
  const list = useId();
  const def = byItem.get(value);
  const [typed, setTyped] = useState('');
  return (
    <div className="item-row item-pick">
      {def && <ItemIcon icon={def.icon} part={def.look[0]?.part} size={28} />}
      <label>
        {label}
        <input
          aria-label={label}
          list={list}
          disabled={disabled}
          value={typed || (value ? `${itemName(value)} #${value}` : '')}
          placeholder="Type an item's name"
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const text = e.target.value;
            const m = /#(\d+)$/.exec(text);
            if (m) {
              setTyped('');
              onPick(Number(m[1]));
            } else if (allowNone && text === '') {
              setTyped('');
              onPick(0);
            } else setTyped(text);
          }}
        />
      </label>
      <datalist id={list}>
        {items.map((i) => (
          <option key={i.id} value={`${itemName(i.id)} #${i.id}`} />
        ))}
      </datalist>
    </div>
  );
}

function RecipeForm({
  row,
  set,
  professions,
  profName,
  canEdit,
  ...pick
}: {
  row: Recipe;
  set(patch: Record<string, unknown>): void;
  professions: Profession[];
  profName(id: number): string;
} & Common) {
  const ro = !canEdit;
  const [adding, setAdding] = useState(0);
  const setIngredient = (i: number, patch: Partial<Ingredient>) =>
    set({ ingredients: row.ingredients.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  const summary =
    `${row.ingredients.map((i) => `${i.quantity} x ${pick.itemName(i.item)}`).join(' + ') || 'nothing'}` +
    `${row.gold ? ` + ${row.gold} gold` : ''} → ${row.quantity} x ${pick.itemName(row.product)}`;
  return (
    <>
      <fieldset className="item-section">
        <legend>What it makes</legend>
        <ItemPick
          label="Recipe product"
          value={row.product}
          onPick={(product) => set({ product })}
          disabled={ro}
          {...pick}
        />
        <div className="item-row">
          <Num
            label="Recipe product amount"
            value={row.quantity}
            min={1}
            onChange={(quantity) => set({ quantity })}
            disabled={ro}
          />
          <label>
            Profession
            <select
              aria-label="Recipe profession"
              value={row.profession}
              disabled={ro}
              onChange={(e) => set({ profession: Number(e.target.value) })}
            >
              {!professions.some((p) => p.id === row.profession) && (
                <option value={row.profession}>{profName(row.profession)}</option>
              )}
              {professions.map((p) => (
                <option key={p.id} value={p.id}>
                  {profName(p.id)}
                </option>
              ))}
            </select>
          </label>
          <Num
            label="Recipe level"
            value={row.level}
            min={1}
            onChange={(level) => set({ level })}
            disabled={ro}
          />
        </div>
      </fieldset>
      <fieldset className="item-section">
        <legend>Ingredients</legend>
        <table className="item-stats">
          <tbody>
            {row.ingredients.map((ing, i) => (
              <tr key={i} data-ingredient={ing.item}>
                <td>
                  <ItemIcon
                    icon={pick.byItem.get(ing.item)?.icon ?? ''}
                    part={pick.byItem.get(ing.item)?.look[0]?.part}
                    size={28}
                  />
                </td>
                <td>{pick.itemName(ing.item)}</td>
                <td>
                  <input
                    aria-label={`Ingredient ${i + 1} amount`}
                    type="number"
                    min={1}
                    value={ing.quantity}
                    disabled={ro}
                    onChange={(e) => setIngredient(i, { quantity: Number(e.target.value) })}
                  />
                </td>
                <td>
                  {canEdit && (
                    <button
                      type="button"
                      className="small"
                      onClick={() =>
                        set({ ingredients: row.ingredients.filter((_, n) => n !== i) })
                      }
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {row.ingredients.length === 0 && <p className="muted">No ingredients yet.</p>}
        {canEdit && (
          <div className="item-row">
            <ItemPick
              label="Add an ingredient"
              value={adding}
              onPick={(id) => {
                if (row.ingredients.some((i) => i.item === id)) return;
                set({ ingredients: [...row.ingredients, { item: id, quantity: 1 }] });
                setAdding(0);
              }}
              {...pick}
            />
          </div>
        )}
      </fieldset>
      <fieldset className="item-section">
        <legend>Cost, time and chance</legend>
        <div className="item-row">
          <Num
            label="Recipe gold cost"
            value={row.gold}
            onChange={(gold) => set({ gold })}
            disabled={ro}
          />
          <Num
            label="Craft time in seconds"
            value={row.craft_ms / 1000}
            step={0.1}
            onChange={(s) => set({ craft_ms: Math.round(s * 1000) })}
            disabled={ro}
          />
          <Num label="Recipe points" value={row.xp} onChange={(xp) => set({ xp })} disabled={ro} />
        </div>
        <div className="item-row">
          <Num
            label="Success chance (%)"
            value={row.success_percent}
            min={1}
            max={100}
            onChange={(success_percent) => set({ success_percent })}
            disabled={ro}
          />
          <Num
            label="Lost on failure (%)"
            value={row.loss_percent}
            max={100}
            onChange={(loss_percent) => set({ loss_percent })}
            disabled={ro}
          />
        </div>
        <p className="hint" aria-label="Recipe preview">
          {summary}
          {row.success_percent < 100 ? `, ${row.success_percent}% to work` : ''}
          {row.craft_ms ? `, ${row.craft_ms / 1000} s` : ''}
        </p>
      </fieldset>
    </>
  );
}

function ProfessionForm({
  row,
  set,
  canEdit,
}: {
  row: Profession;
  set(patch: Record<string, unknown>): void;
  canEdit: boolean;
}) {
  const ro = !canEdit;
  return (
    <fieldset className="item-section">
      <legend>How it grows</legend>
      <div className="item-row">
        <label>
          Profession kind
          <select
            aria-label="Profession kind"
            value={row.kind}
            disabled={ro}
            onChange={(e) => set({ kind: e.target.value })}
          >
            <option value="crafting">Crafting (has recipes)</option>
            <option value="gathering">Gathering (has nodes)</option>
          </select>
        </label>
        <Num
          label="Top level"
          value={row.max_level}
          min={1}
          max={100}
          onChange={(max_level) => set({ max_level })}
          disabled={ro}
        />
        <Num
          label="Points per level"
          value={row.xp_per_level}
          min={1}
          onChange={(xp_per_level) => set({ xp_per_level })}
          disabled={ro}
        />
      </div>
      <label>
        Own curve: points from level n to n + 1, comma separated (empty: the rule below)
        <input
          aria-label="Points curve"
          type="text"
          defaultValue={(row.xp_table ?? []).join(', ')}
          disabled={ro}
          onBlur={(e) => {
            const list = e.target.value
              .split(',')
              .map((v) => Math.round(Number(v.trim())))
              .filter((n) => Number.isFinite(n) && n >= 1);
            set({ xp_table: list });
          }}
        />
      </label>
      <p className="hint">
        {(row.xp_table ?? []).length > 0
          ? `Level 2 takes ${row.xp_table[0]} points, then ${row.xp_table.slice(1).join(', ') || 'the rule below'}. Past the list: `
          : ''}
        Level n to n + 1 takes n x {row.xp_per_level} points: {row.xp_per_level} for level 2,{' '}
        {2 * row.xp_per_level} more for level 3.
      </p>
    </fieldset>
  );
}

/**
 * Runs a placement change under the edit lease of every map it touches (a row's old map and,
 * when it moves, the new one: the server asks for both), as the map editor does. A lease this
 * designer already held (the map is open in the map editor) is renewed and kept; only a lease
 * taken here is let go after.
 */
async function withLease<T>(maps: number[], run: () => Promise<T>): Promise<T> {
  const taken: string[] = [];
  try {
    for (const map of new Set(maps)) {
      const resource = `map:${map}`;
      // A lease that is there and can be acquired is this designer's own already.
      const held = (
        await editorApi.get<{ leases: { resource: string; expiresAt: string }[] }>('/leases')
      ).leases.some((l) => l.resource === resource && new Date(l.expiresAt).getTime() > Date.now());
      await editorApi.post('/leases', { resource });
      if (!held) taken.push(resource);
    }
    return await run();
  } finally {
    for (const resource of taken) {
      await editorApi.del(`/leases/${encodeURIComponent(resource)}`).catch(() => {});
    }
  }
}

function NodeForm({
  row,
  set,
  professions,
  profName,
  placements,
  allPlacementIds,
  maps,
  mapName,
  isNew,
  onPlaced,
  canEdit,
  ...pick
}: {
  row: Node;
  set(patch: Record<string, unknown>): void;
  professions: Profession[];
  profName(id: number): string;
  placements: Stored<Placement>[];
  allPlacementIds: number[];
  maps: MapRow[];
  mapName(id: number): string;
  isNew: boolean;
  onPlaced(): void;
} & Common) {
  const ro = !canEdit;
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const targetMap = target ?? maps[0]?.id ?? 0;
  const run = async (touched: number[], what: () => Promise<unknown>, ok: string) => {
    setMessage(null);
    try {
      await withLease(touched, what);
      setMessage({ kind: 'ok', text: ok });
      onPlaced();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };
  const savePlacement = (p: Stored<Placement>, patch: Partial<Placement>) =>
    run(
      [p.row.map, patch.map ?? p.row.map],
      () =>
        editorApi.put(`/content/crafting.placement/${p.row.id}`, {
          row: { ...p.row, ...patch },
          revision: p.revision,
        }),
      'Saved. Publish to put it in the game.',
    );
  const add = () =>
    run(
      [targetMap],
      async () => {
        const id = nextId(allPlacementIds);
        await editorApi.put(`/content/crafting.placement/${id}`, {
          row: { id, node: row.id, map: targetMap, x: 64, y: 64, radius: 40 },
          revision: 0,
        });
      },
      'Placed. Move it to where it should stand, then publish.',
    );
  const remove = (p: Stored<Placement>) =>
    run(
      [p.row.map],
      () => editorApi.del(`/content/crafting.placement/${p.row.id}?revision=${p.revision}`),
      'Removed.',
    );
  return (
    <>
      <fieldset className="item-section">
        <legend>What it gives</legend>
        <ItemPick
          label="Node item"
          value={row.item}
          onPick={(item) => set({ item })}
          disabled={ro}
          {...pick}
        />
        <div className="item-row">
          <Num
            label="Node amount from"
            value={row.min_amount}
            min={1}
            onChange={(min_amount) =>
              set({ min_amount, max_amount: Math.max(row.max_amount, min_amount) })
            }
            disabled={ro}
          />
          <Num
            label="Node amount to"
            value={row.max_amount}
            min={1}
            onChange={(max_amount) => set({ max_amount })}
            disabled={ro}
          />
          <label>
            Profession
            <select
              aria-label="Node profession"
              value={row.profession}
              disabled={ro}
              onChange={(e) => set({ profession: Number(e.target.value) })}
            >
              {!professions.some((p) => p.id === row.profession) && (
                <option value={row.profession}>{profName(row.profession)}</option>
              )}
              {professions.map((p) => (
                <option key={p.id} value={p.id}>
                  {profName(p.id)}
                </option>
              ))}
            </select>
          </label>
          <Num
            label="Node level"
            value={row.level}
            min={1}
            onChange={(level) => set({ level })}
            disabled={ro}
          />
        </div>
        <div className="item-row">
          <Num
            label="Gather time in seconds"
            value={row.gather_ms / 1000}
            step={0.1}
            onChange={(s) => set({ gather_ms: Math.round(s * 1000) })}
            disabled={ro}
          />
          <Num
            label="Comes back after (seconds)"
            value={row.respawn_seconds}
            min={1}
            onChange={(respawn_seconds) => set({ respawn_seconds })}
            disabled={ro}
          />
          <Num label="Node points" value={row.xp} onChange={(xp) => set({ xp })} disabled={ro} />
        </div>
      </fieldset>
      <fieldset className="item-section">
        <legend>Where it stands</legend>
        {isNew ? (
          <p className="muted">Create the node first, then place it on a map.</p>
        ) : (
          <>
            <table className="item-stats node-placements">
              <tbody>
                {placements.map((p) => (
                  <tr key={p.key} data-placement={p.row.id}>
                    <td>
                      <select
                        aria-label={`Placement ${p.row.id} map`}
                        value={p.row.map}
                        disabled={ro}
                        onChange={(e) => void savePlacement(p, { map: Number(e.target.value) })}
                      >
                        {maps.map((m) => (
                          <option key={m.id} value={m.id}>
                            {mapName(m.id)}
                          </option>
                        ))}
                      </select>
                    </td>
                    {(['x', 'y', 'radius'] as const).map((k) => (
                      <td key={k}>
                        <label>
                          {k}
                          <input
                            aria-label={`Placement ${p.row.id} ${k}`}
                            type="number"
                            min={k === 'radius' ? 8 : 0}
                            defaultValue={p.row[k]}
                            disabled={ro}
                            onBlur={(e) => {
                              const n = Math.round(Number(e.target.value));
                              if (Number.isFinite(n) && n !== p.row[k])
                                void savePlacement(p, { [k]: n });
                            }}
                          />
                        </label>
                      </td>
                    ))}
                    <td>
                      {canEdit && (
                        <button type="button" className="small" onClick={() => void remove(p)}>
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {placements.length === 0 && <p className="muted">It stands on no map yet.</p>}
            {canEdit && maps.length > 0 && (
              <div className="item-row">
                <select
                  aria-label="Map for a new placement"
                  value={targetMap}
                  onChange={(e) => setTarget(Number(e.target.value))}
                >
                  {maps.map((m) => (
                    <option key={m.id} value={m.id}>
                      {mapName(m.id)}
                    </option>
                  ))}
                </select>
                <button type="button" className="small" onClick={() => void add()}>
                  Place on a map
                </button>
                <span className="hint">Positions are in map pixels (a tile is 32).</span>
              </div>
            )}
          </>
        )}
        {message && (
          <span className={message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>
            {message.text}
          </span>
        )}
      </fieldset>
    </>
  );
}

function TableForm({
  row,
  set,
  grades,
  canEdit,
  ...pick
}: {
  row: Table;
  set(patch: Record<string, unknown>): void;
  grades: string[];
} & Common) {
  const ro = !canEdit;
  const [adding, setAdding] = useState(0);
  const setResult = (i: number, patch: Partial<Table['results'][number]>) =>
    set({ results: row.results.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  return (
    <>
      <fieldset className="item-section">
        <legend>What it is for</legend>
        <ItemPick
          label="Disassembly item"
          value={row.item}
          allowNone
          onPick={(item) => set({ item })}
          disabled={ro}
          {...pick}
        />
        <p className="hint">
          Empty: any gear of the grade and levels below. A table for one item beats a general one.
        </p>
        <div className="item-row">
          <label>
            Grade
            <select
              aria-label="Disassembly grade"
              value={row.grade}
              disabled={ro || row.item !== 0}
              onChange={(e) => set({ grade: e.target.value })}
            >
              <option value="">Any grade</option>
              {grades.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <Num
            label="Disassembly from level"
            value={row.min_level}
            onChange={(min_level) => set({ min_level })}
            disabled={ro || row.item !== 0}
          />
          <Num
            label="Disassembly to level"
            value={row.max_level}
            onChange={(max_level) => set({ max_level })}
            disabled={ro || row.item !== 0}
          />
          <Num
            label="Disassembly fee (gold)"
            value={row.gold}
            onChange={(gold) => set({ gold })}
            disabled={ro}
          />
        </div>
      </fieldset>
      <fieldset className="item-section">
        <legend>What it gives back</legend>
        <table className="item-stats">
          <tbody>
            {row.results.map((r, i) => (
              <tr key={i} data-result={r.item}>
                <td>
                  <ItemIcon
                    icon={pick.byItem.get(r.item)?.icon ?? ''}
                    part={pick.byItem.get(r.item)?.look[0]?.part}
                    size={28}
                  />
                </td>
                <td>{pick.itemName(r.item)}</td>
                {(
                  [
                    ['min', 'from'],
                    ['max', 'to'],
                    ['chance', 'chance %'],
                  ] as const
                ).map(([k, word]) => (
                  <td key={k}>
                    <input
                      aria-label={`Result ${i + 1} ${word}`}
                      type="number"
                      min={1}
                      max={k === 'chance' ? 100 : undefined}
                      value={r[k]}
                      disabled={ro}
                      onChange={(e) => setResult(i, { [k]: Number(e.target.value) })}
                    />
                  </td>
                ))}
                <td>
                  {canEdit && (
                    <button
                      type="button"
                      className="small"
                      onClick={() => set({ results: row.results.filter((_, n) => n !== i) })}
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {row.results.length === 0 && <p className="muted">It gives nothing back yet.</p>}
        {canEdit && (
          <ItemPick
            label="Add a result"
            value={adding}
            onPick={(id) => {
              set({ results: [...row.results, { item: id, min: 1, max: 1, chance: 100 }] });
              setAdding(0);
            }}
            {...pick}
          />
        )}
      </fieldset>
    </>
  );
}

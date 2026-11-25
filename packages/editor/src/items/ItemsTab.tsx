import { useEffect, useMemo, useRef, useState } from 'react';
import { formatIcon, iconUrl, PAPERDOLL_LAYERS, parseIcon } from '@mmorpg/shared';
import type { FieldSpec } from '@mmorpg/module-editor';
import { lpcSheetFinder, type PaperdollLayer } from '@mmorpg/render-core';
import { ApiError, editorApi, errorText } from '../api.js';
import { usePainterSaved } from '../painter.js';
import { base64Of } from '../assets/AssetsPanel.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import type { TypeSchema } from '../RowEditor.js';
import { Field, FieldGroup } from '../SchemaForm.js';
import { slotsOf, type Scroll, type SlotTable } from '../enhancement/odds.js';
import {
  bodyNeutralPart,
  bodyTypesOfIndex,
  creationBodyTypes,
  useLpcLibrary,
} from '../sprites/lpc-art.js';
import { BuildItemLookButton } from '../looks/BuildLook.js';
import { PartPicker } from '../sprites/PartPicker.js';
import { Split } from '../ui/Split.js';
import { useDraftUnsaved } from '../ui/unsaved.js';
import { EDITOR_SIZE } from '../ui/sizes.js';
import { ITEM_SHEET, loadIconSheets, type IconSheet } from './icon-sheets.js';
import { copiesText, fetchCopies, savedNotice } from './copies.js';

/**
 * The Items tab (owner, 7 November: "Editor needs item tab to list equipment with icon/stats
 * and info, be editable and have an item creator where you select the sprites, name and
 * info. Same for Use items, Etc items"). Three lists, each item with its icon, name, level,
 * type, stats and price; picking one opens it to edit, and New item opens the creator: the
 * icon from the game's item sheet or your own images (whole, or one cell of a sheet), the
 * name and description (kept in the Text table), the kind, the stats and the look worn.
 * Everything else of an item is under "Every field", so nothing is out of reach.
 */

const TYPE = 'items.item';

interface StatLine {
  stat: string;
  base: number;
  variance: number;
}
interface LookPart {
  layer: string;
  part: string;
  palette: string;
}
type Item = Record<string, unknown> & {
  id: number;
  name: string;
  description: string;
  icon: string;
  kind: string;
  equip_type: string;
  level: number;
  value: number;
  max_stack: number;
  bound_on_pickup: boolean;
  bound_on_equip: boolean;
  bind_to: 'character' | 'account';
  expires_after_s: number;
  expires_at: string;
  one_of_a_kind: boolean;
  stats: StatLine[];
  look: LookPart[];
};
interface Stored {
  key: string;
  row: Item;
  revision: number;
}

type Group = 'equipment' | 'use' | 'etc';
const GROUPS: { id: Group; label: string; kinds: string[]; about: string }[] = [
  {
    id: 'equipment',
    label: 'Equipment',
    kinds: ['equipment', 'costume'],
    about: 'Weapons, armour, accessories and costumes: worn, with stats and a look.',
  },
  {
    id: 'use',
    label: 'Use',
    kinds: ['consumable', 'ammo'],
    about: 'Potions, food, scrolls and ammo: used up, each with its effect.',
  },
  {
    id: 'etc',
    label: 'Etc',
    kinds: ['material', 'quest', 'setup', 'misc'],
    about: 'Crafting supplies, monster drops, quest items and the rest.',
  },
];
const groupOf = (kind: string): Group => GROUPS.find((g) => g.kinds.includes(kind))?.id ?? 'etc';

export function ItemsTab({ canEdit }: { canEdit: boolean }) {
  return (
    <StringsProvider>
      <Items canEdit={canEdit} />
    </StringsProvider>
  );
}

function Items({ canEdit }: { canEdit: boolean }) {
  const strings = useStrings();
  const [rows, setRows] = useState<Stored[] | null>(null);
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [group, setGroup] = useState<Group>('equipment');
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<{ row: Item; revision: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    editorApi
      .get<{ rows: Stored[] }>(`/content/${TYPE}`)
      .then((r) => setRows(r.rows))
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
    editorApi
      .get<TypeSchema>(`/types/${TYPE}/schema`)
      .then(setSchema)
      .catch((err: unknown) => setError(errorText(err)));
  }, []);
  // An item Painter gave an icon shows it at once (p34); an item open below keeps what was typed.
  usePainterSaved([TYPE], () => void load());

  const nameOf = (r: Item) => (r.name ? (strings.textOf(r.name) ?? r.name) : `Item ${r.id}`);
  const shown = useMemo(() => {
    const kinds = GROUPS.find((g) => g.id === group)!.kinds;
    const q = filter.trim().toLowerCase();
    return (rows ?? [])
      .filter((s) => kinds.includes(s.row.kind))
      .filter(
        (s) =>
          !q ||
          String(s.row.id).includes(q) ||
          nameOf(s.row).toLowerCase().includes(q) ||
          s.row.equip_type.toLowerCase().includes(q),
      )
      .sort((a, b) => a.row.level - b.row.level || a.row.id - b.row.id);
  }, [rows, group, filter, strings]);

  const create = () => {
    if (!schema) return;
    const used = new Set((rows ?? []).map((s) => s.row.id));
    let id = Math.max(0, ...used) + 1;
    while (used.has(id)) id++;
    const kind = GROUPS.find((g) => g.id === group)!.kinds[0]!;
    setOpen({ row: { ...defaultsOf(schema.schema), id, kind } as Item, revision: 0 });
  };

  const about = GROUPS.find((g) => g.id === group)!.about;
  return (
    <Split id="db.items" label="item editor" className="items-tab" side="end" size={EDITOR_SIZE}>
      <section className="items-list" aria-label="Items">
        <div className="items-tools">
          <nav aria-label="Item groups" className="subnav">
            {GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                aria-current={group === g.id}
                onClick={() => {
                  setGroup(g.id);
                  setOpen(null);
                }}
              >
                {g.label}
                <span className="count">
                  {(rows ?? []).filter((s) => g.kinds.includes(s.row.kind)).length}
                </span>
              </button>
            ))}
          </nav>
          <input
            type="search"
            aria-label="Find an item"
            placeholder="Find by name, id or type"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {canEdit && (
            <button type="button" className="primary" disabled={!schema} onClick={create}>
              New item
            </button>
          )}
        </div>
        <p className="hint">{about}</p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {rows === null ? (
          <p className="muted">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="muted">No items here yet. New item makes one.</p>
        ) : (
          <table className="items-table">
            <thead>
              <tr>
                <th aria-label="Icon" />
                <th>Name</th>
                <th>Lv</th>
                <th>Type</th>
                <th>{group === 'equipment' ? 'Stats' : 'Info'}</th>
                <th>Price</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr
                  key={s.key}
                  data-item={s.row.id}
                  className={open?.row.id === s.row.id ? 'selected' : ''}
                  onClick={() => setOpen({ row: structuredClone(s.row), revision: s.revision })}
                >
                  <td>
                    <ItemIcon icon={s.row.icon} part={s.row.look[0]?.part} size={32} />
                  </td>
                  <td>
                    <b>{nameOf(s.row)}</b>
                    <span className="muted"> #{s.row.id}</span>
                    {tagsOf(s.row).map((t) => (
                      <span key={t} className="item-tag">
                        {t}
                      </span>
                    ))}
                  </td>
                  <td>{s.row.level || '–'}</td>
                  <td>{s.row.equip_type || s.row.kind}</td>
                  <td className="muted">
                    {group === 'equipment'
                      ? statsText(s.row.stats) || '–'
                      : (strings.textOf(s.row.description) ?? '').slice(0, 60) || '–'}
                  </td>
                  <td>{s.row.value || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {open && schema && (
        <ItemEditor
          key={open.row.id}
          start={open.row}
          revision={open.revision}
          schema={schema}
          rows={rows ?? []}
          canEdit={canEdit}
          onSaved={(row, revision) => {
            setOpen({ row, revision });
            if (groupOf(row.kind) !== group) setGroup(groupOf(row.kind));
            void load();
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </Split>
  );
}

/** The short tags a list shows beside an item's name: when it goes, its binding, one of a kind. */
export function tagsOf(r: Item): string[] {
  const tags: string[] = [];
  if (r.expires_after_s > 0 || r.expires_at) tags.push('Expires');
  if (r.one_of_a_kind) tags.push('One of a kind');
  if (r.bound_on_pickup || r.bound_on_equip) {
    tags.push(r.bind_to === 'account' ? 'Account bound' : 'Bound');
  }
  return tags;
}

const statsText = (stats: StatLine[]) =>
  stats.map((s) => `${s.stat} ${s.base}${s.variance ? `±${s.variance}` : ''}`).join(', ');

/** Every field's default from the type's schema: a new item starts from these. */
export function defaultsOf(spec: Extract<FieldSpec, { kind: 'object' }>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(spec.fields)) {
    if ('default' in f && f.default !== undefined) out[k] = structuredClone(f.default);
  }
  return out;
}

/** An LPC part's picture: the front-most plain sheet of the part (as the game's bag draws it). */
export const lpcSheet = lpcSheetFinder('/assets/lpc/');

/** The item sheet's wooden box: what the game shows for an item with no art of its own. */
const BOX_ICON = `${ITEM_SHEET.file}#320,224,32`;

/**
 * An icon as the game draws it: its own (an image, or one cell of a sheet scaled up); else a
 * frame of the look it wears (walking, facing down); else the box.
 */
export function ItemIcon({ icon, part = '', size }: { icon: string; part?: string; size: number }) {
  const [sheet, setSheet] = useState<string>();
  useEffect(() => {
    let live = true;
    if (!icon && part) void lpcSheet(part).then((u) => live && setSheet(u));
    return () => {
      live = false;
    };
  }, [icon, part]);
  if (!icon && sheet) {
    // The universal LPC sheet: 64 px frames; row 10 walks facing down.
    return (
      <span className="item-icon" style={{ width: size, height: size }}>
        <span
          style={{
            display: 'block',
            width: 64,
            height: 64,
            backgroundImage: `url(${sheet})`,
            backgroundPosition: '0 -640px',
            transform: `scale(${size / 64})`,
            transformOrigin: '0 0',
            imageRendering: 'pixelated',
          }}
        />
      </span>
    );
  }
  const ref = parseIcon(icon || BOX_ICON);
  if (!ref) return <span className="item-icon empty" style={{ width: size, height: size }} />;
  const url = iconUrl(ref, '/');
  if (!ref.cell) {
    return <img className="item-icon" src={url} alt="" width={size} height={size} />;
  }
  const { x, y, size: cell } = ref.cell;
  return (
    <span className="item-icon" style={{ width: size, height: size }}>
      <span
        style={{
          display: 'block',
          width: cell,
          height: cell,
          backgroundImage: `url(${url})`,
          backgroundPosition: `${-x}px ${-y}px`,
          transform: `scale(${size / cell})`,
          transformOrigin: '0 0',
          imageRendering: 'pixelated',
        }}
      />
    </span>
  );
}

function ItemEditor({
  start,
  revision,
  schema,
  rows,
  canEdit,
  onSaved,
  onClose,
}: {
  start: Item;
  revision: number;
  schema: TypeSchema;
  rows: Stored[];
  canEdit: boolean;
  onSaved(row: Item, revision: number): void;
  onClose(): void;
}) {
  const strings = useStrings();
  const [row, setRow] = useState<Item>(start);
  // Typed text, or the Text table's (which may load after the editor opens).
  const [typedName, setName] = useState<string | null>(null);
  const [typedDescription, setDescription] = useState<string | null>(null);
  const markSaved = useDraftUnsaved(row, [typedName, typedDescription]);
  const name = typedName ?? (row.name ? (strings.textOf(row.name) ?? '') : '');
  const description =
    typedDescription ?? (row.description ? (strings.textOf(row.description) ?? '') : '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [stats, setStats] = useState<string[]>([]);
  const [uses, setUses] = useState<string[]>([]);
  const [weapons, setWeapons] = useState<string[]>([]);
  const lpc = useLpcLibrary();
  /** The look row the art finder fills; -1 adds a row; null when closed. */
  const [finding, setFinding] = useState<number | null>(null);
  const [artNote, setArtNote] = useState<string | null>(null);
  const [slotTables, setSlotTables] = useState<SlotTable[]>([]);
  const [scrollRows, setScrollRows] = useState<Scroll[]>([]);
  const isNew = revision === 0;
  /** The copies players hold of it (E22a); null until known, or when they cannot be counted. */
  const [held, setHeld] = useState<number | null>(null);
  /** Each save's number: a late count answer is used only if it belongs to the latest save. */
  const saves = useRef(0);
  useEffect(() => {
    if (revision <= 0) return;
    let live = true;
    // Without the inventory module, or for a role that cannot ask, the notes stand without a count.
    fetchCopies([start.id])
      .then(([e]) => live && setHeld(e?.copies ?? 0))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [start.id, revision]);
  const set = (patch: Partial<Item>) => setRow((r) => ({ ...r, ...patch }));
  const worn = row.kind === 'equipment' || row.kind === 'costume';

  useEffect(() => {
    const keys = (type: string, to: (k: string[]) => void) =>
      editorApi
        .get<{ rows: { key: string }[] }>(`/content/${type}`)
        .then((r) => to(r.rows.map((x) => x.key)))
        .catch(() => {});
    void keys('characters.stat-def', setStats);
    void keys('items.use', setUses);
    void keys('combat.weapon-type', setWeapons);
    // The scroll slots come from the Enhancement tab; without that module there are none.
    editorApi
      .get<{ rows: { row: SlotTable }[] }>('/content/enhancement.slots')
      .then((r) => setSlotTables(r.rows.map((x) => x.row)))
      .catch(() => {});
    editorApi
      .get<{ rows: { row: Scroll }[] }>('/content/enhancement.scroll')
      .then((r) => setScrollRows(r.rows.map((x) => x.row)))
      .catch(() => {});
  }, []);
  const equipTypes = useMemo(
    () => [...new Set(rows.map((s) => s.row.equip_type).filter(Boolean))].sort(),
    [rows],
  );
  const kinds =
    (schema.schema.fields.kind as Extract<FieldSpec, { kind: 'enum' }> | undefined)?.values ?? [];

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const next = { ...row };
      // The name and description live in the Text table (translated there): keys are made.
      if (name.trim()) {
        next.name = next.name || `items.item.${row.id}.name`;
        if (strings.textOf(next.name) !== name) await strings.put(next.name, name);
      }
      if (description.trim()) {
        next.description = next.description || `items.item.${row.id}.description`;
        if (strings.textOf(next.description) !== description) {
          await strings.put(next.description, description);
        }
      }
      const saved = await editorApi.put<{ row: Item; revision: number }>(
        `/content/${TYPE}/${row.id}`,
        { row: next, revision },
      );
      setRow(saved.row);
      markSaved(saved.row);
      const savedText = 'Saved. Publish to put it in the game.';
      setMessage({ kind: 'ok', text: savedText });
      onSaved(saved.row, saved.revision);
      // Copies players hold keep their stats, grade, expiry time and binding (E22a): say so
      // when this save changed one of those. A failed count says nothing.
      if (!isNew) {
        const mine = ++saves.current;
        void fetchCopies([saved.row.id])
          .then(([e]) => {
            if (!e || mine !== saves.current) return;
            setHeld(e.copies);
            const notice = savedNotice(e);
            if (notice) setMessage({ kind: 'ok', text: `${savedText} ${notice}` });
          })
          .catch(() => undefined);
      }
    } catch (err) {
      const text =
        err instanceof ApiError && err.code === 'conflict'
          ? 'Someone else saved this item since you opened it. Open it again to see theirs.'
          : errorText(err);
      setMessage({ kind: 'error', text });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="item-editor" aria-label={isNew ? 'Item creator' : `Item ${row.id}`}>
      <header className="item-head">
        <ItemIcon icon={row.icon} part={row.look[0]?.part} size={64} />
        <div>
          <h2>{isNew ? 'New item' : name || `Item ${row.id}`}</h2>
          <span className="muted">
            #{row.id} · {row.kind}
            {row.equip_type ? ` · ${row.equip_type}` : ''}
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
            aria-label="Item name"
            value={name}
            disabled={!canEdit}
            placeholder="What players see"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Description
          <textarea
            aria-label="Item description"
            rows={3}
            value={description}
            disabled={!canEdit}
            placeholder="The tooltip's text"
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="item-row">
          <label>
            Kind
            <select
              aria-label="Item kind"
              value={row.kind}
              disabled={!canEdit}
              onChange={(e) => set({ kind: e.target.value })}
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label>
            Level
            <input
              aria-label="Item level"
              type="number"
              min={0}
              value={row.level}
              disabled={!canEdit}
              onChange={(e) => set({ level: Number(e.target.value) || 0 })}
            />
          </label>
          <label>
            Price
            <input
              aria-label="Item price"
              type="number"
              min={0}
              value={row.value}
              disabled={!canEdit}
              onChange={(e) => set({ value: Number(e.target.value) || 0 })}
            />
          </label>
          {!worn && (
            <label>
              Stack
              <input
                aria-label="Item stack"
                type="number"
                min={1}
                value={row.max_stack}
                disabled={!canEdit}
                onChange={(e) => set({ max_stack: Math.max(1, Number(e.target.value) || 1) })}
              />
            </label>
          )}
        </div>
      </fieldset>

      <fieldset className="item-section">
        <legend>Icon</legend>
        <IconPicker value={row.icon} disabled={!canEdit} onChange={(icon) => set({ icon })} />
      </fieldset>

      <ServiceOptions row={row} worn={worn} canEdit={canEdit} set={set} />

      {worn && (
        <fieldset className="item-section">
          <legend>Equipment</legend>
          <div className="item-row">
            <label>
              Gear type
              <input
                aria-label="Gear type"
                list="item-equip-types"
                value={row.equip_type}
                disabled={!canEdit}
                placeholder="weapon, hat, ring…"
                onChange={(e) => set({ equip_type: e.target.value })}
              />
            </label>
            <label>
              Weapon type
              <input
                aria-label="Weapon type"
                list="item-weapon-types"
                value={String(row.weapon_type ?? '')}
                disabled={!canEdit}
                onChange={(e) => set({ weapon_type: e.target.value })}
              />
            </label>
            <label>
              Gear tier
              <input
                aria-label="Gear tier"
                type="number"
                min={0}
                value={Number(row.tier) || 0}
                disabled={!canEdit}
                onChange={(e) => set({ tier: Math.max(0, Number(e.target.value) || 0) })}
              />
            </label>
          </div>
          {row.kind === 'equipment' && (
            <ScrollSlotsLine
              equipType={row.equip_type}
              tier={Number(row.tier) || 0}
              tables={slotTables}
              scrolls={scrollRows}
            />
          )}
          <datalist id="item-equip-types">
            {equipTypes.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <datalist id="item-weapon-types">
            {weapons.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <h3>Stats</h3>
          <p className="hint" role="note" aria-label="Copies keep their stats">
            Each copy rolls its stats and its grade once, when it is made, and keeps them: a change
            here reaches only copies made after you publish.
            {held !== null && held > 0 ? ` Players hold ${copiesText(held)} now.` : ''}
          </p>
          <table className="item-stats">
            <tbody>
              {row.stats.map((s, i) => (
                <tr key={i}>
                  <td>
                    <select
                      aria-label={`Stat ${i + 1}`}
                      value={s.stat}
                      disabled={!canEdit}
                      onChange={(e) =>
                        set({
                          stats: row.stats.map((x, j) =>
                            j === i ? { ...x, stat: e.target.value } : x,
                          ),
                        })
                      }
                    >
                      {[...new Set([s.stat, ...stats])].map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      aria-label={`Stat ${i + 1} amount`}
                      type="number"
                      min={0}
                      value={s.base}
                      disabled={!canEdit}
                      onChange={(e) =>
                        set({
                          stats: row.stats.map((x, j) =>
                            j === i ? { ...x, base: Number(e.target.value) || 0 } : x,
                          ),
                        })
                      }
                    />
                  </td>
                  <td>
                    ±
                    <input
                      aria-label={`Stat ${i + 1} variance`}
                      type="number"
                      min={0}
                      value={s.variance}
                      disabled={!canEdit}
                      onChange={(e) =>
                        set({
                          stats: row.stats.map((x, j) =>
                            j === i ? { ...x, variance: Number(e.target.value) || 0 } : x,
                          ),
                        })
                      }
                    />
                  </td>
                  <td>
                    {canEdit && (
                      <button
                        type="button"
                        className="small"
                        onClick={() => set({ stats: row.stats.filter((_, j) => j !== i) })}
                      >
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {canEdit && (
            <button
              type="button"
              className="small"
              onClick={() =>
                set({
                  stats: [
                    ...row.stats,
                    {
                      stat: stats.find((k) => !row.stats.some((s) => s.stat === k)) ?? '',
                      base: 1,
                      variance: 0,
                    },
                  ],
                })
              }
            >
              Add a stat
            </button>
          )}
          <h3>Look when worn</h3>
          <p className="hint">The character art drawn while it is worn: a layer and a part.</p>
          {row.look.map((l, i) => (
            <div className="item-row" key={i}>
              <select
                aria-label={`Look ${i + 1} layer`}
                value={l.layer}
                disabled={!canEdit}
                onChange={(e) =>
                  set({
                    look: row.look.map((x, j) => (j === i ? { ...x, layer: e.target.value } : x)),
                  })
                }
              >
                {PAPERDOLL_LAYERS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <input
                aria-label={`Look ${i + 1} part`}
                value={l.part}
                disabled={!canEdit}
                placeholder="an LPC part"
                onChange={(e) =>
                  set({
                    look: row.look.map((x, j) => (j === i ? { ...x, part: e.target.value } : x)),
                  })
                }
              />
              {canEdit && (
                <button type="button" className="small" onClick={() => setFinding(i)}>
                  Find art
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  className="small"
                  onClick={() => set({ look: row.look.filter((_, j) => j !== i) })}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          {canEdit && finding !== null && lpc && (
            <div className="item-art-finder">
              <PartPicker
                library={lpc}
                bodyTypes={bodyTypesOfIndex(lpc.manifest)}
                label="Find art for the look"
                onUse={(picked, palette) => {
                  const slot = lpc.manifest.parts[picked]!.slot;
                  // Worn by anyone: the server fits the art to the wearer's body type.
                  const part = bodyNeutralPart(picked);
                  const next = { layer: slot, part, palette };
                  const bodyOf = /^lpc\.([^.]+)\./.exec(picked)?.[1];
                  const others = creationBodyTypes(lpc.manifest).filter((b) => b !== bodyOf);
                  setArtNote(null);
                  void Promise.all(others.map((b) => lpc.loadParts(b, [slot]))).then(() => {
                    const missing = others.filter(
                      (b) => lpc.has(slot as PaperdollLayer, part.replace('{body}', b)) === false,
                    );
                    if (missing.length > 0)
                      setArtNote(
                        `This art has no ${missing.join(', ')} version: those bodies wear nothing.`,
                      );
                  });
                  set({
                    look:
                      finding >= 0 && finding < row.look.length
                        ? row.look.map((x, j) => (j === finding ? next : x))
                        : [...row.look, next],
                  });
                  setFinding(null);
                }}
              />
              <button type="button" className="small" onClick={() => setFinding(null)}>
                Close the finder
              </button>
            </div>
          )}
          {artNote && (
            <p className="muted" role="note">
              {artNote}
            </p>
          )}
          {canEdit && <BuildItemLookButton look={row.look} onApply={(look) => set({ look })} />}
          {canEdit && finding === null && (
            <button type="button" className="small" onClick={() => setFinding(-1)}>
              Find art to add
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              className="small"
              onClick={() =>
                set({ look: [...row.look, { layer: 'weapon_main', part: '', palette: '' }] })
              }
            >
              Add a look part
            </button>
          )}
        </fieldset>
      )}

      {(row.kind === 'consumable' || row.kind === 'ammo') && (
        <fieldset className="item-section">
          <legend>Use</legend>
          <label>
            What using it does
            <input
              aria-label="Item use"
              list="item-uses"
              value={String(row.use ?? '')}
              disabled={!canEdit}
              placeholder="an item use (heal, buff, warp…)"
              onChange={(e) => set({ use: e.target.value })}
            />
          </label>
          <datalist id="item-uses">
            {uses.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </fieldset>
      )}

      <FieldGroup
        title="Requirements and selling"
        hint="The stats needed to wear it, and whether a shop buys it."
        keys={['stat_minimums', 'sellable']}
        fields={schema.schema.fields}
        row={row as unknown as Record<string, unknown>}
        readOnly={!canEdit}
        onChange={(k, v) => set({ [k]: v } as Partial<Item>)}
      />
      <FieldGroup
        title="Ammo"
        hint="For ammo: its kind (what weapon fires it) and the attack it adds."
        keys={['ammo_type', 'ammo_attack']}
        fields={schema.schema.fields}
        row={row as unknown as Record<string, unknown>}
        readOnly={!canEdit}
        onChange={(k, v) => set({ [k]: v } as Partial<Item>)}
      />
      <details className="item-section">
        <summary>Every field</summary>
        <p className="hint">All of the item, as the game stores it.</p>
        <p className="hint">
          Each copy keeps its own stats, grade, expiry time (after a time) and binding from when it
          was made, and a copy in a bag stays in the tab it went into (Tab and Kind place new copies
          only); every other field reaches the copies players hold when you publish.
        </p>
        {Object.entries(schema.schema.fields)
          .filter(([k]) => k !== 'id')
          .map(([k, spec]) => (
            <Field
              key={k}
              name={k}
              path={k}
              spec={spec}
              value={row[k]}
              readOnly={!canEdit}
              onChange={(v) => set({ [k]: v } as Partial<Item>)}
            />
          ))}
      </details>

      {canEdit && (
        <div className="actions sticky">
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            {isNew ? 'Create item' : 'Save item'}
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

/** Read-only: the scroll slots this gear gets and the scrolls that fit it (B6.5). */
function ScrollSlotsLine({
  equipType,
  tier,
  tables,
  scrolls,
}: {
  equipType: string;
  tier: number;
  tables: SlotTable[];
  scrolls: Scroll[];
}) {
  const n = slotsOf(tables, equipType, tier);
  const fits = scrolls.filter((s) => s.fits.includes(equipType)).map((s) => s.key);
  return (
    <p className="hint" aria-label="Scroll slots">
      Scroll slots: {n > 0 ? n : 'none'} (from the Enhancement tab)
      {n > 0 && fits.length > 0 ? `. Scrolls that fit: ${fits.join(', ')}` : ''}. A copy that has
      had a scroll used on it keeps its own slots.
    </p>
  );
}

/** The time units the "expires after" box counts in. */
const UNITS = [
  { id: 'minutes', label: 'minutes', seconds: 60 },
  { id: 'hours', label: 'hours', seconds: 3600 },
  { id: 'days', label: 'days', seconds: 86_400 },
] as const;

/** A number of seconds as the biggest unit that divides it evenly. */
export function splitDuration(seconds: number): { amount: number; unit: (typeof UNITS)[number] } {
  const unit = [...UNITS].reverse().find((u) => seconds >= u.seconds && seconds % u.seconds === 0);
  const u = unit ?? UNITS[0];
  return { amount: Math.max(1, Math.round(seconds / u.seconds)), unit: u };
}

/** An ISO date and time as a local `datetime-local` box wants it, and back. */
const toLocalBox = (iso: string) => {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const d = new Date(at - new Date(at).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};
const fromLocalBox = (box: string) => (box ? new Date(box).toISOString() : '');

/**
 * The item services (B6.3b) in plain words: when the item goes (never, a time after the
 * player gets it, or a date), whether a character can hold only one, and what it is bound to
 * (nothing, the character or the account, from pickup or from wearing). Each sets the same
 * fields "Every field" shows.
 */
function ServiceOptions({
  row,
  worn,
  canEdit,
  set,
}: {
  row: Item;
  worn: boolean;
  canEdit: boolean;
  set(patch: Partial<Item>): void;
}) {
  const expires: 'never' | 'after' | 'at' =
    row.expires_at !== '' ? 'at' : row.expires_after_s > 0 ? 'after' : 'never';
  const { amount, unit } = splitDuration(row.expires_after_s || 3600);
  const bound = row.bound_on_pickup || row.bound_on_equip;
  const when = row.bound_on_equip && !row.bound_on_pickup ? 'equip' : 'pickup';
  // Binding on pickup turns trading off (a bound item cannot be traded). Binding back off
  // gives trading back as it was before (on, for an item never bound), so a cash-shop item
  // meant for the market is not left unsellable.
  const before = useRef<{ tradable: boolean; auctionable: boolean } | null>(null);
  const bind = (to: 'none' | 'character' | 'account', at: 'pickup' | 'equip') => {
    const forced = to !== 'none' && at === 'pickup';
    const patch: Partial<Item> = {
      bound_on_pickup: to !== 'none' && at === 'pickup',
      bound_on_equip: to !== 'none' && at === 'equip',
      ...(to === 'none' ? {} : { bind_to: to }),
    };
    if (forced) {
      if (!row.bound_on_pickup) {
        before.current = {
          tradable: row.tradable !== false,
          auctionable: row.auctionable !== false,
        };
      }
      patch.tradable = false;
      patch.auctionable = false;
    } else if (row.bound_on_pickup) {
      Object.assign(patch, before.current ?? { tradable: true, auctionable: true });
      before.current = null;
    }
    set(patch);
  };
  return (
    <fieldset className="item-section" aria-label="Expiry and ownership">
      <legend>Expiry and ownership</legend>
      <div className="item-row">
        <label>
          Expires
          <select
            aria-label="Item expires"
            value={expires}
            disabled={!canEdit}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'never') set({ expires_after_s: 0, expires_at: '' });
              else if (v === 'after')
                set({ expires_after_s: row.expires_after_s || 3600, expires_at: '' });
              else
                set({
                  expires_after_s: 0,
                  // A month from now to start with.
                  expires_at:
                    row.expires_at || new Date(Date.now() + 30 * 86_400_000).toISOString(),
                });
            }}
          >
            <option value="never">Never</option>
            <option value="after">After a time from getting it</option>
            <option value="at">At a date</option>
          </select>
        </label>
        {expires === 'after' && (
          <>
            <label>
              How long
              <input
                aria-label="Item expires after"
                type="number"
                min={1}
                value={amount}
                disabled={!canEdit}
                onChange={(e) =>
                  set({
                    expires_after_s: Math.max(1, Number(e.target.value) || 1) * unit.seconds,
                  })
                }
              />
            </label>
            <label>
              Unit
              <select
                aria-label="Item expires after unit"
                value={unit.id}
                disabled={!canEdit}
                onChange={(e) =>
                  set({
                    expires_after_s:
                      amount * (UNITS.find((u) => u.id === e.target.value) ?? unit).seconds,
                  })
                }
              >
                {UNITS.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {expires === 'at' && (
          <label>
            Goes at
            <input
              aria-label="Item expires at"
              type="datetime-local"
              value={toLocalBox(row.expires_at)}
              disabled={!canEdit}
              onChange={(e) => set({ expires_at: fromLocalBox(e.target.value) })}
            />
          </label>
        )}
      </div>
      {expires !== 'never' && (
        <p className="hint">
          {expires === 'after'
            ? 'It starts counting when a player gets it, and goes from the bag, the body, storage, mail and the ground when the time is up. Copies players already have keep the time they were given.'
            : 'Every one of it goes at that date, wherever it is.'}
        </p>
      )}
      <div className="item-row">
        <label>
          Bound
          <select
            aria-label="Item bound"
            value={bound ? row.bind_to : 'none'}
            disabled={!canEdit}
            onChange={(e) => bind(e.target.value as 'none' | 'character' | 'account', when)}
          >
            <option value="none">Not bound</option>
            <option value="character">Bound to the character</option>
            <option value="account">Bound to the account</option>
          </select>
        </label>
        {bound && (
          <label>
            Binds
            <select
              aria-label="Item binds"
              value={when}
              disabled={!canEdit}
              onChange={(e) => bind(row.bind_to, e.target.value as 'pickup' | 'equip')}
            >
              <option value="pickup">When picked up</option>
              {worn && <option value="equip">When worn</option>}
            </select>
          </label>
        )}
        <label className="check">
          <input
            type="checkbox"
            aria-label="Item one of a kind"
            checked={row.one_of_a_kind}
            disabled={!canEdit || row.max_stack > 1}
            onChange={(e) => set({ one_of_a_kind: e.target.checked })}
          />
          One of a kind
        </label>
      </div>
      {bound && (
        <p className="hint">
          {row.bind_to === 'account'
            ? 'It moves between the account’s characters (shared storage, mail to their own characters), and never by trade, mail to anyone else or drop.'
            : 'It stays with the character: no trade, mail or drop.'}{' '}
          Copies already bound stay bound as they were.
        </p>
      )}
      {row.one_of_a_kind && (
        <p className="hint">
          A character can hold only one, in the bag, on the body and in storage.
        </p>
      )}
    </fieldset>
  );
}

interface LibraryImage {
  hash: string;
  name: string;
  url: string;
  width: number | null;
  height: number | null;
}

/** The size of an image once it has loaded (the sheets are measured, not listed). */
function useImageSize(url: string): {
  size: { width: number; height: number } | null;
  failed: boolean;
} {
  const [state, setState] = useState<{
    size: { width: number; height: number } | null;
    failed: boolean;
  }>({ size: null, failed: false });
  useEffect(() => {
    let live = true;
    setState({ size: null, failed: false });
    const img = new Image();
    img.onload = () =>
      live &&
      setState({ size: { width: img.naturalWidth, height: img.naturalHeight }, failed: false });
    img.onerror = () => live && setState({ size: null, failed: true });
    img.src = url;
    return () => {
      live = false;
    };
  }, [url]);
  return state;
}

/** One icon sheet of the game with its cell grid. */
function GameSheet({
  sheet,
  picked,
  disabled,
  onPick,
}: {
  sheet: IconSheet;
  picked: { x: number; y: number; size: number } | undefined;
  disabled: boolean;
  onPick(cell: { x: number; y: number; size: number }): void;
}) {
  const url = `/${sheet.file}`;
  const { size, failed } = useImageSize(url);
  if (failed) {
    return (
      <p className="muted" role="alert">
        The icon sheet {sheet.name} could not be loaded: its file {sheet.file} is missing or is not
        an image.
      </p>
    );
  }
  if (!size) return <p className="muted">Loading {sheet.name}…</p>;
  return (
    <SheetCells
      url={url}
      width={size.width}
      height={size.height}
      cell={sheet.cell}
      picked={picked}
      label={sheet.name}
      disabled={disabled}
      onPick={onPick}
    />
  );
}

/**
 * Where an icon comes from: a cell of one of the game's icon sheets, or one of your images, whole or
 * one cell of it (a sheet of icons). Uploading an image adds it to the asset library.
 */
export function IconPicker({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange(icon: string): void;
}) {
  const [from, setFrom] = useState<'game' | 'mine'>('game');
  const [gameSheets, setGameSheets] = useState<IconSheet[]>([ITEM_SHEET]);
  const [sheetFile, setSheetFile] = useState<string | null>(null);
  const [library, setLibrary] = useState<LibraryImage[]>([]);
  const [image, setImage] = useState<LibraryImage | null>(null);
  const [cell, setCell] = useState(32);
  const [error, setError] = useState<string | null>(null);
  const loadLibrary = () =>
    editorApi
      .get<{ assets: LibraryImage[] }>('/assets?kind=image')
      .then((r) => setLibrary(r.assets))
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void loadLibrary();
    void loadIconSheets().then(setGameSheets);
  }, []);
  // Every Painter save puts its picture in the library first (p34).
  usePainterSaved('*', () => void loadLibrary());
  const current = parseIcon(value);
  // The sheet shown: the one picked, else the one the icon is from, else the first.
  const sheet =
    gameSheets.find((g) => g.file === (sheetFile ?? current?.ref)) ?? gameSheets[0] ?? ITEM_SHEET;

  const upload = async (file: File) => {
    setError(null);
    try {
      const up = await editorApi.post<{ asset: { hash: string } }>('/assets', {
        name: file.name.replace(/\.[^.]+$/, ''),
        tags: ['items'],
        data: await base64Of(file),
      });
      await loadLibrary();
      setFrom('mine');
      setImage(
        (await editorApi.get<{ assets: LibraryImage[] }>('/assets?kind=image')).assets.find(
          (a) => a.hash === up.asset.hash,
        ) ?? null,
      );
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="icon-picker">
      <div className="item-row">
        <nav aria-label="Icon source" className="subnav">
          <button type="button" aria-current={from === 'game'} onClick={() => setFrom('game')}>
            Game items
          </button>
          <button type="button" aria-current={from === 'mine'} onClick={() => setFrom('mine')}>
            Your images
          </button>
        </nav>
        <label className="upload">
          Upload an image
          <input
            type="file"
            accept="image/png,image/webp,image/gif"
            disabled={disabled}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {from === 'game' ? (
        <>
          {gameSheets.length > 1 && (
            <label>
              Sheet
              <select
                aria-label="Icon sheet"
                value={sheet.file}
                onChange={(e) => setSheetFile(e.target.value)}
              >
                {gameSheets.map((g) => (
                  <option key={g.file} value={g.file}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <GameSheet
            key={sheet.file}
            sheet={sheet}
            picked={current?.ref === sheet.file ? current.cell : undefined}
            disabled={disabled}
            onPick={(c) => onChange(formatIcon(sheet.file, c))}
          />
        </>
      ) : (
        <>
          <div className="icon-library" role="listbox" aria-label="Your images">
            {library.length === 0 && <p className="muted">No images yet: upload one above.</p>}
            {library.map((a) => (
              <button
                key={a.hash}
                type="button"
                role="option"
                aria-selected={image?.hash === a.hash}
                title={a.name}
                onClick={() => setImage(a)}
              >
                <img src={a.url} alt={a.name} />
              </button>
            ))}
          </div>
          {image && (
            <div className="icon-image">
              <div className="item-row">
                <button
                  type="button"
                  className="small"
                  disabled={disabled}
                  onClick={() => onChange(image.hash)}
                >
                  Use the whole image
                </button>
                <label>
                  or one cell of
                  <select
                    aria-label="Cell size"
                    value={cell}
                    onChange={(e) => setCell(Number(e.target.value))}
                  >
                    {[16, 24, 32, 48, 64].map((n) => (
                      <option key={n} value={n}>
                        {n} px
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {image.width && image.height && (
                <SheetCells
                  url={image.url}
                  width={image.width}
                  height={image.height}
                  cell={cell}
                  picked={current?.ref === image.hash ? current.cell : undefined}
                  label={image.name}
                  disabled={disabled}
                  onPick={(c) => onChange(formatIcon(image.hash, c))}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** A sheet with its cell grid: a click picks the cell under it. */
function SheetCells({
  url,
  width,
  height,
  cell,
  picked,
  label,
  disabled,
  onPick,
}: {
  url: string;
  width: number;
  height: number;
  cell: number;
  picked: { x: number; y: number; size: number } | undefined;
  label: string;
  disabled: boolean;
  onPick(cell: { x: number; y: number; size: number }): void;
}) {
  return (
    <div className="sheet-cells">
      <div
        className="sheet-cells-image"
        role="grid"
        aria-label={label}
        style={{
          width,
          height,
          // The cell grid over the image.
          backgroundImage: `linear-gradient(to right, rgba(128, 128, 128, 0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(128, 128, 128, 0.35) 1px, transparent 1px), url(${url})`,
          backgroundSize: `${cell}px ${cell}px, ${cell}px ${cell}px, auto`,
        }}
        onClick={(e) => {
          if (disabled) return;
          const box = e.currentTarget.getBoundingClientRect();
          const x = Math.floor((e.clientX - box.left) / cell) * cell;
          const y = Math.floor((e.clientY - box.top) / cell) * cell;
          if (x < width && y < height) onPick({ x, y, size: cell });
        }}
      >
        {picked && (
          <span
            className="sheet-cells-picked"
            style={{ left: picked.x, top: picked.y, width: picked.size, height: picked.size }}
          />
        )}
      </div>
    </div>
  );
}

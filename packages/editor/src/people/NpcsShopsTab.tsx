import { useEffect, useMemo, useState } from 'react';
import type { FieldSpec } from '@mmorpg/module-editor';
import { Split } from '../ui/Split.js';
import { useDraftUnsaved } from '../ui/unsaved.js';
import { EDITOR_SIZE } from '../ui/sizes.js';
import { ApiError, editorApi, errorText } from '../api.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { defaultsOf, ItemIcon } from '../items/ItemsTab.js';
import { MobPicture } from '../monsters/MonstersTab.js';
import { BuildLookButton } from '../looks/BuildLook.js';
import { SheetPicker } from '../monsters/SheetPicker.js';
import { LookCodePicker } from '../sprites/LookCodePicker.js';
import { AggroAreaChoice } from './AggroArea.js';
import type { TypeSchema } from '../RowEditor.js';
import { Field, FieldGroup } from '../SchemaForm.js';

/**
 * The NPC and shop editors (owner, 7 November, E3): NPCs with their picture, greeting,
 * roles (quest giver, shop, trainer…) and where they stand; shops with their wares as a
 * list of items with prices, added from the item list and removed in place. Placements and
 * anything else open in Content.
 */

interface Stored<R> {
  key: string;
  row: R;
  revision: number;
}
type Npc = Record<string, unknown> & {
  id: number;
  name: string;
  greeting: string;
  talk?: boolean;
  sprite: string;
  roles: { role: string; params: Record<string, string> }[];
  marker: string;
  /** The lines it says over its head, and how often and how long (in milliseconds). */
  say?: string[];
  say_every_ms?: number;
  say_ms?: number;
};
type Shop = Record<string, unknown> & { id: number; name: string; buys: boolean };
interface Entry {
  id: number;
  shop: number;
  item: number;
  price: number;
  currency: string;
  bundle: number;
}
interface ItemRow {
  id: number;
  name: string;
  icon: string;
  look: { part: string }[];
  value: number;
}

const nextId = (ids: number[]) => {
  const used = new Set(ids);
  let id = Math.max(0, ...ids) + 1;
  while (used.has(id)) id++;
  return id;
};

/** Saves a row's name or text through the Text table: a key is made the first time. */
async function putText(
  strings: ReturnType<typeof useStrings>,
  current: string,
  key: string,
  text: string,
): Promise<string> {
  if (!text.trim()) return current;
  const k = current || key;
  if (strings.textOf(k) !== text) await strings.put(k, text);
  return k;
}

export function NpcsTab(props: { canEdit: boolean; onOpen(type: string, key: string): void }) {
  return (
    <StringsProvider>
      <Npcs {...props} />
    </StringsProvider>
  );
}

function Npcs({ canEdit, onOpen }: { canEdit: boolean; onOpen(type: string, key: string): void }) {
  const strings = useStrings();
  const [rows, setRows] = useState<Stored<Npc>[] | null>(null);
  const [placed, setPlaced] = useState<{ id: number; npc: number; map: number }[]>([]);
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<{ row: Npc; revision: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    Promise.all([
      editorApi.get<{ rows: Stored<Npc>[] }>('/content/npcs.npc').then((r) => setRows(r.rows)),
      editorApi
        .get<{
          rows: Stored<{ id: number; npc: number; map: number }>[];
        }>('/content/npcs.placement')
        .then((r) => setPlaced(r.rows.map((p) => p.row))),
    ]).catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
    editorApi
      .get<TypeSchema>('/types/npcs.npc/schema')
      .then(setSchema)
      .catch((err: unknown) => setError(errorText(err)));
  }, []);
  const nameOf = (r: Npc) => (r.name ? (strings.textOf(r.name) ?? r.name) : `NPC ${r.id}`);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (rows ?? []).filter(
      (s) =>
        !q ||
        String(s.row.id).includes(q) ||
        nameOf(s.row).toLowerCase().includes(q) ||
        s.row.roles.some((r) => r.role.includes(q)),
    );
  }, [rows, filter, strings]);

  return (
    <Split id="db.npcs" label="NPC editor" className="items-tab" side="end" size={EDITOR_SIZE}>
      <section className="items-list" aria-label="NPCs">
        <div className="items-tools">
          <input
            type="search"
            aria-label="Find an NPC"
            placeholder="Find by name, id or role"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {canEdit && (
            <button
              type="button"
              className="primary"
              disabled={!schema}
              onClick={() =>
                schema &&
                setOpen({
                  row: {
                    ...defaultsOf(schema.schema),
                    id: nextId((rows ?? []).map((s) => s.row.id)),
                  } as Npc,
                  revision: 0,
                })
              }
            >
              New NPC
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
        ) : (
          <table className="items-table">
            <thead>
              <tr>
                <th aria-label="Picture" />
                <th>Name</th>
                <th>Roles</th>
                <th>Placed</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => {
                const at = placed.filter((p) => p.npc === s.row.id);
                return (
                  <tr
                    key={s.key}
                    data-npc={s.row.id}
                    className={open?.row.id === s.row.id ? 'selected' : ''}
                    onClick={() => setOpen({ row: structuredClone(s.row), revision: s.revision })}
                  >
                    <td>
                      <MobPicture sprite={s.row.sprite} size={40} />
                    </td>
                    <td>
                      <b>{nameOf(s.row)}</b>
                      <span className="muted"> #{s.row.id}</span>
                    </td>
                    <td className="muted">{s.row.roles.map((r) => r.role).join(', ') || '–'}</td>
                    <td className="muted">
                      {at.length === 0
                        ? 'nowhere'
                        : `map ${[...new Set(at.map((p) => p.map))].join(', ')}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {open && schema && (
        <NpcEditor
          key={open.row.id}
          start={open.row}
          revision={open.revision}
          schema={schema}
          placed={placed.filter((p) => p.npc === open.row.id)}
          canEdit={canEdit}
          onOpen={onOpen}
          onSaved={() => void load()}
          onClose={() => setOpen(null)}
        />
      )}
    </Split>
  );
}

function NpcEditor({
  start,
  revision,
  schema,
  placed,
  canEdit,
  onOpen,
  onSaved,
  onClose,
}: {
  start: Npc;
  revision: number;
  schema: TypeSchema;
  placed: { id: number; map: number }[];
  canEdit: boolean;
  onOpen(type: string, key: string): void;
  onSaved(): void;
  onClose(): void;
}) {
  const strings = useStrings();
  const [row, setRow] = useState(start);
  const markSaved = useDraftUnsaved(row);
  const [rev, setRev] = useState(revision);
  const [typedName, setName] = useState<string | null>(null);
  const [typedGreeting, setGreeting] = useState<string | null>(null);
  const [typedSay, setSay] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const name = typedName ?? (row.name ? (strings.textOf(row.name) ?? '') : '');
  const greeting = typedGreeting ?? (row.greeting ? (strings.textOf(row.greeting) ?? '') : '');
  // The lines it says over its head: one a line in the box, saved as its own text key.
  const sayText = typedSay ?? (row.say ?? []).map((key) => strings.textOf(key) ?? '').join('\n');
  const sayEvery = Math.round((row.say_every_ms ?? 12_000) / 1000);
  const sayFor = Math.round((row.say_ms ?? 5000) / 1000);
  const set = (patch: Partial<Npc>) => setRow((r) => ({ ...r, ...patch }));
  const ro = !canEdit;
  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const next = {
        ...row,
        name: await putText(strings, row.name, `npcs.npc.${row.id}.name`, name),
        greeting: await putText(strings, row.greeting, `npcs.npc.${row.id}.greeting`, greeting),
        say: await Promise.all(
          sayText
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line !== '')
            .slice(0, 32)
            .map((line, i) =>
              putText(strings, row.say?.[i] ?? '', `npcs.npc.${row.id}.say.${i + 1}`, line),
            ),
        ),
      };
      const saved = await editorApi.put<{ row: Npc; revision: number }>(
        `/content/npcs.npc/${row.id}`,
        { row: next, revision: rev },
      );
      setRow(saved.row);
      markSaved(saved.row);
      setRev(saved.revision);
      setMessage({ kind: 'ok', text: 'Saved. Publish to put it in the game.' });
      onSaved();
    } catch (err) {
      setMessage({
        kind: 'error',
        text:
          err instanceof ApiError && err.code === 'conflict'
            ? 'Someone else saved this NPC since you opened it. Open it again.'
            : errorText(err),
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="item-editor" aria-label={rev === 0 ? 'NPC creator' : `NPC ${row.id}`}>
      <header className="item-head">
        <MobPicture sprite={row.sprite} size={72} />
        <div>
          <h2>{rev === 0 ? 'New NPC' : name || `NPC ${row.id}`}</h2>
          <span className="muted">#{row.id}</span>
        </div>
        <button type="button" className="small" onClick={onClose}>
          Close
        </button>
      </header>
      <fieldset className="item-section">
        <legend>Name and greeting</legend>
        <label>
          Name
          <input
            aria-label="NPC name"
            value={name}
            disabled={ro}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          <input
            type="checkbox"
            aria-label="It talks (turn off for an animal)"
            checked={row.talk !== false}
            disabled={ro}
            onChange={(e) => set({ talk: e.target.checked })}
          />{' '}
          It talks (turn off for an animal: it is not clickable, opens no dialogue and needs no
          greeting)
        </label>
        <label>
          Greeting (what it says when spoken to)
          <textarea
            aria-label="NPC greeting"
            rows={3}
            value={greeting}
            disabled={ro}
            onChange={(e) => setGreeting(e.target.value)}
          />
        </label>
      </fieldset>
      <fieldset className="item-section">
        <legend>What it says over its head</legend>
        <p className="hint">
          One line a line: a balloon above its head says them in turn, to every player who sees it
          (as MapleStory's townspeople do). Empty and it says nothing unless a script does.
        </p>
        <label>
          Lines it says (one a line)
          <textarea
            aria-label="NPC lines over its head"
            rows={4}
            value={sayText}
            disabled={ro}
            onChange={(e) => setSay(e.target.value)}
          />
        </label>
        <label>
          Says a line every (seconds; 0 for never on its own)
          <input
            aria-label="NPC say every seconds"
            type="number"
            min={0}
            step={1}
            value={sayEvery}
            disabled={ro}
            onChange={(e) =>
              set({ say_every_ms: Math.max(0, Math.round(Number(e.target.value) || 0)) * 1000 })
            }
          />
        </label>
        <label>
          The balloon stays for (seconds)
          <input
            aria-label="NPC balloon seconds"
            type="number"
            min={1}
            step={1}
            value={sayFor}
            disabled={ro}
            onChange={(e) =>
              set({ say_ms: Math.max(1, Math.round(Number(e.target.value) || 1)) * 1000 })
            }
          />
        </label>
      </fieldset>
      <fieldset className="item-section">
        <legend>Look</legend>
        <SheetPicker
          label="NPC sheets"
          value={row.sprite}
          disabled={ro}
          onPick={(sprite) => set({ sprite })}
        />
        <label>
          Or a paper-doll look (layer=part@palette, separated by spaces, or look:key for a saved
          look)
          <input
            aria-label="NPC look"
            value={row.sprite}
            disabled={ro}
            onChange={(e) => set({ sprite: e.target.value })}
          />
        </label>
        <BuildLookButton sprite={row.sprite} disabled={ro} onChange={(sprite) => set({ sprite })} />
        {!ro && <LookCodePicker code={row.sprite} onChange={(sprite) => set({ sprite })} />}
      </fieldset>
      <fieldset className="item-section">
        <legend>Roles</legend>
        <p className="hint">
          What it does: give quests, run a shop, teach, guard… For a scroll smith (a Scrolls button
          that opens the scroll window) add the role <code>enhancement</code>.
        </p>
        {!ro && !row.roles.some((r) => r.role === 'enhancement') && (
          <button
            type="button"
            id="npc-add-scroll-role"
            onClick={() => set({ roles: [...row.roles, { role: 'enhancement', params: {} }] })}
          >
            Make it a scroll smith
          </button>
        )}
        {schema.schema.fields.roles && (
          <Field
            name="roles"
            path="roles"
            spec={schema.schema.fields.roles}
            value={row.roles}
            readOnly={ro}
            onChange={(v) => set({ roles: v as Npc['roles'] })}
          />
        )}
      </fieldset>
      <FightSection row={row} set={set} ro={ro} />
      <EscortSection row={row} set={set} ro={ro} />
      <fieldset className="item-section">
        <legend>Where it stands</legend>
        {placed.length === 0 ? (
          <p className="muted">Nowhere yet: place it on a map (Maps, NPC tool).</p>
        ) : (
          <ul className="mob-spawns">
            {placed.map((p) => (
              <li key={p.id}>
                Map #{p.map}
                <button
                  type="button"
                  className="small"
                  onClick={() => onOpen('npcs.placement', String(p.id))}
                >
                  Open
                </button>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <FieldGroup
        title="Talking"
        hint="How close a player must stand to talk to this NPC."
        keys={['talk_range']}
        fields={schema.schema.fields}
        row={row as unknown as Record<string, unknown>}
        readOnly={ro}
        onChange={(k, v) => set({ [k]: v } as Partial<Npc>)}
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
              onChange={(v) => set({ [k]: v } as Partial<Npc>)}
            />
          ))}
      </details>
      {canEdit && (
        <div className="actions sticky">
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            {rev === 0 ? 'Create NPC' : 'Save NPC'}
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

export function ShopsTab({ canEdit }: { canEdit: boolean }) {
  return (
    <StringsProvider>
      <Shops canEdit={canEdit} />
    </StringsProvider>
  );
}

function Shops({ canEdit }: { canEdit: boolean }) {
  const strings = useStrings();
  const [shops, setShops] = useState<Stored<Shop>[] | null>(null);
  const [entries, setEntries] = useState<Stored<Entry>[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    Promise.all([
      editorApi.get<{ rows: Stored<Shop>[] }>('/content/shops.shop').then((r) => setShops(r.rows)),
      editorApi
        .get<{ rows: Stored<Entry>[] }>('/content/shops.entry')
        .then((r) => setEntries(r.rows)),
    ]).catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
    editorApi
      .get<{ rows: Stored<ItemRow>[] }>('/content/items.item')
      .then((r) => setItems(r.rows.map((s) => s.row)))
      .catch(() => {});
    editorApi
      .get<TypeSchema>('/types/shops.shop/schema')
      .then(setSchema)
      .catch((err: unknown) => setError(errorText(err)));
  }, []);
  const text = (k: string, fallback: string) => (k ? (strings.textOf(k) ?? k) : fallback);
  const shop = shops?.find((s) => s.row.id === open);

  const newShop = async () => {
    if (!schema) return;
    const id = nextId((shops ?? []).map((s) => s.row.id));
    try {
      await editorApi.put(`/content/shops.shop/${id}`, {
        row: { ...defaultsOf(schema.schema), id },
        revision: 0,
      });
      await load();
      setOpen(id);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Split id="db.shops" label="shop editor" className="items-tab" side="end" size={EDITOR_SIZE}>
      <section className="items-list" aria-label="Shops">
        <div className="items-tools">
          {canEdit && (
            <button
              type="button"
              className="primary"
              disabled={!schema}
              onClick={() => void newShop()}
            >
              New shop
            </button>
          )}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {shops === null ? (
          <p className="muted">Loading…</p>
        ) : (
          <table className="items-table">
            <thead>
              <tr>
                <th>Shop</th>
                <th>Wares</th>
              </tr>
            </thead>
            <tbody>
              {shops.map((s) => (
                <tr
                  key={s.key}
                  data-shop={s.row.id}
                  className={open === s.row.id ? 'selected' : ''}
                  onClick={() => setOpen(s.row.id)}
                >
                  <td>
                    <b>{text(s.row.name, `Shop ${s.row.id}`)}</b>
                    <span className="muted"> #{s.row.id}</span>
                  </td>
                  <td className="muted">
                    {entries.filter((e) => e.row.shop === s.row.id).length} items
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {shop && (
        <ShopEditor
          key={shop.row.id}
          shop={shop}
          entries={entries.filter((e) => e.row.shop === shop.row.id)}
          allEntryIds={entries.map((e) => e.row.id)}
          items={items}
          shopFields={schema?.schema.fields ?? {}}
          canEdit={canEdit}
          onChanged={() => void load()}
          onClose={() => setOpen(null)}
        />
      )}
    </Split>
  );
}

function ShopEditor({
  shop,
  entries,
  allEntryIds,
  items,
  shopFields,
  canEdit,
  onChanged,
  onClose,
}: {
  shop: Stored<Shop>;
  entries: Stored<Entry>[];
  allEntryIds: number[];
  items: ItemRow[];
  shopFields: Record<string, FieldSpec>;
  canEdit: boolean;
  onChanged(): void;
  onClose(): void;
}) {
  const strings = useStrings();
  const [typedName, setName] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  // The shop's own terms and each ware's stock, edited here and saved with their buttons.
  const [terms, setTerms] = useState<Record<string, unknown>>({});
  const [entryFields, setEntryFields] = useState<Record<string, FieldSpec>>({});
  const [openEntry, setOpenEntry] = useState<number | null>(null);
  const [entryEdits, setEntryEdits] = useState<Record<string, unknown>>({});
  useEffect(() => {
    editorApi
      .get<TypeSchema>('/types/shops.entry/schema')
      .then((t) => setEntryFields(t.schema.fields))
      .catch(() => {});
  }, []);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const name = typedName ?? (shop.row.name ? (strings.textOf(shop.row.name) ?? '') : '');
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const itemName = (id: number) => {
    const i = byId.get(id);
    return i ? (i.name ? (strings.textOf(i.name) ?? i.name) : `Item ${id}`) : `Item ${id}`;
  };
  const run = async (what: () => Promise<unknown>, ok: string) => {
    setMessage(null);
    try {
      await what();
      setMessage({ kind: 'ok', text: ok });
      onChanged();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };
  const saveName = () =>
    run(async () => {
      const key = await putText(strings, shop.row.name, `shops.shop.${shop.row.id}.name`, name);
      await editorApi.put(`/content/shops.shop/${shop.row.id}`, {
        row: { ...shop.row, name: key },
        revision: shop.revision,
      });
    }, 'Saved. Publish to put it in the game.');
  const saveEntry = (e: Stored<Entry>, patch: Partial<Entry>) =>
    run(
      () =>
        editorApi.put(`/content/shops.entry/${e.row.id}`, {
          row: { ...e.row, ...patch },
          revision: e.revision,
        }),
      'Saved.',
    );
  const add = (itemId: number) =>
    run(async () => {
      const id = nextId(allEntryIds);
      await editorApi.put(`/content/shops.entry/${id}`, {
        row: {
          id,
          shop: shop.row.id,
          item: itemId,
          price: Math.max(1, (byId.get(itemId)?.value ?? 1) * 2),
          currency: 'gold',
          bundle: 1,
        },
        revision: 0,
      });
      setAdding('');
    }, 'Added. Publish to put it in the game.');
  const remove = (e: Stored<Entry>) =>
    run(() => editorApi.del(`/content/shops.entry/${e.row.id}?revision=${e.revision}`), 'Removed.');
  const ro = !canEdit;
  return (
    <section className="item-editor" aria-label={`Shop ${shop.row.id}`}>
      <header className="item-head">
        <div>
          <h2>{name || `Shop ${shop.row.id}`}</h2>
          <span className="muted">#{shop.row.id}</span>
        </div>
        <button type="button" className="small" onClick={onClose}>
          Close
        </button>
      </header>
      <fieldset className="item-section">
        <legend>Name</legend>
        <div className="item-row">
          <input
            aria-label="Shop name"
            value={name}
            disabled={ro}
            onChange={(e) => setName(e.target.value)}
          />
          {canEdit && (
            <button type="button" className="small" onClick={() => void saveName()}>
              Save name
            </button>
          )}
        </div>
      </fieldset>
      <FieldGroup
        title="Selling and buyback"
        hint="What share of an item's value the shop pays, how many sold items it keeps to buy back, and what players see while it is locked."
        keys={['sell_percent', 'buyback_size', 'hide_locked', 'locked_text']}
        fields={shopFields}
        row={{ ...(shop.row as unknown as Record<string, unknown>), ...terms }}
        readOnly={ro}
        onChange={(k, v) => setTerms((t) => ({ ...t, [k]: v }))}
      />
      {canEdit && Object.keys(terms).length > 0 && (
        <div className="item-row">
          <button
            type="button"
            className="small"
            onClick={() =>
              void run(async () => {
                await editorApi.put(`/content/shops.shop/${shop.row.id}`, {
                  row: { ...shop.row, ...terms },
                  revision: shop.revision,
                });
                setTerms({});
              }, 'Saved. Publish to put it in the game.')
            }
          >
            Save selling and buyback
          </button>
        </div>
      )}
      <fieldset className="item-section">
        <legend>Wares</legend>
        <table className="item-stats shop-wares">
          <tbody>
            {entries.map((e) => (
              <tr key={e.key} data-entry={e.row.id}>
                <td>
                  <ItemIcon
                    icon={byId.get(e.row.item)?.icon ?? ''}
                    part={byId.get(e.row.item)?.look[0]?.part}
                    size={28}
                  />
                </td>
                <td>{itemName(e.row.item)}</td>
                <td>
                  <input
                    aria-label={`Price of ${itemName(e.row.item)}`}
                    type="number"
                    min={0}
                    defaultValue={e.row.price}
                    disabled={ro}
                    onBlur={(ev) => {
                      const price = Number(ev.target.value) || 0;
                      if (price !== e.row.price) void saveEntry(e, { price });
                    }}
                  />{' '}
                  {e.row.currency}
                </td>
                <td>
                  <button
                    type="button"
                    className="small"
                    aria-expanded={openEntry === e.row.id}
                    aria-label={`Stock and terms of ${itemName(e.row.item)}`}
                    onClick={() => {
                      setEntryEdits({});
                      setOpenEntry(openEntry === e.row.id ? null : e.row.id);
                    }}
                  >
                    Stock
                  </button>{' '}
                  {canEdit && (
                    <button type="button" className="small" onClick={() => void remove(e)}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {entries
          .filter((e) => e.row.id === openEntry)
          .map((e) => (
            <div key={e.key} className="shop-entry-terms">
              <FieldGroup
                title={`${itemName(e.row.item)}: stock and terms`}
                hint="Paid in an item instead of gold, a limited stock and when it comes back, and what players see while it is locked."
                keys={[
                  'currency_item',
                  'stock_kind',
                  'stock_limit',
                  'restock',
                  'restock_minutes',
                  'locked_text',
                ]}
                fields={entryFields}
                row={{ ...(e.row as unknown as Record<string, unknown>), ...entryEdits }}
                readOnly={ro}
                onChange={(k, v) => setEntryEdits((t) => ({ ...t, [k]: v }))}
              />
              {canEdit && (
                <button
                  type="button"
                  className="small"
                  disabled={Object.keys(entryEdits).length === 0}
                  onClick={() =>
                    void saveEntry(e, entryEdits as Partial<Entry>).then(() => setEntryEdits({}))
                  }
                >
                  Save stock and terms
                </button>
              )}
            </div>
          ))}
        {entries.length === 0 && <p className="muted">Nothing for sale yet.</p>}
        {canEdit && (
          <div className="item-row">
            <label>
              Add an item
              <input
                aria-label="Add an item to the shop"
                list="shop-items"
                value={adding}
                placeholder="Type an item's name"
                onChange={(e) => setAdding(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="small"
              disabled={!/#(\d+)$/.test(adding)}
              onClick={() => void add(Number(/#(\d+)$/.exec(adding)![1]))}
            >
              Add
            </button>
            <datalist id="shop-items">
              {items.map((i) => (
                <option key={i.id} value={`${itemName(i.id)} #${i.id}`} />
              ))}
            </datalist>
          </div>
        )}
        {message && (
          <span className={message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>
            {message.text}
          </span>
        )}
      </fieldset>
    </section>
  );
}

type Obj = Record<string, unknown>;

const FIGHT_DEFAULTS = {
  level: 1,
  hp: 500,
  attack: 20,
  defense: 10,
  weapon: '',
  aggro_radius: 240,
  aggro_area: 'around_self',
  aggro_region: 0,
  return_to_post: true,
  attacks: { monsters: true, outlaws: true, factions: [] as number[] },
  leash: 480,
  speed: 110,
  respawn_ms: 30_000,
};
const ESCORT_DEFAULTS = {
  mode: 'follow',
  speed: 70,
  follow_distance: 64,
  path: [] as { x: number; y: number }[],
  wait_distance: 280,
  leave_distance: 700,
  left_behind_ms: 15_000,
  hp: 200,
  defense: 5,
};

/** A number box that keeps a whole or decimal number, never NaN. */
function NumberBox({
  label,
  value,
  min = 0,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  disabled: boolean;
  onChange(v: number): void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        aria-label={label}
        min={min}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Math.max(min, Number(e.target.value) || 0))}
      />
    </label>
  );
}

/** Lists a content type's rows for a picker: its key and a name. */
function useRows(type: string): { key: string; name: string }[] {
  const strings = useStrings();
  const [rows, setRows] = useState<{ key: string; name: string }[]>([]);
  useEffect(() => {
    editorApi
      .get<{ rows: Stored<{ name?: string }>[] }>(`/content/${type}`)
      .then((r) => setRows(r.rows.map((s) => ({ key: s.key, name: s.row.name ?? '' }))))
      .catch(() => {});
  }, [type]);
  return rows.map((r) => ({
    key: r.key,
    name: r.name ? (strings.textOf(r.name) ?? r.name) : r.key,
  }));
}

/** The "Fights" section (B7.1b): a town guard's body, aggro, targets, leash and respawn. */
function FightSection({ row, set, ro }: { row: Npc; set(patch: Partial<Npc>): void; ro: boolean }) {
  const fight = row.fight as (typeof FIGHT_DEFAULTS & Obj) | null | undefined;
  const weapons = useRows('combat.weapon-type');
  const factions = useRows('factions.faction');
  const change = (patch: Obj) => set({ fight: { ...fight, ...patch } } as Partial<Npc>);
  const attacks = fight?.attacks ?? FIGHT_DEFAULTS.attacks;
  const setAttacks = (patch: Obj) => change({ attacks: { ...attacks, ...patch } });
  return (
    <fieldset className="item-section" aria-label="Fights">
      <legend>Fights</legend>
      <label>
        <input
          type="checkbox"
          aria-label="This NPC fights"
          checked={!!fight}
          disabled={ro}
          onChange={(e) => set({ fight: e.target.checked ? { ...FIGHT_DEFAULTS } : null } as never)}
        />{' '}
        This NPC fights (a town guard)
      </label>
      {fight && (
        <>
          <p className="hint">
            It attacks the enemies below, walks back to its post when it gives up, heals there, and
            stands up again after its respawn time. It never attacks a peaceful player.
          </p>
          <NumberBox
            label="Fight level"
            min={1}
            value={fight.level}
            disabled={ro}
            onChange={(level) => change({ level })}
          />
          <NumberBox
            label="Fight HP"
            min={1}
            value={fight.hp}
            disabled={ro}
            onChange={(hp) => change({ hp })}
          />
          <NumberBox
            label="Fight attack"
            value={fight.attack}
            disabled={ro}
            onChange={(attack) => change({ attack })}
          />
          <NumberBox
            label="Fight defense"
            value={fight.defense}
            disabled={ro}
            onChange={(defense) => change({ defense })}
          />
          <label>
            Weapon type (empty: bare hands)
            <select
              aria-label="Fight weapon type"
              value={fight.weapon}
              disabled={ro}
              onChange={(e) => change({ weapon: e.target.value })}
            >
              <option value="">bare hands</option>
              {weapons.map((w) => (
                <option key={w.key} value={w.key}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          {fight.aggro_area !== 'region' && (
            <NumberBox
              label="Aggro radius (pixels)"
              value={fight.aggro_radius}
              disabled={ro}
              onChange={(aggro_radius) => change({ aggro_radius })}
            />
          )}
          <AggroAreaChoice
            name="Fight"
            kinds={[
              { value: 'around_self', label: 'A circle round where it stands (with the leash)' },
              { value: 'around_post', label: 'A circle fixed round its post' },
              { value: 'region', label: 'A map region' },
            ]}
            area={fight.aggro_area}
            region={fight.aggro_region}
            disabled={ro}
            onArea={(aggro_area) => change({ aggro_area })}
            onRegion={(aggro_region) => change({ aggro_region })}
          />
          <p className="hint">
            {fight.aggro_area === 'around_self'
              ? 'It looks for enemies round wherever it stands, and gives up past the leash distance.'
              : fight.aggro_area === 'around_post'
                ? 'It stands idle at its post, attacks what enters the circle (the aggro radius round the post), follows while that stays inside it, and lets go when it leaves. The leash is not used.'
                : 'It stands idle at its post, attacks what enters the region, follows while that stays inside it, and lets go when it leaves. The aggro radius and the leash are not used.'}
          </p>
          <label>
            <input
              type="checkbox"
              aria-label="Fight return to post"
              checked={fight.return_to_post !== false}
              disabled={ro}
              onChange={(e) => change({ return_to_post: e.target.checked })}
            />{' '}
            Walks back to its post when the fight ends (off: it stays where the fight ended, heals
            there and stands idle)
          </label>
          <fieldset>
            <legend>Who it attacks</legend>
            <label>
              <input
                type="checkbox"
                aria-label="Attacks monsters"
                checked={attacks.monsters}
                disabled={ro}
                onChange={(e) => setAttacks({ monsters: e.target.checked })}
              />{' '}
              Monsters
            </label>
            <label>
              <input
                type="checkbox"
                aria-label="Attacks outlaws"
                checked={attacks.outlaws}
                disabled={ro}
                onChange={(e) => setAttacks({ outlaws: e.target.checked })}
              />{' '}
              Outlaws (red names)
            </label>
            {factions.length === 0 ? (
              <p className="muted">No factions yet: players of an enemy side cannot be listed.</p>
            ) : (
              factions.map((f) => (
                <label key={f.key}>
                  <input
                    type="checkbox"
                    aria-label={`Attacks faction ${f.name}`}
                    checked={attacks.factions.includes(Number(f.key))}
                    disabled={ro}
                    onChange={(e) =>
                      setAttacks({
                        factions: e.target.checked
                          ? [...attacks.factions, Number(f.key)]
                          : attacks.factions.filter((x) => x !== Number(f.key)),
                      })
                    }
                  />{' '}
                  Players of {f.name}
                </label>
              ))
            )}
          </fieldset>
          {fight.aggro_area === 'around_self' && (
            <NumberBox
              label="Leash distance (pixels, 0: none)"
              value={fight.leash}
              disabled={ro}
              onChange={(leash) => change({ leash })}
            />
          )}
          <NumberBox
            label="Run speed (pixels a second)"
            value={fight.speed}
            disabled={ro}
            onChange={(speed) => change({ speed })}
          />
          <NumberBox
            label="Respawn time (seconds)"
            min={1}
            value={fight.respawn_ms / 1000}
            disabled={ro}
            onChange={(sec) => change({ respawn_ms: Math.round(sec * 1000) })}
          />
        </>
      )}
    </fieldset>
  );
}

/** The "Escort" section (B7.1b): how a quest can ask a player to bring this NPC somewhere. */
function EscortSection({
  row,
  set,
  ro,
}: {
  row: Npc;
  set(patch: Partial<Npc>): void;
  ro: boolean;
}) {
  const escort = row.escort as (typeof ESCORT_DEFAULTS & Obj) | null | undefined;
  const change = (patch: Obj) => set({ escort: { ...escort, ...patch } } as Partial<Npc>);
  const path = escort?.path ?? [];
  const setPoint = (i: number, patch: Obj) =>
    change({ path: path.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  return (
    <fieldset className="item-section" aria-label="Escort">
      <legend>Escort</legend>
      <label>
        <input
          type="checkbox"
          aria-label="Quests can ask a player to escort this NPC"
          checked={!!escort}
          disabled={ro}
          onChange={(e) =>
            set({ escort: e.target.checked ? { ...ESCORT_DEFAULTS, path: [] } : null } as never)
          }
        />{' '}
        Quests can ask a player to escort this NPC
      </label>
      {escort && (
        <>
          <p className="hint">
            In a quest, use the step "Escort an NPC to a place". Monsters attack it; the step fails
            if it dies or is left behind.
          </p>
          <label>
            Mode
            <select
              aria-label="Escort mode"
              value={escort.mode}
              disabled={ro}
              onChange={(e) => change({ mode: e.target.value })}
            >
              <option value="follow">Follows the player</option>
              <option value="path">Walks a path</option>
            </select>
          </label>
          <NumberBox
            label="Escort speed (pixels a second)"
            value={escort.speed}
            disabled={ro}
            onChange={(speed) => change({ speed })}
          />
          {escort.mode === 'follow' ? (
            <NumberBox
              label="Follow distance (pixels)"
              value={escort.follow_distance}
              disabled={ro}
              onChange={(follow_distance) => change({ follow_distance })}
            />
          ) : (
            <>
              <NumberBox
                label="Wait distance (it waits when the player is farther)"
                value={escort.wait_distance}
                disabled={ro}
                onChange={(wait_distance) => change({ wait_distance })}
              />
              <ol aria-label="Escort path">
                {path.map((p, i) => (
                  <li key={i}>
                    <NumberBox
                      label={`Path point ${i + 1} x`}
                      value={p.x}
                      disabled={ro}
                      onChange={(x) => setPoint(i, { x })}
                    />
                    <NumberBox
                      label={`Path point ${i + 1} y`}
                      value={p.y}
                      disabled={ro}
                      onChange={(y) => setPoint(i, { y })}
                    />
                    {!ro && (
                      <button
                        type="button"
                        className="small"
                        onClick={() => change({ path: path.filter((_, j) => j !== i) })}
                      >
                        Remove point
                      </button>
                    )}
                  </li>
                ))}
              </ol>
              {!ro && (
                <button
                  type="button"
                  className="small"
                  onClick={() => change({ path: [...path, { x: 0, y: 0 }] })}
                >
                  Add a path point
                </button>
              )}
            </>
          )}
          <NumberBox
            label="Left-behind distance (pixels)"
            value={escort.leave_distance}
            disabled={ro}
            onChange={(leave_distance) => change({ leave_distance })}
          />
          <NumberBox
            label="Left-behind time (seconds)"
            min={1}
            value={escort.left_behind_ms / 1000}
            disabled={ro}
            onChange={(sec) => change({ left_behind_ms: Math.round(sec * 1000) })}
          />
          <NumberBox
            label="Escort HP"
            min={1}
            value={escort.hp}
            disabled={ro}
            onChange={(hp) => change({ hp })}
          />
          <NumberBox
            label="Escort defense"
            value={escort.defense}
            disabled={ro}
            onChange={(defense) => change({ defense })}
          />
          <p className="hint">HP and defense here are ignored when the NPC also has Fights on.</p>
        </>
      )}
    </fieldset>
  );
}

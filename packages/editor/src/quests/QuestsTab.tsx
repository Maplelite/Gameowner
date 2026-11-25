import { useEffect, useMemo, useState } from 'react';
import { useDraftUnsaved } from '../ui/unsaved.js';
import { Split } from '../ui/Split.js';
import { EDITOR_SIZE } from '../ui/sizes.js';
import { ApiError, editorApi, errorText } from '../api.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { defaultsOf } from '../items/ItemsTab.js';
import type { TypeSchema } from '../RowEditor.js';
import { Field, FieldGroup } from '../SchemaForm.js';

/**
 * The quest builder (owner, 7 November, E4): every quest with its level, who gives it and
 * who takes it back; opened, its flow reads giver → steps → turn-in, each step a card of
 * objectives (talk to, kill, collect, reach, use, an event) with its target picked by name
 * and a count, then the rewards. The rest is under "Every field".
 */

const TYPE = 'quests.quest';
const KINDS = [
  ['talk', 'Talk to'],
  ['kill', 'Kill'],
  ['collect', 'Collect'],
  ['region', 'Reach a place'],
  ['use', 'Use an item'],
  ['event', 'An event'],
  ['escort', 'Escort an NPC to a place'],
] as const;

interface Objective extends Record<string, unknown> {
  kind: string;
  npc: number | null;
  mob: number | null;
  item: number | null;
  region: string;
  key: string;
  count: number;
}
interface Step extends Record<string, unknown> {
  objectives: Objective[];
}
type Quest = Record<string, unknown> & {
  id: number;
  name: string;
  summary: string;
  level: number;
  giver: number | null;
  turn_in: number | null;
  steps: Step[];
  rewards: { exp: number; gold: number; items: { item: number; quantity: number }[] };
};
interface Named {
  id: number;
  name: string;
  /** An NPC's Escort section; null or missing when it has none. */
  escort?: unknown;
}
interface Stored<R> {
  key: string;
  row: R;
  revision: number;
}

export function QuestsTab({ canEdit }: { canEdit: boolean }) {
  return (
    <StringsProvider>
      <Quests canEdit={canEdit} />
    </StringsProvider>
  );
}

function useNamed(type: string): Named[] {
  const [rows, setRows] = useState<Named[]>([]);
  useEffect(() => {
    editorApi
      .get<{ rows: Stored<Named>[] }>(`/content/${type}`)
      .then((r) => setRows(r.rows.map((s) => s.row)))
      .catch(() => {});
  }, [type]);
  return rows;
}

function Quests({ canEdit }: { canEdit: boolean }) {
  const strings = useStrings();
  const [rows, setRows] = useState<Stored<Quest>[] | null>(null);
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<{ row: Quest; revision: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const npcs = useNamed('npcs.npc');
  const mobs = useNamed('mobs.mob');
  const items = useNamed('items.item');
  const load = () =>
    editorApi
      .get<{ rows: Stored<Quest>[] }>(`/content/${TYPE}`)
      .then((r) => setRows(r.rows))
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
    editorApi
      .get<TypeSchema>(`/types/${TYPE}/schema`)
      .then(setSchema)
      .catch((err: unknown) => setError(errorText(err)));
  }, []);
  const text = (k: string, fallback: string) => (k ? (strings.textOf(k) ?? k) : fallback);
  const npcName = (id: number | null) => {
    if (id === null) return '–';
    const n = npcs.find((x) => x.id === id);
    return n ? text(n.name, `NPC ${id}`) : `NPC ${id}`;
  };
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (rows ?? [])
      .filter(
        (s) => !q || String(s.row.id).includes(q) || text(s.row.name, '').toLowerCase().includes(q),
      )
      .sort((a, b) => a.row.level - b.row.level || a.row.id - b.row.id);
  }, [rows, filter, strings]);

  return (
    <Split id="db.quests" label="quest editor" className="items-tab" side="end" size={EDITOR_SIZE}>
      <section className="items-list" aria-label="Quests">
        <div className="items-tools">
          <input
            type="search"
            aria-label="Find a quest"
            placeholder="Find by name or id"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {canEdit && (
            <button
              type="button"
              className="primary"
              disabled={!schema}
              onClick={() => {
                if (!schema) return;
                const ids = (rows ?? []).map((s) => s.row.id);
                const used = new Set(ids);
                let id = Math.max(0, ...ids) + 1;
                while (used.has(id)) id++;
                setOpen({
                  row: {
                    ...defaultsOf(schema.schema),
                    id,
                    steps: [{ objectives: [] }],
                  } as unknown as Quest,
                  revision: 0,
                });
              }}
            >
              New quest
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
                <th>Quest</th>
                <th>Lv</th>
                <th>From</th>
                <th>Hand in to</th>
                <th>Steps</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr
                  key={s.key}
                  data-quest={s.row.id}
                  className={open?.row.id === s.row.id ? 'selected' : ''}
                  onClick={() => setOpen({ row: structuredClone(s.row), revision: s.revision })}
                >
                  <td>
                    <b>{text(s.row.name, `Quest ${s.row.id}`)}</b>
                    <span className="muted"> #{s.row.id}</span>
                  </td>
                  <td>{s.row.level || '–'}</td>
                  <td>{npcName(s.row.giver)}</td>
                  <td>{npcName(s.row.turn_in)}</td>
                  <td>{s.row.steps.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {open && schema && (
        <QuestEditor
          key={open.row.id}
          start={open.row}
          revision={open.revision}
          schema={schema}
          lists={{ npcs, mobs, items }}
          canEdit={canEdit}
          onSaved={() => void load()}
          onClose={() => setOpen(null)}
        />
      )}
    </Split>
  );
}

function Pick({
  label,
  value,
  options,
  disabled,
  none,
  onChange,
}: {
  label: string;
  value: number | null;
  options: { id: number; label: string }[];
  disabled: boolean;
  none?: string;
  onChange(id: number | null): void;
}) {
  return (
    <select
      aria-label={label}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
    >
      <option value="">{none ?? '–'}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label} #{o.id}
        </option>
      ))}
    </select>
  );
}

function QuestEditor({
  start,
  revision,
  schema,
  lists,
  canEdit,
  onSaved,
  onClose,
}: {
  start: Quest;
  revision: number;
  schema: TypeSchema;
  lists: { npcs: Named[]; mobs: Named[]; items: Named[] };
  canEdit: boolean;
  onSaved(): void;
  onClose(): void;
}) {
  const strings = useStrings();
  // A new quest's rewards default to {}: the parts the builder shows are filled in.
  const [row, setRow] = useState<Quest>(() => ({
    ...start,
    steps: start.steps ?? [],
    rewards: { exp: 0, gold: 0, items: [], ...(start.rewards as Partial<Quest['rewards']>) },
  }));
  const [rev, setRev] = useState(revision);
  const [typedName, setName] = useState<string | null>(null);
  const [typedSummary, setSummary] = useState<string | null>(null);
  const markSaved = useDraftUnsaved(row, [typedName, typedSummary]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const name = typedName ?? (row.name ? (strings.textOf(row.name) ?? '') : '');
  const summary = typedSummary ?? (row.summary ? (strings.textOf(row.summary) ?? '') : '');
  const ro = !canEdit;
  const set = (patch: Partial<Quest>) => setRow((r) => ({ ...r, ...patch }));
  const label = (list: Named[], fallback: string) =>
    list.map((n) => ({
      id: n.id,
      label: n.name ? (strings.textOf(n.name) ?? n.name) : `${fallback} ${n.id}`,
    }));
  const npcOptions = label(lists.npcs, 'NPC');
  const mobOptions = label(lists.mobs, 'Monster');
  const itemOptions = label(lists.items, 'Item');
  const setStep = (i: number, step: Step) =>
    set({ steps: row.steps.map((s, j) => (j === i ? step : s)) });
  const setObjective = (i: number, k: number, patch: Partial<Objective>) =>
    setStep(i, {
      ...row.steps[i]!,
      objectives: row.steps[i]!.objectives.map((o, j) => (j === k ? { ...o, ...patch } : o)),
    });
  const blank = (): Objective => ({
    kind: 'kill',
    npc: null,
    mob: null,
    item: null,
    region: '',
    key: '',
    count: 1,
    point: null,
    radius: 64,
  });
  // Only NPCs with an Escort section can be escorted.
  const escortOptions = label(
    lists.npcs.filter((n) => n.escort),
    'NPC',
  );
  // The goal map is picked by name, like the other pickers.
  const [maps, setMaps] = useState<Named[]>([]);
  useEffect(() => {
    editorApi
      .get<{ rows: { row: Named }[] }>('/content/core-world.map')
      .then((r) => setMaps(r.rows.map((m) => m.row)))
      .catch(() => {});
  }, []);
  const mapOptions = label(maps, 'Map');
  const goalMap = (o: Objective) => (o.point as { map?: number } | null)?.map;
  const setGoal = (i: number, k: number, o: Objective, patch: Record<string, number>) =>
    setObjective(i, k, { point: { map: 1, x: 0, y: 0, ...(o.point as object | null), ...patch } });

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const keyOf = async (current: string, key: string, t: string) => {
        if (!t.trim()) return current;
        const k = current || key;
        if (strings.textOf(k) !== t) await strings.put(k, t);
        return k;
      };
      const next = {
        ...row,
        name: await keyOf(row.name, `quests.quest.${row.id}.name`, name),
        summary: await keyOf(row.summary, `quests.quest.${row.id}.summary`, summary),
      };
      const saved = await editorApi.put<{ row: Quest; revision: number }>(
        `/content/${TYPE}/${row.id}`,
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
            ? 'Someone else saved this quest since you opened it. Open it again.'
            : errorText(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="item-editor" aria-label={rev === 0 ? 'Quest builder' : `Quest ${row.id}`}>
      <header className="item-head">
        <div>
          <h2>{rev === 0 ? 'New quest' : name || `Quest ${row.id}`}</h2>
          <span className="muted">
            #{row.id} · level {row.level}
          </span>
        </div>
        <button type="button" className="small" onClick={onClose}>
          Close
        </button>
      </header>

      <fieldset className="item-section">
        <legend>Name and summary</legend>
        <label>
          Name
          <input
            aria-label="Quest name"
            value={name}
            disabled={ro}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Summary (the quest log's line)
          <textarea
            aria-label="Quest summary"
            rows={2}
            value={summary}
            disabled={ro}
            onChange={(e) => setSummary(e.target.value)}
          />
        </label>
        <label>
          Level
          <input
            aria-label="Quest level"
            type="number"
            min={0}
            value={row.level}
            disabled={ro}
            onChange={(e) => set({ level: Math.max(0, Number(e.target.value) || 0) })}
          />
        </label>
      </fieldset>

      <div className="quest-flow" aria-label="Quest flow">
        <div className="flow-node">
          <span className="flow-label">Given by</span>
          <Pick
            label="Quest giver"
            value={row.giver}
            options={npcOptions}
            disabled={ro}
            none="nobody (an event starts it)"
            onChange={(giver) => set({ giver })}
          />
        </div>
        {row.steps.map((step, i) => (
          <div className="flow-node step" key={i} data-step={i + 1}>
            <span className="flow-label">
              Step {i + 1}
              {canEdit && row.steps.length > 1 && (
                <button
                  type="button"
                  className="small"
                  onClick={() => set({ steps: row.steps.filter((_, j) => j !== i) })}
                >
                  Remove step
                </button>
              )}
            </span>
            {step.objectives.map((o, k) => (
              <div className="item-row objective" key={k}>
                <select
                  aria-label={`Step ${i + 1} objective ${k + 1} kind`}
                  value={o.kind}
                  disabled={ro}
                  onChange={(e) => setObjective(i, k, { kind: e.target.value })}
                >
                  {KINDS.map(([id, l]) => (
                    <option key={id} value={id}>
                      {l}
                    </option>
                  ))}
                </select>
                {o.kind === 'talk' && (
                  <Pick
                    label={`Step ${i + 1} objective ${k + 1} NPC`}
                    value={o.npc}
                    options={npcOptions}
                    disabled={ro}
                    onChange={(npc) => setObjective(i, k, { npc })}
                  />
                )}
                {o.kind === 'kill' && (
                  <Pick
                    label={`Step ${i + 1} objective ${k + 1} monster`}
                    value={o.mob}
                    options={mobOptions}
                    disabled={ro}
                    onChange={(mob) => setObjective(i, k, { mob })}
                  />
                )}
                {(o.kind === 'collect' || o.kind === 'use') && (
                  <Pick
                    label={`Step ${i + 1} objective ${k + 1} item`}
                    value={o.item}
                    options={itemOptions}
                    disabled={ro}
                    onChange={(item) => setObjective(i, k, { item })}
                  />
                )}
                {o.kind === 'escort' && (
                  <>
                    <Pick
                      label={`Step ${i + 1} objective ${k + 1} escort NPC`}
                      value={o.npc}
                      options={escortOptions}
                      disabled={ro}
                      none="an NPC with an Escort section"
                      onChange={(npc) => setObjective(i, k, { npc })}
                    />
                    <label>
                      Goal map
                      <select
                        aria-label={`Step ${i + 1} objective ${k + 1} goal map`}
                        value={goalMap(o) ?? ''}
                        disabled={ro}
                        onChange={(e) =>
                          setGoal(i, k, o, { map: Math.max(1, Number(e.target.value) || 1) })
                        }
                      >
                        <option value="">choose a map</option>
                        {mapOptions.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} #{m.id}
                          </option>
                        ))}
                        {goalMap(o) !== undefined &&
                          !mapOptions.some((m) => m.id === goalMap(o)) && (
                            <option value={goalMap(o)}>map #{goalMap(o)}</option>
                          )}
                      </select>
                    </label>
                    {(['x', 'y'] as const).map((f) => (
                      <label key={f}>
                        Goal {f}
                        <input
                          aria-label={`Step ${i + 1} objective ${k + 1} goal ${f}`}
                          type="number"
                          min={0}
                          value={(o.point as Record<string, number> | null)?.[f] ?? ''}
                          disabled={ro}
                          onChange={(e) =>
                            setGoal(i, k, o, { [f]: Math.max(0, Number(e.target.value) || 0) })
                          }
                        />
                      </label>
                    ))}
                    <label>
                      How near the goal
                      <input
                        aria-label={`Step ${i + 1} objective ${k + 1} goal radius`}
                        type="number"
                        min={1}
                        value={(o.radius as number | undefined) ?? 64}
                        disabled={ro}
                        onChange={(e) =>
                          setObjective(i, k, { radius: Math.max(1, Number(e.target.value) || 64) })
                        }
                      />
                    </label>
                  </>
                )}
                {o.kind === 'region' && (
                  <input
                    aria-label={`Step ${i + 1} objective ${k + 1} region`}
                    value={o.region}
                    disabled={ro}
                    placeholder="region name"
                    onChange={(e) => setObjective(i, k, { region: e.target.value })}
                  />
                )}
                {o.kind === 'event' && (
                  <input
                    aria-label={`Step ${i + 1} objective ${k + 1} key`}
                    value={o.key}
                    disabled={ro}
                    placeholder="event key"
                    onChange={(e) => setObjective(i, k, { key: e.target.value })}
                  />
                )}
                {o.kind !== 'talk' && o.kind !== 'escort' && (
                  <input
                    aria-label={`Step ${i + 1} objective ${k + 1} count`}
                    type="number"
                    min={1}
                    value={o.count}
                    disabled={ro}
                    onChange={(e) =>
                      setObjective(i, k, { count: Math.max(1, Number(e.target.value) || 1) })
                    }
                  />
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="small"
                    onClick={() =>
                      setStep(i, {
                        ...step,
                        objectives: step.objectives.filter((_, j) => j !== k),
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            {canEdit && (
              <button
                type="button"
                className="small"
                onClick={() => setStep(i, { ...step, objectives: [...step.objectives, blank()] })}
              >
                Add an objective
              </button>
            )}
          </div>
        ))}
        {canEdit && (
          <button
            type="button"
            className="small"
            onClick={() => set({ steps: [...row.steps, { objectives: [blank()] }] })}
          >
            Add a step
          </button>
        )}
        <div className="flow-node">
          <span className="flow-label">Hand in to</span>
          <Pick
            label="Quest turn-in"
            value={row.turn_in}
            options={npcOptions}
            disabled={ro}
            none="nobody (it completes by itself)"
            onChange={(turn_in) => set({ turn_in })}
          />
        </div>
      </div>

      <fieldset className="item-section">
        <legend>Rewards</legend>
        <div className="item-row">
          <label>
            EXP
            <input
              aria-label="Reward EXP"
              type="number"
              min={0}
              value={row.rewards.exp}
              disabled={ro}
              onChange={(e) =>
                set({ rewards: { ...row.rewards, exp: Math.max(0, Number(e.target.value) || 0) } })
              }
            />
          </label>
          <label>
            Gold
            <input
              aria-label="Reward gold"
              type="number"
              min={0}
              value={row.rewards.gold}
              disabled={ro}
              onChange={(e) =>
                set({ rewards: { ...row.rewards, gold: Math.max(0, Number(e.target.value) || 0) } })
              }
            />
          </label>
        </div>
        {row.rewards.items.map((s, i) => (
          <div className="item-row" key={i}>
            <Pick
              label={`Reward item ${i + 1}`}
              value={s.item}
              options={itemOptions}
              disabled={ro}
              onChange={(item) =>
                item !== null &&
                set({
                  rewards: {
                    ...row.rewards,
                    items: row.rewards.items.map((x, j) => (j === i ? { ...x, item } : x)),
                  },
                })
              }
            />
            <input
              aria-label={`Reward item ${i + 1} count`}
              type="number"
              min={1}
              value={s.quantity}
              disabled={ro}
              onChange={(e) =>
                set({
                  rewards: {
                    ...row.rewards,
                    items: row.rewards.items.map((x, j) =>
                      j === i ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x,
                    ),
                  },
                })
              }
            />
            {canEdit && (
              <button
                type="button"
                className="small"
                onClick={() =>
                  set({
                    rewards: {
                      ...row.rewards,
                      items: row.rewards.items.filter((_, j) => j !== i),
                    },
                  })
                }
              >
                Remove
              </button>
            )}
          </div>
        ))}
        {canEdit && itemOptions.length > 0 && (
          <button
            type="button"
            className="small"
            onClick={() =>
              set({
                rewards: {
                  ...row.rewards,
                  items: [...row.rewards.items, { item: itemOptions[0]!.id, quantity: 1 }],
                },
              })
            }
          >
            Add a reward item
          </button>
        )}
      </fieldset>

      <FieldGroup
        title="Who can take it"
        hint="The quests to finish first, whether it can be dropped, and whether a party shares its kills."
        keys={['prerequisites', 'abandonable', 'party_share']}
        fields={schema.schema.fields}
        row={row as unknown as Record<string, unknown>}
        readOnly={ro}
        onChange={(k, v) => set({ [k]: v } as Partial<Quest>)}
      />
      <FieldGroup
        title="Items it uses"
        hint="Items given when the quest starts, and quest items that vanish when it ends."
        keys={['start_items', 'quest_items']}
        fields={schema.schema.fields}
        row={row as unknown as Record<string, unknown>}
        readOnly={ro}
        onChange={(k, v) => set({ [k]: v } as Partial<Quest>)}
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
              onChange={(v) => set({ [k]: v } as Partial<Quest>)}
            />
          ))}
      </details>

      {canEdit && (
        <div className="actions sticky">
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            {rev === 0 ? 'Create quest' : 'Save quest'}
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

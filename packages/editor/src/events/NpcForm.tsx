import { useState } from 'react';
import { ApiError, errorText } from '../api.js';
import { ConditionPicker, RefSelect } from './CommandForm.js';
import {
  labelOf,
  newPage,
  nextId,
  saveRow,
  useLookups,
  useRegistry,
  type Listed,
  type MapEventRow,
  type NpcRow,
  type PlacementRow,
} from './data.js';
import { useStrings } from './DialogText.js';
import { IdlePreview } from './IdlePreview.js';
import { useUnsaved } from '../ui/unsaved.js';
import { IDLE_CHOICES, MOVEMENT_CHOICES, PATH_MODE_CHOICES } from './npcOptions.js';

const FACINGS = ['up', 'left', 'down', 'right'] as const;

/** The name of an NPC for lists: its string key's text, else the key. */
export function useNpcName() {
  const strings = useStrings();
  return (npc: Listed<NpcRow> | undefined) =>
    npc ? strings.textOf(npc.row.name) || npc.row.name || `NPC ${npc.row.id}` : '';
}

/**
 * The form of an NPC placement (B6.9b): which NPC stands there, where it faces and wanders,
 * who sees it, and what happens when it is spoken to: a map event of this map (its active
 * page runs in place of the greeting) or a common event. "New talk event" makes an event
 * at the NPC's spot with one empty page and links it.
 */
export function NpcForm({
  placement,
  npcs,
  events,
  readOnly,
  onSaved,
  onOpenEvent,
  onEventMade,
  onClose,
}: {
  placement: Listed<PlacementRow>;
  npcs: Listed<NpcRow>[];
  /** The events on this map. */
  events: Listed<MapEventRow>[];
  readOnly: boolean;
  onSaved(placement: Listed<PlacementRow>): void;
  onOpenEvent(id: number): void;
  /** A talk event was made: the map editor lists it. */
  onEventMade(event: Listed<MapEventRow>): void;
  onClose(): void;
}) {
  const [row, setRow] = useState(placement.row);
  const [revision, setRevision] = useState(placement.revision);
  const [dirty, setDirty] = useState(false);
  useUnsaved(dirty);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const lookups = useLookups();
  const { registry } = useRegistry();
  const nameOf = useNpcName();
  const strings = useStrings();
  /** A choice's label: its string-table text, else the English. */
  const labelFor = (c: { key: string; english: string }) => strings.textOf(c.key) || c.english;
  const set = (change: Partial<PlacementRow>) => {
    setRow((r) => ({ ...r, ...change }));
    setDirty(true);
  };

  const save = async (next = row): Promise<number | null> => {
    try {
      const rev = await saveRow('npcs.placement', next.id, next, revision);
      setRevision(rev);
      setDirty(false);
      setMessage({ kind: 'ok', text: 'Saved.' });
      onSaved({ key: String(next.id), row: next, revision: rev });
      return rev;
    } catch (err) {
      setMessage({
        kind: 'error',
        text:
          err instanceof ApiError && err.code === 'invalid'
            ? `Not saved: ${((err.body.issues as { path: string; message: string }[]) ?? [])
                .map((i) => `${i.path} ${i.message}`)
                .join('; ')}`
            : errorText(err),
      });
      return null;
    }
  };

  /** An event at this NPC's spot that only the NPC runs, linked to the placement. */
  const makeTalkEvent = async () => {
    try {
      const id = await nextId('events.event');
      const ev: MapEventRow = {
        id,
        name: '',
        map: row.map,
        x: row.x,
        y: row.y,
        size: 32,
        self_scope: 'player',
      };
      const evRevision = await saveRow('events.event', id, ev, 0);
      const pageId = await nextId('events.page');
      await saveRow('events.page', pageId, newPage(pageId, id, 1, 'none'), 0);
      onEventMade({ key: String(id), row: ev, revision: evRevision });
      const next = { ...row, event: id };
      setRow(next);
      await save(next);
      onOpenEvent(id);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const npc = npcs.find((n) => n.row.id === row.npc);
  return (
    <div className="modal" role="dialog" aria-label="NPC form">
      <div className="modal-card npc-form" data-placement={row.id}>
        <header>
          <h3>
            NPC placement {row.id}
            {npc ? `: ${nameOf(npc)}` : ''}
          </h3>
        </header>
        <fieldset disabled={readOnly}>
          <RefSelect
            label="NPC"
            value={row.npc}
            options={npcs.map((n) => ({ id: n.row.id, name: nameOf(n) }))}
            onChange={(id) => id !== null && set({ npc: id })}
          />
          <label>
            Faces
            <select
              aria-label="Faces"
              value={row.facing}
              onChange={(e) => set({ facing: e.target.value as PlacementRow['facing'] })}
            >
              {FACINGS.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <label>
            Movement
            <select
              aria-label="Movement"
              value={row.movement}
              onChange={(e) => set({ movement: e.target.value as PlacementRow['movement'] })}
            >
              {MOVEMENT_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>
                  {labelFor(c)}
                </option>
              ))}
            </select>
          </label>
          {row.movement === 'wander' && (
            <label>
              Wanders up to (pixels)
              <input
                type="number"
                aria-label="Wander radius"
                min={0}
                value={row.wander_radius}
                onChange={(e) => set({ wander_radius: Math.max(0, Number(e.target.value) || 0) })}
              />
            </label>
          )}
          {row.movement === 'path' && (
            <>
              <label>
                At the last point
                <select
                  aria-label="Path mode"
                  value={row.path_mode}
                  onChange={(e) => set({ path_mode: e.target.value as PlacementRow['path_mode'] })}
                >
                  {PATH_MODE_CHOICES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {labelFor(c)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="hint">
                {row.path.length} path point{row.path.length === 1 ? '' : 's'}. Draw and move them
                with the Path tool on the map.
              </p>
            </>
          )}
          <label>
            Idle animation (while it stands)
            <select
              aria-label="Idle animation"
              value={row.idle_animation}
              onChange={(e) =>
                set({ idle_animation: e.target.value as PlacementRow['idle_animation'] })
              }
            >
              {IDLE_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>
                  {labelFor(c)}
                </option>
              ))}
            </select>
          </label>
          <IdlePreview sprite={String(npc?.row.sprite ?? '')} animation={row.idle_animation} />
          <label>
            x
            <input
              type="number"
              aria-label="NPC x"
              value={row.x}
              onChange={(e) => set({ x: Number(e.target.value) })}
            />
          </label>
          <label>
            y
            <input
              type="number"
              aria-label="NPC y"
              value={row.y}
              onChange={(e) => set({ y: Number(e.target.value) })}
            />
          </label>
          <h4>When spoken to</h4>
          <RefSelect
            label="Runs the event"
            value={row.event}
            options={events.map((e) => ({
              id: e.row.id,
              name: `at ${Math.round(e.row.x)},${Math.round(e.row.y)}`,
            }))}
            nullable
            onChange={(id) => set({ event: id })}
          />
          <RefSelect
            label="Or the common event"
            value={row.common_event}
            options={lookups.commons.map((c) => ({ id: c.row.id, name: c.row.name }))}
            nullable
            onChange={(id) => set({ common_event: id })}
          />
          <p className="hint">
            With neither, the NPC says its greeting and shows its role buttons. An event runs in
            their place: its active page for the player, whatever its trigger.
          </p>
          {registry && (
            <ConditionPicker
              label="Seen only when"
              value={row.show_if}
              registry={registry}
              onChange={(v) => set({ show_if: v })}
            />
          )}
        </fieldset>
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
            {message.text}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={readOnly || !dirty}
            onClick={() => void save()}
          >
            Save
          </button>
          <button type="button" disabled={readOnly} onClick={() => void makeTalkEvent()}>
            New talk event
          </button>
          <button
            type="button"
            disabled={row.event === null || dirty}
            onClick={() => row.event !== null && onOpenEvent(row.event)}
          >
            Edit the event
          </button>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="muted">{labelOf(row.npc, npc ? nameOf(npc) : '')}</p>
      </div>
    </div>
  );
}

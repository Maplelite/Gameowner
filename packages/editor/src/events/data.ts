import { useEffect, useState } from 'react';
import type { FieldSpec } from '@mmorpg/module-editor';
import { call, editorApi } from '../api.js';
import type { Cmd } from './commandList.js';

/** A row of a content type as the editor's routes list it. */
export interface Listed<T> {
  key: string;
  row: T;
  revision: number;
}

export interface MapEventRow {
  id: number;
  name: string;
  map: number;
  x: number;
  y: number;
  size: number;
  self_scope: 'player' | 'global';
}

export interface PageConditions {
  switch: number | null;
  switch2: number | null;
  variable: number | null;
  variable_min: number;
  self_switch: 'A' | 'B' | 'C' | 'D' | null;
  item: number | null;
  when: unknown;
}

export interface PageRow {
  id: number;
  event: number;
  page: number;
  conditions: PageConditions;
  look: string;
  solid: boolean;
  priority: 'below' | 'same' | 'above';
  trigger: 'action' | 'touch' | 'autorun' | 'parallel' | 'none';
  runs_for: 'map' | 'player';
  range: number;
  commands: Cmd[];
}

export interface CommonRow {
  id: number;
  name: string;
  commands: Cmd[];
}

export interface SwitchRow {
  id: number;
  name: string;
  scope: 'player' | 'global';
}

export interface VariableRow {
  id: number;
  name: string;
  scope: 'player' | 'global';
  initial: number;
}

export interface NpcRow {
  id: number;
  name: string;
  sprite: string;
  greeting: string;
  roles: { role: string; params: Record<string, string> }[];
  [k: string]: unknown;
}

export interface PlacementRow {
  id: number;
  npc: number;
  map: number;
  x: number;
  y: number;
  facing: 'up' | 'left' | 'down' | 'right';
  movement: 'stand' | 'wander' | 'path';
  wander_radius: number;
  path: { x: number; y: number; wait_ms: number }[];
  path_mode: 'loop' | 'back_and_forth';
  idle_animation: 'stand' | 'idle' | 'combat_idle';
  show_if: unknown;
  event: number | null;
  common_event: number | null;
}

const query = (where?: Record<string, string | number>) =>
  where ? `?${new URLSearchParams(Object.entries(where).map(([k, v]) => [k, String(v)]))}` : '';

/** The rows of a type (those with these field values), in key order. */
export async function listRows<T>(
  type: string,
  where?: Record<string, string | number>,
): Promise<Listed<T>[]> {
  const res = await editorApi.get<{ rows: Listed<T>[] }>(
    `/content/${encodeURIComponent(type)}${query(where)}`,
  );
  return res.rows;
}

/** The next free id of a numbered type: ids are unique across maps, so ask for them all. */
export async function nextId(type: string): Promise<number> {
  const all = await listRows<{ id: number }>(type);
  return Math.max(0, ...all.map((r) => r.row.id)) + 1;
}

const rowPath = (type: string, key: string | number) =>
  `/content/${encodeURIComponent(type)}/${encodeURIComponent(String(key))}`;

/** Saves a row at the revision it was read at; gives the new revision. */
export async function saveRow<T>(
  type: string,
  key: string | number,
  row: T,
  revision: number,
): Promise<number> {
  const saved = await editorApi.put<{ revision: number }>(rowPath(type, key), { row, revision });
  return saved.revision;
}

export const deleteRow = (type: string, key: string | number, revision: number) =>
  editorApi.del(`${rowPath(type, key)}?revision=${revision}`);

/** One command or condition the picker offers (the events module's `/api/events/registry`). */
export interface RegistryEntry {
  name: string;
  module: string;
  description: string;
  category: string;
  params: Extract<FieldSpec, { kind: 'object' }>;
  closer?: boolean;
  kind?: 'event' | 'script';
}

export interface Registry {
  commands: RegistryEntry[];
  conditions: RegistryEntry[];
}

let registry: Promise<Registry> | undefined;

/** The registry as read from the server, once for the page (reload to see a module added). */
export function loadRegistry(): Promise<Registry> {
  registry ??= call<Registry>('GET', '/events/registry').catch((err: unknown) => {
    registry = undefined;
    throw err;
  });
  return registry;
}

/** A hook for the registry: null while it loads. */
export function useRegistry(): { registry: Registry | null; error: string | null } {
  const [state, setState] = useState<{ registry: Registry | null; error: string | null }>({
    registry: null,
    error: null,
  });
  useEffect(() => {
    let live = true;
    loadRegistry()
      .then((r) => live && setState({ registry: r, error: null }))
      .catch(
        (err: unknown) =>
          live && setState({ registry: null, error: err instanceof Error ? err.message : '' }),
      );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** The named things commands and conditions point at, for their pickers. */
export interface Lookups {
  switches: Listed<SwitchRow>[];
  variables: Listed<VariableRow>[];
  commons: Listed<CommonRow>[];
  items: { id: number; name: string }[];
  shops: { id: number; name: string }[];
  reload(): void;
}

const EMPTY: Lookups = {
  switches: [],
  variables: [],
  commons: [],
  items: [],
  shops: [],
  reload: () => {},
};

/** Loads the lists for pickers; a type of a module that is off is an empty list. */
export function useLookups(): Lookups {
  const [state, setState] = useState<Lookups>(EMPTY);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const named = (type: string) =>
      listRows<{ id: number; name?: string }>(type)
        .then((rows) => rows.map((r) => ({ id: r.row.id, name: String(r.row.name ?? '') })))
        .catch(() => []);
    void Promise.all([
      listRows<SwitchRow>('events.switch').catch(() => []),
      listRows<VariableRow>('events.variable').catch(() => []),
      listRows<CommonRow>('events.common').catch(() => []),
      named('items.item'),
      named('shops.shop'),
    ]).then(([switches, variables, commons, items, shops]) => {
      if (live)
        setState({
          switches,
          variables,
          commons,
          items,
          shops,
          reload: () => setTick((t) => t + 1),
        });
    });
    return () => {
      live = false;
    };
  }, [tick]);
  return state;
}

/** "12 · Gate open", or just the number when it has no name. */
export const labelOf = (id: number, name: string) => (name ? `${id} · ${name}` : String(id));

/** A new page: no conditions, nothing drawn, no commands. */
export const newPage = (
  id: number,
  event: number,
  page: number,
  trigger: PageRow['trigger'] = 'action',
): PageRow => ({
  id,
  event,
  page,
  conditions: {
    switch: null,
    switch2: null,
    variable: null,
    variable_min: 0,
    self_switch: null,
    item: null,
    when: null,
  },
  look: '',
  solid: false,
  priority: 'same',
  trigger,
  runs_for: 'player',
  range: 0,
  commands: [],
});

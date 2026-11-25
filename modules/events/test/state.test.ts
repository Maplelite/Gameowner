import { describe, expect, it } from 'vitest';
import type { ModuleContext } from '@mmorpg/sdk';
import { EventState, selfKey, variableKey, type Owner } from '../src/state.js';

/**
 * EventState on a database kept in memory, so a test sees every save it makes and the order
 * of reads and saves (B6.8, B6.9 checkpoint fixes).
 */
function fake() {
  /** `<character>|<key>` to value, as the two player tables hold them. */
  const table = new Map<string, number>();
  const saves: string[] = [];
  const query = async (sql: string, params: unknown[] = []): Promise<unknown[]> => {
    await Promise.resolve();
    const [c] = params as [number];
    if (sql.startsWith('SELECT kind')) {
      return [...table]
        .filter(([k]) => k.startsWith(`${c}|`) && !k.startsWith(`${c}|e:`))
        .map(([k, value]) => {
          const [kind, id] = k.split('|')[1]!.split(':');
          return { kind, id: Number(id), value };
        });
    }
    if (sql.startsWith('SELECT event_id')) {
      return [...table.keys()]
        .filter((k) => k.startsWith(`${c}|e:`))
        .map((k) => {
          const [, event, letter] = k.split('|')[1]!.split(':');
          return { event_id: Number(event), letter };
        });
    }
    if (sql.includes('events_state_player')) {
      const [, kind, id, value] = params as [number, string, number, number];
      table.set(`${c}|${kind}:${id}`, value);
      saves.push(`${c}|${kind}:${id}=${value}`);
    } else if (sql.includes('events_state_self')) {
      const [, event, letter] = params as [number, number, string];
      const key = `${c}|e:${event}:${letter}`;
      if (sql.startsWith('INSERT')) table.set(key, 1);
      else table.delete(key);
      saves.push(`${key}=${sql.startsWith('INSERT') ? 1 : 0}`);
    }
    return [];
  };
  const noop = () => {};
  const ctx = {
    db: { query },
    log: { error: noop, warn: noop, info: noop, debug: noop },
  } as unknown as ModuleContext;
  return { state: new EventState(ctx), table, saves };
}

const ana: Owner = { characterId: 7, realm: null };
const CHEST_A = selfKey(5, 'A');

describe('event values in memory and in the table', () => {
  it('a resumed connection keeps what was written while its read was on its way', async () => {
    const { state, table } = fake();
    await state.load(7);
    // The connection drops and comes back: the values are read again (as before the fix),
    // and an autorun opens the chest before that read is back.
    const loading = state.load(7);
    const writing = state.write(CHEST_A, 1, ana);
    await Promise.all([loading, writing]);
    expect(state.read(CHEST_A, ana)).toBe(1);
    expect(table.get('7|e:5:A')).toBe(1);
  });

  it('a value written while a character’s first read is on its way goes over what it reads', async () => {
    const { state, table } = fake();
    table.set(`7|${variableKey(2)}`, 3);
    const loading = state.load(7);
    expect(state.loaded(7)).toBe(false);
    const writing = state.write(variableKey(2), 9, ana);
    await Promise.all([loading, writing]);
    expect(state.read(variableKey(2), ana)).toBe(9);
    expect(table.get(`7|${variableKey(2)}`)).toBe(9);
  });

  it('a read that comes back after the character left does not put it in memory', async () => {
    const { state } = fake();
    const loading = state.load(7);
    state.unload(7);
    await loading;
    expect(state.loaded(7)).toBe(false);
  });

  it('saves a value written many times while its save waits once, with the last value', async () => {
    const { state, table, saves } = fake();
    await state.load(7);
    const writes: Promise<void>[] = [];
    // A script setting a variable in a loop does this before anything is saved.
    for (let i = 0; i <= 1000; i++) writes.push(state.write(variableKey(2), i, ana));
    writes.push(state.write(CHEST_A, 1, ana));
    await Promise.all(writes);
    expect(saves).toEqual(['7|v:2=1000', '7|e:5:A=1']);
    expect(state.read(variableKey(2), ana)).toBe(1000);
    // A write after its save started saves again.
    await state.write(variableKey(2), 4, ana);
    expect(saves.at(-1)).toBe('7|v:2=4');
    expect(table.get('7|v:2')).toBe(4);
  });
});

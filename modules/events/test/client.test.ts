import { describe, expect, it } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import {
  actMessage,
  answerMessage,
  dialogCloseMessage,
  dialogMessage,
  EventClient,
  eventInfo,
  gapTo,
  MISSED_SWEEPS,
  refusedMessage,
  type EventDialog,
  type EventInfo,
} from '../src/client.js';

/** A stand-in for client-core's GameClient: hands messages to the listeners, keeps what is sent. */
function fakeNet() {
  const handlers = new Map<string, ((p: unknown) => void)[]>();
  const sent: { name: string; payload: unknown }[] = [];
  return {
    sent,
    on<T>(def: MessageDef<T>, handler: (payload: T) => void) {
      const list = handlers.get(def.name) ?? [];
      list.push(handler as (p: unknown) => void);
      handlers.set(def.name, list);
      return () => {};
    },
    send<T>(def: MessageDef<T>, payload: T) {
      sent.push({ name: def.name, payload });
    },
    flush() {},
    hear<T>(def: MessageDef<T>, payload: T) {
      for (const h of handlers.get(def.name) ?? []) h(payload);
    },
  };
}

const info = (over: Partial<EventInfo>): EventInfo => ({
  entity: 1,
  event: 1,
  name: '',
  size: 32,
  page: 1,
  look: 'object:props/chest',
  art: undefined,
  solid: true,
  priority: 1,
  trigger: 1,
  range: 32,
  ...over,
});

describe('EventClient (B6.8)', () => {
  it('keeps how each event is for this player and tells what changed', () => {
    const net = fakeNet();
    const events = new EventClient(net);
    const changes: [number, number | undefined][] = [];
    events.onChange((entity, now, was) => changes.push([now.page, was?.page]));
    net.hear(eventInfo, info({ entity: 7, priority: 0, trigger: 2 }));
    expect(events.get(7)).toMatchObject({
      page: 1,
      priority: 'below',
      trigger: 'touch',
      solid: true,
    });
    net.hear(eventInfo, info({ entity: 7, page: 2, trigger: 0 }));
    expect(events.get(7)).toMatchObject({ page: 2, trigger: 'none' });
    expect(changes).toEqual([
      [1, undefined],
      [2, 1],
    ]);
  });

  it('finds the nearest event the action key reaches, measured to its square', () => {
    const net = fakeNet();
    const events = new EventClient(net);
    const at = new Map([
      [1, { x: 100, y: 100 }],
      [2, { x: 160, y: 100 }],
      [3, { x: 100, y: 140 }],
      [4, { x: 100, y: 60 }],
    ]);
    net.hear(eventInfo, info({ entity: 1 }));
    // Nearer, but touched (no action), or with no page active: never offered.
    net.hear(eventInfo, info({ entity: 3, trigger: 2 }));
    net.hear(eventInfo, info({ entity: 4, page: 0 }));
    net.hear(eventInfo, info({ entity: 2, range: 8 }));
    // 40 from the first's middle: 24 from its square, inside its range of 32.
    expect(events.nearest(100, 140, (e) => at.get(e))).toBe(1);
    expect(events.distance).toBe(24);
    // 57 from the first's square is too far; the second's range of 8 does not reach 140,148.
    expect(events.nearest(100, 173, (e) => at.get(e))).toBe(0);
    expect(gapTo(150, 100, { x: 160, y: 100 }, 32)).toBe(0);
  });

  it('asks to use an event and answers a run; hears refusals', () => {
    const net = fakeNet();
    const events = new EventClient(net);
    const refused: string[] = [];
    events.onRefused((_e, key, text) => refused.push(text || key));
    events.act(5);
    events.answer(9, 2);
    expect(net.sent).toEqual([
      { name: actMessage.name, payload: { entity: 5 } },
      { name: answerMessage.name, payload: { run: 9, answer: 2 } },
    ]);
    net.hear(refusedMessage, { entity: 5, messageKey: 'events.error.too_far', text: '' });
    net.hear(refusedMessage, { entity: 5, messageKey: 'events.error.failed', text: 'Bag full.' });
    expect(refused).toEqual(['events.error.too_far', 'Bag full.']);
  });

  it('keeps what a run shows before anything listens and gives it to the first listener', () => {
    // An autorun starts as the character enters, while the game still loads the map and has
    // no dialogue box yet: the island's welcome text must not be lost (the run waits for it).
    const net = fakeNet();
    const events = new EventClient(net);
    const text = (run: number, pages: string[]): EventDialog => ({
      run,
      kind: 0,
      entity: 0,
      name: '',
      pages,
      choices: [],
      cancel: -1,
      digits: 0,
      initial: 0,
      values: [],
    });
    net.hear(dialogMessage, text(3, ['welcome.1', 'welcome.2']));
    net.hear(dialogMessage, text(3, ['welcome.3']));
    // A run that ended before anything listened shows nothing.
    net.hear(dialogMessage, text(4, ['gone']));
    net.hear(dialogCloseMessage, { run: 4 });
    const first: string[][] = [];
    const stop = events.onDialog((m) => first.push(m.pages));
    expect(first).toEqual([['welcome.1', 'welcome.2'], ['welcome.3']]);
    // Given once: a later listener hears only what comes after it.
    const later: string[][] = [];
    events.onDialog((m) => later.push(m.pages));
    expect(later).toEqual([]);
    net.hear(dialogMessage, text(5, ['next']));
    expect(first).toEqual([['welcome.1', 'welcome.2'], ['welcome.3'], ['next']]);
    expect(later).toEqual([['next']]);
    stop();
  });

  it('forgets an event that stays off the screen for a few sweeps', () => {
    const net = fakeNet();
    const events = new EventClient(net);
    net.hear(eventInfo, info({ entity: 1 }));
    for (let i = 0; i < MISSED_SWEEPS - 1; i++) expect(events.sweep(() => false)).toEqual([]);
    expect(events.sweep(() => false)).toEqual([1]);
    expect(events.has(1)).toBe(false);
  });
});

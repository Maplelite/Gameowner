import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import {
  answerMessage,
  dialogCloseMessage,
  dialogMessage,
  EventClient,
  type EventDialog,
  type EventNet,
} from '@mmorpg/module-events/client';

// The game's modules read the page's address as they load.
vi.hoisted(() => {
  const g = globalThis as { location?: unknown };
  g.location ??= { search: '', protocol: 'http:', host: 'localhost' };
});

import { dialogue, useDialogue } from '../src/game/dialogue.js';
import { EventDialogue } from '../src/game/event-dialogue.js';

/**
 * An event's talk in the dialogue box (B6.9): the server's messages become pages in one box,
 * Next on the last page, a choice and a number answer the run, closing the box answers -1,
 * and the server closes the box when the run ends.
 */

function fakeNet() {
  const handlers = new Map<string, (payload: unknown) => void>();
  const sent: [string, unknown][] = [];
  const net: EventNet = {
    on<T>(def: MessageDef<T>, handler: (payload: T) => void) {
      handlers.set(def.name, handler as (payload: unknown) => void);
      return () => handlers.delete(def.name);
    },
    send<T>(def: MessageDef<T>, payload: T) {
      sent.push([def.name, payload]);
    },
    flush() {},
  };
  return {
    net,
    sent,
    hear<T>(def: MessageDef<T>, payload: T) {
      handlers.get(def.name)?.(payload);
    },
  };
}

const message = (extra: Partial<EventDialog>): EventDialog => ({
  run: 7,
  kind: 0,
  entity: 0,
  name: '',
  pages: [],
  choices: [],
  cancel: -1,
  digits: 0,
  initial: 0,
  values: [],
  ...extra,
});

function setup() {
  const f = fakeNet();
  const talk = new EventDialogue({
    speakerOf: (entity) =>
      entity === 5 ? { name: 'Mira', look: 'sheet:slime', portrait: true } : undefined,
  });
  talk.use(new EventClient(f.net));
  const answers = () => f.sent.filter(([n]) => n === answerMessage.name).map(([, p]) => p);
  return { f, talk, answers };
}

describe('an event talking in the dialogue box (B6.9)', () => {
  afterEach(() => dialogue.close('game'));

  it('shows pages with the speaker, fills the places, and answers on Next from the last page, once', () => {
    const { f, answers } = setup();
    f.hear(
      dialogMessage,
      message({
        entity: 5,
        pages: ['Hello {player}.', 'Bye.'],
        values: [{ name: 'player', value: 'Ana' }],
      }),
    );
    const view = useDialogue.getState().view!;
    expect(view.speaker).toEqual({ entity: 5, name: 'Mira', look: 'sheet:slime' });
    expect(view.pages.map((p) => p.text)).toEqual(['Hello Ana.', 'Bye.']);
    expect(view.canContinue).toBe(true);
    dialogue.next();
    expect(answers()).toEqual([]);
    expect(useDialogue.getState().view!.page).toBe(1);
    dialogue.next();
    dialogue.next();
    // Asked twice, answered once.
    expect(answers()).toEqual([{ run: 7, answer: 0 }]);
  });

  it('adds the next message to the same box and goes to it; a choice answers with its number', () => {
    const { f, answers } = setup();
    f.hear(dialogMessage, message({ entity: 5, pages: ['One.'] }));
    const id = useDialogue.getState().view!.id;
    dialogue.next();
    f.hear(
      dialogMessage,
      message({ entity: 5, kind: 1, pages: ['Pick.'], choices: ['A', 'B'], cancel: 1 }),
    );
    const view = useDialogue.getState().view!;
    expect(view.id).toBe(id);
    expect(view.page).toBe(1);
    expect(view.pages[1]).toMatchObject({
      text: 'Pick.',
      choices: [
        { id: '0', label: 'A' },
        { id: '1', label: 'B' },
      ],
    });
    dialogue.choose('1');
    dialogue.choose('0');
    expect(answers()).toEqual([
      { run: 7, answer: 0 },
      { run: 7, answer: 1 },
    ]);
  });

  it('a number box answers with the number, kept in its range', () => {
    const { f, answers } = setup();
    f.hear(dialogMessage, message({ kind: 2, pages: ['How many?'], digits: 2, initial: 5 }));
    const page = useDialogue.getState().view!.pages[0]!;
    expect(page.input).toEqual({ min: 0, max: 99, initial: 5 });
    dialogue.submit(250);
    expect(answers()).toEqual([{ run: 7, answer: 99 }]);
  });

  it('closing the box answers -1; the server closing the run closes the box without an answer', () => {
    const { f, answers } = setup();
    f.hear(dialogMessage, message({ pages: ['One.'] }));
    dialogue.close('player');
    expect(answers()).toEqual([{ run: 7, answer: -1 }]);
    f.hear(dialogMessage, message({ run: 8, pages: ['Two.'] }));
    expect(useDialogue.getState().view).not.toBeNull();
    // Another run's end does not touch this box.
    f.hear(dialogCloseMessage, { run: 7 });
    expect(useDialogue.getState().view).not.toBeNull();
    f.hear(dialogCloseMessage, { run: 8 });
    expect(useDialogue.getState().view).toBeNull();
    expect(answers()).toHaveLength(1);
  });

  it('a new speaker opens a new box, and the old one does not answer', () => {
    const { f, answers } = setup();
    f.hear(dialogMessage, message({ entity: 5, pages: ['Mira here.'] }));
    const first = useDialogue.getState().view!.id;
    f.hear(dialogMessage, message({ entity: 0, name: 'The wind', pages: ['Whoosh.'] }));
    const second = useDialogue.getState().view!;
    expect(second.id).not.toBe(first);
    expect(second.speaker).toEqual({ entity: 0, name: 'The wind', look: '' });
    expect(answers()).toEqual([]);
  });
});

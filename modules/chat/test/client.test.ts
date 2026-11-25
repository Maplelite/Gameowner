import { describe, expect, it } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import {
  ChatClient,
  channelsMessage,
  historyMessage,
  KEPT_LINES,
  lineMessage,
  refusedMessage,
  sayMessage,
  type ChatLine,
  type ChatNet,
} from '../src/client.js';

/** A connection that delivers what the test says the server sent, and keeps what is sent. */
function fakeNet() {
  const handlers = new Map<string, ((p: unknown) => void)[]>();
  const sent: { name: string; payload: unknown }[] = [];
  const net: ChatNet = {
    on<T>(def: MessageDef<T>, fn: (p: T) => void) {
      const list = handlers.get(def.name) ?? [];
      list.push(fn as (p: unknown) => void);
      handlers.set(def.name, list);
      return () => {};
    },
    send<T>(def: MessageDef<T>, payload: T) {
      sent.push({ name: def.name, payload });
    },
    flush() {},
  };
  const hear = <T>(def: MessageDef<T>, payload: T) => {
    for (const fn of handlers.get(def.name) ?? []) fn(payload);
  };
  return { net, hear, sent };
}

const line = (id: number, at: number, text = `line ${id}`): ChatLine => ({
  id,
  channel: 'map',
  from: 1,
  name: 'Ana',
  entity: 5,
  to: '',
  text,
  key: false,
  params: [],
  emote: false,
  bubble: '',
  at,
});

describe('the chat client (B7.3)', () => {
  it('keeps each line once, puts history before newer lines, and keeps only the last lines', () => {
    const { net, hear } = fakeNet();
    const chat = new ChatClient(net);
    const heard: number[] = [];
    chat.onLine((l) => void heard.push(l.id));
    hear(lineMessage, line(10, 1000));
    hear(historyMessage, { lines: [line(8, 800), line(9, 900), line(10, 1000)] });
    expect(chat.lines.map((l) => [l.id, l.old])).toEqual([
      [8, true],
      [9, true],
      [10, false],
    ]);
    expect(heard).toEqual([10, 8, 9]);
    // A server that started again reuses ids: a new time makes a new line.
    hear(lineMessage, line(10, 5000, 'after a restart'));
    expect(chat.lines).toHaveLength(4);
    for (let i = 0; i < KEPT_LINES + 5; i++) hear(lineMessage, line(100 + i, 10_000 + i));
    expect(chat.lines).toHaveLength(KEPT_LINES);
    expect(chat.lines[0]!.id).toBe(105);
  });

  it('learns its channels and the longest line, and cuts what it sends to it', () => {
    const { net, hear, sent } = fakeNet();
    const chat = new ChatClient(net);
    hear(channelsMessage, {
      channels: [
        { id: 'map', label: 'chat.channel.map', color: '#fff', command: 'map', speak: true },
      ],
      maxLength: 5,
      bubbleMs: 4000,
    });
    expect(chat.channels.map((c) => c.id)).toEqual(['map']);
    expect(chat.bubbleMs).toBe(4000);
    chat.say('map', '  🙂abcdefg  ');
    chat.say('map', '   ');
    chat.say('whisper', 'hi', 'Bob');
    // A command keeps room for its name: the server checks the words said.
    chat.say('map', '/w Ana abcdefg');
    expect(sent).toEqual([
      { name: sayMessage.name, payload: { channel: 'map', to: '', text: '🙂abcd' } },
      { name: sayMessage.name, payload: { channel: 'whisper', to: 'Bob', text: 'hi' } },
      { name: sayMessage.name, payload: { channel: 'map', to: '', text: '/w Ana abcdefg' } },
    ]);
  });

  it('tells refusals with their parameters', () => {
    const { net, hear } = fakeNet();
    const chat = new ChatClient(net);
    const refusals: unknown[] = [];
    chat.onRefused((r) => void refusals.push(r));
    hear(refusedMessage, {
      messageKey: 'chat.error.too_fast',
      params: [{ key: 'seconds', value: '3' }],
    });
    expect(refusals).toEqual([{ messageKey: 'chat.error.too_fast', params: { seconds: '3' } }]);
  });
});

import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import type { P2DCamera } from '@mmorpg/render-core';
import {
  ChatClient,
  channelsMessage,
  historyMessage,
  lineMessage,
  refusedMessage,
  sayMessage,
  type ChatLine,
  type ChatNet,
} from '@mmorpg/module-chat/client';

// The game's modules read the page's address as they load.
vi.hoisted(() => {
  const g = globalThis as { location?: unknown };
  g.location ??= { search: '', protocol: 'http:', host: 'localhost' };
});

import { Chat, colorOf, REFUSED_COLOR, shown, speakable, useChat } from '../src/game/chat.js';
import { useGame } from '../src/game/state.js';

/**
 * The chat box's store and the speech bubbles (B7.3): lines as the box shows them, each
 * once; whispers to and from; refusals in red; unread lines on a phone; and a bubble over a
 * map speaker that follows it and goes after the server's bubble time.
 */

interface FakeElement {
  id: string;
  className: string;
  style: Record<string, string>;
  dataset: Record<string, string>;
  textContent: string;
  children: FakeElement[];
  append(...children: FakeElement[]): void;
  before(): void;
  remove(): void;
  querySelector(): null;
}

function element(): FakeElement {
  return {
    id: '',
    className: '',
    style: {},
    dataset: {},
    textContent: '',
    children: [],
    append(...children) {
      this.children.push(...children);
    },
    before() {},
    remove() {},
    querySelector: () => null,
  };
}

function fakeNet() {
  const handlers = new Map<string, (payload: unknown) => void>();
  const sent: [string, unknown][] = [];
  const net: ChatNet = {
    on: <T>(def: MessageDef<T>, handler: (payload: T) => void) => {
      handlers.set(def.name, handler as (payload: unknown) => void);
      return () => handlers.delete(def.name);
    },
    send: (def, payload) => void sent.push([def.name, payload]),
    flush: () => {},
  };
  const hear = <T>(def: MessageDef<T>, payload: T) => handlers.get(def.name)!(payload);
  return { net, hear, sent };
}

const ME = 1;

const line = (id: number, extra: Partial<ChatLine> = {}): ChatLine => ({
  id,
  channel: 'map',
  from: 2,
  name: 'Bob',
  entity: 20,
  to: '',
  text: `line ${id}`,
  key: false,
  params: [],
  emote: false,
  bubble: '',
  at: 1000 + id,
  ...extra,
});

const CHANNELS = [
  { id: 'map', label: 'chat.channel.map', color: '#f4f1e8', command: 'map', speak: true },
  { id: 'world', label: 'chat.channel.world', color: '#ffb35c', command: 'world', speak: true },
  { id: 'party', label: 'chat.channel.party', color: '#7fd6ff', command: 'p', speak: true },
  { id: 'whisper', label: 'chat.channel.whisper', color: '#e38cff', command: 'w', speak: true },
  { id: 'system', label: 'chat.channel.system', color: '#ffe45c', command: '', speak: false },
];

/** A line as the chat client hands it on (live, not history). */
const heard = (id: number, extra: Partial<ChatLine> = {}) => ({ ...line(id, extra), old: false });

describe('chat lines as the box shows them (B7.3)', () => {
  it('names the other side of a whisper, translates system lines, and colours by channel', () => {
    expect(shown(heard(1, { channel: 'whisper', to: 'Ana' }), ME)).toMatchObject({
      name: 'Bob',
      whisper: 'from',
    });
    expect(
      shown(heard(2, { channel: 'whisper', from: ME, name: 'Ana', to: 'Bob' }), ME),
    ).toMatchObject({ name: 'Bob', whisper: 'to' });
    const notice = shown(
      heard(3, {
        channel: 'system',
        from: 0,
        name: '',
        key: true,
        text: 'chat.error.offline',
        params: [{ key: 'name', value: 'Cat' }],
      }),
      ME,
    );
    expect(notice).toMatchObject({ name: '', text: 'Cat is not online.' });
    expect(colorOf(CHANNELS, shown(heard(4, { channel: 'party' }), ME))).toBe('#7fd6ff');
    // Whispers go by /w or a clicked name; nobody speaks in the system channel.
    expect(speakable(CHANNELS).map((c) => c.id)).toEqual(['map', 'world', 'party']);
  });
});

describe('the chat on screen (B7.3)', () => {
  const drawn = new Map<number, { x: number; y: number; z: number }>();
  let chat: Chat;

  beforeEach(() => {
    vi.stubGlobal('document', { createElement: element, body: element() });
    const camera = new THREE.OrthographicCamera(-480, 480, 300, -300, 0.1, 5000);
    camera.position.set(0, 0, 1000);
    camera.updateMatrixWorld();
    drawn.clear();
    useGame.setState({
      world: {
        characterId: ME,
        name: 'Ana',
        mapId: 1,
        others: 0,
        portal: null,
        notice: null,
        link: null,
      },
    });
    chat = new Chat({ camera } as unknown as P2DCamera);
  });

  afterEach(() => {
    chat.reset();
    vi.unstubAllGlobals();
  });

  it('keeps each line once across a rejoin, sends the draft in the channel picked, and shows refusals in red', () => {
    const first = fakeNet();
    chat.use(new ChatClient(first.net));
    first.hear(channelsMessage, { channels: CHANNELS, maxLength: 50, bubbleMs: 3000 });
    first.hear(lineMessage, line(1));
    // A rejoin: a new connection sends the same line again as history.
    const second = fakeNet();
    chat.use(new ChatClient(second.net));
    second.hear(channelsMessage, { channels: CHANNELS, maxLength: 50, bubbleMs: 3000 });
    second.hear(lineMessage, line(1));
    expect(useChat.getState().lines.map((l) => l.id)).toEqual([1]);
    expect(useChat.getState().maxLength).toBe(50);
    useChat.getState().setSpeakIn('party');
    useChat.getState().setDraft('  on my way  ');
    expect(useChat.getState().send()).toBe(true);
    expect(second.sent).toEqual([
      [sayMessage.name, { channel: 'party', to: '', text: 'on my way' }],
    ]);
    expect(useChat.getState().draft).toBe('');
    // Nothing typed, nothing sent.
    expect(useChat.getState().send()).toBe(false);
    second.hear(refusedMessage, {
      messageKey: 'chat.error.too_fast',
      params: [{ key: 'seconds', value: '2' }],
    });
    const refused = useChat.getState().lines.at(-1)!;
    expect(refused).toMatchObject({ refused: true, text: 'You are talking too fast. Wait 2 s.' });
    expect(colorOf(CHANNELS, refused)).toBe(REFUSED_COLOR);
    // The party went: the picker goes back to the map.
    second.hear(channelsMessage, {
      channels: CHANNELS.filter((c) => c.id !== 'party'),
      maxLength: 50,
      bubbleMs: 3000,
    });
    expect(useChat.getState().speakIn).toBe('map');
  });

  it('a clicked name starts a whisper, and a phone counts lines while its window is closed', () => {
    const { net, hear } = fakeNet();
    chat.use(new ChatClient(net));
    useChat.getState().whisperTo('Bob');
    expect(useChat.getState()).toMatchObject({ draft: '/w Bob ', focus: 1 });
    hear(lineMessage, line(1));
    hear(lineMessage, line(2, { from: ME, name: 'Ana' }));
    expect(useChat.getState().unread).toBe(1);
    useChat.getState().setOpen(true);
    expect(useChat.getState().unread).toBe(0);
    hear(lineMessage, line(3));
    expect(useChat.getState().unread).toBe(0);
  });

  it('puts a bubble over a map speaker that follows it, and takes it away after the bubble time', () => {
    const { net, hear } = fakeNet();
    chat.use(new ChatClient(net));
    hear(channelsMessage, { channels: CHANNELS, maxLength: 50, bubbleMs: 3000 });
    const now = performance.now();
    hear(lineMessage, line(1, { text: 'hello', entity: 20 }));
    hear(lineMessage, line(2, { channel: 'world', text: 'world line', entity: 0 }));
    hear(lineMessage, line(3, { text: 'waves', entity: 21, emote: true, name: 'Cat' }));
    expect(chat.bubbles.texts()).toEqual({ 20: 'hello', 21: '* Cat waves' });
    drawn.set(20, { x: 0, y: 0, z: 0 });
    chat.bubbles.update(960, 600, (e) => drawn.get(e), now + 10);
    const el = (chat.bubbles.root as unknown as FakeElement).children[0]!;
    expect(el.style.display).toBe('block');
    const at = el.style.transform;
    // Not drawn: hidden, not gone.
    expect((chat.bubbles.root as unknown as FakeElement).children[1]!.style.display).toBe('none');
    drawn.set(20, { x: 100, y: 0, z: 0 });
    chat.bubbles.update(960, 600, (e) => drawn.get(e), now + 20);
    expect(el.style.transform).not.toBe(at);
    // A newer line replaces the old one in the same bubble.
    hear(lineMessage, line(4, { text: 'again', entity: 20 }));
    expect(chat.bubbles.texts()[20]).toBe('again');
    chat.bubbles.update(960, 600, (e) => drawn.get(e), now + 4000);
    expect(chat.bubbles.texts()).toEqual({});
  });

  it('shows the bubble of a second line from a speaker standing still', () => {
    const { net, hear } = fakeNet();
    chat.use(new ChatClient(net));
    hear(channelsMessage, { channels: CHANNELS, maxLength: 50, bubbleMs: 3000 });
    const now = performance.now();
    hear(lineMessage, line(1, { text: 'hello', entity: 20 }));
    drawn.set(20, { x: 0, y: 0, z: 0 });
    chat.bubbles.update(960, 600, (e) => drawn.get(e), now + 10);
    const el = (chat.bubbles.root as unknown as FakeElement).children[0]!;
    expect(el.style.display).toBe('block');
    const at = el.style.transform;
    // The same spot, the same camera: the next line's bubble shows where the first one was.
    hear(lineMessage, line(2, { text: 'again', entity: 20 }));
    chat.bubbles.update(960, 600, (e) => drawn.get(e), now + 20);
    expect(chat.bubbles.texts()[20]).toBe('again');
    expect(el.style.display).toBe('block');
    expect(el.style.transform).toBe(at);
  });

  it('draws no bubble for history or for lines on other channels', () => {
    const { net, hear } = fakeNet();
    chat.use(new ChatClient(net));
    hear(lineMessage, line(1, { channel: 'party' }));
    hear(lineMessage, line(2, { channel: 'whisper', to: 'Ana' }));
    // History of the map gone to comes after newer lines: it is put where its time is.
    hear(historyMessage, { lines: [line(3, { text: 'said a while ago', at: 500 })] });
    expect(chat.bubbles.texts()).toEqual({});
    expect(useChat.getState().lines.map((l) => l.text)).toEqual([
      'said a while ago',
      'line 1',
      'line 2',
    ]);
  });
});

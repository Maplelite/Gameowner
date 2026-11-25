import * as THREE from 'three';
import { create } from 'zustand';
import { toWorld, type P2DCamera } from '@mmorpg/render-core';
import {
  paramsOf,
  type ChannelView,
  type ChatClient,
  type HeardLine,
} from '@mmorpg/module-chat/client';
import { t } from './api.js';
import { playerActions } from './player-menu.js';
import { useGame } from './state.js';
import { useUi } from '../store.js';

/** A line as the chat box shows it. */
export interface ShownLine {
  /** The line's id and time: one line shows once, across a rejoin too. */
  key: string;
  id: number;
  /** The server's time of it, in milliseconds. */
  at: number;
  channel: string;
  /** The speaker's character id; 0 for the server's lines. */
  from: number;
  /** The name shown (and clicked to whisper): the speaker, or whom a whisper went to. */
  name: string;
  /** What shows after the name: its text, or the whole line for a system one. */
  text: string;
  /** `to` a whisper this player sent, `from` one it got. */
  whisper: 'to' | 'from' | null;
  emote: boolean;
  /** A refusal of this player's own line. */
  refused: boolean;
}

/** How many lines the chat box keeps. */
export const SHOWN_LINES = 100;
/** The refusals' colour. */
export const REFUSED_COLOR = '#ff8a7a';

interface ChatUi {
  /** The server runs chat and this connection has it. */
  ready: boolean;
  lines: ShownLine[];
  channels: ChannelView[];
  /** The tab shown: `all` or a channel's id. */
  tab: string;
  /** The channel the player speaks in. */
  speakIn: string;
  maxLength: number;
  /** The phone's chat window is open. */
  open: boolean;
  /** Lines that came while the phone's window was closed. */
  unread: number;
  /** What the player is typing. */
  draft: string;
  /** Raised to give the input the focus (a name clicked to whisper). */
  focus: number;
  setTab(tab: string): void;
  setSpeakIn(channel: string): void;
  setDraft(text: string): void;
  setOpen(open: boolean): void;
  /** Starts a whisper to a player: the input gets `/w name ` and the focus. */
  whisperTo(name: string): void;
  /** Sends what the player typed in the channel picked; true when something went. */
  send(): boolean;
}

export const useChat = create<ChatUi>((set, get) => ({
  ready: false,
  lines: [],
  channels: [],
  tab: 'all',
  speakIn: 'map',
  maxLength: 120,
  open: false,
  unread: 0,
  draft: '',
  focus: 0,
  setTab: (tab) => set({ tab }),
  setSpeakIn: (speakIn) => set({ speakIn }),
  setDraft: (draft) => set({ draft }),
  setOpen: (open) => set({ open, unread: open ? 0 : get().unread }),
  whisperTo: (name) => set({ draft: `/w ${name} `, focus: get().focus + 1 }),
  send: () => false,
}));

/** The channel colour of a line, from the channels the server named. */
export function colorOf(channels: readonly ChannelView[], line: ShownLine): string {
  if (line.refused) return REFUSED_COLOR;
  return channels.find((c) => c.id === line.channel)?.color ?? '#f4f1e8';
}

/** The channels a player can pick to speak in (whispers go by /w or a clicked name). */
export function speakable(channels: readonly ChannelView[]): ChannelView[] {
  return channels.filter((c) => c.speak && c.id !== 'whisper' && c.id !== 'system');
}

/** A heard line as the chat box shows it, for the player `me`. */
export function shown(line: HeardLine, me: number): ShownLine {
  const base = {
    key: `${line.id}:${line.at}`,
    id: line.id,
    at: line.at,
    channel: line.channel,
    from: line.from,
    emote: line.emote,
    refused: false,
  };
  if (line.key || line.from === 0) {
    return { ...base, name: '', text: t(line.text, paramsOf(line.params)), whisper: null };
  }
  if (line.channel === 'whisper') {
    const mine = line.from === me;
    return {
      ...base,
      name: mine ? line.to : line.name,
      text: line.text,
      whisper: mine ? 'to' : 'from',
    };
  }
  return { ...base, name: line.name, text: line.text, whisper: null };
}

/** What a bubble needs of the world: where an entity is drawn now (its feet). */
export type Where = (entity: number) => { x: number; y: number; z: number } | undefined;

/** One speech bubble over a speaker's head. */
interface Bubble {
  el: HTMLElement;
  entity: number;
  /** When it goes (performance.now). */
  until: number;
  x: number;
  y: number;
}

/** How high over the feet the bubble's bottom sits, in map pixels (over a character's head). */
export const BUBBLE_HEIGHT = 64;
/** Changes under this many CSS pixels do not move a bubble. */
const STEP = 0.5;

/**
 * Speech bubbles over the speakers' heads for the map channel (owner,
 * overhead-and-damage-numbers: MapleStory style): plain styled shapes and the game's font
 * (owner, ui-skin: the artist's bubbles come with the skin, B6.12). One per speaker, the
 * newest line; it goes after the server's bubble time. Elements are pooled under the HTML
 * overlay; a frame writes to the page only for what moved.
 */
export class Bubbles {
  readonly root: HTMLElement;
  private readonly shown = new Map<number, Bubble>();
  private readonly free: Bubble[] = [];
  private readonly v = new THREE.Vector3();

  constructor(
    private readonly view: P2DCamera,
    parent: HTMLElement = document.body,
  ) {
    this.root = document.createElement('div');
    this.root.id = 'chat-bubbles';
    Object.assign(this.root.style, {
      position: 'fixed',
      inset: '0',
      overflow: 'hidden',
      pointerEvents: 'none',
    });
    const ui = parent.querySelector('#ui');
    if (ui) ui.before(this.root);
    else parent.append(this.root);
  }

  /** Bubbles showing now (tests, debugging): each entity's text. */
  texts(): Record<number, string> {
    const out: Record<number, string> = {};
    for (const [entity, b] of this.shown) out[entity] = b.el.textContent ?? '';
    return out;
  }

  /** A line said: its bubble over the speaker for `ms`. */
  say(entity: number, text: string, ms: number, now = performance.now(), ring = ''): void {
    let b = this.shown.get(entity);
    if (!b) {
      b = this.free.pop() ?? this.make();
      b.entity = entity;
      this.shown.set(entity, b);
    }
    // Hidden until the next frame places it, even over a speaker standing still.
    b.x = NaN;
    b.y = NaN;
    b.el.textContent = text;
    b.el.dataset.entity = String(entity);
    // A worn chat ring's colour (B6.13); the plain bubble otherwise.
    const ringed = /^#[0-9a-fA-F]{6}$/.test(ring);
    b.el.style.background = ringed ? ring : 'rgba(255, 253, 245, 0.94)';
    b.el.style.color = ringed ? readableOn(ring) : '#1b1d24';
    b.el.dataset.ring = ringed ? ring : '';
    b.el.style.display = 'none';
    b.until = now + ms;
  }

  private make(): Bubble {
    const el = document.createElement('div');
    el.className = 'bubble';
    Object.assign(el.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      maxWidth: '180px',
      padding: '4px 8px',
      boxSizing: 'border-box',
      font: '13px/1.3 var(--ui-font-read, system-ui), system-ui, sans-serif',
      color: '#1b1d24',
      background: 'rgba(255, 253, 245, 0.94)',
      border: '1px solid #2a2f3c',
      borderRadius: '8px',
      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.4)',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
      textAlign: 'center',
      willChange: 'transform',
      display: 'none',
    });
    this.root.append(el);
    return { el, entity: 0, until: 0, x: NaN, y: NaN };
  }

  /** Places each bubble over its speaker this frame; ended ones and the unseen hide. */
  update(width: number, height: number, where: Where, now = performance.now()): void {
    if (this.shown.size === 0) return;
    this.frame.width = width;
    this.frame.height = height;
    this.frame.where = where;
    this.frame.now = now;
    this.shown.forEach(this.place);
  }

  /** This frame's numbers, read by `place` (made once: a frame makes no objects). */
  private readonly frame: { width: number; height: number; where: Where; now: number } = {
    width: 0,
    height: 0,
    where: () => undefined,
    now: 0,
  };

  private readonly place = (b: Bubble, entity: number): void => {
    const { width, height, where, now } = this.frame;
    if (now >= b.until) {
      this.release(entity, b);
      return;
    }
    const at = where(entity);
    if (!at) {
      b.el.style.display = 'none';
      b.x = NaN;
      return;
    }
    const head = toWorld(at.x, at.y, at.z + BUBBLE_HEIGHT, this.v).project(this.view.camera);
    const x = ((head.x + 1) / 2) * width;
    const y = ((1 - head.y) / 2) * height;
    if (Math.abs(x - b.x) < STEP && Math.abs(y - b.y) < STEP) return;
    b.x = x;
    b.y = y;
    b.el.style.display = 'block';
    // Its bottom middle on the head.
    b.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
  };

  private release(entity: number, b: Bubble): void {
    b.el.style.display = 'none';
    b.el.textContent = '';
    this.shown.delete(entity);
    this.free.push(b);
  }

  clear(): void {
    for (const [entity, b] of this.shown) this.release(entity, b);
  }

  dispose(): void {
    this.clear();
    this.root.remove();
  }
}

/**
 * The player's chat on screen (B7.3): the chat box's lines and channels (`useChat`), what
 * the player sends, refusals as red lines, and the bubbles over speakers for map lines that
 * come live (history shows in the box only). The server decides everything.
 */
export class Chat {
  readonly bubbles: Bubbles;
  private client: ChatClient | undefined;
  private readonly stops: (() => void)[] = [];
  /** Lines said and shown (tests, debugging). */
  readonly counts = { sent: 0, heard: 0, refused: 0 };

  constructor(view: P2DCamera) {
    this.bubbles = new Bubbles(view);
    useChat.setState({ send: () => this.send() });
    // The player menu's Whisper (B7.6b): the input gets `/w name ` and the focus.
    playerActions.add({
      id: 'chat.whisper',
      label: 'chat.menu.whisper',
      order: 20,
      applies: () => useChat.getState().ready,
      run: (p) => {
        const chat = useChat.getState();
        chat.setOpen(true);
        chat.whisperTo(p.name);
      },
    });
  }

  /** The connection's chat client (a rejoin brings a new one); undefined: no chat. */
  use(client: ChatClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    this.client = client;
    if (!client) {
      useChat.setState({ ready: false, open: false });
      return;
    }
    const me = () => useGame.getState().world?.characterId ?? 0;
    for (const line of client.lines) this.add(shown(line, me()), false, line.old);
    this.channels(client.channels, client.maxLength);
    this.stops.push(
      client.onLine((line) => {
        this.counts.heard++;
        this.add(shown(line, me()), !line.old && line.from !== me(), line.old);
        if (line.channel === 'map' && !line.old && line.entity !== 0 && !line.key) {
          this.bubbles.say(
            line.entity,
            line.emote ? `* ${line.name} ${line.text}` : line.text,
            client.bubbleMs,
            undefined,
            useUi.getState().plainRings ? '' : line.bubble,
          );
        }
      }),
      client.onChannels((channels) => this.channels(channels, client.maxLength)),
      client.onRefused((r) => {
        this.counts.refused++;
        this.add(
          {
            key: `refused:${this.counts.refused}:${Date.now()}`,
            id: 0,
            at: Date.now(),
            channel: 'system',
            from: 0,
            name: '',
            text: t(r.messageKey, r.params),
            whisper: null,
            emote: false,
            refused: true,
          },
          false,
        );
      }),
    );
    useChat.setState({ ready: true });
  }

  private channels(channels: ChannelView[], maxLength: number): void {
    const state = useChat.getState();
    const can = speakable(channels);
    // A channel that went (a party left) is not spoken in any more, nor shown.
    const speakIn = can.some((c) => c.id === state.speakIn) ? state.speakIn : 'map';
    const tab = state.tab === 'all' || channels.some((c) => c.id === state.tab) ? state.tab : 'all';
    useChat.setState({ channels, maxLength, speakIn, tab });
  }

  /** A line into the box: history (`old`) goes where its time puts it, newer lines last. */
  private add(line: ShownLine, unread: boolean, old = false): void {
    const state = useChat.getState();
    if (state.lines.some((l) => l.key === line.key)) return;
    const lines = [...state.lines];
    let i = lines.length;
    if (old) while (i > 0 && lines[i - 1]!.at > line.at) i--;
    lines.splice(i, 0, line);
    if (lines.length > SHOWN_LINES) lines.splice(0, lines.length - SHOWN_LINES);
    useChat.setState({
      lines,
      unread: unread && !state.open ? state.unread + 1 : state.unread,
    });
  }

  /** Sends the draft in the channel picked (a line starting with `/` is a command). */
  private send(): boolean {
    const state = useChat.getState();
    const text = state.draft.trim();
    if (!this.client || text === '') return false;
    this.client.say(state.speakIn, text);
    this.counts.sent++;
    useChat.setState({ draft: '' });
    return true;
  }

  /** Places the bubbles (every frame). */
  update(width: number, height: number, where: Where): void {
    this.bubbles.update(width, height, where);
  }

  /** Play ended: the box empties and the bubbles go. */
  reset(): void {
    this.use(undefined);
    this.bubbles.clear();
    useChat.setState({ lines: [], channels: [], tab: 'all', speakIn: 'map', unread: 0, draft: '' });
  }
}

/** Dark or light text, whichever reads on a bubble of `hex`. */
function readableOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150 ? '#1b1d24' : '#fffdf5';
}

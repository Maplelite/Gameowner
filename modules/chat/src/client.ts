import type { MessageDef } from '@mmorpg/sdk';
import {
  channelsMessage,
  historyMessage,
  lineMessage,
  refusedMessage,
  sayMessage,
  type ChannelView,
  type ChatLine,
} from './messages.js';

/**
 * The browser half of chat (B7.3): its messages, its strings and a small client that keeps
 * the recent lines (each once, history included), the player's channels, and sends what
 * the player types. The server decides everything (who hears it, the filter, the pace).
 * No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { CHAT_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface ChatNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** A line as the client keeps it: `old` when it came as history (no bubble for it). */
export interface HeardLine extends ChatLine {
  old: boolean;
}

/** A refusal: its string key and parameters. */
export interface ChatRefused {
  messageKey: string;
  params: Record<string, string>;
}

/** How many lines a client keeps. */
export const KEPT_LINES = 200;

/** Letters a slash command may add to a line (`/w name `): the server checks what is said. */
export const COMMAND_ROOM = 32;

/**
 * The player's chat (B7.3): lines as they come (`onLine`), the channels it has
 * (`onChannels`), refusals (`onRefused`), and `say` to speak. A line is known by its id and
 * time, so history sent again after a rejoin shows once.
 */
export class ChatClient {
  private readonly kept: HeardLine[] = [];
  private readonly known = new Set<string>();
  private readonly lineFns = new Set<(line: HeardLine) => void>();
  private readonly channelFns = new Set<(channels: ChannelView[]) => void>();
  private readonly refusedFns = new Set<(r: ChatRefused) => void>();
  private readonly stops: (() => void)[] = [];
  channels: ChannelView[] = [];
  /** The longest line the server takes, in letters. */
  maxLength = 120;
  /** How long a bubble stays over a speaker. */
  bubbleMs = 6000;

  constructor(private readonly net: ChatNet) {
    this.stops.push(
      net.on(lineMessage, (l) => this.add(l, false)),
      net.on(historyMessage, (m) => {
        for (const l of m.lines) this.add(l, true);
      }),
      net.on(channelsMessage, (m) => {
        this.channels = m.channels;
        this.maxLength = m.maxLength;
        this.bubbleMs = m.bubbleMs;
        for (const fn of this.channelFns) fn(m.channels);
      }),
      net.on(refusedMessage, (m) => {
        const r = { messageKey: m.messageKey, params: paramsOf(m.params) };
        for (const fn of this.refusedFns) fn(r);
      }),
    );
  }

  private add(line: ChatLine, old: boolean): void {
    const key = `${line.id}:${line.at}`;
    if (this.known.has(key)) return;
    this.known.add(key);
    const heard: HeardLine = { ...line, old };
    // History is older than what is here already: it goes before it, in time order.
    if (old) {
      let i = this.kept.length;
      while (i > 0 && this.kept[i - 1]!.at > line.at) i--;
      this.kept.splice(i, 0, heard);
    } else {
      this.kept.push(heard);
    }
    while (this.kept.length > KEPT_LINES) {
      const gone = this.kept.shift()!;
      this.known.delete(`${gone.id}:${gone.at}`);
    }
    for (const fn of this.lineFns) fn(heard);
  }

  /** The lines kept, oldest first. */
  get lines(): readonly HeardLine[] {
    return this.kept;
  }

  /**
   * Says something in a channel (`whisper` with `to`); a line starting with `/` is a slash
   * command. Cut to the longest line the server takes (and room for a command's name).
   */
  say(channel: string, text: string, to = ''): void {
    const t = text.trim();
    const limit = this.maxLength + (t.startsWith('/') ? COMMAND_ROOM : 0);
    const trimmed = [...t].slice(0, limit).join('');
    if (trimmed === '') return;
    this.net.send(sayMessage, { channel, to, text: trimmed });
    this.net.flush();
  }

  onLine(fn: (line: HeardLine) => void): () => void {
    this.lineFns.add(fn);
    return () => this.lineFns.delete(fn);
  }

  onChannels(fn: (channels: ChannelView[]) => void): () => void {
    this.channelFns.add(fn);
    return () => this.channelFns.delete(fn);
  }

  onRefused(fn: (r: ChatRefused) => void): () => void {
    this.refusedFns.add(fn);
    return () => this.refusedFns.delete(fn);
  }

  /** Stops listening (a new connection brings a new client). */
  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.lineFns.clear();
    this.channelFns.clear();
    this.refusedFns.clear();
  }
}

/** A string key's parameters as an object. */
export function paramsOf(
  params: readonly { key: string; value: string }[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of params) out[p.key] = p.value;
  return out;
}

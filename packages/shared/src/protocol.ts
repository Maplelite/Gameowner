import { BinaryReader, BinaryWriter } from './binary.js';
import { c, type CodecType } from './codec.js';

/**
 * Wire format (see docs/protocol.md). One WebSocket binary message is one frame:
 *
 *   u8  protocol version
 *   u8  flags (reserved, 0)
 *   u16 message count
 *   repeated: u16 type id, varuint payload length, payload
 *
 * Type ids below FIRST_MODULE_MESSAGE_ID are reserved for the core. Module message
 * ids are assigned by the server and sent to the client in core.welcome.
 */
export const PROTOCOL_VERSION = 1;
export const FIRST_MODULE_MESSAGE_ID = 16;
export const MAX_FRAME_MESSAGES = 1024;

export interface RawMessage {
  typeId: number;
  payload: Uint8Array;
}

export function encodeFrame(messages: readonly RawMessage[]): Uint8Array {
  if (messages.length > MAX_FRAME_MESSAGES) throw new RangeError('too many messages in frame');
  const w = new BinaryWriter();
  w.u8(PROTOCOL_VERSION).u8(0).u16(messages.length);
  for (const m of messages) {
    w.u16(m.typeId).varuint(m.payload.length).bytes(m.payload);
  }
  return w.finish();
}

export class FrameError extends Error {}

export function decodeFrame(data: Uint8Array): RawMessage[] {
  try {
    const r = new BinaryReader(data);
    const version = r.u8();
    if (version !== PROTOCOL_VERSION)
      throw new FrameError(`protocol version ${version} unsupported`);
    r.u8();
    const count = r.u16();
    if (count > MAX_FRAME_MESSAGES) throw new FrameError('too many messages in frame');
    const out: RawMessage[] = [];
    for (let i = 0; i < count; i++) {
      const typeId = r.u16();
      const len = r.varuint();
      out.push({ typeId, payload: r.bytes(len).slice() });
    }
    if (r.remaining !== 0) throw new FrameError('trailing bytes after frame');
    return out;
  } catch (err) {
    if (err instanceof FrameError) throw err;
    throw new FrameError(`malformed frame: ${(err as Error).message}`);
  }
}

/** Reserved core message ids. */
export const CoreMessageId = {
  hello: 0,
  welcome: 1,
  disconnect: 2,
  ping: 3,
  pong: 4,
  updated: 5,
} as const;

export const coreCodecs = {
  /** client -> server, first message on a connection (design 2.26.4). */
  hello: c.object({
    protocolVersion: c.u16,
    clientBuild: c.u32,
    contentVersion: c.u32,
    /** Opaque credential handed to the auth hook. Empty for anonymous. */
    token: c.string,
  }),
  /** server -> client. */
  welcome: c.object({
    sessionId: c.string,
    contentVersion: c.u32,
    tickRate: c.u8,
    worldId: c.u16,
    channelId: c.u16,
    messages: c.array(c.object({ id: c.u16, name: c.string })),
  }),
  disconnect: c.object({
    /** A stable reason code such as 'client_outdated' or 'shutdown'. */
    reason: c.string,
    /** Localized string key for the player-visible message. */
    messageKey: c.string,
  }),
  ping: c.object({ t: c.f64 }),
  pong: c.object({ t: c.f64, serverTime: c.f64 }),
  /**
   * server -> client (design 2.26.4, its `content.updated`): content was published or rolled
   * back, or the oldest client build allowed went up. The client takes new strings at once
   * and the rest at the next map change; a build below `minClientBuild` asks to refresh.
   */
  updated: c.object({ contentVersion: c.u32, minClientBuild: c.u32 }),
};

/**
 * What a client says once a newer build is out (B3.10b; design 2.26.6: string keys, never
 * sentences, on the wire). The server registers them so they can be translated; clients use
 * them as the English when the server's table does not have them.
 */
export const UPDATE_STRINGS: Readonly<Record<string, string>> = {
  'core.update.banner': 'A new version of the game is out. Refresh when you are ready.',
  'core.update.title': 'A new version is out',
  'core.update.body': 'Refresh the page to play on.',
  'core.update.refresh': 'Refresh',
  'core.update.updating': 'Updating…',
};

/**
 * What the game says about installing it as an app (B9.3): a button where the browser has
 * an install prompt, and two steps on an iPhone or iPad, which has none.
 */
export const INSTALL_STRINGS: Readonly<Record<string, string>> = {
  'core.install.button': 'Install the game',
  'core.install.ios.title': 'Add the game to your home screen',
  'core.install.ios.step1': 'Tap Share',
  'core.install.ios.step2': 'Choose Add to Home Screen',
  'core.install.dismiss': 'Not now',
  'core.editor.open': 'Open the editor',
};

/** What the game and the editor call each kind of server (B4.8b, config `serverRole`). */
export const SERVER_ROLE_STRINGS: Readonly<Record<string, string>> = {
  'core.server.test': 'Test server',
  'core.server.live': 'Live server',
};

export type HelloPayload = CodecType<typeof coreCodecs.hello>;
export type WelcomePayload = CodecType<typeof coreCodecs.welcome>;
export type DisconnectPayload = CodecType<typeof coreCodecs.disconnect>;
export type UpdatedPayload = CodecType<typeof coreCodecs.updated>;

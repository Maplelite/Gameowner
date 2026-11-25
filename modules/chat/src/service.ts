import { Limiter, type Connection, type ModuleContext, type RateLimit } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { chatWords } from './content.js';
import {
  channelsMessage,
  historyMessage,
  lineMessage,
  refusedMessage,
  type ChannelView,
  type ChatLine,
} from './messages.js';
import {
  ChatRefusal,
  Channels,
  SlashCommands,
  type ChannelDef,
  type Speaker,
} from './registries.js';
import type { ChatSettings } from './settings.js';
import { cleanLine, letters, parseCommand, WordFilter } from './text.js';

/** What chat keeps of a character in the world. */
interface Present {
  characterId: number;
  accountId: number;
  name: string;
  test: boolean;
  /** Muted until (ms since the epoch); 0 when not muted. */
  mutedUntil: number;
  /** The name of whoever whispered to it last, for /r. */
  replyTo: string | null;
  /** What it said lately (folded), for the repeat check. */
  said: { text: string; at: number }[];
  /** Lines refused as too fast in the current minute; flagged once a minute at most. */
  floods: { count: number; since: number; flagged: boolean };
}

/** A line as chat keeps it for reports (B7.4b): the map space it was said in, if any. */
export interface KeptLine extends ChatLine {
  spaceId: string | null;
}

/** One GM mute, as the GM commands list them. */
export interface Mute {
  accountId: number;
  characterId: number;
  name: string | null;
  until: Date;
  reason: string;
  mutedBy: string;
}

/** Lines kept for `line(id)` and `recent` (reports, B7.4b), newest last. */
const KEEP_LINES = 1000;
/** The flood window: too-fast refusals in it are counted toward a flag. */
const FLOOD_WINDOW_MS = 60_000;

const asParams = (params: Record<string, string | number>) =>
  Object.entries(params).map(([key, value]) => ({ key, value: String(value) }));

const minutesLeft = (until: number, now: number) => Math.max(1, Math.ceil((until - now) / 60_000));

/** A realm: test play characters talk among themselves, players among themselves. */
const realm = (test: boolean) => (test ? 'test' : 'live');

/**
 * Chat (design 2.14.2, B7.3): the only module that carries messages. A line goes through
 * the speaker's mute, its length, the channel's rules and pace, the repeat check and the
 * word filter, then to every listener its sender is not hidden from (characters' guards,
 * kind `chat`), into the channel's history when it keeps one, and into the lines kept for
 * reports. Map and world channels keep history for players who join; whispers reach only
 * a player who is online (offline mail is B6.4) and are logged for reports.
 */
export class ChatService {
  channels = new Channels();
  commands = new SlashCommands();
  private records = new Map<number, Present>();
  private readonly loading = new Map<number, { promise: Promise<Present | undefined> }>();
  /** Online names, folded, by realm: `live:ana`. */
  private names = new Map<string, number>();
  /** A pace per channel id. */
  private readonly paces = new Map<string, Limiter>();
  /** Recent lines by history key (`map:<space>`, `world:<realm>`), oldest first. */
  private history = new Map<string, ChatLine[]>();
  private kept = new Map<number, KeptLine>();
  private nextId = 1;
  private compiled: { version: number; filter: WordFilter } | undefined;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => ChatSettings,
  ) {}

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  // ------------------------------------------------------------ who is in the world

  /** Loads what chat keeps of a character (its name, account, mute), once. */
  private load(characterId: number): Promise<Present | undefined> {
    const was = this.loading.get(characterId);
    if (was) return was.promise;
    const entry = { promise: Promise.resolve<Present | undefined>(undefined) };
    entry.promise = this.fetch(characterId, () => this.loading.get(characterId) === entry);
    this.loading.set(characterId, entry);
    entry.promise.catch(() => {
      if (this.loading.get(characterId) === entry) this.loading.delete(characterId);
    });
    return entry.promise;
  }

  /** Reads a character's record; `current` says whether this load still counts. */
  private async fetch(characterId: number, current: () => boolean): Promise<Present | undefined> {
    const chars = this.chars();
    const summary = await chars.service.get(characterId);
    if (!summary) return undefined;
    const [accountId, test] = await Promise.all([
      chars.service.accountOf(characterId),
      chars.service.isTest(characterId),
    ]);
    const [mute] = await this.ctx.db.query<{ until: Date }>(
      'SELECT until FROM chat_mutes WHERE account_id = $1 AND until > now()',
      [accountId],
    );
    // It left (and maybe came back) while this was on its way.
    if (!current()) return undefined;
    const record: Present = {
      characterId,
      accountId,
      name: summary.name,
      test,
      mutedUntil: mute ? mute.until.getTime() : 0,
      replyTo: null,
      said: [],
      floods: { count: 0, since: 0, flagged: false },
    };
    this.records.set(characterId, record);
    this.names.set(this.nameKey(record.name, test), characterId);
    return record;
  }

  private nameKey(name: string, test: boolean): string {
    return `${realm(test)}:${cleanLine(name).toLowerCase()}`;
  }

  /** The character entered the world (or came back to it): its channels and recent lines. */
  async entered(characterId: number, connectionId: string): Promise<void> {
    const record = await this.load(characterId);
    const conn = this.ctx.connections.get(connectionId);
    if (!record || !conn || conn.session.characterId !== characterId) return;
    this.sendChannels(conn, characterId);
    const keys = [`world:${realm(record.test)}`];
    if (conn.view) keys.push(`map:${conn.view.spaceId}`);
    this.sendHistory(conn, characterId, keys);
  }

  /** The character went to another map: that map's recent lines. */
  arrived(characterId: number, spaceId: string): void {
    for (const conn of this.connectionsOf(characterId)) {
      this.sendHistory(conn, characterId, [`map:${spaceId}`]);
    }
  }

  left(characterId: number): void {
    const record = this.records.get(characterId);
    this.records.delete(characterId);
    this.loading.delete(characterId);
    if (record) {
      const key = this.nameKey(record.name, record.test);
      if (this.names.get(key) === characterId) this.names.delete(key);
    }
    for (const pace of this.paces.values()) pace.forget(characterId);
  }

  renamed(characterId: number, name: string): void {
    const record = this.records.get(characterId);
    if (!record) return;
    const key = this.nameKey(record.name, record.test);
    if (this.names.get(key) === characterId) this.names.delete(key);
    record.name = name;
    this.names.set(this.nameKey(name, record.test), characterId);
  }

  /** A map space closed: its history goes with it. */
  spaceClosed(spaceId: string): void {
    this.history.delete(`map:${spaceId}`);
  }

  private connectionsOf(characterId: number): Connection[] {
    return this.ctx.connections.list().filter((c) => c.session.characterId === characterId);
  }

  /** A player in the world as channels and commands see it, or undefined. */
  async speakerOf(conn: Connection): Promise<Speaker | undefined> {
    const id = conn.session.characterId;
    if (id === null) return undefined;
    const record = this.records.get(id) ?? (await this.load(id));
    if (!record || conn.session.characterId !== id) return undefined;
    return this.view(record, conn);
  }

  private view(record: Present, conn: Connection | undefined): Speaker {
    return {
      characterId: record.characterId,
      accountId: record.accountId,
      name: record.name,
      spaceId: conn?.view?.spaceId ?? null,
      entity: conn?.view?.entity ?? 0,
      test: record.test,
      roles: conn?.session.roles ?? [],
    };
  }

  /** An online player by name (in the speaker's realm) with an open connection. */
  private online(name: string, test: boolean): Present | undefined {
    const id = this.names.get(this.nameKey(name, test));
    const record = id === undefined ? undefined : this.records.get(id);
    return record && this.connectionsOf(record.characterId).length > 0 ? record : undefined;
  }

  /** Who whispered to the character last (its /r goes there), or null. */
  replyTarget(characterId: number): string | null {
    return this.records.get(characterId)?.replyTo ?? null;
  }

  // ------------------------------------------------------------ channels

  /** The built-in map and world channels, as channel definitions. */
  private builtIn(id: string): (ChannelDef & { historyKey(s: Speaker): string | null }) | null {
    const settings = this.settings();
    if (id === 'map') {
      return {
        id,
        module: 'chat',
        label: 'chat.channel.map',
        color: settings.colors.map,
        command: 'map',
        rateLimit: settings.map,
        canSpeak: (s) => (s.spaceId === null ? new ChatRefusal('no_channel') : null),
        audience: (s) =>
          this.ctx.connections
            .list()
            .filter((c) => c.view?.spaceId === s.spaceId && c.session.characterId !== null)
            .map((c) => c.session.characterId!),
        historyKey: (s) => (s.spaceId === null ? null : `map:${s.spaceId}`),
      };
    }
    if (id === 'world') {
      return {
        id,
        module: 'chat',
        label: 'chat.channel.world',
        color: settings.colors.world,
        command: 'world',
        rateLimit: settings.world,
        audience: (s) =>
          [...this.records.values()].filter((r) => r.test === s.test).map((r) => r.characterId),
        historyKey: (s) => `world:${realm(s.test)}`,
      };
    }
    return null;
  }

  /** A group kind's channel (Review D4): whoever is in a group of that kind hears it. */
  private groupChannel(kind: string): ChannelDef {
    const settings = this.settings();
    const look = settings.groupChannels.find((g) => g.kind === kind);
    const key = `chat.channel.${kind}`;
    const label = this.ctx.strings.has(key) ? key : kind;
    const groups = this.chars().groups;
    return {
      id: kind,
      module: 'chat',
      label,
      color: look?.color ?? '#9fd3ff',
      command: look?.command ?? kind,
      rateLimit: settings.group,
      joined: (characterId) => groups.of(characterId, kind) !== undefined,
      canSpeak: (s) =>
        groups.of(s.characterId, kind)
          ? null
          : new ChatRefusal('no_group', { channel: this.ctx.strings.t(label) }),
      // A test play's characters hear their own realm only, as in world chat (B4.8b).
      audience: (s) =>
        (groups.of(s.characterId, kind)?.members ?? []).filter(
          (id) => this.records.get(id)?.test === s.test,
        ),
    };
  }

  /** A channel by id: built in, a module's, or a group kind's. */
  channel(id: string): ChannelDef | undefined {
    const known = this.builtIn(id) ?? this.channels.get(id);
    if (known) return known;
    if (id === 'whisper' || id === 'system') return undefined;
    return this.chars().groups.kinds().includes(id) ? this.groupChannel(id) : undefined;
  }

  /** Every channel a player might speak in: built in, modules', group kinds'. */
  private allChannels(): ChannelDef[] {
    const out: ChannelDef[] = [this.builtIn('map')!, this.builtIn('world')!];
    out.push(...this.channels.list());
    const taken = new Set(['map', 'world', 'whisper', 'system', ...out.map((c) => c.id)]);
    for (const kind of this.chars().groups.kinds()) {
      if (!taken.has(kind)) out.push(this.groupChannel(kind));
    }
    return out;
  }

  /** The channel whose slash command this is, for the player. */
  private channelByCommand(command: string): ChannelDef | undefined {
    return this.allChannels().find((c) => c.command === command);
  }

  /** The channels the character's chat box shows. */
  channelsOf(characterId: number): ChannelView[] {
    const settings = this.settings();
    const out: ChannelView[] = [];
    for (const c of this.allChannels()) {
      if (c.joined && !c.joined(characterId)) continue;
      out.push({ id: c.id, label: c.label, color: c.color, command: c.command ?? '', speak: true });
    }
    out.push(
      {
        id: 'whisper',
        label: 'chat.channel.whisper',
        color: settings.colors.whisper,
        command: 'w',
        speak: true,
      },
      {
        id: 'system',
        label: 'chat.channel.system',
        color: settings.colors.system,
        command: '',
        speak: false,
      },
    );
    return out;
  }

  private sendChannels(conn: Connection, characterId: number): void {
    const settings = this.settings();
    conn.send(channelsMessage, {
      channels: this.channelsOf(characterId),
      maxLength: settings.maxLength,
      bubbleMs: settings.bubbleMs,
    });
  }

  /**
   * A character's channels changed (it joined or left a party, a guild, a side): its chat
   * box is told. Modules with channels of their own call it too.
   */
  refresh(characterId: number): void {
    for (const conn of this.connectionsOf(characterId)) this.sendChannels(conn, characterId);
  }

  // ------------------------------------------------------------ speaking

  /** A `chat.say` from a client. */
  async say(conn: Connection, input: { channel: string; to: string; text: string }): Promise<void> {
    // A client never sends this much: it caps its input at the longest line.
    if (input.channel.length > 32 || input.to.length > 64 || input.text.length > 2000) {
      conn.reportViolation('chat.say');
      return;
    }
    const speaker = await this.speakerOf(conn);
    if (!speaker) return;
    const text = cleanLine(input.text);
    if (text === '') return;
    try {
      if (text.startsWith('/')) await this.command(conn, speaker, text);
      else await this.speak(conn, speaker, input.channel, text, { to: input.to });
    } catch (err) {
      if (!(err instanceof ChatRefusal)) throw err;
      conn.send(refusedMessage, { messageKey: err.key, params: asParams(err.params) });
    }
  }

  private async command(conn: Connection, speaker: Speaker, text: string): Promise<void> {
    const { name, args } = parseCommand(text);
    const def = this.commands.find(name);
    if (def && (!def.permission || this.ctx.permissions.can(speaker.roles, def.permission))) {
      await def.run({
        speaker,
        args,
        say: (channel, said, options = {}) =>
          this.speak(conn, speaker, channel, cleanLine(said), options),
        reply: (key, params = {}) => this.reply(conn, key, params),
      });
      return;
    }
    // A channel's own command speaks there: `/p hello`.
    const channel = def ? undefined : this.channelByCommand(name);
    if (channel) {
      if (args !== '') await this.speak(conn, speaker, channel.id, args, {});
      return;
    }
    throw new ChatRefusal('unknown_command', { command: name });
  }

  /** Answers one connection with a system line. */
  reply(conn: Connection, key: string, params: Record<string, string | number> = {}): void {
    conn.send(lineMessage, this.line({ channel: 'system', text: key, key: true, params }));
  }

  /**
   * Speaks as a player in a channel: the mute, the length, the channel's rules and pace,
   * the repeat check and the filter, then the line to everyone who hears it.
   */
  private async speak(
    conn: Connection,
    speaker: Speaker,
    channelId: string,
    text: string,
    options: { to?: string; emote?: boolean },
  ): Promise<void> {
    const record = this.records.get(speaker.characterId);
    if (!record || text === '') return;
    const settings = this.settings();
    const now = Date.now();
    if (record.mutedUntil > now) {
      throw new ChatRefusal('muted', { minutes: minutesLeft(record.mutedUntil, now) });
    }
    if (letters(text) > settings.maxLength) {
      throw new ChatRefusal('too_long', { max: settings.maxLength });
    }
    if (channelId === 'whisper') return this.whisper(conn, speaker, record, options.to, text);
    const channel = this.channel(channelId);
    if (!channel || channelId === 'system') throw new ChatRefusal('no_channel');
    const refusal = channel.canSpeak?.(speaker);
    if (refusal) throw refusal;
    this.pace(conn, record, channel.id);
    const said = this.filtered(record, text);
    const line = this.line({
      channel: channel.id,
      from: speaker.characterId,
      name: speaker.name,
      entity: channel.id === 'map' ? speaker.entity : 0,
      text: said,
      emote: options.emote === true && channel.id === 'map',
      bubble: channel.id === 'map' ? this.bubbleOf(speaker.characterId) : '',
    });
    this.deliver(line, channel.audience(speaker), speaker.characterId);
    const key = (channel as { historyKey?(s: Speaker): string | null }).historyKey?.(speaker);
    if (key) this.remember(key, line);
    this.keep(line, speaker.spaceId);
  }

  /**
   * A megaphone line (B7.11j): a character's text, past the mute, the length and the filter, on
   * the `megaphone` channel to everyone on its map (`map`) or in the world (`world`). `extra` says
   * what the client draws with it (an item to show, the character's look). Refused with the reason.
   */
  megaphone(
    characterId: number,
    scope: 'map' | 'world',
    text: string,
    extra: Record<string, string | number> = {},
  ): void {
    const record = this.records.get(characterId);
    if (!record) throw new ChatRefusal('no_channel');
    const settings = this.settings();
    const now = Date.now();
    if (record.mutedUntil > now) {
      throw new ChatRefusal('muted', { minutes: minutesLeft(record.mutedUntil, now) });
    }
    const clean = cleanLine(text);
    if (clean === '') throw new ChatRefusal('empty');
    if (letters(clean) > settings.maxLength) {
      throw new ChatRefusal('too_long', { max: settings.maxLength });
    }
    const said = this.filtered(record, clean);
    const line = this.line({
      channel: scope === 'world' ? 'megaphone' : 'megaphone_map',
      from: characterId,
      name: record.name,
      text: said,
      params: extra,
    });
    const spaceOf = (id: number) =>
      this.connectionsOf(id).find((c) => c.view)?.view?.spaceId ?? null;
    const space = spaceOf(characterId);
    const audience = [...this.records.keys()].filter(
      (id) => scope === 'world' || (space !== null && spaceOf(id) === space),
    );
    this.deliver(line, audience, characterId);
    this.keep(line, space);
  }

  private async whisper(
    conn: Connection,
    speaker: Speaker,
    record: Present,
    to: string | undefined,
    text: string,
  ): Promise<void> {
    const name = cleanLine(to ?? '');
    if (name === '') throw new ChatRefusal('whisper_who');
    const target = this.online(name, speaker.test);
    if (!target) throw new ChatRefusal('offline', { name });
    if (target.characterId === speaker.characterId) throw new ChatRefusal('whisper_self');
    // A block (friends, B7.4) refuses the whisper (design 2.14.2).
    if (!this.chars().guards.check(speaker.characterId, target.characterId, 'whisper')) {
      throw new ChatRefusal('whisper_blocked', { name: target.name });
    }
    this.pace(conn, record, 'whisper');
    const said = this.filtered(record, text);
    const line = this.line({
      channel: 'whisper',
      from: speaker.characterId,
      name: speaker.name,
      to: target.name,
      text: said,
    });
    for (const c of this.connectionsOf(target.characterId)) c.send(lineMessage, line);
    // The sender sees its own whisper, "to Ana".
    for (const c of this.connectionsOf(speaker.characterId)) c.send(lineMessage, line);
    target.replyTo = speaker.name;
    this.keep(line, null);
    try {
      await this.ctx.db.query(
        'INSERT INTO chat_whisper_log (character_id, target_id, text) VALUES ($1, $2, $3)',
        [speaker.characterId, target.characterId, said],
      );
    } catch (err) {
      this.ctx.log.warn('a whisper was not logged', { err: String(err) });
    }
  }

  /**
   * The channel's pace for this player (a token bucket per channel): too fast is refused
   * with the wait, and a player refused `floodFlag` times within a minute is flagged for
   * staff once (`chat.flood`; security stores it), never muted by it.
   */
  private pace(conn: Connection, record: Present, channel: string): void {
    let pace = this.paces.get(channel);
    if (!pace) {
      // Read through Date.now each time, so a test's clock moves it.
      pace = new Limiter(
        () => this.rateOf(channel),
        () => Date.now(),
      );
      this.paces.set(channel, pace);
    }
    if (pace.take(record.characterId)) return;
    const now = Date.now();
    const f = record.floods;
    if (now - f.since > FLOOD_WINDOW_MS) {
      f.since = now;
      f.count = 0;
      f.flagged = false;
    }
    f.count++;
    if (!f.flagged && f.count >= this.settings().floodFlag) {
      f.flagged = true;
      conn.flag('chat.flood', { refused: f.count, channel });
    }
    const seconds = Math.max(1, Math.ceil(pace.waitMs(record.characterId) / 1000));
    throw new ChatRefusal('too_fast', { seconds });
  }

  /** A channel's rate now (a settings change applies to buckets made after it). */
  private rateOf(channel: string): RateLimit {
    const s = this.settings();
    if (channel === 'map') return s.map;
    if (channel === 'world') return s.world;
    if (channel === 'whisper') return s.whisper;
    return this.channels.get(channel)?.rateLimit ?? s.group;
  }

  /** The repeat check, then the word filter: the line as it is said, or a refusal. */
  private filtered(record: Present, text: string): string {
    const settings = this.settings();
    const now = Date.now();
    const folded = text.toLowerCase();
    record.said = record.said.filter((s) => now - s.at < settings.repeatSeconds * 1000);
    if (record.said.filter((s) => s.text === folded).length >= settings.repeatLimit) {
      throw new ChatRefusal('repeat');
    }
    const result = this.filter().apply(text);
    if (result.blocked) throw new ChatRefusal('filtered');
    record.said.push({ text: folded, at: now });
    return result.text;
  }

  /** The word filter of the content in effect, compiled once per version. */
  filter(): WordFilter {
    const snapshot = this.ctx.content.snapshot();
    if (this.compiled?.version !== snapshot.versionId) {
      this.compiled = {
        version: snapshot.versionId,
        filter: new WordFilter([...snapshot.all(chatWords).values()]),
      };
    }
    return this.compiled.filter;
  }

  /** A worn chat ring's colour (B6.13), '' for none. */
  private bubbleOf(characterId: number): string {
    const inventory = this.ctx.modules.api<{
      ringOf(id: number, kind: 'chat'): { color: string } | undefined;
    }>('inventory');
    return inventory?.ringOf(characterId, 'chat')?.color ?? '';
  }

  private line(
    part: Partial<Omit<ChatLine, 'params'>> & {
      channel: string;
      text: string;
      params?: Record<string, string | number>;
    },
  ): ChatLine {
    const id = this.nextId;
    this.nextId = this.nextId >= 0xffffffff ? 1 : this.nextId + 1;
    return {
      id,
      from: 0,
      name: '',
      entity: 0,
      to: '',
      key: false,
      emote: false,
      bubble: '',
      at: Date.now(),
      ...part,
      params: asParams(part.params ?? {}),
    };
  }

  /**
   * Sends a line to the characters who hear it, each once, except those its sender is
   * hidden from (characters' guards, kind `chat`: a block, B7.4). The sender always hears
   * itself.
   */
  private deliver(line: ChatLine, audience: Iterable<number>, from: number): void {
    const hears = new Set(audience);
    const guards = this.chars().guards;
    for (const conn of this.ctx.connections.list()) {
      const id = conn.session.characterId;
      if (id === null || !hears.has(id)) continue;
      if (from !== 0 && id !== from && !guards.check(from, id, 'chat')) continue;
      conn.send(lineMessage, line);
    }
  }

  // ------------------------------------------------------------ history and kept lines

  private remember(key: string, line: ChatLine): void {
    const max = this.settings().historyLines;
    if (max === 0) return;
    let lines = this.history.get(key);
    if (!lines) this.history.set(key, (lines = []));
    lines.push(line);
    if (lines.length > max) lines.splice(0, lines.length - max);
  }

  /** The recent lines of these keys a character may see, oldest first. */
  historyFor(characterId: number, keys: string[]): ChatLine[] {
    const since = Date.now() - this.settings().historyMinutes * 60_000;
    const guards = this.chars().guards;
    const out: ChatLine[] = [];
    for (const key of keys) {
      const lines = this.history.get(key);
      if (!lines) continue;
      // Lines too old go for good.
      while (lines.length > 0 && lines[0]!.at < since) lines.shift();
      for (const l of lines) {
        if (l.from === 0 || l.from === characterId || guards.check(l.from, characterId, 'chat')) {
          out.push(l);
        }
      }
    }
    return out.sort((a, b) => a.at - b.at || a.id - b.id);
  }

  private sendHistory(conn: Connection, characterId: number, keys: string[]): void {
    const lines = this.historyFor(characterId, keys);
    if (lines.length > 0) conn.send(historyMessage, { lines });
  }

  private keep(line: ChatLine, spaceId: string | null): void {
    this.kept.set(line.id, { ...line, spaceId });
    if (this.kept.size > KEEP_LINES) this.kept.delete(this.kept.keys().next().value!);
  }

  /** A line said lately, by its id (a report names it, B7.4b). */
  lineById(id: number): KeptLine | undefined {
    return this.kept.get(id);
  }

  /**
   * The lines said lately, newest last: all, or a player's (as sender or whisper target),
   * a channel's, a map space's.
   */
  recent(filter: { characterId?: number; channel?: string; spaceId?: string } = {}): KeptLine[] {
    const who = filter.characterId;
    const name = who === undefined ? undefined : this.records.get(who)?.name;
    return [...this.kept.values()].filter(
      (l) =>
        (who === undefined || l.from === who || (name !== undefined && l.to === name)) &&
        (filter.channel === undefined || l.channel === filter.channel) &&
        (filter.spaceId === undefined || l.spaceId === filter.spaceId),
    );
  }

  // ------------------------------------------------------------ notices

  /**
   * A system notice (a string key and its parameters) to some characters, a map space's
   * players, or everyone in the world. Modules use it for their own news (a party joined,
   * a server restart).
   */
  notice(
    to: readonly number[] | { spaceId: string } | 'all',
    key: string,
    params: Record<string, string | number> = {},
  ): void {
    const line = this.line({ channel: 'system', text: key, key: true, params });
    for (const conn of this.ctx.connections.list()) {
      const id = conn.session.characterId;
      if (id === null) continue;
      const hears =
        to === 'all'
          ? true
          : 'spaceId' in to
            ? conn.view?.spaceId === to.spaceId
            : (to as readonly number[]).includes(id);
      if (hears) conn.send(lineMessage, line);
    }
  }

  // ------------------------------------------------------------ mutes

  /** When a character's mute ends (ms since the epoch), or 0 when it may speak. */
  mutedUntil(characterId: number): number {
    const until = this.records.get(characterId)?.mutedUntil ?? 0;
    return until > Date.now() ? until : 0;
  }

  /**
   * A GM mutes a player (by character name) for some minutes: every character of the
   * account, online now or later, cannot speak until it ends, but still reads. Written to
   * the audit log as `by`.
   */
  async mute(
    name: string,
    minutes: number,
    options: { by: string; reason?: string },
  ): Promise<{ characterId: number; name: string; until: Date }> {
    const max = this.settings().maxMuteMinutes;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > max) {
      throw new ChatRefusal('mute_minutes', { max });
    }
    const found = await this.chars().service.findByName(name);
    if (!found) throw new ChatRefusal('no_such_player', { name });
    const until = new Date(Date.now() + minutes * 60_000);
    const reason = (options.reason ?? '').slice(0, 200);
    await this.ctx.db.query(
      `INSERT INTO chat_mutes (account_id, character_id, until, reason, muted_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (account_id) DO UPDATE SET character_id = $2, until = $3, reason = $4,
         muted_by = $5, muted_at = now()`,
      [found.accountId, found.id, until, reason, options.by],
    );
    await this.ctx.audit.write({
      actor: options.by,
      action: 'mute',
      target: `character:${found.id}`,
      data: { until: until.toISOString(), minutes, reason },
    });
    for (const record of this.records.values()) {
      if (record.accountId !== found.accountId) continue;
      record.mutedUntil = until.getTime();
      for (const c of this.connectionsOf(record.characterId)) {
        this.reply(c, 'chat.notice.muted', { minutes });
      }
    }
    return { characterId: found.id, name: found.name, until };
  }

  /** A GM lets a muted player speak again. False when it was not muted. */
  async unmute(name: string, options: { by: string }): Promise<boolean> {
    const found = await this.chars().service.findByName(name);
    if (!found) throw new ChatRefusal('no_such_player', { name });
    const rows = await this.ctx.db.query<{ until: Date }>(
      'DELETE FROM chat_mutes WHERE account_id = $1 RETURNING until',
      [found.accountId],
    );
    const was = rows.some((r) => r.until.getTime() > Date.now());
    for (const record of this.records.values()) {
      if (record.accountId !== found.accountId) continue;
      record.mutedUntil = 0;
      if (!was) continue;
      for (const c of this.connectionsOf(record.characterId)) this.reply(c, 'chat.notice.unmuted');
    }
    if (was) {
      await this.ctx.audit.write({
        actor: options.by,
        action: 'unmute',
        target: `character:${found.id}`,
      });
    }
    return was;
  }

  /** The mutes in effect, the newest first. */
  async mutes(): Promise<Mute[]> {
    const rows = await this.ctx.db.query<{
      account_id: string;
      character_id: string;
      until: Date;
      reason: string;
      muted_by: string;
    }>('SELECT * FROM chat_mutes WHERE until > now() ORDER BY muted_at DESC');
    const chars = this.chars();
    return Promise.all(
      rows.map(async (r) => ({
        accountId: Number(r.account_id),
        characterId: Number(r.character_id),
        name: (await chars.service.get(Number(r.character_id)))?.name ?? null,
        until: r.until,
        reason: r.reason,
        mutedBy: r.muted_by,
      })),
    );
  }

  // ------------------------------------------------------------ keeping the tables small

  /** Deletes ended mutes and whispers past the retention limit. */
  async sweep(): Promise<void> {
    await this.ctx.db.query('DELETE FROM chat_mutes WHERE until <= now()');
    await this.ctx.db.query(
      `DELETE FROM chat_whisper_log WHERE at < now() - make_interval(days => $1)`,
      [this.settings().whisperLogDays],
    );
  }

  /** A purged character's whispers and mute go (design 2.26.7). */
  async purgeCharacter(characterId: number): Promise<void> {
    await this.ctx.db.query(
      'DELETE FROM chat_whisper_log WHERE character_id = $1 OR target_id = $1',
      [characterId],
    );
    await this.ctx.db.query('DELETE FROM chat_mutes WHERE character_id = $1', [characterId]);
  }

  async purgeAccount(accountId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM chat_mutes WHERE account_id = $1', [accountId]);
  }

  // ------------------------------------------------------------ hot reload

  serialize(): ChatState {
    return {
      channels: this.channels,
      commands: this.commands,
      records: this.records,
      names: this.names,
      history: this.history,
      kept: this.kept,
      nextId: this.nextId,
    };
  }

  /**
   * Takes over the version before's registries (other modules' channels and commands stay
   * registered; chat's own are this version's), who is in the world, and the lines
   * (design 2.26.5).
   */
  takeOver(state: ChatState): void {
    const own = this.commands.list().filter((c) => c.module === 'chat');
    for (const old of state.commands.list()) {
      if (old.module === 'chat') state.commands.drop(old);
    }
    for (const def of own) state.commands.register(def);
    this.channels = state.channels;
    this.commands = state.commands;
    this.records = state.records;
    this.names = state.names;
    this.history = state.history;
    this.kept = state.kept;
    this.nextId = state.nextId;
  }
}

export interface ChatState {
  channels: Channels;
  commands: SlashCommands;
  records: Map<number, Present>;
  names: Map<string, number>;
  history: Map<string, ChatLine[]>;
  kept: Map<number, KeptLine>;
  nextId: number;
}

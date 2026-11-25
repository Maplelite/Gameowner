import { z, type ModuleContext } from '@mmorpg/sdk';
import { ChatRefusal, type SlashCall } from './registries.js';
import type { ChatService } from './service.js';
import { firstWord } from './text.js';

/** The permission a GM needs to mute and unmute (the gm role has `gm.*`). */
export const MODERATE = 'gm.chat';

/** Refuses with how the command is used. */
const usage = (ctx: ModuleContext, key: string) =>
  new ChatRefusal('usage', { usage: ctx.strings.t(key) });

/**
 * chat's own slash commands (design 2.14.2): /w (whisper, tell, t), /r (reply), /me, /help
 * (h, ?), and the GM's /mute and /unmute. Channels with a command (`/p`, `/g`, `/world`)
 * need none here: the command speaks in its channel.
 */
export function registerBuiltIns(ctx: ModuleContext, service: ChatService): void {
  const commands = service.commands;
  commands.register({
    name: 'w',
    aliases: ['whisper', 'tell', 't'],
    module: 'chat',
    usage: 'chat.usage.whisper',
    run: async ({ args, say }) => {
      const { word: name, rest } = firstWord(args);
      if (name === '') throw new ChatRefusal('whisper_who');
      if (rest === '') throw usage(ctx, 'chat.usage.whisper');
      await say('whisper', rest, { to: name });
    },
  });
  commands.register({
    name: 'r',
    aliases: ['reply'],
    module: 'chat',
    usage: 'chat.usage.reply',
    run: async ({ speaker, args, say }) => {
      const to = service.replyTarget(speaker.characterId);
      if (!to) throw new ChatRefusal('no_reply');
      if (args === '') throw usage(ctx, 'chat.usage.reply');
      await say('whisper', args, { to });
    },
  });
  commands.register({
    name: 'me',
    module: 'chat',
    usage: 'chat.usage.me',
    run: async ({ args, say }) => {
      if (args === '') throw usage(ctx, 'chat.usage.me');
      await say('map', args, { emote: true });
    },
  });
  commands.register({
    name: 'help',
    aliases: ['h', '?'],
    module: 'chat',
    usage: 'chat.usage.help',
    run: (call) => help(ctx, service, call),
  });
  commands.register({
    name: 'mute',
    module: 'chat',
    usage: 'chat.usage.mute',
    permission: MODERATE,
    run: async ({ speaker, args, reply }) => {
      const { word: name, rest } = firstWord(args);
      const { word: count, rest: reason } = firstWord(rest);
      const minutes = Number(count);
      if (name === '' || !/^\d+$/.test(count)) throw usage(ctx, 'chat.usage.mute');
      const done = await service.mute(name, minutes, {
        by: `account:${speaker.accountId}`,
        reason,
      });
      reply('chat.notice.mute_done', { name: done.name, minutes });
    },
  });
  commands.register({
    name: 'unmute',
    module: 'chat',
    usage: 'chat.usage.unmute',
    permission: MODERATE,
    run: async ({ speaker, args, reply }) => {
      const { word: name } = firstWord(args);
      if (name === '') throw usage(ctx, 'chat.usage.unmute');
      const was = await service.unmute(name, { by: `account:${speaker.accountId}` });
      reply(was ? 'chat.notice.unmute_done' : 'chat.notice.not_muted', { name });
    },
  });
}

/** /help: the commands this player may use, then the channels it may speak in by command. */
function help(ctx: ModuleContext, service: ChatService, call: SlashCall): void {
  call.reply('chat.help.title');
  for (const def of service.commands.list()) {
    if (def.permission && !ctx.permissions.can(call.speaker.roles, def.permission)) continue;
    call.reply(def.usage);
  }
  for (const c of service.channelsOf(call.speaker.characterId)) {
    if (c.command === '' || c.id === 'whisper') continue;
    call.reply('chat.help.channel', { command: c.command, channel: ctx.strings.t(c.label) });
  }
}

/** The same moderation from the console and the GM tools (B8.9), and a GM announcement. */
export function registerGmCommands(ctx: ModuleContext, service: ChatService): void {
  const by = (caller: { id?: string; kind: string }) => `gm:${caller.id ?? caller.kind}`;
  const plain = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ChatRefusal) throw new Error(ctx.strings.t(err.key, err.params));
      throw err;
    }
  };
  ctx.commands.register({
    name: 'chat.mute',
    description: 'Stop a player chatting for some minutes (every character of the account)',
    permission: MODERATE,
    params: z.object({
      name: z.string().min(1),
      minutes: z.number().int().positive(),
      reason: z.string().max(200).optional(),
    }),
    run: async ({ name, minutes, reason }, caller) => {
      const done = await plain(() => service.mute(name, minutes, { by: by(caller), reason }));
      return `${done.name} is muted until ${done.until.toISOString()}`;
    },
  });
  ctx.commands.register({
    name: 'chat.unmute',
    description: 'Let a muted player chat again',
    permission: MODERATE,
    params: z.object({ name: z.string().min(1) }),
    run: async ({ name }, caller) =>
      (await plain(() => service.unmute(name, { by: by(caller) })))
        ? `${name} can speak again`
        : `${name} was not muted`,
  });
  ctx.commands.register({
    name: 'chat.mutes',
    description: 'List the mutes in effect',
    permission: MODERATE,
    params: z.object({}),
    run: async () => {
      const mutes = await service.mutes();
      if (mutes.length === 0) return 'nobody is muted';
      return mutes
        .map(
          (m) =>
            `${m.name ?? m.characterId} until ${m.until.toISOString()} by ${m.mutedBy}` +
            (m.reason ? `: ${m.reason}` : ''),
        )
        .join('\n');
    },
  });
  ctx.commands.register({
    name: 'chat.announce',
    description: 'Tell everyone in the world something, as a system line',
    permission: MODERATE,
    contexts: ['console', 'gm', 'script'],
    params: z.object({ text: z.string().min(1).max(500) }),
    run: async ({ text }, caller) => {
      service.notice('all', 'chat.notice.announce', { text });
      await ctx.audit.write({ actor: by(caller), action: 'announce', data: { text } });
      return 'announced';
    },
  });
}

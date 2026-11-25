import type { ChatApi } from '@mmorpg/module-chat';
import { GuildFailure } from './errors.js';
import type { GuildService } from './service.js';

/**
 * The slash commands guilds adds to chat when chat is on (chat's command registry; chat needs
 * nothing from guilds). A refusal comes back to the player as the command's reply. `/g text`
 * is chat's own guild channel.
 */
export function registerCommands(chat: ChatApi, service: GuildService): (() => void)[] {
  const run =
    (action: (me: number, args: string) => Promise<void>) =>
    async ({
      speaker,
      args,
      reply,
    }: {
      speaker: { characterId: number };
      args: string;
      reply(key: string, params?: Record<string, string | number>): void;
    }) => {
      try {
        await action(speaker.characterId, args.trim());
      } catch (err) {
        if (err instanceof GuildFailure) reply(err.key, { name: args.trim(), ...err.params });
        else throw err;
      }
    };
  /** A player named in the line. */
  const named = async (name: string): Promise<number> => {
    const id = name === '' ? undefined : await service.idByName(name);
    if (id === undefined) throw new GuildFailure('not_found', { name });
    return id;
  };
  const command = (
    name: string,
    usage: string,
    action: (me: number, args: string) => Promise<void>,
    aliases?: string[],
  ) =>
    chat.commands.register({
      name,
      ...(aliases ? { aliases } : {}),
      module: 'guilds',
      usage: `guilds.usage.${usage}`,
      run: run(action),
    });
  return [
    command('gcreate', 'create', (me, args) => service.create(me, args), ['gfound']),
    command('ginvite', 'invite', (me, args) => service.invite(me, args)),
    command('gaccept', 'accept', (me) => service.accept(me, service.latestInvite(me) ?? 0)),
    command('gdecline', 'decline', (me) => service.decline(me, service.latestInvite(me) ?? 0)),
    command('gleave', 'leave', (me) => service.leave(me)),
    command('gkick', 'kick', async (me, args) => service.kick(me, await named(args))),
    command('grank', 'rank', async (me, args) => {
      const at = args.lastIndexOf(' ');
      const rank = Number(args.slice(at + 1));
      if (at < 0 || !Number.isInteger(rank)) throw new GuildFailure('bad_rank');
      return service.setRank(me, await named(args.slice(0, at).trim()), rank);
    }),
    command('gmaster', 'master', async (me, args) => service.handOver(me, await named(args))),
    command('gnotice', 'notice', (me, args) => service.setNotice(me, args)),
    command('gdisband', 'disband', (me, args) => service.disband(me, args)),
  ];
}

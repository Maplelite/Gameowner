import type { ChatApi } from '@mmorpg/module-chat';
import { FriendFailure } from './errors.js';
import type { FriendService } from './service.js';

/**
 * The slash commands friends adds to chat when chat is on (chat's command registry; chat
 * needs nothing from friends). A refusal comes back to the player as a system line.
 */
export function registerCommands(chat: ChatApi, service: FriendService): (() => void)[] {
  const run =
    (action: (me: number, name: string) => Promise<void>) =>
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
        if (err instanceof FriendFailure) reply(err.key, { name: args.trim(), ...err.params });
        else throw err;
      }
    };
  /** A player named in the line (a friend, a blocked player or a request). */
  const named = async (name: string): Promise<number> => {
    const id = name === '' ? undefined : await service.idByName(name);
    if (id === undefined) throw new FriendFailure('not_found', { name });
    return id;
  };
  const command = (
    name: string,
    action: (me: number, name: string) => Promise<void>,
    aliases: string[] = [],
  ) =>
    chat.commands.register({
      name,
      aliases,
      module: 'friends',
      usage: `friends.usage.${name}`,
      run: run(action),
    });
  return [
    command('friend', (me, name) => service.request(me, name), ['addfriend']),
    command('unfriend', async (me, name) => service.remove(me, await named(name))),
    command('faccept', async (me, name) => service.accept(me, await named(name))),
    command('frefuse', async (me, name) => service.refuse(me, await named(name))),
    command('block', (me, name) => service.block(me, name)),
    command('unblock', async (me, name) => service.unblock(me, await named(name))),
  ];
}

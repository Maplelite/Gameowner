import type { ChatApi } from '@mmorpg/module-chat';
import { PartyFailure } from './errors.js';
import type { PartyService } from './service.js';

/**
 * The slash commands parties adds to chat when chat is on (chat's command registry; chat
 * needs nothing from parties). A refusal comes back to the player as a system line.
 */
export function registerCommands(chat: ChatApi, service: PartyService): (() => void)[] {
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
        await action(speaker.characterId, args);
      } catch (err) {
        if (err instanceof PartyFailure) reply(err.key, { name: args, ...err.params });
        else throw err;
      }
    };
  /** A member or player named in the line. */
  const named = async (name: string): Promise<number> => {
    const id = name === '' ? undefined : await service.idByName(name);
    if (id === undefined) throw new PartyFailure('not_found', { name });
    return id;
  };
  return [
    chat.commands.register({
      name: 'invite',
      aliases: ['pinvite'],
      module: 'parties',
      usage: 'parties.usage.invite',
      run: run((me, args) => service.invite(me, args)),
    }),
    chat.commands.register({
      name: 'pleave',
      module: 'parties',
      usage: 'parties.usage.leave',
      run: run((me) => service.leave(me)),
    }),
    chat.commands.register({
      name: 'pkick',
      module: 'parties',
      usage: 'parties.usage.kick',
      run: run(async (me, args) => service.kick(me, await named(args))),
    }),
    chat.commands.register({
      name: 'plead',
      module: 'parties',
      usage: 'parties.usage.lead',
      run: run(async (me, args) => service.passLead(me, await named(args))),
    }),
    chat.commands.register({
      name: 'paccept',
      module: 'parties',
      usage: 'parties.usage.accept',
      run: run((me) => service.accept(me, service.latestInvite(me) ?? 0)),
    }),
    chat.commands.register({
      name: 'pdecline',
      module: 'parties',
      usage: 'parties.usage.decline',
      run: run((me) => service.decline(me, service.latestInvite(me) ?? 0)),
    }),
  ];
}

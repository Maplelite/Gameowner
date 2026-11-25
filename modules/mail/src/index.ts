import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type Caller,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { FactionsApi } from '@mmorpg/module-factions';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { NpcsApi } from '@mmorpg/module-npcs';
import { itemDefs } from '@mmorpg/module-items';
import { templates } from './content.js';
import { MailFailure } from './errors.js';
import {
  claimAllMessage,
  claimMessage,
  closeMessage,
  deleteMessage,
  doneMessage,
  badgeMessage,
  letterMessage,
  openMessage,
  readMessage,
  refusedMessage,
  sendMessage,
  windowMessage,
  type DoneKind,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { MailService, MAX_REQUEST, type Done } from './service.js';
import { settingsSchema, type MailSettings } from './settings.js';
import { MAIL_STRINGS } from './strings.js';

export { EXPIRE_RULES, templates as mailTemplates, type ExpireRule } from './content.js';
export { ERROR_STRINGS, MailFailure, type MailError } from './errors.js';
export * from './messages.js';
export {
  MailService,
  type Done,
  type PlayerMail,
  type SendCheck,
  type Sent,
  type SystemMail,
  type TextCheck,
} from './service.js';
export { settingsSchema as mailSettingsSchema } from './settings.js';
export { MAIL_STRINGS } from './strings.js';

export type MailApi = MailService;

interface Runtime {
  service: MailService;
  settings: MailSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new MailService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** How often mail sent inside another module's transaction is announced. */
const NOTIFY_MS = 5000;

/**
 * mail (design 2.22): the one mailbox for players and systems. Players mail gold and items
 * to a character on their side; modules send system mail (`MailApi.sendSystem`: quest
 * rewards that did not fit, level gifts, auction payouts) whose items are made when taken.
 * A claim is one transaction with the bag and the gold. Mail expires at the daily reset and
 * goes back to its sender once, or is deleted. An NPC with the `mail` role, an event
 * (`mail.open`) or the menu opens the mailbox window.
 */
export default defineModule<MailApi>({
  manifest: {
    id: 'mail',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', inventory: '^0.1.0', items: '^0.1.0' },
    // The mailbox role (Review D48, like D44 and D47); mail stays within a side (B8.1).
    optional: { npcs: '^0.1.0', factions: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(templates);
    ctx.strings.register(MAIL_STRINGS);
    ctx.content.addValidator('mail.references', (v) => {
      const known = new Set(v.rows(itemDefs).map((i) => i.id));
      for (const t of v.rows(templates)) {
        for (const i of t.items) {
          if (!known.has(i.item)) v.error(`item ${i.item} does not exist`, t.key, templates.id);
        }
        if (!t.subject) v.error('a template needs a subject', t.key, templates.id);
        if (t.on_expire === 'return') {
          v.warning(
            'return needs a character to return to: the module that sends it names one',
            t.key,
            templates.id,
          );
        }
      }
    });

    for (const m of [windowMessage, letterMessage, badgeMessage, doneMessage, refusedMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    /** A client request: its id is the client's own, a refusal goes back with the truth. */
    const handle = <T extends { request: string }>(
      def: MessageDef<T>,
      kind: DoneKind,
      run: (characterId: number, m: T) => Promise<Done>,
    ) => {
      ctx.protocol.register(def);
      ctx.protocol.on(def, (conn, m) => {
        const id = conn.session.characterId;
        if (id === null) return;
        if (m.request.length === 0 || m.request.length > MAX_REQUEST) {
          conn.reportViolation('mail.request-id');
          return;
        }
        void service.request(id, m.request, kind, () => run(id, m));
      });
    };
    handle(sendMessage, 'sent', (id, m) =>
      service.sendPlayer(id, `client:${m.request}`, {
        to: m.to,
        subject: m.subject,
        body: m.body,
        gold: m.gold,
        attachments: m.attachments,
      }),
    );
    handle(claimMessage, 'claimed', (id, m) => service.claim(id, m.id, `client:${m.request}`));
    handle(claimAllMessage, 'claimed-all', (id, m) => service.claimAll(id, `client:${m.request}`));

    const quiet = (id: number, what: string) => (err: unknown) => {
      if (err instanceof MailFailure) {
        for (const conn of ctx.connections.list()) {
          if (conn.session.characterId !== id) continue;
          conn.send(refusedMessage, {
            request: '',
            messageKey: err.key ?? `mail.error.${err.code}`,
            params: Object.entries(err.params).map(([key, value]) => ({
              key,
              value: String(value),
            })),
          });
        }
      } else ctx.log.error(`${what} failed`, { characterId: id, err: String(err) });
    };
    ctx.protocol.register(deleteMessage);
    ctx.protocol.on(deleteMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id === null) return;
      void service.request(id, '', 'deleted', () => service.delete(id, m.id));
    });
    ctx.protocol.register(readMessage);
    ctx.protocol.on(readMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id === null) return;
      void service
        .read(id, m.id)
        .then(() => service.send(id))
        .catch(quiet(id, 'reading mail'));
    });
    ctx.protocol.register(openMessage);
    ctx.protocol.on(openMessage, (conn) => {
      const id = conn.session.characterId;
      if (id !== null) void service.open(id).catch(quiet(id, 'opening the mailbox'));
    });
    ctx.protocol.register(closeMessage);
    ctx.protocol.on(closeMessage, (conn) => {
      const id = conn.session.characterId;
      if (id !== null) service.close(id);
    });

    // A mailbox (Review D7): the player chose the `mail` button of an NPC that offers it.
    ctx.events.on(standardEvents.npcInteracted, ({ characterId, role }) => {
      if (role !== 'mail') return;
      service.open(characterId, true).catch(quiet(characterId, 'opening the mailbox'));
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) => {
      service
        .entered(characterId)
        .catch((err: unknown) =>
          ctx.log.error('mail on entering the world failed', { characterId, err: String(err) }),
        );
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    // A new map leaves the mailbox behind.
    ctx.events.on(standardEvents.mapChanged, ({ characterId }) => service.close(characterId));
    ctx.events.on(coreEvents.contentActivated, () => {
      for (const id of service.openIds()) void service.send(id);
    });
    // The daily reset is the clock for expiry.
    ctx.events.on(coreEvents.resetDaily, ({ boundary }) => {
      service
        .expire(boundary)
        .catch((err: unknown) => ctx.log.error('mail expiry failed', { err: String(err) }));
    });
    // Sent with emitAndWait: the sender keeps the character until these succeed.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.purgeCharacter(characterId),
    );

    const refuse = (err: unknown): never => {
      const why = service.refusalOf(err);
      if (why) throw new Error(ctx.strings.t(why.key, why.params), { cause: err });
      throw err;
    };
    const playerOf = (character: number | undefined, caller: Caller): number => {
      const id = character ?? caller.script?.characterId ?? undefined;
      if (id === undefined) throw new Error('character is required');
      return id;
    };

    // Send mail (design 2.22): an event or a GM mails a template to a player. Its gold and
    // items are made when the player takes them.
    ctx.commands.register({
      name: 'mail.send',
      description:
        'Sends a system mail from a template (its gold and items wait in the mailbox); in an event, to the player',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.mail',
      params: z.object({
        template: z.string().min(1),
        character: z.number().int().positive().optional(),
        request: z.string().max(MAX_REQUEST).optional(),
      }),
      run: async ({ template, character, request }, caller: Caller) => {
        const id = playerOf(character, caller);
        try {
          const sent = await service.sendSystem({
            recipient: id,
            template,
            ...(request ? { request } : {}),
            source: caller.kind,
          });
          return `mail ${sent.id} ${sent.repeated ? 'sent before' : sent.queued ? 'waits for room' : 'sent'} to ${id}`;
        } catch (err) {
          return refuse(err);
        }
      },
    });
    // Open mailbox (design 2.22): an event opens the mailbox for the run's player.
    ctx.commands.register({
      name: 'mail.open',
      description: 'Opens the mailbox for a character in the world; in an event, the player’s',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.mail',
      params: z.object({ character: z.number().int().positive().optional() }),
      run: async ({ character }, caller: Caller) => {
        const id = playerOf(character, caller);
        try {
          await service.open(id, true);
        } catch (err) {
          return refuse(err);
        }
        return `mailbox open for ${id}`;
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);

    // Mail never crosses sides (owner, faction-separation).
    const factions = ctx.modules.api<FactionsApi>('factions');
    if (factions) {
      runtime.undo.push(
        runtime.service.addSendCheck('factions', (from, to) =>
          factions.allows(from, to, 'mail') ? undefined : 'factions.error.other_side',
        ),
      );
    }

    // The mailbox's role (B6.4): an NPC that lists it shows a Mailbox button.
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'mail',
          module: 'mail',
          label: 'mail.role.mail',
          params: z.object({}).strict(),
        }),
      );
    }
    // A reward the bag has no room for goes by mail (Review D9): inventory's level gifts
    // first; quests and dungeons send theirs through `sendSystem` the same way.
    const inventory = ctx.modules.api<InventoryApi>('inventory')!;
    runtime.undo.push(
      inventory.overflow.register('mail', async ({ characterId, stacks, reason, tx }) => {
        await runtime.service.sendSystem(
          {
            recipient: characterId,
            subject: 'mail.gift.subject',
            body: 'mail.gift.body',
            items: stacks,
            source: reason,
          },
          { tx },
        );
        return true;
      }),
    );
    runtime.undo.push(
      ctx.jobs.every('mail.notify', NOTIFY_MS, () => runtime.service.notify().then(() => {})),
      ctx.jobs.every('mail.sweep', 60_000, () => runtime.service.sweepRequests()),
      ctx.jobs.every('mail.items', 15_000, () => runtime.service.sweepItems().then(() => {})),
    );
    // Resets missed while the server was down.
    runtime.service
      .expire()
      .catch((err: unknown) => ctx.log.error('mail expiry at start failed', { err: String(err) }));
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});

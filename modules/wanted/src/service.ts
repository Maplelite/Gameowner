import type { Connection, MessageDef, ModuleContext } from '@mmorpg/sdk';
import { CharacterFailure, type CharactersApi } from '@mmorpg/module-characters';
import type { MailApi } from '@mmorpg/module-mail';
import type { PartiesApi } from '@mmorpg/module-parties';
import type { PvpApi } from '@mmorpg/module-pvp';
import { boardMessage, noticeMessage } from './messages.js';
import type { WantedSettings } from './settings.js';

export class WantedFailure extends Error {
  constructor(
    readonly code: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

/**
 * The wanted board (B8.2c; owner, 18 November): at a board NPC a player posts a bounty of at
 * least `minGold` on someone who killed them in PvP in the last `windowHours`; the gold is taken
 * at once. Whoever defeats the target in PvP next (not a poster, nor anyone in the target's party)
 * collects every bounty on them by mail, less the gold tax. Unclaimed after `hours`, a bounty goes
 * back to its poster by mail, less the tax.
 */
export class WantedService {
  private readonly open = new Set<number>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => WantedSettings,
  ) {}

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }
  private pvp(): PvpApi {
    return this.ctx.modules.api<PvpApi>('pvp')!;
  }
  private mail(): MailApi {
    return this.ctx.modules.api<MailApi>('mail')!;
  }

  async opened(characterId: number): Promise<void> {
    if (!this.settings().enabled) throw new WantedFailure('off');
    this.open.add(characterId);
    await this.sendBoard(characterId);
  }

  closed(characterId: number): void {
    if (!this.open.delete(characterId)) return;
    this.sendTo(characterId, boardMessage, {
      open: false,
      minGold: 0,
      hours: 0,
      taxRate: 0,
      rows: [],
      killers: [],
    });
  }

  left(characterId: number): void {
    this.open.delete(characterId);
  }

  private async nameOf(id: number): Promise<string> {
    return (await this.chars().service.get(id))?.name ?? '';
  }

  async sendBoard(characterId: number): Promise<void> {
    const s = this.settings();
    const rows = await this.ctx.db.query<{
      target_id: string;
      total: string;
      n: string;
      mine: string;
      left: number;
    }>(
      `SELECT target_id, sum(gold) AS total, count(*) AS n,
              coalesce(sum(gold) FILTER (WHERE character_id = $1), 0) AS mine,
              greatest(0, extract(epoch FROM min(ends_at) - now()))::int AS left
         FROM wanted_bounties WHERE status = 'active' AND ends_at > now()
        GROUP BY target_id ORDER BY sum(gold) DESC LIMIT 50`,
      [characterId],
    );
    const killers = await this.pvp().recentKillers(characterId, 10, s.windowHours);
    this.sendTo(characterId, boardMessage, {
      open: true,
      minGold: Math.min(s.minGold, 0xffffffff),
      hours: s.hours,
      taxRate: Math.round(this.chars().gold.tax(1_000_000) / 100),
      rows: await Promise.all(
        rows.map(async (r) => ({
          name: await this.nameOf(Number(r.target_id)),
          total: Number(r.total),
          bounties: Number(r.n),
          mine: Number(r.mine),
          left: r.left,
        })),
      ),
      killers: await Promise.all(killers.map((k) => this.nameOf(k))),
    });
  }

  /** Posts a bounty; the gold is taken now. */
  async post(characterId: number, name: string, gold: number): Promise<number> {
    const s = this.settings();
    if (!s.enabled) throw new WantedFailure('off');
    if (!this.open.has(characterId)) throw new WantedFailure('closed');
    if (!Number.isSafeInteger(gold) || gold < s.minGold || gold > s.maxGold) {
      throw new WantedFailure('gold', { min: s.minGold });
    }
    const target = await this.chars().service.findByName(name.trim());
    if (!target) throw new WantedFailure('who', { name });
    const killers = await this.pvp().recentKillers(characterId, 50, s.windowHours);
    if (!killers.includes(target.id))
      throw new WantedFailure('not_killer', { hours: s.windowHours });
    let id = 0;
    try {
      await this.ctx.db.transaction(async (tx) => {
        await this.chars().gold.change(characterId, -gold, 'wanted_post', tx);
        const [row] = await tx.query<{ id: string }>(
          `INSERT INTO wanted_bounties (character_id, target_id, gold, ends_at)
           VALUES ($1, $2, $3, now() + make_interval(hours => $4)) RETURNING id`,
          [characterId, target.id, gold, s.hours],
        );
        id = Number(row!.id);
      });
    } catch (err) {
      if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
        throw new WantedFailure('not_enough_gold');
      }
      throw err;
    }
    this.ctx.log.info('wanted: bounty posted', { characterId, target: target.id, gold });
    this.notice(characterId, 'wanted.notice.posted', {
      gold: gold.toLocaleString('en-US'),
      name: target.name,
    });
    await this.sendBoard(characterId);
    return id;
  }

  /** A PvP kill: the killer collects every bounty on the victim it may collect. */
  async killed(killerId: number, victimId: number): Promise<void> {
    if (!this.settings().enabled) return;
    const party = this.ctx.modules.api<PartiesApi>('parties')?.partyOf(victimId);
    if (party?.members.includes(killerId)) return;
    const victim = await this.nameOf(victimId);
    let total = 0;
    let taxed = 0;
    await this.ctx.db.transaction(async (tx) => {
      const rows = await tx.query<{ id: string; gold: string }>(
        `UPDATE wanted_bounties SET status = 'collected', collector_id = $2, closed_at = now()
          WHERE target_id = $1 AND status = 'active' AND ends_at > now() AND character_id <> $2
          RETURNING id, gold`,
        [victimId, killerId],
      );
      if (rows.length === 0) return;
      total = rows.reduce((n, r) => n + Number(r.gold), 0);
      taxed = this.chars().gold.tax(total);
      await this.mail().sendSystem(
        {
          recipient: killerId,
          sender: 'wanted.mail.sender',
          subject: 'wanted.mail.collected.subject',
          body: 'wanted.mail.collected.body',
          params: { name: victim, gold: total, tax: taxed, get: total - taxed },
          gold: total - taxed,
          request: `wanted:collect:${rows.map((r) => r.id).join(',')}`,
          source: 'wanted',
        },
        { tx },
      );
    });
    if (total > 0) {
      this.ctx.log.info('wanted: bounties collected', { killerId, victimId, total, tax: taxed });
      this.notice(killerId, 'wanted.notice.collected', {
        gold: (total - taxed).toLocaleString('en-US'),
        name: victim,
      });
    }
  }

  /** Bounties past their time go back to their posters, less the tax. */
  async sweep(): Promise<void> {
    const due = await this.ctx.db.query<{ id: string }>(
      "SELECT id FROM wanted_bounties WHERE status = 'active' AND ends_at <= now() ORDER BY id LIMIT 100",
    );
    for (const { id } of due) {
      try {
        await this.ctx.db.transaction(async (tx) => {
          const [b] = await tx.query<{ character_id: string; target_id: string; gold: string }>(
            `UPDATE wanted_bounties SET status = 'returned', closed_at = now()
              WHERE id = $1 AND status = 'active' RETURNING character_id, target_id, gold`,
            [id],
          );
          if (!b) return;
          const gold = Number(b.gold);
          const tax = this.chars().gold.tax(gold);
          await this.mail().sendSystem(
            {
              recipient: Number(b.character_id),
              sender: 'wanted.mail.sender',
              subject: 'wanted.mail.returned.subject',
              body: 'wanted.mail.returned.body',
              params: { name: await this.nameOf(Number(b.target_id)), tax, get: gold - tax },
              gold: gold - tax,
              request: `wanted:return:${id}`,
              source: 'wanted',
            },
            { tx },
          );
        });
      } catch (err) {
        this.ctx.log.error('wanted: a bounty did not go back', { id, err: String(err) });
      }
    }
    await this.ctx.db.query(
      "DELETE FROM wanted_bounties WHERE status <> 'active' AND closed_at < now() - interval '30 days'",
    );
  }

  /** A purged character: bounties it posted or that name it go (their gold with them). */
  async purged(characterId: number): Promise<void> {
    await this.ctx.db.query(
      'DELETE FROM wanted_bounties WHERE character_id = $1 OR target_id = $1 OR collector_id = $1',
      [characterId],
    );
  }

  async handle(characterId: number, action: () => Promise<unknown> | unknown): Promise<void> {
    try {
      await action();
    } catch (err) {
      if (err instanceof WantedFailure) {
        this.notice(characterId, `wanted.error.${err.code}`, err.params, true);
        return;
      }
      this.ctx.log.error('a wanted board action failed', { characterId, err: String(err) });
      this.notice(characterId, 'wanted.error.failed', {}, true);
    }
  }

  notice(
    characterId: number,
    messageKey: string,
    params: Record<string, string | number>,
    refused = false,
  ) {
    this.sendTo(characterId, noticeMessage, {
      messageKey,
      refused,
      params: Object.entries(params).map(([key, value]) => ({ key, value: String(value) })),
    });
  }

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    const conn: Connection | undefined = this.ctx.connections
      .list()
      .find((c) => c.session.characterId === characterId && c.view !== null);
    conn?.send(def, payload);
  }
}

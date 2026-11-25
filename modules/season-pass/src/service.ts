import type { ModuleContext, Transaction } from '@mmorpg/sdk';
import { InventoryFailure, type InventoryApi } from '@mmorpg/module-inventory';
import { questDefs } from '@mmorpg/module-quests';
import { levelOf, passQuests, rewards, seasons, seasonSpan, type Season } from './content.js';
import { stateMessage } from './messages.js';
import type { SeasonPassSettings } from './settings.js';

/** Why a reward was refused: a string key, `season-pass.error.<code>`. */
export class PassFailure extends Error {
  constructor(readonly code: 'no_season' | 'points' | 'taken' | 'bag_full' | 'gone') {
    super(code);
  }
}

interface Progress {
  exp: number;
  spent: number;
  playDay: string | null;
  playExp: number;
}

const today = (at: number) => new Date(at).toISOString().slice(0, 10);

/**
 * The seasonal pass (owner, 18 November): free for everyone; pass EXP from the season's quests
 * and a little from play (capped each day); each level gives points to spend on any reward on the
 * season's list; a new season, with its own theme and list, every two months.
 */
export class SeasonPassService {
  private readonly open = new Set<number>();
  private readonly tellers = new Set<
    (id: number, key: string, params: Record<string, string | number>) => void
  >();
  private clock: () => number = Date.now;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => SeasonPassSettings,
  ) {}

  /** The time now (tests set their own clock). */
  now(): number {
    return this.clock();
  }
  setClock(clock: () => number = Date.now): void {
    this.clock = clock;
  }

  /** The season running now, if any (the latest to start, should two meet). */
  season(at = this.now()): Season | undefined {
    if (!this.settings().enabled) return undefined;
    let best: Season | undefined;
    for (const s of this.ctx.content.snapshot().all(seasons).values()) {
      const { from, to } = seasonSpan(s);
      if (at >= from && at < to && (!best || from > seasonSpan(best).from)) best = s;
    }
    return best;
  }

  /** Listens for a character's pass news (chat shows it as a line). */
  onNotice(
    fn: (id: number, key: string, params: Record<string, string | number>) => void,
  ): () => void {
    this.tellers.add(fn);
    return () => this.tellers.delete(fn);
  }

  private inv(): InventoryApi {
    return this.ctx.modules.api<InventoryApi>('inventory')!;
  }

  private async progress(characterId: number, seasonId: number): Promise<Progress> {
    const [row] = await this.ctx.db.query<{
      exp: number;
      spent: number;
      play_day: string | null;
      play_exp: number;
    }>(
      `SELECT exp, spent, to_char(play_day, 'YYYY-MM-DD') AS play_day, play_exp
       FROM season_pass_progress WHERE character_id = $1 AND season_id = $2`,
      [characterId, seasonId],
    );
    return {
      exp: row?.exp ?? 0,
      spent: row?.spent ?? 0,
      playDay: row?.play_day ?? null,
      playExp: row?.play_exp ?? 0,
    };
  }

  /** The points a character has to spend this season. */
  points(season: Season, p: Progress): number {
    return levelOf(season, p.exp) * season.points - p.spent;
  }

  /**
   * Gives pass EXP. `play` (monsters, crafting) is held to the day's cap; quests are not. Tells
   * the character when it reaches a new level.
   */
  async gain(characterId: number, amount: number, play: boolean): Promise<number> {
    const season = this.season();
    if (!season || amount <= 0) return 0;
    const day = today(this.now());
    const before = await this.progress(characterId, season.id);
    let give = amount;
    if (play) {
      const used = before.playDay === day ? before.playExp : 0;
      give = Math.max(0, Math.min(amount, this.settings().playCap - used));
      if (give === 0) return 0;
    }
    await this.ctx.db.query(
      `INSERT INTO season_pass_progress (character_id, season_id, exp, play_day, play_exp)
       VALUES ($1, $2, $3, $4::date, $5)
       ON CONFLICT (character_id, season_id) DO UPDATE SET
         exp = season_pass_progress.exp + $3,
         play_exp = CASE WHEN season_pass_progress.play_day = $4::date
           THEN season_pass_progress.play_exp + $5 ELSE $5 END,
         play_day = $4::date`,
      [characterId, season.id, give, day, play ? give : 0],
    );
    const level = levelOf(season, before.exp + give);
    if (level > levelOf(season, before.exp)) {
      const after = await this.progress(characterId, season.id);
      const points = this.points(season, after);
      const key = points === 1 ? 'season-pass.level_up_one' : 'season-pass.level_up';
      for (const fn of this.tellers) fn(characterId, key, { level, points });
    }
    if (this.open.has(characterId)) await this.send(characterId);
    return give;
  }

  /** A quest done: its pass EXP, if it gives some in this season. */
  async questDone(characterId: number, questId: number): Promise<void> {
    const season = this.season();
    const q = this.ctx.content.snapshot().get(passQuests, questId);
    if (!season || !q || (q.season !== 0 && q.season !== season.id)) return;
    await this.gain(characterId, q.exp, false);
  }

  /** Spends points on a reward: the item goes to the bag with the points, or nothing happens. */
  async buy(characterId: number, rewardId: number, request: string): Promise<void> {
    const season = this.season();
    if (!season) throw new PassFailure('no_season');
    const reward = this.ctx.content.snapshot().get(rewards, rewardId);
    if (!reward || reward.season !== season.id) throw new PassFailure('gone');
    try {
      await this.ctx.db.transaction(async (tx: Transaction) => {
        await tx.query(
          `INSERT INTO season_pass_progress (character_id, season_id) VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [characterId, season.id],
        );
        const [p] = await tx.query<{ exp: number; spent: number }>(
          `SELECT exp, spent FROM season_pass_progress
           WHERE character_id = $1 AND season_id = $2 FOR UPDATE`,
          [characterId, season.id],
        );
        const [claim] = await tx.query<{ count: number }>(
          `SELECT count FROM season_pass_claims
           WHERE character_id = $1 AND season_id = $2 AND reward_id = $3`,
          [characterId, season.id, reward.id],
        );
        if (reward.times > 0 && (claim?.count ?? 0) >= reward.times) throw new PassFailure('taken');
        const have = levelOf(season, p!.exp) * season.points - p!.spent;
        if (have < reward.cost) throw new PassFailure('points');
        await tx.query(
          'UPDATE season_pass_progress SET spent = spent + $3 WHERE character_id = $1 AND season_id = $2',
          [characterId, season.id, reward.cost],
        );
        await tx.query(
          `INSERT INTO season_pass_claims (character_id, season_id, reward_id, count)
           VALUES ($1, $2, $3, 1)
           ON CONFLICT (character_id, season_id, reward_id) DO UPDATE SET
             count = season_pass_claims.count + 1`,
          [characterId, season.id, reward.id],
        );
        await this.inv().add(
          characterId,
          [
            {
              item: reward.item,
              quantity: reward.quantity,
              ...(reward.bound ? { bound: true, boundAccount: false } : {}),
            },
          ],
          {
            tx,
            reason: 'season-pass',
            other: 'season-pass',
            request: `season-pass:${request}`,
          },
        );
      });
    } catch (err) {
      if (err instanceof InventoryFailure && err.code === 'bag_full') {
        throw new PassFailure('bag_full');
      }
      throw err;
    }
    await this.inv().changed(characterId);
    await this.send(characterId);
  }

  setOpen(characterId: number, open: boolean): Promise<void> {
    if (open) this.open.add(characterId);
    else this.open.delete(characterId);
    return this.send(characterId);
  }

  left(characterId: number): void {
    this.open.delete(characterId);
  }

  /** The window's state for a character (with a refusal's key, when there is one). */
  async view(characterId: number, error = '') {
    const season = this.season();
    const s = this.settings();
    const base = {
      open: this.open.has(characterId),
      season: { id: 0, name: '', endsAt: 0, levels: 0, levelExp: 0, points: 0 },
      exp: 0,
      level: 0,
      points: 0,
      playToday: 0,
      playCap: s.playCap,
      rewards: [] as {
        id: number;
        item: number;
        name: string;
        icon: string;
        quantity: number;
        cost: number;
        times: number;
        taken: number;
      }[],
      quests: [] as { quest: number; name: string; repeat: string; exp: number }[],
      error,
    };
    if (!season) return base;
    const p = await this.progress(characterId, season.id);
    const claims = await this.ctx.db.query<{ reward_id: number; count: number }>(
      'SELECT reward_id, count FROM season_pass_claims WHERE character_id = $1 AND season_id = $2',
      [characterId, season.id],
    );
    const taken = new Map(claims.map((c) => [c.reward_id, c.count]));
    const snap = this.ctx.content.snapshot();
    const list = [...snap.all(rewards).values()]
      .filter((r) => r.season === season.id)
      .sort((a, b) => a.cost - b.cost || a.id - b.id);
    const views = new Map(
      this.inv()
        .itemViews(list.map((r) => r.item))
        .map((v) => [v.id, v]),
    );
    return {
      ...base,
      season: {
        id: season.id,
        name: season.name,
        endsAt: seasonSpan(season).to,
        levels: season.levels,
        levelExp: season.level_exp,
        points: season.points,
      },
      exp: p.exp,
      level: levelOf(season, p.exp),
      points: this.points(season, p),
      playToday: p.playDay === today(this.now()) ? p.playExp : 0,
      rewards: list.map((r) => ({
        id: r.id,
        item: r.item,
        name: views.get(r.item)?.name ?? '',
        icon: views.get(r.item)?.icon ?? '',
        quantity: r.quantity,
        cost: r.cost,
        times: r.times,
        taken: taken.get(r.id) ?? 0,
      })),
      quests: [...snap.all(passQuests).values()]
        .filter((q) => q.season === 0 || q.season === season.id)
        .flatMap((q) => {
          const def = snap.get(questDefs, q.quest);
          return def ? [{ quest: q.quest, name: def.name, repeat: def.repeat, exp: q.exp }] : [];
        }),
    };
  }

  async send(characterId: number, error = ''): Promise<void> {
    const conn = this.ctx.connections.list().find((c) => c.session.characterId === characterId);
    if (!conn) return;
    conn.send(stateMessage, await this.view(characterId, error));
  }

  /** A deleted character's progress goes (B3.2b). */
  async purge(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM season_pass_progress WHERE character_id = $1', [
      characterId,
    ]);
    await this.ctx.db.query('DELETE FROM season_pass_claims WHERE character_id = $1', [
      characterId,
    ]);
  }
}

import type { Http, HttpReply } from '@mmorpg/sdk';

/**
 * The website's rankings (owner, 17 November: "finish ranks on website"; issues item 16, B7.13,
 * docs/site-redesign.md "Rankings"): public boards of the game's characters, read straight from the
 * modules' tables, 10 to a page, with a name search and, when signed in, the player's own
 * characters and their rank on the board. A board whose module is not in this game answers empty.
 * Deleted characters and test-play characters never show.
 */

export interface RankingsHost {
  http: Http;
  query<R extends Record<string, unknown>>(sql: string, params?: unknown[]): Promise<R[]>;
  /** The names of a content type's rows by id (jobs, professions, sides). */
  names(typeId: string): Map<string, string>;
  /** Whether a table exists in this game (a module may be off). */
  hasTable(name: string): Promise<boolean>;
}

const PAGE = 10;

/** Each board: the tables it needs and the score (a SQL expression over `c`, the character). */
const BOARDS: Record<string, { needs: string[]; score: string; label: string; join?: string }> = {
  level: { needs: [], score: 'c.level * 1000000000::bigint + c.exp', label: 'Level' },
  fame: { needs: [], score: 'c.fame', label: 'Fame' },
  honor: {
    needs: ['pvp_honor'],
    score: 'COALESCE(h.honor, 0)',
    join: 'LEFT JOIN pvp_honor h ON h.character_id = c.id',
    label: 'Honor',
  },
  pk: {
    needs: ['pvp_kills'],
    score: '(SELECT count(*) FROM pvp_kills k WHERE k.killer_id = c.id)',
    label: 'Players defeated',
  },
  quests: {
    needs: ['character_quests'],
    score:
      "(SELECT count(*) FROM character_quests q WHERE q.character_id = c.id AND q.status = 'complete')",
    label: 'Quests done',
  },
  professions: {
    needs: ['crafting_progress'],
    score:
      '(SELECT COALESCE(sum(p.level), 0) FROM crafting_progress p WHERE p.character_id = c.id)',
    label: 'Profession levels',
  },
};

const json = (body: unknown, status = 200): HttpReply => ({
  status,
  body,
  headers: { 'cache-control': 'no-store' },
});

const text = (v: unknown, max: number) =>
  (Array.isArray(v) ? v[0] : typeof v === 'string' ? v : '')?.trim().slice(0, max) ?? '';

export function registerRankings(host: RankingsHost): void {
  host.http.route({
    method: 'GET',
    path: '/rankings',
    rateLimit: { perSecond: 4, burst: 40 },
    handler: async (req) => {
      const board = text(req.query.board, 20) || 'level';
      const page = Math.max(1, Math.min(1000, Number.parseInt(text(req.query.page, 6), 10) || 1));
      const search = text(req.query.q, 30);
      const job = Number.parseInt(text(req.query.job, 9), 10);
      const jobs = host.names('classes.job');
      if (board === 'guilds') return json(await guildBoard(host, page, search));
      const def = BOARDS[board];
      if (!def) return json({ error: 'No such board.', code: 'board' }, 400);
      for (const t of def.needs) {
        if (!(await host.hasTable(t))) {
          return json({ board, label: def.label, rows: [], total: 0, page, mine: [], jobs: [] });
        }
      }
      const guilds = await host.hasTable('guilds_defs');
      const where = ['c.deleted_at IS NULL', 'NOT c.test_play'];
      const params: unknown[] = [];
      if (Number.isFinite(job)) {
        params.push(job);
        where.push(`c.job_id = $${params.length}`);
      }
      const ranked = `
        SELECT c.id, c.name, c.level, c.job_id, c.account_id,
               ${guilds ? 'g.name' : 'NULL'} AS guild,
               ${def.score} AS score,
               rank() OVER (ORDER BY ${def.score} DESC, c.id) AS place
        FROM characters c
        ${def.join ?? ''}
        ${guilds ? 'LEFT JOIN guilds_defs g ON g.id = c.guild_id' : ''}
        WHERE ${where.join(' AND ')}`;
      const searchParams = [...params];
      let filter = '';
      if (search) {
        searchParams.push(`%${search.replace(/[\\%_]/g, (m: string) => `\\${m}`)}%`);
        filter = `WHERE name ILIKE $${searchParams.length}`;
      }
      const rows = await host.query<Row>(
        `SELECT * FROM (${ranked}) r ${filter} ORDER BY place, id LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
        searchParams,
      );
      const [counted] = await host.query<{ total: string }>(
        `SELECT count(*) AS total FROM (${ranked}) r ${filter}`,
        searchParams,
      );
      let mine: Row[] = [];
      const account = req.session?.accountId;
      if (account) {
        params.push(account);
        mine = await host.query<Row>(
          `SELECT * FROM (${ranked}) r WHERE account_id = $${params.length} ORDER BY place`,
          params,
        );
      }
      const show = (r: Row) => ({
        place: Number(r.place),
        name: r.name,
        level: r.level,
        job: (r.job_id !== null && jobs.get(String(r.job_id))) || 'Beginner',
        guild: r.guild,
        value: board === 'level' ? r.level : Number(r.score),
      });
      return json({
        board,
        label: def.label,
        page,
        total: Number(counted?.total ?? 0),
        rows: rows.map(show),
        mine: mine.map(show),
        jobs: [...jobs].map(([id, name]) => ({ id: Number(id), name })),
      });
    },
  });
}

interface Row extends Record<string, unknown> {
  id: number;
  name: string;
  level: number;
  job_id: number | null;
  guild: string | null;
  score: string | number;
  place: string | number;
}

async function guildBoard(host: RankingsHost, page: number, search: string) {
  if (!(await host.hasTable('guilds_defs'))) {
    return { board: 'guilds', label: 'Guild points', rows: [], total: 0, page, mine: [], jobs: [] };
  }
  const params: unknown[] = [];
  let filter = '';
  if (search) {
    params.push(`%${search.replace(/[\\%_]/g, (m: string) => `\\${m}`)}%`);
    filter = `WHERE name ILIKE $1`;
  }
  const ranked = `
    SELECT d.id, d.name, d.points,
           (SELECT count(*) FROM guilds_members m WHERE m.guild_id = d.id) AS members,
           rank() OVER (ORDER BY d.points DESC, d.id) AS place
    FROM guilds_defs d`;
  const rows = await host.query<{ name: string; points: number; members: string; place: string }>(
    `SELECT * FROM (${ranked}) r ${filter} ORDER BY place, id LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
    params,
  );
  const [counted] = await host.query<{ total: string }>(
    `SELECT count(*) AS total FROM (${ranked}) r ${filter}`,
    params,
  );
  return {
    board: 'guilds',
    label: 'Guild points',
    page,
    total: Number(counted?.total ?? 0),
    rows: rows.map((r) => ({
      place: Number(r.place),
      name: r.name,
      members: Number(r.members),
      value: r.points,
    })),
    mine: [],
    jobs: [],
  };
}

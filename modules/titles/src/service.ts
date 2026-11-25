import type { ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { PvpApi } from '@mmorpg/module-pvp';
import type { QuestsApi } from '@mmorpg/module-quests';
import type { CraftingApi } from '@mmorpg/module-crafting';
import { titleDefs, type TitleDef } from './content.js';
import { stateMessage } from './messages.js';
import type { TitlesSettings } from './settings.js';

/** A place on a board: a character and its score, best first. */
interface Place {
  id: number;
  score: number;
}

/**
 * Titles (C5, owner, 18 November): board titles go to a board's top places and are checked each
 * day (lost on dropping out); achievement and given titles are kept for good. A character shows
 * one earned title under its name, or none.
 */
export class TitlesService {
  /** Online characters' earned titles and the one shown (0: none). */
  private readonly held = new Map<number, { earned: Set<number>; shown: number }>();
  private readonly tellers = new Set<
    (id: number, key: string, params: Record<string, string | number>) => void
  >();
  private readonly changers = new Set<() => void>();
  /** The daily reset the boards were last checked at. */
  private boardsAt = 0;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => TitlesSettings,
  ) {}

  defs(): TitleDef[] {
    return [...this.ctx.content.snapshot().all(titleDefs).values()];
  }

  private def(id: number): TitleDef | undefined {
    return this.ctx.content.snapshot().get(titleDefs, id);
  }

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  /** Listens for a shown title changing (players reads the name tags' facts again). */
  onChange(fn: () => void): () => void {
    this.changers.add(fn);
    return () => this.changers.delete(fn);
  }

  private changed(): void {
    for (const fn of this.changers) fn();
  }

  /** Listens for a character's title news (chat shows it as a line). */
  onNotice(
    fn: (id: number, key: string, params: Record<string, string | number>) => void,
  ): () => void {
    this.tellers.add(fn);
    return () => this.tellers.delete(fn);
  }

  private tell(id: number, key: string, params: Record<string, string | number>): void {
    for (const fn of this.tellers) fn(id, key, params);
  }

  /** The titles a character has earned (ids), from the database. */
  async earned(characterId: number): Promise<number[]> {
    const rows = await this.ctx.db.query<{ title_id: number }>(
      'SELECT title_id FROM titles_earned WHERE character_id = $1 ORDER BY at, title_id',
      [characterId],
    );
    return rows.map((r) => r.title_id);
  }

  /** The title a character shows (0: none). */
  async shown(characterId: number): Promise<number> {
    const [row] = await this.ctx.db.query<{ title_id: number }>(
      'SELECT title_id FROM titles_shown WHERE character_id = $1',
      [characterId],
    );
    return row?.title_id ?? 0;
  }

  /** Gives a character a title; true when it is new. Tells the character. */
  async grant(characterId: number, titleId: number): Promise<boolean> {
    const def = this.def(titleId);
    if (!def || !this.settings().enabled) return false;
    const rows = await this.ctx.db.query(
      `INSERT INTO titles_earned (character_id, title_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING title_id`,
      [characterId, titleId],
    );
    if (rows.length === 0) return false;
    this.held.get(characterId)?.earned.add(titleId);
    this.tell(characterId, 'titles.earned', { title: def.name });
    this.send(characterId);
    return true;
  }

  /** Takes a title back (a board title lost); the shown title goes with it. */
  async revoke(characterId: number, titleId: number): Promise<void> {
    const rows = await this.ctx.db.query(
      'DELETE FROM titles_earned WHERE character_id = $1 AND title_id = $2 RETURNING title_id',
      [characterId, titleId],
    );
    if (rows.length === 0) return;
    await this.ctx.db.query('DELETE FROM titles_shown WHERE character_id = $1 AND title_id = $2', [
      characterId,
      titleId,
    ]);
    const h = this.held.get(characterId);
    if (h) {
      h.earned.delete(titleId);
      if (h.shown === titleId) {
        h.shown = 0;
        this.changed();
      }
    }
    const def = this.def(titleId);
    if (def) this.tell(characterId, 'titles.lost', { title: def.name });
    this.send(characterId);
  }

  /** Shows an earned title under the character's name, or none (0). */
  async show(characterId: number, titleId: number): Promise<void> {
    if (titleId !== 0) {
      const mine = await this.earned(characterId);
      if (!mine.includes(titleId) || !this.def(titleId)) return;
      await this.ctx.db.query(
        `INSERT INTO titles_shown (character_id, title_id) VALUES ($1, $2)
         ON CONFLICT (character_id) DO UPDATE SET title_id = $2`,
        [characterId, titleId],
      );
    } else {
      await this.ctx.db.query('DELETE FROM titles_shown WHERE character_id = $1', [characterId]);
    }
    const h = this.held.get(characterId);
    if (h) h.shown = titleId;
    this.changed();
    this.send(characterId);
  }

  /** The name tag's title line: the shown title's name, if it is still earned. */
  fact(characterId: number): string | undefined {
    const h = this.held.get(characterId);
    if (!h || !h.shown || !h.earned.has(h.shown) || !this.settings().enabled) return undefined;
    return this.def(h.shown)?.name;
  }

  /** Its colour (#rrggbb), when the title has one. */
  colorFact(characterId: number): string | undefined {
    const h = this.held.get(characterId);
    if (!h?.shown || !this.fact(characterId)) return undefined;
    return this.def(h.shown)?.color || undefined;
  }

  /** A character entered the world: its titles are loaded, achievements caught up, and sent. */
  async entered(characterId: number): Promise<void> {
    const [earned, shown] = await Promise.all([this.earned(characterId), this.shown(characterId)]);
    this.held.set(characterId, { earned: new Set(earned), shown });
    this.changed();
    const c = await this.chars().service.get(characterId);
    if (c) await this.leveled(characterId, c.level);
    await this.questsChanged(characterId);
    this.send(characterId);
  }

  left(characterId: number): void {
    this.held.delete(characterId);
  }

  /** A level reached: its level titles. */
  async leveled(characterId: number, level: number): Promise<void> {
    for (const d of this.defs()) {
      if (d.rule === 'level' && d.value > 0 && level >= d.value)
        await this.grant(characterId, d.id);
    }
  }

  /** A quest done: the titles for that quest and for a number of quests. */
  async questsChanged(characterId: number, questId?: number): Promise<void> {
    const defs = this.defs();
    if (questId !== undefined) {
      for (const d of defs) {
        if (d.rule === 'quest' && d.value === questId) await this.grant(characterId, d.id);
      }
    }
    const counts = defs.filter((d) => d.rule === 'quests' && d.value > 0);
    if (counts.length === 0) return;
    const quests = this.ctx.modules.api<QuestsApi>('quests');
    if (!quests) return;
    const done = await quests.doneCount(characterId);
    for (const d of counts) if (done >= d.value) await this.grant(characterId, d.id);
  }

  /** A monster defeated: its boss titles for every character with a share. */
  async killed(mob: number, characters: readonly number[]): Promise<void> {
    for (const d of this.defs()) {
      if (d.rule !== 'boss' || d.value !== mob) continue;
      for (const id of characters) await this.grant(id, d.id);
    }
  }

  /** A board's top places, deleted characters left out. */
  private async top(def: TitleDef): Promise<Place[]> {
    const n = def.top;
    // A few more than needed, as some may be deleted characters.
    const more = n + 20;
    let rows: Place[] = [];
    const chars = this.chars();
    switch (def.board) {
      case 'level':
        rows = await chars.ranks.top('level', more);
        break;
      case 'class':
        if (def.job === null) return [];
        rows = await chars.ranks.top('level', more, def.job);
        break;
      case 'fame':
        rows = await chars.ranks.top('fame', more);
        break;
      case 'honor':
      case 'pk':
        rows = (await this.ctx.modules.api<PvpApi>('pvp')?.top(def.board, more)) ?? [];
        break;
      case 'quests':
        rows = (await this.ctx.modules.api<QuestsApi>('quests')?.top(more)) ?? [];
        break;
      case 'professions':
        rows = (await this.ctx.modules.api<CraftingApi>('crafting')?.top(more)) ?? [];
        break;
    }
    const out: Place[] = [];
    for (const r of rows) {
      if (out.length >= n) break;
      if (r.score <= 0) continue;
      if (await chars.service.get(r.id)) out.push(r);
    }
    return out;
  }

  /**
   * Checks every board title (each day, and at start): the top places earn it, and those no
   * longer there lose it.
   */
  async checkBoards(): Promise<void> {
    if (!this.settings().enabled) return;
    for (const def of this.defs().filter((d) => d.rule === 'board')) {
      const top = new Set((await this.top(def)).map((p) => p.id));
      const holders = await this.ctx.db.query<{ character_id: number }>(
        'SELECT character_id FROM titles_earned WHERE title_id = $1',
        [def.id],
      );
      for (const h of holders) {
        if (!top.has(h.character_id)) await this.revoke(h.character_id, def.id);
      }
      for (const id of top) await this.grant(id, def.id);
    }
  }

  /** Checks the boards when a new day has started since the last check. */
  async daily(): Promise<void> {
    const day = this.ctx.resetClock.lastDaily().getTime();
    if (day === this.boardsAt) return;
    this.boardsAt = day;
    await this.checkBoards();
  }

  /** The character's titles for its window. */
  send(characterId: number): void {
    const h = this.held.get(characterId);
    if (!h) return;
    const conn = this.ctx.connections.list().find((c) => c.session.characterId === characterId);
    if (!conn) return;
    conn.send(stateMessage, {
      shown: h.earned.has(h.shown) ? h.shown : 0,
      titles: [...h.earned].flatMap((id) => {
        const d = this.def(id);
        return d ? [{ id, name: d.name, color: d.color, rule: d.rule }] : [];
      }),
    });
  }

  /** A deleted character's titles go (B3.2b). */
  async purge(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM titles_earned WHERE character_id = $1', [characterId]);
    await this.ctx.db.query('DELETE FROM titles_shown WHERE character_id = $1', [characterId]);
  }
}

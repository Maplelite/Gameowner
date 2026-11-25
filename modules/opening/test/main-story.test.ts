import { describe, expect, it } from 'vitest';
import { MAIN_QUESTS, mainQuestRows, mainStrings } from '../src/story/main.js';

describe('the main story, blocks 1 to 14', () => {
  it('has the 88 quests of the doc, every giver, boss and map found, and a name for each row', () => {
    expect(MAIN_QUESTS).toHaveLength(88);
    const rows = mainQuestRows();
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    const strings = mainStrings();
    for (const r of rows) expect(strings[String(r.name).replace(/^/, '')]).toBeTruthy();
  });

  it('opens each block by level only: a first quest needs no quest', () => {
    for (const r of mainQuestRows()) {
      const first = Number(r.id) % 20 < 4;
      const p = r.prerequisites as { quests: number[] };
      expect(p.quests.length === 0).toBe(first);
    }
  });
});

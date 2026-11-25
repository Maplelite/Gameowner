import { rewards, seasons } from '@mmorpg/module-season-pass';
import { ITEMS } from '../ids.js';
import { CASH_ITEMS } from './cash-shop.js';
import { rows, type Part, type Row } from '../write.js';

/**
 * KichiTale's first season (owner, 18 November: a free pass, 50 levels, a new theme every two
 * months; 20 November: "just make it beta themed for testing"): the "Beta Test Season", from 20
 * November 2026 for 61 days; 1,000 pass EXP a level and a point each. Its list is the potions,
 * scrolls and charms made so far, the Lantern Elixir, and cash items: megaphones, Wheels of
 * Destiny, a bag expansion, an AP reset and Beta Boxes.
 * The game has no daily or weekly quests yet, so its pass EXP comes from play until they are
 * written (each is then a `season-pass.quest` row).
 */
export const SEASON_ROWS: Row[] = [
  ...rows(seasons, [
    {
      id: 1,
      name: 'Beta Test Season',
      starts: '2026-11-20',
      days: 61,
      levels: 50,
      level_exp: 1000,
      points: 1,
    },
  ]),
  ...rows(rewards, [
    { id: 1, season: 1, item: ITEMS.herbDraught, quantity: 10, cost: 1, times: 0 },
    { id: 2, season: 1, item: ITEMS.moonwater, quantity: 10, cost: 1, times: 0 },
    { id: 3, season: 1, item: ITEMS.heartleafDraught, quantity: 10, cost: 2, times: 0 },
    { id: 4, season: 1, item: ITEMS.clearMoonwater, quantity: 10, cost: 2, times: 0 },
    { id: 5, season: 1, item: ITEMS.lifebloomDraught, quantity: 10, cost: 4, times: 0 },
    { id: 6, season: 1, item: ITEMS.starwater, quantity: 10, cost: 4, times: 0 },
    { id: 7, season: 1, item: ITEMS.lanternElixir, quantity: 3, cost: 5, times: 5 },
    // Beta testers' keepsakes: one each.
    { id: 8, season: 1, item: ITEMS.lamplightScroll, quantity: 3, cost: 3, times: 3 },
    { id: 9, season: 1, item: ITEMS.wardingCharm, quantity: 5, cost: 2, times: 0 },
    { id: 10, season: 1, item: ITEMS.swiftfoot, quantity: 5, cost: 2, times: 0 },
    { id: 11, season: 1, item: ITEMS.greyGlassRing, quantity: 1, cost: 10, times: 1 },
    { id: 12, season: 1, item: ITEMS.pebbleCharm, quantity: 1, cost: 20, times: 1 },
    // Cash items (owner, 20 November: "give cash items as rewards", bound to the character).
    { id: 13, season: 1, item: CASH_ITEMS.megaphone, quantity: 3, cost: 3, times: 5 },
    { id: 14, season: 1, item: CASH_ITEMS.wheelOfDestiny, quantity: 1, cost: 4, times: 5 },
    { id: 15, season: 1, item: CASH_ITEMS.bagExpansionEtc, quantity: 1, cost: 8, times: 2 },
    { id: 16, season: 1, item: CASH_ITEMS.apReset, quantity: 1, cost: 10, times: 1 },
    { id: 17, season: 1, item: CASH_ITEMS.betaBox, quantity: 1, cost: 6, times: 5 },
    { id: 18, season: 1, item: CASH_ITEMS.betaTesterRing, quantity: 1, cost: 15, times: 1 },
  ]),
];

export const seasonPass: Part = {
  id: 'season-pass',
  write: (w) => w.saveAll(SEASON_ROWS),
};

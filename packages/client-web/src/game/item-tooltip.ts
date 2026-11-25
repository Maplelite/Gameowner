import type { HeldItem, InventoryState, ItemView } from '@mmorpg/module-inventory/client';

/** How a tooltip line is coloured: a gain, a loss, no change, or plain. */
export type Tone = 'plain' | 'name' | 'muted' | 'up' | 'down' | 'same';

export interface TipLine {
  text: string;
  tone: Tone;
}

/** What scrolls did to a piece of gear (enhancement): its level and the stats they added. */
export interface ScrollInfo {
  level: number;
  bonuses: { stat: string; value: number }[];
}

/** What the tooltip needs of the game's text: translation and a stat's name. */
export interface TipText {
  t(key: string, params?: Record<string, unknown>): string;
  stat(key: string): string;
  /** The time now in epoch milliseconds (tests set it); the clock when missing. */
  now?(): number;
}

/** A number as a tooltip writes it: two places at most, no trailing zeros. */
const num = (n: number) => String(Math.round(n * 100) / 100);
const signed = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;

/**
 * How long is left, in plain short words: "3 d 4 h", "2 h 5 min", "4 min 30 s", "20 s". Under
 * a minute it counts the seconds; a whole unit with nothing under it drops the smaller one.
 */
export function timeLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return h > 0 ? `${d} d ${h} h` : `${d} d`;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return s % 60 > 0 ? `${m} min ${s % 60} s` : `${m} min`;
  return `${s} s`;
}

/** A week or more away reads as a date; nearer, as the time left. */
const DATE_FROM_MS = 7 * 86_400_000;

/** The stats an item has: what it rolled, else what its definition gives. */
export function statsOf(item: HeldItem, def: ItemView | undefined): Map<string, number> {
  const list = item.stats.length > 0 ? item.stats : (def?.stats ?? []);
  return new Map(list.map((s) => [s.stat, s.value]));
}

/**
 * The worn piece an item compares with (B6.12): equipment of the same kind and type that is
 * worn now, the first when two slots take the type (rings). Nothing for an item that is
 * worn itself, for anything but equipment, and when nothing of that type is worn.
 */
export function wornFor(item: HeldItem, state: InventoryState): HeldItem | undefined {
  const def = state.defs.get(item.item);
  if (!def || def.kind !== 'equipment' || item.place === 'worn') return undefined;
  return state.items.find((w) => {
    if (w.place !== 'worn' || w.id === item.id || w.quantity <= 0) return false;
    const d = state.defs.get(w.item);
    return d?.kind === def.kind && d.equipType === def.equipType;
  });
}

/**
 * An item's tooltip (B6.12): name, grade, level, description, each stat, and for equipment
 * the change against the worn piece: a stat line says "Attack 12 (+3)" and a stat only the
 * worn piece has says "Defense 0 (-5)". Tones carry the colours; `plain` is the same text
 * for the finger-held tooltip that has no colours.
 */
export function itemTip(
  item: HeldItem,
  state: InventoryState,
  text: TipText,
  scrolls?: ScrollInfo,
): { lines: TipLine[]; plain: string; against: string } {
  const def = state.defs.get(item.item);
  const lines: TipLine[] = [{ text: text.t(def?.name ?? '') || `#${item.item}`, tone: 'name' }];
  const grade = state.grades.get(item.grade);
  if (grade?.name) lines.push({ text: text.t(grade.name), tone: 'muted' });
  if (def?.kind) {
    lines.push({ text: text.t(`inventory.ui.kind_${def.kind}`), tone: 'muted' });
  }
  if (def?.level) {
    lines.push({ text: text.t('inventory.ui.level', { level: def.level }), tone: 'muted' });
  }
  if (def?.description) lines.push({ text: text.t(def.description), tone: 'plain' });
  const mine = statsOf(item, def);
  const worn = wornFor(item, state);
  const theirs = worn ? statsOf(worn, state.defs.get(worn.item)) : undefined;
  const keys = [...mine.keys(), ...[...(theirs?.keys() ?? [])].filter((k) => !mine.has(k))];
  for (const key of keys) {
    const now = mine.get(key) ?? 0;
    let line = `${text.stat(key)} ${num(now)}`;
    let tone: Tone = 'plain';
    if (theirs) {
      const change = now - (theirs.get(key) ?? 0);
      // Rolled values differ in the last place only by noise: two places are what shows.
      const shown = Math.round(change * 100) / 100;
      line += ` (${signed(shown)})`;
      tone = shown > 0 ? 'up' : shown < 0 ? 'down' : 'same';
    }
    lines.push({ text: line, tone });
  }
  for (const m of def?.minimums ?? []) {
    lines.push({
      text: text.t('inventory.ui.needs', { stat: text.stat(m.stat), value: num(m.value) }),
      tone: 'muted',
    });
  }
  // Scrolls (B6.5): the level (scrolls that worked), what they added, and the slots left.
  if (scrolls && scrolls.level > 0) {
    lines.push({
      text: text.t('enhancement.ui.tooltip_level', { level: scrolls.level }),
      tone: 'up',
    });
  }
  for (const b of scrolls?.bonuses ?? []) {
    lines.push({
      text: text.t('enhancement.ui.tooltip_bonus', {
        stat: text.stat(b.stat),
        value: num(b.value),
      }),
      tone: 'up',
    });
  }
  if (item.upgradeSlots >= 0) {
    lines.push({
      text: text.t('inventory.ui.upgrades', { slots: item.upgradeSlots }),
      tone: 'muted',
    });
  }
  if (def?.value) {
    lines.push({ text: text.t('inventory.ui.worth', { value: def.value }), tone: 'muted' });
  }
  if (item.bound) {
    const key = item.boundAccount ? 'inventory.ui.bound_account' : 'inventory.ui.bound';
    lines.push({ text: text.t(key), tone: 'muted' });
  }
  if (!item.bound && def) {
    // Not bound yet: say what will bind it, so wearing or taking it is no surprise.
    const mode = def.bindOnPickup ? 'pickup' : def.bindOnEquip ? 'equip' : '';
    if (mode) {
      const key = `inventory.ui.binds_${mode}${def.bindTo === 'account' ? '_account' : ''}`;
      lines.push({ text: text.t(key), tone: 'muted' });
    }
  }
  if (def?.oneOfAKind) lines.push({ text: text.t('inventory.ui.one_of_a_kind'), tone: 'muted' });
  if (item.expiresAt > 0) {
    const left = item.expiresAt - (text.now?.() ?? Date.now());
    const line =
      left <= 0
        ? text.t('inventory.ui.expired')
        : left >= DATE_FROM_MS
          ? text.t('inventory.ui.expires_on', {
              date: new Date(item.expiresAt).toLocaleDateString(),
            })
          : text.t('inventory.ui.expires_in', { time: timeLeft(left) });
    lines.push({ text: line, tone: left <= 0 || left < 3_600_000 ? 'down' : 'muted' });
  }
  const against = worn
    ? text.t('inventory.ui.compared', {
        name: text.t(state.defs.get(worn.item)?.name ?? '') || `#${worn.item}`,
      })
    : '';
  if (against) lines.push({ text: against, tone: 'muted' });
  return { lines, plain: lines.map((l) => l.text).join('\n'), against };
}

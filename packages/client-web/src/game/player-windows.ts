import { create } from 'zustand';
import type { StatsView } from '@mmorpg/module-characters/client';
import type { SkillWindow } from '@mmorpg/module-skills/client';
import { api, ApiError, t } from './api.js';
import { useGame } from './state.js';

/** The drag data a skill window row carries for the skill bar (B6.12): the skill's id. */
export const BAR_SKILL = 'application/x-mmorpg-skill';

/** What the stats window shows: the server's view with the rest of the character's numbers. */
export interface StatsData extends StatsView {
  exp: number;
  expToNext: number;
  fame: number;
  gold: number;
  /** The gold the window's reset costs; null when the game has no reset in the window. */
  resetGold: number | null;
}

/** The base stat minimums of the jobs the character can advance into (classes' options). */
export type Needs = Record<string, { min: number; jobs: string[] }>;

/** Which optional modules the server runs; set as the player enters the world. */
interface Modules {
  skills: boolean;
  classes: boolean;
}

interface PlayerWindows {
  modules: Modules;
  setModules(modules: Modules): void;
  stats: {
    open: boolean;
    at: { x: number; y: number } | undefined;
    data: StatsData | undefined;
    needs: Needs;
    /** The job's name (a string key), when classes runs. */
    job: string;
    /** An action is on its way: the buttons wait. */
    busy: boolean;
    note: string | undefined;
  };
  skills: {
    open: boolean;
    at: { x: number; y: number } | undefined;
    data: SkillWindow | undefined;
    /** The job whose tab shows. */
    tab: number | undefined;
    /** The skill whose card is open (a click or a tap on its row, B5.4e). */
    card: number | undefined;
    busy: boolean;
    note: string | undefined;
  };
}

const NO_STATS: PlayerWindows['stats'] = {
  open: false,
  at: undefined,
  data: undefined,
  needs: {},
  job: '',
  busy: false,
  note: undefined,
};
const NO_SKILLS: PlayerWindows['skills'] = {
  open: false,
  at: undefined,
  data: undefined,
  tab: undefined,
  card: undefined,
  busy: false,
  note: undefined,
};

/** The stats and skills windows' state (B6.12), apart from the other screens' stores. */
export const usePlayerWindows = create<PlayerWindows>((set) => ({
  modules: { skills: false, classes: false },
  setModules: (modules) => set({ modules }),
  stats: NO_STATS,
  skills: NO_SKILLS,
}));

const state = () => usePlayerWindows.getState();
const patchStats = (p: Partial<PlayerWindows['stats']>) =>
  usePlayerWindows.setState((s) => ({ stats: { ...s.stats, ...p } }));
const patchSkills = (p: Partial<PlayerWindows['skills']>) =>
  usePlayerWindows.setState((s) => ({ skills: { ...s.skills, ...p } }));

const characterId = () => useGame.getState().world?.characterId ?? 0;
const say = (err: unknown) =>
  err instanceof ApiError ? err.message : 'That did not work. Try again.';

/** Page loads that are still the latest ask (an older answer is dropped). */
let statsAsk = 0;
let skillsAsk = 0;

/** Reads the stats window's numbers again (on open, after an action, as the level changes). */
export async function refreshStats(): Promise<void> {
  const id = characterId();
  if (!id) return;
  const ask = ++statsAsk;
  try {
    const [data, advance] = await Promise.all([
      api<StatsData>(`/characters/${id}/stats`),
      state().modules.classes ? advancementNeeds(id) : Promise.resolve(NO_ADVANCE),
    ]);
    if (ask === statsAsk) patchStats({ data, needs: advance.needs, job: advance.job });
  } catch (err) {
    if (ask === statsAsk) patchStats({ note: say(err) });
  }
}

const NO_ADVANCE = { needs: {} as Needs, job: '' };

async function advancementNeeds(id: number): Promise<{ needs: Needs; job: string }> {
  try {
    const { options, job } = await api<{
      options: { name: string; statMinimums: Record<string, number> }[];
      job?: string;
    }>(`/classes/${id}/advancement`);
    const needs: Needs = {};
    for (const o of options) {
      for (const [stat, min] of Object.entries(o.statMinimums)) {
        const now = needs[stat];
        if (!now || min > now.min) needs[stat] = { min, jobs: [o.name] };
        else if (min === now.min) now.jobs.push(o.name);
      }
    }
    return { needs, job: job ?? '' };
  } catch {
    return NO_ADVANCE;
  }
}

/** Spends AP on a base stat; the server decides, the window shows what it answers. */
export async function allocateStat(stat: string, points: number): Promise<void> {
  const id = characterId();
  if (!id || state().stats.busy) return;
  patchStats({ busy: true, note: undefined });
  try {
    await api(`/characters/${id}/allocate`, { stat, points });
  } catch (err) {
    patchStats({ note: say(err) });
  }
  patchStats({ busy: false });
  await refreshStats();
}

/** Gives back every AP spent, where the game sets a price for it. */
export async function resetStats(): Promise<void> {
  const id = characterId();
  if (!id || state().stats.busy) return;
  patchStats({ busy: true, note: undefined });
  try {
    await api(`/characters/${id}/reset-ap`, {});
  } catch (err) {
    patchStats({ note: say(err) });
  }
  patchStats({ busy: false });
  await refreshStats();
}

export function toggleStats(open?: boolean): void {
  const now = open ?? !state().stats.open;
  patchStats({ open: now, note: undefined });
  if (now) void refreshStats();
}

export function toggleSkills(open?: boolean): void {
  const now = open ?? !state().skills.open;
  patchSkills({ open: now, note: undefined, card: undefined });
  if (now) void refreshSkills();
}

/** Reads the skill window again (on open, after a learn, as the level changes). */
export async function refreshSkills(): Promise<void> {
  const id = characterId();
  if (!id) return;
  const ask = ++skillsAsk;
  try {
    const data = await api<SkillWindow>(`/skills/${id}/window`);
    if (ask !== skillsAsk) return;
    const tab = state().skills.tab;
    // The first look is the newest job's tab: the one new points are for.
    patchSkills({
      data,
      tab: data.tabs.some((t) => t.job === tab) ? tab : data.tabs.at(-1)?.job,
      // A skill that is gone (a lend ended) has no card.
      card: data.tabs.some((t) => t.skills.some((x) => x.skill === state().skills.card))
        ? state().skills.card
        : undefined,
    });
  } catch (err) {
    if (ask === skillsAsk) patchSkills({ note: say(err) });
  }
}

/** Learns or raises a skill one level with the tab's points. */
export async function learnSkill(skill: number): Promise<void> {
  const id = characterId();
  if (!id || state().skills.busy) return;
  patchSkills({ busy: true, note: undefined });
  try {
    await api(`/skills/${id}/learn`, { skill });
  } catch (err) {
    patchSkills({ note: say(err) });
  }
  patchSkills({ busy: false });
  await refreshSkills();
}

export function selectSkillTab(job: number): void {
  patchSkills({ tab: job, card: undefined });
}

/** Opens a skill's card, or closes it when it is the one open (a click or tap on its row). */
export function openSkillCard(skill: number | undefined): void {
  patchSkills({ card: state().skills.card === skill ? undefined : skill });
}

/** Play ended: both windows close and forget. */
export function resetPlayerWindows(): void {
  statsAsk++;
  skillsAsk++;
  usePlayerWindows.setState({
    modules: { skills: false, classes: false },
    stats: NO_STATS,
    skills: NO_SKILLS,
  });
}

/** A stat's name in the player's language (its label key from the stats window), else its key. */
export function statName(key: string): string {
  const label = state().stats.data?.stats.find((s) => s.key === key)?.label;
  return label ? t(label) : key;
}

/** Reads the stats once so item tooltips can name stats, without opening the window. */
export function ensureStatNames(): void {
  if (!state().stats.data) void refreshStats();
}

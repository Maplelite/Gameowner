import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ObjectiveView } from '@mmorpg/module-quests/client';
import type * as QuestWindow from '../src/ui/QuestWindow.js';

let objectiveText: typeof QuestWindow.objectiveText;

beforeAll(async () => {
  // The quest window's imports measure the page as they load: a bare page, as node has none.
  const listeners = { addEventListener() {}, removeEventListener() {} };
  const element = () => ({ style: {}, setAttribute() {}, append() {}, appendChild() {} });
  vi.stubGlobal('location', { search: '', protocol: 'http:', host: 'localhost' });
  vi.stubGlobal('window', { ...listeners, innerWidth: 800, innerHeight: 600 });
  vi.stubGlobal('document', {
    ...listeners,
    getElementById: () => null,
    documentElement: { style: { setProperty() {} }, dataset: {} },
    createElement: element,
    head: element(),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false, ...listeners }));
  vi.stubGlobal('navigator', { userAgent: 'node', maxTouchPoints: 0 });
  ({ objectiveText } = await import('../src/ui/QuestWindow.js'));
});

/** The line an objective shows in the quest log and the on-screen tracker, worded from its kind. */

const names = {
  npcNames: [{ id: 7, name: 'Pip' }],
  mobNames: [{ id: 7, name: 'Slime' }],
  itemNames: [{ id: 7, name: 'Rusty Key' }],
};

const objective = (kind: number, over: Partial<ObjectiveView> = {}): ObjectiveView => ({
  kind,
  text: '',
  target: 7,
  current: 0,
  count: 1,
  ...over,
});

describe('an objective with no words of its own', () => {
  it('names the NPC to take along on an escort (B7.1b)', () => {
    expect(objectiveText(objective(6), names)).toBe('Take Pip to the place safely');
  });

  it('names the NPC, the monster or the item of the other kinds', () => {
    expect(objectiveText(objective(0), names)).toBe('Talk to Pip');
    expect(objectiveText(objective(1, { count: 3, current: 1 }), names)).toBe('Defeat Slime (1/3)');
    expect(objectiveText(objective(2), names)).toBe('Collect Rusty Key');
    expect(objectiveText(objective(4), names)).toBe('Use Rusty Key');
    expect(objectiveText(objective(3, { target: 0 }), names)).toBe('Reach the place');
    expect(objectiveText(objective(5, { target: 0 }), names)).toBe('Finish the task');
  });

  it('keeps the words the quest wrote', () => {
    expect(objectiveText(objective(6, { text: 'Walk Pip home' }), names)).toBe('Walk Pip home');
  });
});

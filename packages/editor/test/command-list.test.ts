import { describe, expect, it } from 'vitest';
import {
  addElse,
  closerOf,
  copyOf,
  describeLine,
  extent,
  hasElse,
  History,
  indentAt,
  insertCommand,
  issuesByCommand,
  move,
  paste,
  remove,
  REFUSALS,
  setParams,
  type Cmd,
} from '../src/events/commandList.js';

const text = (t: string): Cmd => ({ command: 'events.show-text', params: { pages: [t] } });
const names = (list: Cmd[]) => list.map((c) => `${' '.repeat(c.indent ?? 0)}${c.command}`);

/** A list the way the server's publish check accepts it: if / else, choices with two branches. */
function sample(): Cmd[] {
  let list: Cmd[] = [];
  list = insertCommand(list, 0, 'events.if', { condition: { kind: 'switch', id: 1 } });
  list = insertCommand(list, 1, 'events.show-text', { pages: ['inside'] });
  list = addElse(list, 0);
  list = insertCommand(list, list.length, 'events.choices', { choices: ['a', 'b'], cancel: -1 });
  return list;
}

describe('command list model (B6.9b)', () => {
  it('inserts a branch with its closer and a choices command with one when for each choice', () => {
    expect(names(sample())).toEqual([
      'events.if',
      ' events.show-text',
      'events.else',
      'events.end',
      'events.choices',
      'events.when',
      'events.when',
      'events.end',
    ]);
    const list = sample();
    expect(list.filter((c) => c.command === 'events.when').map((c) => c.params.index)).toEqual([
      0, 1,
    ]);
  });

  it('indents what it inserts by where it lands: in a branch, in an else, at the end', () => {
    let list = sample();
    // Before the else: the if branch. Before the end of the if: the else branch.
    expect(indentAt(list, 2)).toBe(1);
    expect(indentAt(list, 3)).toBe(1);
    expect(indentAt(list, list.length)).toBe(0);
    list = insertCommand(list, 3, 'events.wait', { ms: 10 });
    expect(list[3]).toMatchObject({ command: 'events.wait', indent: 1 });
    // Inside the second choice's branch: before the choices' end.
    const endAt = list.length - 1;
    list = insertCommand(list, endAt, 'events.if', { condition: { kind: 'level' } });
    expect(list.at(-3)).toMatchObject({ command: 'events.if', indent: 1 });
    expect(list.at(-2)).toMatchObject({ command: 'events.end', indent: 1 });
    expect(list.at(-1)).toMatchObject({ command: 'events.end', indent: 0 });
  });

  it('finds the closer of an opener and treats a block, a branch and a line as one unit', () => {
    const list = sample();
    expect(closerOf(list, 0)).toBe(3);
    expect(extent(list, 0)).toEqual([0, 3]);
    // The else holds no commands: just itself. The if's own command is one line.
    expect(extent(list, 2)).toEqual([2, 2]);
    expect(extent(list, 1)).toEqual([1, 1]);
    // A closer alone has no unit; a when is its branch up to the next when.
    expect(extent(list, 3)).toBeNull();
    expect(extent(list, 5)).toEqual([5, 5]);
  });

  it('deletes a block with all it holds, an else with its commands, and refuses closers and whens', () => {
    let list = sample();
    list = insertCommand(list, 3, 'events.wait', { ms: 5 });
    const noElse = remove(list, 2).list;
    expect(names(noElse).slice(0, 3)).toEqual(['events.if', ' events.show-text', 'events.end']);
    expect(hasElse(noElse, 0)).toBe(false);
    expect(names(remove(list, 0).list)).toEqual([
      'events.choices',
      'events.when',
      'events.when',
      'events.end',
    ]);
    const closer = remove(list, closerOf(list, 0));
    expect(closer.refused).toBe(REFUSALS.closer);
    expect(closer.list).toEqual(list);
    const when = remove(
      list,
      list.findIndex((c) => c.command === 'events.when'),
    );
    expect(when.refused).toBe(REFUSALS.when);
  });

  it('copies a block and pastes it with the indent of where it lands', () => {
    const list = sample();
    const clip = copyOf(list, 0)!;
    expect(clip.map((c) => c.indent)).toEqual([0, 1, 0, 0]);
    // Pasted into the if's branch: the whole block nests one deeper.
    const nested = paste(list, 1, clip);
    expect(nested[1]).toMatchObject({ command: 'events.if', indent: 1 });
    expect(nested[2]).toMatchObject({ command: 'events.show-text', indent: 2 });
    expect(nested[4]).toMatchObject({ command: 'events.end', indent: 1 });
    // A copy shares nothing with the original.
    (clip[1]!.params.pages as string[])[0] = 'changed';
    expect((list[1]!.params.pages as string[])[0]).toBe('inside');
    // An else alone is not copied: it means nothing outside its if.
    expect(copyOf(list, 2)).toBeNull();
  });

  it('moves lines and blocks among their neighbours at the same level, never out of a branch', () => {
    const a = text('a');
    const b = text('b');
    let list: Cmd[] = insertCommand([], 0, 'events.if', {});
    list = [a, ...list, b];
    // b up: past the whole if block.
    expect(names(move(list, 3, -1))).toEqual([
      'events.show-text',
      'events.show-text',
      'events.if',
      'events.end',
    ]);
    // The if down: past b.
    expect(names(move(list, 1, 1))).toEqual([
      'events.show-text',
      'events.show-text',
      'events.if',
      'events.end',
    ]);
    // The first line cannot go up and the last cannot go down.
    expect(move(list, 0, -1)).toEqual(list);
    expect(move(list, list.length - 1, 1)).toEqual(list);
    // A line inside a branch stays in it.
    const inner = insertCommand(list, 2, 'events.wait', { ms: 1 });
    expect(move(inner, 2, -1)).toEqual(inner);
    // Closers and elses do not move on their own.
    expect(move(inner, 3, 1)).toEqual(inner);
  });

  it('keeps the whens in step with the choices when they change', () => {
    let list = insertCommand([], 0, 'events.choices', { choices: ['a', 'b'], cancel: 1 });
    list = insertCommand(list, 2, 'events.show-text', { pages: ['in b'] });
    expect(names(list)).toEqual([
      'events.choices',
      'events.when',
      ' events.show-text',
      'events.when',
      'events.end',
    ]);
    // A third choice adds an empty branch before the end; the others keep their commands.
    list = setParams(list, 0, { choices: ['a', 'b', 'c'], cancel: 1 });
    expect(list.filter((c) => c.command === 'events.when').map((c) => c.params.index)).toEqual([
      0, 1, 2,
    ]);
    expect(list[2]).toMatchObject({ command: 'events.show-text', indent: 1 });
    // Dropping the first choice drops its branch; the numbers run from zero again, and a
    // cancel that no longer exists goes back to -1.
    list = setParams(list, 0, { choices: ['b', 'c'], cancel: 2 });
    expect(list.filter((c) => c.command === 'events.when').map((c) => c.params.index)).toEqual([
      0, 1,
    ]);
    expect(list[0]!.params.cancel).toBe(-1);
    expect(list.at(-1)).toMatchObject({ command: 'events.end', indent: 0 });
  });

  it('undoes and redoes, and a new edit drops what could be redone', () => {
    const h = new History<Cmd[]>([]);
    h.set(insertCommand(h.value, 0, 'events.wait', { ms: 1 }));
    h.set(insertCommand(h.value, 1, 'events.wait', { ms: 2 }));
    expect(h.value).toHaveLength(2);
    expect(h.undo()).toHaveLength(1);
    expect(h.canRedo).toBe(true);
    expect(h.redo()).toHaveLength(2);
    h.undo();
    h.set(insertCommand(h.value, 1, 'events.exit', {}));
    expect(h.canRedo).toBe(false);
    expect(h.value.map((c) => c.command)).toEqual(['events.wait', 'events.exit']);
    h.undo();
    h.undo();
    expect(h.canUndo).toBe(false);
    expect(h.undo()).toEqual([]);
  });

  it('describes lines the way the list shows them and reads command numbers out of issues', () => {
    const label = (n: string) => n.replace('events.', '');
    expect(describeLine(text('Hello'), label)).toBe('show-text: Hello');
    expect(describeLine({ command: 'events.when', params: { index: 1 } }, label)).toBe(
      'When choice 2',
    );
    expect(describeLine({ command: 'events.wait', params: { ms: 5 } }, label)).toBe('wait: ms 5');
    const found = issuesByCommand([
      'page 3: command 2 (events.if): it is never closed',
      'command 2 (events.wait): ms: too big',
      'something else',
    ]);
    expect([...found.keys()]).toEqual([1]);
    expect(found.get(1)).toHaveLength(2);
  });
});

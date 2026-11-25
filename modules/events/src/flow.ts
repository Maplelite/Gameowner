import type { Command } from './content.js';

/**
 * Where the branches of a command list are (RPG Maker's indent): a command that opens a
 * branch (`events.if`, `events.loop`, `events.choices`) has the commands inside it one
 * indent deeper, and its closers (`events.else`, `events.when`, `events.end`,
 * `events.repeat`) stand at its own indent. The lists are checked at publish
 * (`checkStructure`), so these searches only find what is there.
 */
export const indentOf = (c: Command): number => c.indent ?? 0;

/** The index of the first command after `from` at `indent` with one of these names; -1. */
export function findForward(
  list: readonly Command[],
  from: number,
  indent: number,
  names: readonly string[],
): number {
  for (let i = from + 1; i < list.length; i++) {
    const c = list[i]!;
    if (indentOf(c) === indent && names.includes(c.command)) return i;
    // Leaving the block this command is in: nothing more of it ahead.
    if (indentOf(c) < indent) return -1;
  }
  return -1;
}

/** The loop a command at `at` is inside: the index of its `events.loop`; -1 for none. */
export function enclosingLoop(list: readonly Command[], at: number): number {
  let limit = indentOf(list[at]!);
  for (let i = at - 1; i >= 0 && limit > 0; i--) {
    const c = list[i]!;
    const indent = indentOf(c);
    if (indent >= limit) continue;
    if (c.command === 'events.loop') return i;
    limit = indent;
  }
  return -1;
}

/** The `events.loop` that an `events.repeat` at `at` closes; -1 for none. */
export function loopStart(list: readonly Command[], at: number): number {
  const indent = indentOf(list[at]!);
  for (let i = at - 1; i >= 0; i--) {
    if (indentOf(list[i]!) === indent) return list[i]!.command === 'events.loop' ? i : -1;
  }
  return -1;
}

/** The first `events.label` with this name in a list; -1. */
export function findLabel(list: readonly Command[], name: string): number {
  return list.findIndex((c) => c.command === 'events.label' && c.params.name === name);
}

const CLOSERS: Record<string, string> = {
  'events.if': 'events.end',
  'events.choices': 'events.end',
  'events.loop': 'events.repeat',
};

/**
 * Checks the shape of a list (publish): every opener has its closer, in order (`else` only
 * once and only in a branch, `when` for each choice number in turn), the indents are what
 * the nesting makes them, a `break` stands in a loop and a jump names a label that is there.
 * Gives one short sentence for each problem.
 */
export function checkStructure(list: readonly Command[]): string[] {
  const out: string[] = [];
  const stack: { name: string; line: number; seenElse: boolean; whens: number; count: number }[] =
    [];
  const labels = new Set<string>();
  const at = (i: number) => `command ${i + 1} (${list[i]!.command})`;
  list.forEach((c, i) => {
    if (c.command === 'events.label') {
      const name = String(c.params.name);
      if (labels.has(name)) out.push(`${at(i)}: the label ${name} is there twice`);
      labels.add(name);
    }
  });
  for (let i = 0; i < list.length; i++) {
    const c = list[i]!;
    const indent = indentOf(c);
    const top = stack.at(-1);
    const expected =
      c.command === 'events.else' ||
      c.command === 'events.when' ||
      c.command === 'events.end' ||
      c.command === 'events.repeat'
        ? stack.length - 1
        : stack.length;
    if (indent !== Math.max(0, expected)) {
      out.push(`${at(i)}: the indent should be ${Math.max(0, expected)}, it is ${indent}`);
    }
    switch (c.command) {
      case 'events.if':
      case 'events.loop':
      case 'events.choices': {
        const count =
          c.command === 'events.choices'
            ? Number((c.params.choices as unknown[] | undefined)?.length ?? 0)
            : 0;
        stack.push({ name: c.command, line: i, seenElse: false, whens: 0, count });
        break;
      }
      case 'events.else':
        if (top?.name !== 'events.if') out.push(`${at(i)}: there is no branch for this else`);
        else if (top.seenElse) out.push(`${at(i)}: the branch has two elses`);
        else top.seenElse = true;
        break;
      case 'events.when': {
        if (top?.name !== 'events.choices') {
          out.push(`${at(i)}: there are no choices for this`);
          break;
        }
        if (c.params.index !== top.whens) {
          out.push(`${at(i)}: the next choice is ${top.whens}, not ${String(c.params.index)}`);
        }
        top.whens++;
        break;
      }
      case 'events.end':
      case 'events.repeat': {
        const want = c.command === 'events.end' ? ['events.if', 'events.choices'] : ['events.loop'];
        if (!top || !want.includes(top.name)) {
          out.push(`${at(i)}: nothing to close here`);
          break;
        }
        if (top.name === 'events.choices' && top.whens !== top.count) {
          out.push(`${at(top.line)}: it has ${top.count} choices and ${top.whens} branches`);
        }
        stack.pop();
        break;
      }
      case 'events.break':
        if (enclosingLoop(list, i) < 0) out.push(`${at(i)}: it is not inside a loop`);
        break;
      case 'events.jump':
        if (!labels.has(String(c.params.label))) {
          out.push(`${at(i)}: no label ${String(c.params.label)}`);
        }
        break;
    }
  }
  for (const open of stack) {
    out.push(
      `command ${open.line + 1} (${open.name}): it is never closed with ${CLOSERS[open.name]}`,
    );
  }
  return out;
}

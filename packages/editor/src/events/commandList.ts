/**
 * The command list as the event editor edits it (B6.9b): a flat list of commands, each with
 * an `indent`, as the events module stores and runs it (RPG Maker's way). A branch is its
 * opener, the commands one indent deeper, and its closer. Every function here takes a list
 * and gives a new one, so undo is a stack of lists. The shapes it makes are those the
 * server's publish check accepts (`checkStructure` in modules/events/src/flow.ts).
 */

export interface Cmd {
  command: string;
  params: Record<string, unknown>;
  indent?: number;
}

/** What opens a branch, and what closes it. */
const CLOSER_OF: Record<string, string> = {
  'events.if': 'events.end',
  'events.choices': 'events.end',
  'events.loop': 'events.repeat',
};
/** Lines inside a branch at the opener's indent: they split it, and close it. */
const MIDDLES = new Set(['events.else', 'events.when']);
const CLOSERS = new Set(['events.end', 'events.repeat']);

export const isOpener = (c: Cmd) => c.command in CLOSER_OF;
const isMiddle = (c: Cmd) => MIDDLES.has(c.command);
const isCloser = (c: Cmd) => CLOSERS.has(c.command);
export const indentOf = (c: Cmd | undefined): number => c?.indent ?? 0;

const at = (list: readonly Cmd[], i: number): Cmd => list[i]!;

/** The index of the closer of the opener at `i`; -1 when the list has none. */
export function closerOf(list: readonly Cmd[], i: number): number {
  const opener = at(list, i);
  const want = CLOSER_OF[opener.command];
  if (!want) return -1;
  const indent = indentOf(opener);
  for (let j = i + 1; j < list.length; j++) {
    const c = at(list, j);
    if (indentOf(c) < indent) return -1;
    if (indentOf(c) === indent && c.command === want) return j;
  }
  return -1;
}

/** The index of the opener of the closer at `i`; -1 for none. */
export function openerOf(list: readonly Cmd[], i: number): number {
  const indent = indentOf(at(list, i));
  for (let j = i - 1; j >= 0; j--) {
    const c = at(list, j);
    if (indentOf(c) < indent) return -1;
    if (indentOf(c) === indent && isOpener(c)) return j;
  }
  return -1;
}

/**
 * What choosing line `i` means for delete, cut, copy and move, as `[from, to]` (inclusive):
 * an opener is its whole block; `else` and `when` are that branch (the line and the
 * commands under it); any other command is itself. A closer alone has no extent (null):
 * pick its opener.
 */
export function extent(list: readonly Cmd[], i: number): [number, number] | null {
  const c = at(list, i);
  if (isCloser(c)) return null;
  if (isOpener(c)) {
    const end = closerOf(list, i);
    return end < 0 ? [i, i] : [i, end];
  }
  if (isMiddle(c)) {
    const indent = indentOf(c);
    let j = i + 1;
    while (j < list.length) {
      const n = at(list, j);
      if (indentOf(n) < indent || (indentOf(n) === indent && (isMiddle(n) || isCloser(n)))) break;
      j++;
    }
    return [i, j - 1];
  }
  return [i, i];
}

/** The indent a command inserted before position `pos` gets: inside the branch it lands in. */
export function indentAt(list: readonly Cmd[], pos: number): number {
  const next = list[pos];
  if (!next) return 0;
  return isMiddle(next) || isCloser(next) ? indentOf(next) + 1 : indentOf(next);
}

const shift = (cmds: readonly Cmd[], by: number): Cmd[] =>
  cmds.map((c) => ({
    ...c,
    params: structuredClone(c.params),
    indent: Math.max(0, indentOf(c) + by),
  }));

/** Puts commands (with indents relative to the first) before position `pos`. */
export function insert(list: readonly Cmd[], pos: number, cmds: readonly Cmd[]): Cmd[] {
  const base = indentAt(list, pos);
  const first = indentOf(cmds[0]);
  return [...list.slice(0, pos), ...shift(cmds, base - first), ...list.slice(pos)];
}

/**
 * The commands to insert for one command a designer picks: a branch comes with its closer
 * (and for choices, one `when` for each choice), so the list is never left open.
 */
export function skeleton(command: string, params: Record<string, unknown>): Cmd[] {
  const opener: Cmd = { command, params, indent: 0 };
  switch (command) {
    case 'events.if':
      return [opener, { command: 'events.end', params: {}, indent: 0 }];
    case 'events.loop':
      return [opener, { command: 'events.repeat', params: {}, indent: 0 }];
    case 'events.choices': {
      const n = choiceCount(params);
      return [
        opener,
        ...Array.from({ length: n }, (_, k) => ({
          command: 'events.when',
          params: { index: k },
          indent: 0,
        })),
        { command: 'events.end', params: {}, indent: 0 },
      ];
    }
    default:
      return [opener];
  }
}

const choiceCount = (params: Record<string, unknown>) =>
  Array.isArray(params.choices) ? params.choices.length : 0;

/** Adds a command picked in the editor before `pos`, with its closers. */
export function insertCommand(
  list: readonly Cmd[],
  pos: number,
  command: string,
  params: Record<string, unknown>,
): Cmd[] {
  return insert(list, pos, skeleton(command, params));
}

/** Whether an `if` has an `else` yet. */
export function hasElse(list: readonly Cmd[], i: number): boolean {
  const end = closerOf(list, i);
  if (end < 0 || at(list, i).command !== 'events.if') return false;
  const indent = indentOf(at(list, i));
  return list.slice(i + 1, end).some((c) => indentOf(c) === indent && c.command === 'events.else');
}

/** Adds an empty `else` to an `if` that has none. */
export function addElse(list: readonly Cmd[], i: number): Cmd[] {
  if (at(list, i).command !== 'events.if' || hasElse(list, i)) return [...list];
  const end = closerOf(list, i);
  if (end < 0) return [...list];
  const out = [...list];
  out.splice(end, 0, { command: 'events.else', params: {}, indent: indentOf(at(list, i)) });
  return out;
}

/** Why a delete or move was refused, in a short sentence for the designer. */
export const REFUSALS = {
  closer: 'Pick the command that opens this branch: it closes with it.',
  when: 'Change the number of choices in the Show Choices command: its branches follow.',
} as const;

export type Refusal = (typeof REFUSALS)[keyof typeof REFUSALS];

/** Takes line `i` out: a branch with all it holds, or an `else` with its commands. */
export function remove(list: readonly Cmd[], i: number): { list: Cmd[]; refused?: Refusal } {
  const c = at(list, i);
  if (c.command === 'events.when') return { list: [...list], refused: REFUSALS.when };
  const span = extent(list, i);
  if (!span) return { list: [...list], refused: REFUSALS.closer };
  return { list: [...list.slice(0, span[0]), ...list.slice(span[1] + 1)] };
}

/** The commands of line `i` (a block, or a branch) with indents counted from zero. */
export function copyOf(list: readonly Cmd[], i: number): Cmd[] | null {
  const span = extent(list, i);
  if (!span) return null;
  const c = at(list, i);
  // An else or a when only makes sense inside its own opener.
  if (isMiddle(c)) return null;
  return shift(list.slice(span[0], span[1] + 1), -indentOf(c));
}

/** Pastes copied commands before `pos`. */
export function paste(list: readonly Cmd[], pos: number, clip: readonly Cmd[]): Cmd[] {
  return clip.length === 0 ? [...list] : insert(list, pos, clip);
}

/** Moves a command or block one place up or down among the lines at its own level. */
export function move(list: readonly Cmd[], i: number, dir: -1 | 1): Cmd[] {
  const c = at(list, i);
  if (isMiddle(c) || isCloser(c)) return [...list];
  const span = extent(list, i);
  if (!span) return [...list];
  const [from, to] = span;
  const indent = indentOf(c);
  let other: [number, number] | null = null;
  if (dir > 0) {
    const n = list[to + 1];
    if (n && indentOf(n) === indent && !isMiddle(n) && !isCloser(n)) other = extent(list, to + 1);
  } else if (from > 0) {
    const p = at(list, from - 1);
    if (indentOf(p) === indent && !isMiddle(p)) {
      if (isCloser(p)) {
        const start = openerOf(list, from - 1);
        if (start >= 0) other = [start, from - 1];
      } else other = [from - 1, from - 1];
    }
  }
  if (!other) return [...list];
  const [a, b] = dir > 0 ? [[from, to] as const, other] : [other, [from, to] as const];
  return [
    ...list.slice(0, a[0]),
    ...list.slice(b[0], b[1] + 1),
    ...list.slice(a[0], a[1] + 1),
    ...list.slice(b[1] + 1),
  ];
}

/**
 * Makes a choices command's branches match its list of choices after an edit: new choices
 * get an empty `when` before the closer, removed ones lose theirs (and what is under them),
 * and the `when` numbers run from zero again. `cancel` stays inside the choices.
 */
export function syncChoices(list: readonly Cmd[], i: number): Cmd[] {
  const head = at(list, i);
  if (head.command !== 'events.choices') return [...list];
  const end = closerOf(list, i);
  if (end < 0) return [...list];
  const indent = indentOf(head);
  const n = choiceCount(head.params);
  // The branches now there, each with its commands.
  const branches: Cmd[][] = [];
  for (let j = i + 1; j < end; j++) {
    const c = at(list, j);
    if (indentOf(c) === indent && c.command === 'events.when') branches.push([]);
    else branches.at(-1)?.push(c);
  }
  const body: Cmd[] = [];
  for (let k = 0; k < n; k++) {
    body.push({ command: 'events.when', params: { index: k }, indent }, ...(branches[k] ?? []));
  }
  const cancel = Number(head.params.cancel ?? -1);
  const fixed: Cmd = { ...head, params: { ...head.params, cancel: cancel >= n ? -1 : cancel } };
  return [...list.slice(0, i), fixed, ...body, ...list.slice(end)];
}

/** A command's replacement: the same line with new parameters (choices re-synced). */
export function setParams(list: readonly Cmd[], i: number, params: Record<string, unknown>): Cmd[] {
  const out = [...list];
  out[i] = { ...at(list, i), params };
  return at(out, i).command === 'events.choices' ? syncChoices(out, i) : out;
}

/**
 * The text a list line shows, RPG Maker style: the command and the part of its parameters
 * that tell it apart. `name` is the command's name as the picker words it.
 */
export function describeLine(
  c: Cmd,
  label: (name: string) => string,
  read: (text: string) => string = (t) => t,
): string {
  const p = c.params;
  const short = (t: unknown) => {
    const s = String(t ?? '');
    return s.length > 60 ? `${s.slice(0, 57)}...` : s;
  };
  switch (c.command) {
    case 'events.show-text':
      return `${label(c.command)}: ${short(Array.isArray(p.pages) ? p.pages.map((t) => read(String(t))).join(' / ') : '')}`;
    case 'events.choices':
      return `${label(c.command)}: ${short(Array.isArray(p.choices) ? p.choices.map((t) => read(String(t))).join(' | ') : '')}`;
    case 'events.when':
      return `When choice ${Number(p.index) + 1}`;
    case 'events.else':
      return 'Else';
    case 'events.end':
      return 'End';
    case 'events.repeat':
      return 'Repeat above';
    case 'events.if': {
      const cond = (p.condition ?? {}) as Record<string, unknown>;
      return `If: ${String(cond.kind ?? '')}${cond.id ? ` ${String(cond.id)}` : ''}`;
    }
    case 'events.label':
      return `Label: ${short(p.name)}`;
    case 'events.jump':
      return `Jump to label: ${short(p.label)}`;
    case 'events.comment':
      return `Comment: ${short(p.text)}`;
    case 'events.call-common':
      return `${label(c.command)}: ${String(p.id ?? '')}`;
    case 'events.control-switch':
      return `${label(c.command)}: ${String(p.id ?? '')} ${String(p.state ?? '')}`;
    default: {
      const bits = Object.entries(p)
        .filter(([, v]) => v !== undefined && v !== null && v !== '' && typeof v !== 'object')
        .slice(0, 3)
        .map(([k, v]) => `${k} ${String(v)}`);
      return bits.length ? `${label(c.command)}: ${short(bits.join(', '))}` : label(c.command);
    }
  }
}

/** Every list with an undo and redo stack: a snapshot of the list before each change. */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];

  constructor(
    private now: T,
    private readonly limit = 200,
  ) {}

  get value(): T {
    return this.now;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Makes `next` the value; redo is lost. */
  set(next: T): T {
    this.past.push(this.now);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.now = next;
    return next;
  }

  undo(): T {
    const prev = this.past.pop();
    if (prev !== undefined) {
      this.future.push(this.now);
      this.now = prev;
    }
    return this.now;
  }

  redo(): T {
    const next = this.future.pop();
    if (next !== undefined) {
      this.past.push(this.now);
      this.now = next;
    }
    return this.now;
  }

  /** Starts over from a value that is not an edit (a page opened, a save read back). */
  reset(value: T): void {
    this.past = [];
    this.future = [];
    this.now = value;
  }
}

/** The problems of a command number (1-based, as the server words them) in a list of messages. */
export function issuesByCommand(messages: readonly string[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const m of messages) {
    const hit = /command (\d+)/.exec(m);
    if (!hit) continue;
    const n = Number(hit[1]) - 1;
    out.set(n, [...(out.get(n) ?? []), m]);
  }
  return out;
}

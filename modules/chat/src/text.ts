import type { ChatWord } from './content.js';

/**
 * Control characters, and the marks that turn text right to left or hide it (they can make
 * a line look like someone else's): none of them stays in a chat line.
 */
const UNSEEN = /[\p{Cc}\p{Cf}]/gu;

/**
 * A line as it is kept and sent: one spelling for look-alike forms (NFKC, as names have),
 * no control or direction marks, runs of spaces as one, no space at either end.
 */
export function cleanLine(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, ' ').replace(UNSEEN, '').trim();
}

/** How many letters a line has (a letter beyond the basic plane counts once). */
export function letters(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** What the filter made of a line: refused, or the line with its words starred out. */
export type Filtered = { blocked: true } | { blocked: false; text: string };

/**
 * The chat filter (B7.3): the `chat.word` list compiled once per content version into two
 * patterns of plain words (no pattern of the editor's is ever run, so a word cannot make
 * the server slow). Matching ignores case; a `word` match needs no letter or digit on
 * either side.
 */
export class WordFilter {
  private readonly block: RegExp | null;
  private readonly mask: RegExp | null;

  constructor(words: readonly ChatWord[]) {
    const part = (w: ChatWord) => {
      const plain = escape(w.word.normalize('NFKC').toLowerCase());
      return w.match === 'word' ? `(?<![\\p{L}\\p{N}])${plain}(?![\\p{L}\\p{N}])` : plain;
    };
    // Longer words first, so the longest match is starred out whole.
    const sorted = [...words].sort((a, b) => b.word.length - a.word.length);
    const of = (action: ChatWord['action']) => {
      const parts = sorted.filter((w) => w.action === action).map(part);
      return parts.length > 0 ? new RegExp(parts.join('|'), 'giu') : null;
    };
    this.block = of('block');
    this.mask = of('mask');
  }

  /** The line refused, or with each masked word's letters as `*`. */
  apply(text: string): Filtered {
    if (this.block) {
      this.block.lastIndex = 0;
      if (this.block.test(text)) return { blocked: true };
    }
    if (!this.mask) return { blocked: false, text };
    return { blocked: false, text: text.replace(this.mask, (m) => '*'.repeat(letters(m))) };
  }
}

/** Splits a slash command: `/w Ana hello` is `w` and `Ana hello`. */
export function parseCommand(text: string): { name: string; args: string } {
  const body = text.slice(1);
  const space = body.indexOf(' ');
  const name = (space < 0 ? body : body.slice(0, space)).toLowerCase();
  return { name, args: space < 0 ? '' : body.slice(space + 1).trim() };
}

/** The first word of a command's arguments and the rest: `/w Ana hello` gives `Ana`. */
export function firstWord(args: string): { word: string; rest: string } {
  const space = args.indexOf(' ');
  return space < 0
    ? { word: args, rest: '' }
    : { word: args.slice(0, space), rest: args.slice(space + 1).trim() };
}

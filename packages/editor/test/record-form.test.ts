import { describe, expect, it, vi } from 'vitest';
import {
  closedText,
  conflictText,
  deletedText,
  discardText,
  holdLeaving,
  sameRecord,
  savedText,
  usesText,
  whenLeaving,
} from '../src/database/record.js';

/** The shared form's pure parts (P5, block p5a): what counts as a change, its words, the guard. */

describe('sameRecord', () => {
  it('ignores the order of keys and missing fields, not the order of items or the type', () => {
    expect(sameRecord({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameRecord({ x: { a: 1, b: [1, 2] } }, { x: { b: [1, 2], a: 1 } })).toBe(true);
    expect(sameRecord({ list: [1, 2] }, { list: [2, 1] })).toBe(false);
    expect(sameRecord({ a: 1 }, { a: '1' })).toBe(false);
    expect(sameRecord({ a: 1, b: undefined }, { a: 1 })).toBe(true);
  });
});

describe('the words', () => {
  it('say each thing as the brief writes it', () => {
    expect(conflictText('recipe', { row: {}, revision: 3 })).toBe(
      'Someone else saved this recipe since you opened it.',
    );
    expect(conflictText('recipe', null)).toBe(
      'Someone else deleted this recipe since you opened it.',
    );
    expect(usesText(0)).toBe('No other row names it.');
    expect(usesText(1)).toBe(
      '1 row still names it: after the delete it names a row that is not there, and Publish lists it.',
    );
    expect(usesText(3)).toBe(
      '3 rows still name it: after the delete they name a row that is not there, and Publish lists them.',
    );
    expect(discardText('Tailoring', false, 'profession')).toBe(
      'Your changes to Tailoring are not applied yet.',
    );
    expect(discardText('', true, 'profession')).toBe('This new profession is not made yet.');
    expect(savedText()).toBe('Saved. Publish to put it in the game.');
    expect(closedText('Tailoring')).toBe('Saved Tailoring. Publish to put it in the game.');
    expect(deletedText('Tailoring')).toBe('Deleted Tailoring. Publish to take it out of the game.');
  });
});

describe('the leave guard', () => {
  it('runs at once with no holder, waits for the holder with one, and at once again after', () => {
    const first = vi.fn();
    whenLeaving(first);
    expect(first).toHaveBeenCalledTimes(1);
    let handed: (() => void) | undefined;
    holdLeaving((then) => {
      handed = then;
    });
    const second = vi.fn();
    whenLeaving(second);
    expect(second).not.toHaveBeenCalled();
    handed!();
    expect(second).toHaveBeenCalledTimes(1);
    holdLeaving(null);
    const third = vi.fn();
    whenLeaving(third);
    expect(third).toHaveBeenCalledTimes(1);
  });
});

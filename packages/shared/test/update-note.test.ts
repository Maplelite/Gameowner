import { describe, expect, it } from 'vitest';
import { firstPublishNote, parseUpdateNote, updateNote } from '../src/update-note.js';

describe('the note of an update', () => {
  it('is read back from what is written, for one row and many, with new parts', () => {
    expect(parseUpdateNote({ author: 'seed', note: updateNote(1) })).toBe(1);
    expect(parseUpdateNote({ author: 'seed', note: updateNote(12, ['tidewick', 'later']) })).toBe(
      12,
    );
    expect(updateNote(2, ['later'])).toBe(
      'Update: published 2 rows of the opening (new parts: later)',
    );
  });

  it('is not read from another author, another note, or the first publish', () => {
    expect(parseUpdateNote({ author: 'owner', note: updateNote(3) })).toBeUndefined();
    expect(parseUpdateNote({ author: 'seed', note: 'Starter' })).toBeUndefined();
    expect(parseUpdateNote({ author: 'seed', note: firstPublishNote(['a', 'b']) })).toBeUndefined();
  });
});

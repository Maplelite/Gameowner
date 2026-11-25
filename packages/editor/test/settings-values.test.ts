import { describe, expect, it } from 'vitest';
import { fieldMarks, forSaving, savedMessage } from '../src/settings/values.js';

describe("the settings screen's values (B4.2c)", () => {
  it('sends a field switched to none as null, so the server clears it', () => {
    const draft = { a: 1, rate: { perSecond: 30, burst: undefined }, list: [{ x: undefined }] };
    expect(JSON.parse(JSON.stringify(forSaving(draft)))).toEqual({
      a: 1,
      rate: { perSecond: 30, burst: null },
      list: [{ x: null }],
    });
  });

  it('marks a field that applies after a restart, and names a field inside it', () => {
    expect(fieldMarks('tickRate', ['tickRate'], [])).toEqual({
      restart: 'applies after a restart',
      pending: null,
    });
    expect(fieldMarks('jobs', ['jobs.interval', 'jobs.batch'], ['jobs.interval'])).toEqual({
      restart: 'applies after a restart: interval, batch',
      pending: 'saved, waits for a restart',
    });
    expect(fieldMarks('jobsQueue', ['jobs.interval'], [])).toEqual({
      restart: null,
      pending: null,
    });
    // A live field saved by another process, not in use yet.
    expect(fieldMarks('minClientBuild', ['tickRate'], ['minClientBuild'])).toEqual({
      restart: null,
      pending: 'saved, the server applies it within a minute',
    });
  });

  it('says whether a save is in effect, waits for a restart, or cleared a secret', () => {
    expect(savedMessage([], ['tickRate'], [])).toBe('Nothing changed.');
    expect(savedMessage(['minClientBuild'], ['tickRate'], [])).toBe('Saved. In effect now.');
    expect(savedMessage(['jobs.interval'], ['jobs.interval'], [])).toBe(
      'Saved. Some changes apply after a restart.',
    );
    expect(savedMessage(['jobs'], ['jobs.interval'], [])).toBe(
      'Saved. Some changes apply after a restart.',
    );
    expect(savedMessage(['mail.host'], [], ['mail.password'])).toBe(
      'Saved. In effect now. Cleared, enter again: mail.password.',
    );
  });
});

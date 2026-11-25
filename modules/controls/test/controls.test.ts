import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import controls, { controlsSettingsSchema, type ControlsLayoutBody } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;

async function layout(): Promise<ControlsLayoutBody['layout']> {
  const res = await fetch(ts.server.url('/api/controls/layout'));
  expect(res.status).toBe(200);
  return ((await res.json()) as ControlsLayoutBody).layout;
}

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([controls]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

describe('the game default controller layout (B5.9g)', () => {
  it('serves the layout with every slot empty, so the engine defaults apply', async () => {
    const l = await layout();
    expect(l.dpad).toBe('auto');
    expect(Object.values(l.base).every((v) => v === '')).toBe(true);
    expect(Object.values(l.l).every((v) => v === '')).toBe(true);
    expect(Object.keys(l.base)).toHaveLength(16);
    expect(Object.keys(l.r)).toHaveLength(8);
  });

  it('serves a setting the game maker saved, at once', async () => {
    await ts.server.settings.set('controls', {
      base: { a: 'hotbar.1', y: 'none' },
      l: { up: 'skills' },
      dpad: 'fixed',
    });
    const l = await layout();
    expect(l.base.a).toBe('hotbar.1');
    expect(l.base.y).toBe('none');
    expect(l.base.b).toBe('');
    expect(l.l.up).toBe('skills');
    expect(l.dpad).toBe('fixed');
  });

  it('refuses a slot that is not an action id', () => {
    expect(controlsSettingsSchema.safeParse({ base: { a: 'not an action!' } }).success).toBe(false);
    expect(controlsSettingsSchema.safeParse({ dpad: 'sideways' }).success).toBe(false);
    expect(controlsSettingsSchema.safeParse({ base: { a: 'hotbar.3' } }).success).toBe(true);
  });
});

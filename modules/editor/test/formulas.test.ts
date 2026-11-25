import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import accounts from '@mmorpg/module-accounts';
import characters, { statDefs } from '@mmorpg/module-characters';
import editor, { describeSchema } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let cookie: string;

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, editor]);
  await ts.server.start();
  cookie = await signUp(ts, 'dee@example.com');
  await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role: 'designer' });
  const a = { author: 'test' };
  for (const key of ['str', 'dex']) {
    await ts.server.content.saveDraft(statDefs, statDefs.schema.parse({ key, kind: 'base' }), a);
  }
});

afterEach(async () => {
  await ts.server.stop();
});

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(ts.server.url(`/api/editor${path}`), {
    method,
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const check = (source: string, test?: unknown) =>
  call('POST', '/formulas/check', { context: 'characters.stat', source, test });

describe('formula field (B4.3)', () => {
  it('marks formula fields in the schema with their context', () => {
    expect(describeSchema(statDefs.schema)).toMatchObject({
      fields: { formula: { kind: 'string', formula: 'characters.stat', default: '' } },
    });
  });

  it('lists what a context may use, with the keys being edited', async () => {
    const res = await call('GET', '/formulas/characters.stat');
    expect(res.body).toMatchObject({
      name: 'characters.stat',
      returns: 'number',
      variables: { level: 'number' },
      keys: { stat: ['dex', 'str'] },
    });
    const fns = res.body.functions as { name: string; scope: string; params: string[] }[];
    expect(fns.find((f) => f.name === 'stat')).toMatchObject({ scope: 'context', params: ['key'] });
    expect(fns.find((f) => f.name === 'min')).toMatchObject({ scope: 'global', variadic: true });
    expect((await call('GET', '/formulas/nope.nope')).status).toBe(404);
  });

  it('puts each error at its position in the source', async () => {
    expect((await check('1 + * 2')).body.errors).toEqual([
      { message: expect.any(String), position: 4 },
    ]);
    const unknown = (await check('stat(str) + speed')).body.errors as { position: number }[];
    expect(unknown[0]!.position).toBe('stat(str) + '.length);
    const open = (await check('min(1, 2')).body.errors as { position: number }[];
    expect(open[0]!.position).toBe('min(1, 2'.length);
    expect((await check('')).body).toEqual({ errors: [], dependencies: null });
  });

  it('shows dependencies and runs the formula with test values', async () => {
    const res = await check('stat(str) * 2 + level + min(stat(dex), 3)', {
      variables: { level: 10 },
      keys: { stat: { str: 5, dex: 7 } },
    });
    expect(res.body).toEqual({
      errors: [],
      dependencies: {
        variables: ['level'],
        functions: ['min', 'stat'],
        keys: { stat: ['dex', 'str'] },
      },
      value: 23,
    });
    // Without values, everything reads 0.
    expect((await check('stat(str) + 1', {})).body.value).toBe(1);
  });
});

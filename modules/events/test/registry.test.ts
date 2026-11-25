import { afterEach, describe, expect, it } from 'vitest';
import editor from '@mmorpg/module-editor';
import { commandTextKeys, eventPages } from '../src/index.js';
import { signUp } from '../../../tests/support/accounts.js';
import type { TestServer } from '../../../tests/support/server.js';
import { content, CHEST, MODULES, start } from './support.js';

/**
 * What the event editor (B6.9b) reads from the server: every command and condition a module
 * that is on registers, with its parameters as form fields, and the dialogue keys the Text
 * panel lists.
 */

let ts: TestServer;
afterEach(async () => {
  await ts?.server.stop();
});

interface Entry {
  name: string;
  module: string;
  category: string;
  description: string;
  kind?: string;
  closer?: boolean;
  params: { kind: string; fields: Record<string, { kind: string; default?: unknown }> };
}

async function signedIn(email: string, roles: string[]) {
  const cookie = await signUp(ts, email);
  for (const role of roles) await ts.server.executeCommand('accounts.role', { email, role });
  return (path: string, init: RequestInit = {}) =>
    fetch(ts.server.url(`/api${path}`), {
      ...init,
      headers: { cookie, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    });
}

describe('the event editor registry route', () => {
  it('lists the interpreter commands, the kernel script commands and the conditions with their forms', async () => {
    ts = await start(content(), [...MODULES, editor]);
    const get = await signedIn('dee@example.com', ['designer']);
    const res = await get('/events/registry');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { commands: Entry[]; conditions: Entry[] };
    const by = (name: string) => body.commands.find((c) => c.name === name)!;

    // The interpreter's own commands, grouped as the picker shows them.
    expect(by('events.show-text')).toMatchObject({ module: 'events', category: 'Message' });
    expect(by('events.show-text').params.fields.pages).toMatchObject({ kind: 'array' });
    expect(by('events.choices').category).toBe('Message');
    expect(by('events.if').category).toBe('Flow');
    expect(by('events.control-switch').category).toBe('State');
    expect(by('events.script').category).toBe('Script');
    expect(by('events.transfer').category).toBe('Movement');
    // Closers are added by the editor with the command that opens them.
    for (const name of ['events.else', 'events.when', 'events.end', 'events.repeat']) {
      expect(by(name).closer).toBe(true);
    }
    expect(by('events.if').closer).toBeUndefined();
    // Defaults come with the fields, so a new command starts filled in.
    expect(by('events.control-switch').params.fields.state).toMatchObject({
      kind: 'enum',
      default: 'on',
    });

    // A kernel command marked for scripts (inventory's) is there as a script command, in
    // the Items group; a command meant for the console only is not.
    expect(by('inventory.give')).toMatchObject({ kind: 'script', category: 'Items' });
    expect(body.commands.some((c) => c.name === 'events.set-switch')).toBe(false);

    // A module's own commands appear with no change to the editor: the probe's are in.
    expect(by('probe.count')).toMatchObject({ module: 'probe', kind: 'event', category: 'Probe' });

    // Registered conditions come with their parameter forms, from any module.
    const quest = body.conditions.find((c) => c.name === 'probe.quest')!;
    expect(quest).toMatchObject({ module: 'probe', category: 'Probe' });
    expect(quest.params.kind).toBe('object');
    expect(body.conditions.some((c) => c.name === 'inventory.has')).toBe(true);
  });

  it('needs the editor role: no session is refused, and a player without the role is too', async () => {
    ts = await start(content(), MODULES);
    expect((await fetch(ts.server.url('/api/events/registry'))).status).toBe(401);
    const player = await signedIn('pat@example.com', []);
    expect((await player('/events/registry')).status).toBe(403);
    const designer = await signedIn('dee@example.com', ['designer']);
    expect((await designer('/events/registry')).status).toBe(200);
  });
});

describe('dialogue string keys', () => {
  it('finds the keys a command list names and leaves plain text alone', () => {
    const list = [
      {
        command: 'events.show-text',
        params: { pages: ['events.text.7.1', 'Hello there.', 'a.b'] },
      },
      {
        command: 'events.choices',
        params: {
          text: 'events.text.7.2',
          choices: ['events.text.7.3', 'Bye', 'events.text.7.3'],
          name: 'npcs.name.4',
        },
      },
      // Another module's command is none of events' business.
      { command: 'shops.open', params: { shop: 1, text: 'shops.text.1' } },
      { command: 'events.wait', params: { ms: 5 } },
    ];
    expect(commandTextKeys(list as never)).toEqual([
      'events.text.7.1',
      'a.b',
      'events.text.7.3',
      'events.text.7.2',
      'npcs.name.4',
    ]);
    expect(commandTextKeys([])).toEqual([]);
  });

  it('shows in the Text panel with its text, and a key with no text is found by the publish check', async () => {
    ts = await start(
      [
        ...content(),
        [
          eventPages,
          {
            id: 900,
            event: CHEST,
            page: 9,
            commands: [
              { command: 'events.show-text', params: { pages: ['events.text.page900.1'] } },
              { command: 'events.show-text', params: { pages: ['events.text.page900.2'] } },
              { command: 'events.show-text', params: { pages: ['Plain words, no key.'] } },
            ],
          },
        ],
      ],
      [...MODULES, editor],
    );
    const api = await signedIn('dee@example.com', ['designer', 'publisher']);
    const put = await api('/editor/strings/en/events.text.page900.1', {
      method: 'PUT',
      body: JSON.stringify({ text: 'Welcome, traveller.' }),
    });
    expect(put.status).toBe(200);

    const table = (await (await api('/editor/strings?locale=en')).json()) as {
      rows: { key: string; usedBy: string[]; text: string | null; missing: boolean }[];
    };
    const one = table.rows.find((r) => r.key === 'events.text.page900.1')!;
    expect(one).toMatchObject({ text: 'Welcome, traveller.', missing: false });
    expect(one.usedBy).toEqual(['events.page/900']);
    // The second key has no text: the Text panel lists it as missing.
    expect(table.rows.find((r) => r.key === 'events.text.page900.2')).toMatchObject({
      text: null,
      missing: true,
    });
    // Plain text is never a key.
    expect(table.rows.some((r) => r.key.startsWith('Plain'))).toBe(false);

    // The publish check names the page whose key has no text.
    const issues = (await ts.server.content.validate()).filter((i) =>
      i.message.includes('events.text.page900.2'),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ contentType: 'events.page', key: '900' });
    expect(issues.some((i) => i.message.includes('events.text.page900.1'))).toBe(false);
  });
});

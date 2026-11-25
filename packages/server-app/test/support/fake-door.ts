import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Field {
  group: string;
  path: string;
  description: string;
  set: boolean;
  updatedAt: string | null;
  readable: boolean;
}

/** What the game's door says, with its own state; records what it was asked. */
export class FakeDoor {
  server!: Server;
  port = 0;
  fields: Field[] = [
    {
      group: 'accounts',
      path: 'signIn.google.clientSecret',
      description: '',
      set: false,
      updatedAt: null,
      readable: true,
    },
    {
      group: 'accounts',
      path: 'signIn.apple.clientSecret',
      description: '',
      set: false,
      updatedAt: null,
      readable: true,
    },
    {
      group: 'editor',
      path: 'github.token',
      description: '',
      set: false,
      updatedAt: null,
      readable: true,
    },
    {
      group: 'server',
      path: 'mail.password',
      description: '',
      set: false,
      updatedAt: null,
      readable: true,
    },
  ];
  values = new Map<string, string>();
  saves: Record<string, unknown>[] = [];
  publicUrl = 'https://play.example.com';
  clientIds = new Map<string, string>();
  enabled = new Map<string, boolean>();
  signIn() {
    const secretFor = (id: string) => ({
      path: `signIn.${id}.clientSecret`,
      set: this.values.has(`signIn.${id}.clientSecret`),
      updatedAt: null,
      readable: true,
    });
    return {
      available: true,
      publicUrl: this.publicUrl,
      providers: ['google', 'apple'].map((id) => ({
        id,
        label: id === 'google' ? 'Google' : 'Apple',
        enabled: this.enabled.get(id) ?? false,
        clientId: this.clientIds.get(id) ?? '',
        ...(id === 'apple' ? { teamId: 'T1', keyId: 'K1' } : {}),
        redirectUri: `${this.publicUrl}/api/accounts/oauth/${id}/callback`,
        secret: secretFor(id),
      })),
    };
  }
  auth: (string | undefined)[] = [];
  down = false;

  async start() {
    this.server = createServer((req, res) => {
      void this.handle(req).then(([code, body]) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = (this.server.address() as AddressInfo).port;
  }

  private async handle(req: IncomingMessage): Promise<[number, unknown]> {
    this.auth.push(req.headers.authorization);
    if (this.down) return [503, {}];
    let text = '';
    for await (const c of req) text += c;
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (req.url!.endsWith('/sign-in')) return [200, this.signIn()];
    if (req.url!.endsWith('/sign-in/settings')) {
      this.saves.push(body);
      if (body.enabled === true && !body.clientId && !this.clientIds.get(String(body.provider))) {
        return [
          400,
          {
            error: 'invalid',
            issues: [{ path: 'signIn.google.clientId', message: 'Needed to turn it on.' }],
          },
        ];
      }
      if (typeof body.publicUrl === 'string') this.publicUrl = body.publicUrl;
      const cleared: string[] = [];
      const secretPath = `signIn.${String(body.provider)}.clientSecret`;
      if (
        body.provider &&
        typeof body.clientId === 'string' &&
        body.clientId !== (this.clientIds.get(String(body.provider)) ?? '') &&
        this.values.delete(secretPath)
      ) {
        this.fields.find((f) => f.path === secretPath)!.set = false;
        cleared.push(secretPath);
      }
      if (body.provider) {
        this.clientIds.set(
          String(body.provider),
          String(body.clientId ?? this.clientIds.get(String(body.provider)) ?? ''),
        );
        this.enabled.set(String(body.provider), body.enabled === true);
      }
      return [200, { ...this.signIn(), clearedSecrets: cleared }];
    }
    if (req.method === 'GET') return [200, { available: true, fields: this.fields }];
    const f = this.fields.find((x) => x.group === body.group && x.path === body.path);
    if (!f) return [404, { error: 'not_found' }];
    if (req.url!.endsWith('/test')) {
      return [200, { ok: this.values.get(f.path) === 'right', message: 'Tried against the fake.' }];
    }
    if (typeof body.value === 'string') this.values.set(f.path, body.value);
    else this.values.delete(f.path);
    f.set = this.values.has(f.path);
    f.updatedAt = new Date().toISOString();
    return [200, { ok: true }];
  }
}

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo, type Server as NetServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createTlsServer, TLSSocket } from 'node:tls';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sendSmtp } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

const PASSWORD = 'mail-pass-71f3c2';

/** A certificate for 127.0.0.1 and localhost, made for this run (openssl). */
function testCertificate(): { key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), 'smtp-test-'));
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        join(dir, 'cert.pem'),
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
      ],
      { stdio: 'ignore' },
    );
    return {
      key: readFileSync(join(dir, 'key.pem'), 'utf8'),
      cert: readFileSync(join(dir, 'cert.pem'), 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * A mail server on this machine that takes mail and keeps the conversation. With `tls` it
 * offers STARTTLS (or, with `implicit`, speaks TLS from the first byte); `inject` adds a
 * plaintext line after its STARTTLS go-ahead, as someone on the way could.
 */
async function fakeMailServer(
  options: {
    password?: string;
    starttls?: boolean;
    tls?: { key: string; cert: string };
    implicit?: boolean;
    inject?: boolean;
  } = {},
) {
  const commands: string[] = [];
  const mails: string[] = [];
  let encrypted = 0;
  const serve = (socket: Socket, greet: boolean) => {
    if (greet) socket.write('220 fake ready\r\n');
    let buffer = '';
    let data: string[] | null = null;
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      for (let i = buffer.indexOf('\r\n'); i >= 0; i = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data) {
          if (line === '.') {
            mails.push(data.join('\r\n'));
            data = null;
            socket.write('250 queued\r\n');
          } else data.push(line);
          continue;
        }
        commands.push(line);
        const verb = line.split(' ')[0]!.toUpperCase();
        if (verb === 'EHLO') {
          const tls = options.starttls && !(socket instanceof TLSSocket) ? '250-STARTTLS\r\n' : '';
          socket.write(`250-fake\r\n${tls}250 AUTH PLAIN\r\n`);
        } else if (verb === 'STARTTLS') {
          socket.off('data', onData);
          socket.write(options.inject ? '220 go ahead\r\n250 injected\r\n' : '220 go ahead\r\n');
          const secure = new TLSSocket(socket, { isServer: true, ...options.tls });
          secure.on('secure', () => encrypted++);
          secure.on('error', () => undefined);
          serve(secure, false);
          return;
        } else if (verb === 'AUTH') {
          const plain = Buffer.from(line.split(' ')[2] ?? '', 'base64').toString('utf8');
          socket.write(plain === `\0mailer\0${options.password}` ? '235 ok\r\n' : '535 denied\r\n');
        } else if (verb === 'MAIL' || verb === 'RCPT') socket.write('250 ok\r\n');
        else if (verb === 'DATA') {
          data = [];
          socket.write('354 go on\r\n');
        } else if (verb === 'QUIT') {
          socket.end('221 bye\r\n');
        } else socket.write('502 unknown\r\n');
      }
    };
    socket.on('data', onData);
    socket.on('error', () => undefined);
  };
  const server: NetServer = options.implicit
    ? createTlsServer({ ...options.tls }, (socket) => {
        encrypted++;
        serve(socket, true);
      })
    : createServer((socket) => serve(socket, true));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    commands,
    mails,
    encrypted: () => encrypted,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

let fake: Awaited<ReturnType<typeof fakeMailServer>> | undefined;
let current: TestServer | undefined;

beforeEach(async () => {
  await resetDatabase();
});

afterEach(async () => {
  await current?.server.stop();
  await fake?.close();
  current = undefined;
  fake = undefined;
});

const decodeBody = (mail: string) =>
  Buffer.from(mail.split('\r\n\r\n')[1]!.replace(/\r\n/g, ''), 'base64').toString('utf8');

describe('mail through a mail server (B4.2c)', () => {
  it('sends a plain-text mail with the user and password, its body safe from dots', async () => {
    fake = await fakeMailServer({ password: PASSWORD });
    await sendSmtp(
      {
        host: '127.0.0.1',
        port: fake.port,
        security: 'none',
        user: 'mailer',
        password: PASSWORD,
        from: 'Sample Realm <no-reply@example.com>',
      },
      { to: 'ana@example.com', subject: 'Willkommen in Größe', text: 'Hello\n.\nBye' },
    );
    expect(fake.commands).toEqual([
      'EHLO example.com',
      expect.stringMatching(/^AUTH PLAIN /),
      'MAIL FROM:<no-reply@example.com>',
      'RCPT TO:<ana@example.com>',
      'DATA',
      'QUIT',
    ]);
    const mail = fake.mails[0]!;
    expect(mail).toContain('From: Sample Realm <no-reply@example.com>');
    expect(mail).toContain('To: ana@example.com');
    expect(mail).toContain(
      `Subject: =?UTF-8?B?${Buffer.from('Willkommen in Größe').toString('base64')}?=`,
    );
    expect(decodeBody(mail)).toBe('Hello\r\n.\r\nBye');
  });

  it('names what failed without the password, and refuses headers with line breaks', async () => {
    fake = await fakeMailServer({ password: 'something else' });
    const o = {
      host: '127.0.0.1',
      port: fake.port,
      security: 'none' as const,
      user: 'mailer',
      password: PASSWORD,
      from: 'no-reply@example.com',
    };
    const err = (await sendSmtp(o, { to: 'a@example.com', subject: 's', text: 't' }).catch(
      (e: unknown) => e,
    )) as Error;
    expect(err.message).toBe('mail server refused AUTH: 535 denied');
    expect(err.message).not.toContain(PASSWORD);
    await expect(
      sendSmtp(o, { to: 'a@example.com', subject: 'hi\r\nBcc: x@example.com', text: '' }),
    ).rejects.toThrow(/line breaks/);
    await expect(
      sendSmtp({ ...o, security: 'starttls' }, { to: 'a@example.com', subject: 's', text: 't' }),
    ).rejects.toThrow(/does not offer STARTTLS/);
  });

  it("sends the server's mail through it once mail is set to smtp, with the password from the secrets", async () => {
    fake = await fakeMailServer({ password: PASSWORD });
    current = testServer([], { secretsKey: randomBytes(32).toString('base64') });
    const server = current.server;
    await server.start();
    await server.mailer.send({ to: 'bo@example.com', subject: 'Logged', text: 'kept in the log' });
    expect(current.logs.some((l) => l.msg === 'mail' && l.data?.to === 'bo@example.com')).toBe(
      true,
    );

    const saved = await server.configAdmin.save(
      'server',
      {
        mail: {
          mode: 'smtp',
          host: '127.0.0.1',
          port: fake.port,
          security: 'none',
          user: 'mailer',
          from: 'no-reply@example.com',
        },
      },
      { by: 'console', revision: 0 },
    );
    expect(saved.ok).toBe(true);
    // Entered after the mail server is set: changing it clears the password.
    await server.configAdmin.setSecret('server', 'mail.password', PASSWORD, 'console');
    await server.mailer.send({ to: 'cy@example.com', subject: 'Sent', text: 'over smtp' });
    await server.mailer.idle();
    expect(fake.mails).toHaveLength(1);
    expect(decodeBody(fake.mails[0]!)).toBe('over smtp');
    // Sent mail is not copied into the log, and the password is in neither.
    expect(current.logs.some((l) => l.msg === 'mail' && l.data?.to === 'cy@example.com')).toBe(
      false,
    );
    expect(JSON.stringify(current.logs)).not.toContain(PASSWORD);
  });
  it('encrypts with STARTTLS and with TLS from the first byte, checking the certificate', async () => {
    const tls = testCertificate();
    const mail = { to: 'ana@example.com', subject: 'Hi', text: 'over tls' };
    const o = {
      host: '127.0.0.1',
      user: 'mailer',
      password: PASSWORD,
      from: 'no-reply@example.com',
      ca: tls.cert,
    };
    fake = await fakeMailServer({ password: PASSWORD, starttls: true, tls });
    await sendSmtp({ ...o, port: fake.port, security: 'starttls' }, mail);
    expect(fake.encrypted()).toBe(1);
    // Hello again once encrypted, and the password only then.
    expect(fake.commands.slice(0, 4)).toEqual([
      'EHLO example.com',
      'STARTTLS',
      'EHLO example.com',
      expect.stringMatching(/^AUTH PLAIN /),
    ]);
    expect(decodeBody(fake.mails[0]!)).toBe('over tls');
    // A certificate nobody vouches for is refused before the password goes.
    const unknown = await sendSmtp(
      { ...o, ca: undefined, port: fake.port, security: 'starttls' },
      mail,
    )
      .then(() => 'sent')
      .catch((e: Error) => e.message);
    expect(unknown).toMatch(/self.signed|certificate/i);
    expect(fake.commands.filter((c) => c.startsWith('AUTH'))).toHaveLength(1);
    await fake.close();

    fake = await fakeMailServer({ password: PASSWORD, tls, implicit: true });
    await sendSmtp({ ...o, port: fake.port, security: 'tls' }, mail);
    expect(fake.encrypted()).toBe(1);
    expect(fake.mails).toHaveLength(1);
  });

  it('refuses a reply slipped in before STARTTLS encryption starts', async () => {
    const tls = testCertificate();
    fake = await fakeMailServer({ password: PASSWORD, starttls: true, tls, inject: true });
    await expect(
      sendSmtp(
        {
          host: '127.0.0.1',
          port: fake.port,
          security: 'starttls',
          user: 'mailer',
          password: PASSWORD,
          from: 'no-reply@example.com',
          ca: tls.cert,
        },
        { to: 'a@example.com', subject: 's', text: 't' },
      ),
    ).rejects.toThrow(/sent more after STARTTLS/);
    expect(fake.commands.some((c) => c.startsWith('AUTH'))).toBe(false);
  });

  it('gives up on a mail server that never answers or never starts encryption', async () => {
    // Takes the connection and says nothing, not even the TLS handshake.
    const silent = createServer(() => undefined);
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    const port = (silent.address() as AddressInfo).port;
    const o = { host: '127.0.0.1', port, user: '', from: 'a@example.com', timeoutMs: 200 };
    const mail = { to: 'b@example.com', subject: 's', text: 't' };
    try {
      const started = Date.now();
      await expect(sendSmtp({ ...o, security: 'tls' }, mail)).rejects.toThrow(/in time/);
      await expect(sendSmtp({ ...o, security: 'none' }, mail)).rejects.toThrow(/in time/);
      expect(Date.now() - started).toBeLessThan(3000);
    } finally {
      silent.close();
    }
  });

  it('never sends the password unencrypted to another machine', async () => {
    await expect(
      sendSmtp(
        {
          host: 'smtp.example.com',
          port: 25,
          security: 'none',
          user: 'mailer',
          password: PASSWORD,
          from: 'a@example.com',
        },
        { to: 'b@example.com', subject: 's', text: 't' },
      ),
    ).rejects.toThrow(/unencrypted/);
  });

  it('never holds up or fails the caller: a mail the server cannot take is tried again in the background', async () => {
    current = testServer([], { secretsKey: randomBytes(32).toString('base64') });
    const server = current.server;
    await server.start();
    // A port where nothing listens.
    const closed = createServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((r) => closed.close(() => r()));
    await server.configAdmin.save(
      'server',
      { mail: { mode: 'smtp', host: '127.0.0.1', port, security: 'none', from: 'a@example.com' } },
      { by: 'console', revision: 0 },
    );
    const started = Date.now();
    await server.mailer.send({ to: 'cy@example.com', subject: 'Reset', text: 'link' });
    expect(Date.now() - started).toBeLessThan(50);
    await server.mailer.idle();
    expect(current.logs.find((l) => l.msg === 'mail not sent yet, trying again')).toMatchObject({
      level: 'warn',
      data: { to: 'cy@example.com', inMs: 5000 },
    });
    // At shutdown the waiting retry is given up, and said so.
    await server.stop();
    expect(current.logs.find((l) => l.msg === 'mail not sent: the server stopped')).toMatchObject({
      data: { count: 1 },
    });
  });
});

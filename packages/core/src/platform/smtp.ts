import { randomUUID } from 'node:crypto';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';

/** A mail server to send through (the server config `mail`, B4.2c). */
export interface SmtpOptions {
  host: string;
  port: number;
  /** `tls` from the first byte (port 465), `starttls` after hello (587), `none` locally. */
  security: 'starttls' | 'tls' | 'none';
  user: string;
  password?: string;
  from: string;
  /** How long to wait for the connection and for each answer (default 30 s). */
  timeoutMs?: number;
  /** Certificates to trust beside the usual ones, for a mail server with its own (tests). */
  ca?: string;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Whether a mail server name is this machine, where an unencrypted connection is fine. */
export const isLoopbackHost = (host: string): boolean =>
  LOOPBACK.has(host.trim().toLowerCase()) || /^127\.\d+\.\d+\.\d+$/.test(host.trim());

/** The name TLS checks the certificate against; an address has none (RFC 6066). */
const serverName = (host: string) => (isIP(host) ? undefined : host);

/** Waits for a socket event, failing on an error or after `ms`, when the socket is closed. */
function waitFor(socket: Socket, event: string, ms: number, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      done();
      socket.destroy();
      reject(new Error(`the mail server did not ${what} in time`));
    }, ms);
    const ok = () => {
      done();
      resolve();
    };
    const fail = (err: Error) => {
      done();
      reject(err);
    };
    const done = () => {
      clearTimeout(timer);
      socket.off(event, ok);
      socket.off('error', fail);
    };
    socket.once(event, ok);
    socket.once('error', fail);
  });
}

interface Reply {
  code: number;
  text: string;
}

/** The address inside `Name <address>`, or the whole text. */
function addressOf(text: string): string {
  return (/<([^<>]+)>\s*$/.exec(text)?.[1] ?? text).trim();
}

/** A header value: plain when it is ASCII, else an encoded word. */
function header(text: string): string {
  return /^[\x20-\x7e]*$/.test(text)
    ? text
    : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

/** A plain-text mail with its body in base64, so no line can end the data early. */
export function smtpMessage(
  from: string,
  mail: { to: string; subject: string; text: string },
  now = new Date(),
): string {
  const domain = addressOf(from).split('@')[1] ?? 'localhost';
  const body = Buffer.from(mail.text.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64');
  return [
    `From: ${header(from)}`,
    `To: ${mail.to}`,
    `Subject: ${header(mail.subject)}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...(body.match(/.{1,76}/g) ?? ['']),
  ].join('\r\n');
}

/** One conversation with a mail server: commands out, replies in. */
class Conversation {
  private buffer = '';
  private lines: string[] = [];
  private readonly replies: Reply[] = [];
  private waiting: ((r: Reply | Error) => void) | undefined;
  private failure: Error | undefined;

  constructor(
    private socket: Socket,
    private readonly timeoutMs: number,
  ) {
    this.listen(socket);
  }

  private readonly onData = (chunk: Buffer) => {
    this.buffer += chunk.toString('utf8');
    for (let i = this.buffer.indexOf('\n'); i >= 0; i = this.buffer.indexOf('\n')) {
      const line = this.buffer.slice(0, i).replace(/\r$/, '');
      this.buffer = this.buffer.slice(i + 1);
      this.lines.push(line);
      // The last line of a reply has a space (or nothing) after its code; others a dash.
      if (/^\d{3}(?: |$)/.test(line)) {
        this.replies.push({
          code: Number(line.slice(0, 3)),
          text: this.lines.map((l) => l.slice(4)).join('\n'),
        });
        this.lines = [];
      }
    }
    this.deliver();
  };

  private readonly onError = (err: Error) => {
    this.failure = err;
    this.deliver();
  };

  private readonly onClose = () => {
    this.failure ??= new Error('the mail server closed the connection');
    this.deliver();
  };

  private listen(socket: Socket): void {
    socket.setTimeout(this.timeoutMs, () =>
      socket.destroy(new Error('the mail server did not answer in time')),
    );
    socket.on('data', this.onData);
    socket.on('error', this.onError);
    socket.on('close', this.onClose);
  }

  private unlisten(socket: Socket): void {
    socket.off('data', this.onData);
    socket.off('error', this.onError);
    socket.off('close', this.onClose);
    socket.setTimeout(0);
  }

  private deliver(): void {
    if (!this.waiting) return;
    const next = this.replies.shift() ?? this.failure;
    if (!next) return;
    const waiting = this.waiting;
    this.waiting = undefined;
    waiting(next);
  }

  private reply(): Promise<Reply> {
    return new Promise((resolve, reject) => {
      this.waiting = (r) => (r instanceof Error ? reject(r) : resolve(r));
      this.deliver();
    });
  }

  /**
   * Sends a line (none for the greeting) and waits for a reply with one of the codes.
   * `name` is what an error calls the command, so a password is never in one.
   */
  async send(line: string | null, codes: number[], name = line ?? 'greeting'): Promise<string> {
    if (line !== null) this.socket.write(`${line}\r\n`);
    const r = await this.reply();
    if (!codes.includes(r.code)) {
      throw new Error(`mail server refused ${name}: ${r.code} ${r.text.slice(0, 200)}`);
    }
    return r.text;
  }

  /**
   * STARTTLS: the same connection, encrypted from here on. Anything the server sent after
   * its go-ahead came before encryption, where anyone on the way could have added it: it
   * ends the conversation instead of being read as an answer to an encrypted command.
   */
  async upgrade(host: string, ca: string | undefined): Promise<void> {
    if (this.buffer !== '' || this.lines.length > 0 || this.replies.length > 0) {
      throw new Error('the mail server sent more after STARTTLS: refused');
    }
    this.unlisten(this.socket);
    const secure: TLSSocket = tlsConnect({ socket: this.socket, servername: serverName(host), ca });
    await waitFor(secure, 'secureConnect', this.timeoutMs, 'start encryption');
    this.socket = secure;
    this.listen(secure);
  }

  close(): void {
    this.unlisten(this.socket);
    this.socket.on('error', () => undefined);
    this.socket.end();
  }
}

async function open(o: SmtpOptions, timeoutMs: number): Promise<Socket> {
  const socket =
    o.security === 'tls'
      ? tlsConnect({ host: o.host, port: o.port, servername: serverName(o.host), ca: o.ca })
      : netConnect({ host: o.host, port: o.port });
  await waitFor(socket, o.security === 'tls' ? 'secureConnect' : 'connect', timeoutMs, 'answer');
  return socket;
}

/** Sends one plain-text mail through a mail server (RFC 5321, AUTH PLAIN). */
export async function sendSmtp(
  o: SmtpOptions,
  mail: { to: string; subject: string; text: string },
): Promise<void> {
  if (!o.host) throw new Error('mail.host is not set in the server settings');
  if (!o.from) throw new Error('mail.from is not set in the server settings');
  for (const v of [o.from, mail.to, mail.subject]) {
    if (/[\r\n]/.test(v)) throw new Error('mail headers cannot hold line breaks');
  }
  // A password goes unencrypted only to this machine.
  if (o.user && o.security === 'none' && !isLoopbackHost(o.host)) {
    throw new Error('mail.security none sends the password unencrypted: only for this machine');
  }
  const timeoutMs = o.timeoutMs ?? 30_000;
  const conversation = new Conversation(await open(o, timeoutMs), timeoutMs);
  try {
    await conversation.send(null, [220]);
    const hello = `EHLO ${addressOf(o.from).split('@')[1] ?? 'localhost'}`;
    let offers = await conversation.send(hello, [250]);
    if (o.security === 'starttls') {
      if (!/^STARTTLS\b/im.test(offers)) {
        throw new Error('the mail server does not offer STARTTLS; set mail.security');
      }
      await conversation.send('STARTTLS', [220]);
      await conversation.upgrade(o.host, o.ca);
      offers = await conversation.send(hello, [250]);
    }
    if (o.user) {
      const plain = Buffer.from(`\0${o.user}\0${o.password ?? ''}`, 'utf8').toString('base64');
      await conversation.send(`AUTH PLAIN ${plain}`, [235], 'AUTH');
    }
    await conversation.send(`MAIL FROM:<${addressOf(o.from)}>`, [250]);
    await conversation.send(`RCPT TO:<${addressOf(mail.to)}>`, [250, 251]);
    await conversation.send('DATA', [354]);
    await conversation.send(`${smtpMessage(o.from, mail)}\r\n.`, [250], 'the mail');
    await conversation.send('QUIT', [221]).catch(() => undefined);
  } finally {
    conversation.close();
  }
}

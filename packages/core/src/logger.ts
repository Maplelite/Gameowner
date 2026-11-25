import type { Logger } from '@mmorpg/sdk';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';
const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export interface LogRecord {
  level: Exclude<LogLevel, 'silent'>;
  scope: string;
  msg: string;
  data?: Record<string, unknown>;
}

export type LogSink = (record: LogRecord) => void;

const consoleSink: LogSink = (r) => {
  const line = JSON.stringify({
    t: new Date().toISOString(),
    level: r.level,
    scope: r.scope,
    msg: r.msg,
    ...r.data,
  });
  if (r.level === 'error' || r.level === 'warn') process.stderr.write(line + '\n');
  else process.stdout.write(line + '\n');
};

export class CoreLogger implements Logger {
  constructor(
    private readonly scope: string,
    private readonly level: LogLevel,
    private readonly sink: LogSink = consoleSink,
  ) {}

  child(scope: string): CoreLogger {
    return new CoreLogger(scope, this.level, this.sink);
  }

  private write(
    level: Exclude<LogLevel, 'silent'>,
    msg: string,
    data?: Record<string, unknown>,
  ): void {
    if (RANK[level] < RANK[this.level]) return;
    this.sink({ level, scope: this.scope, msg, data });
  }

  debug(msg: string, data?: Record<string, unknown>): void {
    this.write('debug', msg, data);
  }
  info(msg: string, data?: Record<string, unknown>): void {
    this.write('info', msg, data);
  }
  warn(msg: string, data?: Record<string, unknown>): void {
    this.write('warn', msg, data);
  }
  error(msg: string, data?: Record<string, unknown>): void {
    this.write('error', msg, data);
  }
}

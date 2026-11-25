import { Server, type LogRecord, type ServerConfigInput } from '@mmorpg/core';
import type { ModuleDefinition } from '@mmorpg/sdk';
import { TEST_DATABASE_URL } from './db.js';

export interface TestServer {
  server: Server;
  logs: LogRecord[];
}

/**
 * A server on a random port with manual ticks and captured logs. `saved` is the server
 * config saved in the settings screen, as main reads it before a start (B4.2c).
 */
export function testServer(
  modules: ModuleDefinition[] = [],
  config: Partial<ServerConfigInput> = {},
  saved?: Record<string, unknown>,
): TestServer {
  const logs: LogRecord[] = [];
  const server = new Server({
    saved,
    config: {
      databaseUrl: TEST_DATABASE_URL,
      host: '127.0.0.1',
      port: 0,
      autoTick: false,
      logLevel: 'debug',
      ...config,
    },
    modules,
    logSink: (r) => logs.push(r),
  });
  return { server, logs };
}

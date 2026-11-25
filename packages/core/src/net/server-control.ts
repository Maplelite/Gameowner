/**
 * The hub (W0s2; the game itself before) asks the server app that started it: the app's control
 * panel listens on this computer, and the hub is given its address and a token made for that
 * start (PANEL_URL and PANEL_TOKEN, see config.ts). This is the client of the panel's closed
 * list of routes (packages/server-app/src/panel.ts HUB_ROUTES). The token is held here and sent in one
 * header; it is never logged, written or sent to a browser.
 */

export interface PanelLogLine {
  id: number;
  at: string;
  source: 'app' | 'game' | 'database';
  text: string;
}

export interface PanelBackup {
  name: string;
  at: string;
  size: number;
  pinned: boolean;
  kind: 'restore' | 'update' | null;
}

export interface PanelRelease {
  tag: string;
  name: string;
  notes: string;
  publishedAt: string;
  relation: 'newer' | 'running' | 'older' | 'unknown';
  problem: string | null;
}

export interface PanelStatus {
  /** The game's state: stopped, starting, running, stopping or crashed. */
  status: string;
  /** The hub's state (W0s2); the same words. */
  hub?: { status: string };
  /** Where the game listens on this computer while it runs (127.0.0.1), for the hub to pass to. */
  gamePort?: number | null;
  busy: string | null;
  error: string | null;
  players: number | null;
  startedAt: string | null;
  uptimeSeconds: number | null;
  backups: { count: number; lastAt: string | null; nextAt: string | null; everyMinutes: number };
  versions: {
    running: string | null;
    previous: string | null;
    cannotUpdate: string | null;
    checked: { at: string; releases: PanelRelease[]; error: string | null } | null;
    /** The last update or way back: how it ended (kept across the restart it makes). */
    last?: { ok: boolean; message: string; at: string } | null;
  };
  /** The website's own version, apart from the game's (owner, 16 November). */
  site?: {
    version: string | null;
    previous: string | null;
    checked: { at: string; releases: PanelRelease[]; error: string | null } | null;
  };
  /** How this game's memory and CPU limits are applied (K2): a systemd scope, Node's heap size, or not at all. */
  limits?: { mode: 'systemd' | 'node' | 'none'; memoryMb: number | null; cpu: number | null };
}

/** What the game may ask of the server app: exactly the panel's list for the game. */
export interface ServerControl {
  status(): Promise<PanelStatus>;
  logs(since: number): Promise<PanelLogLine[]>;
  backups(): Promise<PanelBackup[]>;
  backupNow(): Promise<PanelBackup>;
  restore(name: string): Promise<void>;
  checkVersions(): Promise<void>;
  update(tag: string): Promise<void>;
  goBack(): Promise<void>;
  restart(): Promise<void>;
  announce(text: string): Promise<void>;
  /** The website's released versions, its update and its way back: the game is not touched. */
  checkSite(): Promise<void>;
  updateSite(tag: string): Promise<void>;
  goBackSite(): Promise<void>;
  /** Starts the game (W0s2); the hub and the database are up already. */
  launch(): Promise<void>;
  /** Tells the players, saves and signs them out, and stops the game (the hub stays up). */
  stop(message?: string): Promise<void>;
}

/** A refusal of the panel, in the words it gave (they are for people). */
export class PanelRefusal extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Only the panel on this computer is ever called. */
export function panelAddress(url: string | undefined): URL | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
      ? u
      : null;
  } catch {
    return null;
  }
}

export function panelControl(
  url: string,
  token: string,
  fetcher: typeof fetch = fetch,
): ServerControl {
  const base = panelAddress(url);
  if (!base) throw new Error('PANEL_URL must be an http address on this computer');
  const call = async <T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    timeoutMs = 60_000,
  ): Promise<T> => {
    let res: Response;
    try {
      res = await fetcher(new URL(path, base), {
        method,
        headers: { 'x-panel-token': token, 'content-type': 'application/json' },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new PanelRefusal('The server app did not answer.', 502);
    }
    const text = await res.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      const message = (data as { error?: unknown }).error;
      throw new PanelRefusal(
        typeof message === 'string' && message ? message : `The server app answered ${res.status}.`,
        res.status,
      );
    }
    return data as T;
  };
  return {
    status: () => call('GET', '/api/status'),
    logs: async (since) =>
      (await call<{ lines: PanelLogLine[] }>('GET', `/api/logs?since=${Math.max(0, since)}`)).lines,
    backups: async () => (await call<{ backups: PanelBackup[] }>('GET', '/api/backups')).backups,
    // A dump of a large database takes minutes: wait for it.
    backupNow: () => call('POST', '/api/backups', undefined, 10 * 60_000),
    restore: async (name) => void (await call('POST', '/api/restore', { name })),
    checkVersions: async () => void (await call('POST', '/api/versions/check')),
    update: async (tag) => void (await call('POST', '/api/update', { tag })),
    goBack: async () => void (await call('POST', '/api/go-back')),
    restart: async () => void (await call('POST', '/api/restart')),
    checkSite: async () => void (await call('POST', '/api/site/check')),
    updateSite: async (tag) => void (await call('POST', '/api/site/update', { tag })),
    goBackSite: async () => void (await call('POST', '/api/site/go-back')),
    announce: async (text) => void (await call('POST', '/api/announce', { text })),
    launch: async () => void (await call('POST', '/api/game/launch')),
    stop: async (message) =>
      void (await call('POST', '/api/game/stop', message ? { message } : {})),
  };
}

import type { TerrainSegment } from '../../shared/terrain';
import type {
  ClientMsg,
  DropState,
  FloatText,
  JobId,
  MapInfo,
  MobState,
  Npc,
  PlayerState,
  Portal,
  PotionId,
  ProjState,
  ServerMsg,
  StatKey,
} from '../../shared/protocol';

interface Snap {
  recv: number;
  players: PlayerState[];
  mobs: MobState[];
  projs: ProjState[];
  drops: DropState[];
}

export interface ViewText {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  big?: boolean;
}

export interface View {
  players: PlayerState[];
  mobs: MobState[];
  projs: ProjState[];
  drops: DropState[];
  texts: ViewText[];
}

const INTERP_DELAY = 90;
const TEXT_TTL = 0.95;

function merge<T extends { id: string; x: number; y: number }>(prevList: T[], nextList: T[], alpha: number): T[] {
  const prev = new Map<string, T>();
  for (const item of prevList) prev.set(item.id, item);
  const out: T[] = [];
  for (const item of nextList) {
    const before = prev.get(item.id);
    if (!before) {
      out.push(item);
      continue;
    }
    out.push({ ...item, x: before.x + (item.x - before.x) * alpha, y: before.y + (item.y - before.y) * alpha });
  }
  return out;
}

export class Net {
  youId = '';
  map: MapInfo | null = null;
  surfaces: TerrainSegment[] = [];
  portals: Portal[] = [];
  npcs: Npc[] = [];
  connected = false;

  onEvent: ((msg: ServerMsg) => void) | null = null;
  onStatus: ((text: string | null, tone: 'ok' | 'warn') => void) | null = null;

  private ws: WebSocket | null = null;
  private snaps: Snap[] = [];
  private texts: { id: number; x: number; y: number; text: string; color: string; born: number; big?: boolean }[] = [];
  private joinIntent: { name: string; job: JobId } | null = null;
  private reconnectTimer: number | null = null;
  private closedByUser = false;

  connect(): void {
    this.closedByUser = false;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${proto}://${location.host}/ws`);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.connected = true;
      this.onStatus?.(null, 'ok');
      if (this.joinIntent) this.send({ t: 'join', name: this.joinIntent.name, job: this.joinIntent.job });
    };

    ws.onmessage = (event) => {
      this.handle(typeof event.data === 'string' ? event.data : '');
    };

    ws.onclose = () => {
      this.connected = false;
      this.onStatus?.('Connection lost — reconnecting…', 'warn');
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  join(name: string, job: JobId): void {
    this.joinIntent = { name, job };
    this.send({ t: 'join', name, job });
  }

  chat(text: string): void {
    this.send({ t: 'chat', text });
  }

  input(i: { l: boolean; r: boolean; u: boolean; d: boolean; j: boolean; a: boolean }): void {
    this.send({ t: 'input', ...i });
  }

  alloc(stat: StatKey): void {
    this.send({ t: 'alloc', stat });
  }

  raiseSkill(id: string): void {
    this.send({ t: 'skill', id });
  }

  selectSkill(id: string | null): void {
    this.send({ t: 'select', id });
  }

  advance(job: JobId): void {
    this.send({ t: 'advance', job });
  }

  equip(item: string): void {
    this.send({ t: 'equip', item });
  }

  buy(item: PotionId): void {
    this.send({ t: 'buy', item });
  }

  usePotion(item: PotionId): void {
    this.send({ t: 'use', item });
  }

  send(msg: ClientMsg): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(msg));
  }

  sample(now: number): View {
    const texts: ViewText[] = [];
    for (const text of this.texts) {
      const age = (now - text.born) / 1000;
      if (age > TEXT_TTL) continue;
      texts.push({ id: text.id, x: text.x, y: text.y, text: text.text, color: text.color, age, big: text.big });
    }

    const snaps = this.snaps;
    if (snaps.length === 0) return { players: [], mobs: [], projs: [], drops: [], texts };

    const target = now - INTERP_DELAY;
    let a = snaps[0];
    let b = snaps[0];
    for (let i = 0; i < snaps.length; i++) {
      const snap = snaps[i];
      if (snap.recv <= target) {
        a = snap;
        b = snaps[i + 1] ?? snap;
      }
    }
    const span = b.recv - a.recv;
    const alpha = span <= 0 ? 1 : Math.min(1, Math.max(0, (target - a.recv) / span));

    return {
      players: merge(a.players, b.players, alpha),
      mobs: merge(a.mobs, b.mobs, alpha),
      projs: b.projs,
      drops: b.drops,
      texts,
    };
  }

  private handle(raw: string): void {
    if (!raw) return;
    let msg: ServerMsg;
    try {
      msg = JSON.parse(raw) as ServerMsg;
    } catch {
      return;
    }

    switch (msg.t) {
      case 'welcome':
        this.youId = msg.youId;
        this.map = msg.map;
        this.surfaces = msg.surfaces;
        this.portals = msg.portals;
        this.npcs = msg.npcs;
        this.snaps = [];
        this.texts = [];
        break;
      case 'map':
        this.map = msg.map;
        this.surfaces = msg.surfaces;
        this.portals = msg.portals;
        this.npcs = msg.npcs;
        this.snaps = [];
        break;
      case 'snap': {
        const recv = performance.now();
        this.snaps.push({ recv, players: msg.players, mobs: msg.mobs, projs: msg.projs, drops: msg.drops });
        const cutoff = recv - 1200;
        while (this.snaps.length > 2 && this.snaps[0].recv < cutoff) this.snaps.shift();
        if (this.snaps.length > 24) this.snaps.splice(0, this.snaps.length - 24);

        const seen = new Set(this.texts.map((t) => t.id));
        for (const text of msg.texts as FloatText[]) {
          if (seen.has(text.id)) continue;
          this.texts.push({ id: text.id, x: text.x, y: text.y, text: text.text, color: text.color, born: recv, big: text.big });
        }
        if (this.texts.length > 60) this.texts = this.texts.slice(-60);
        break;
      }
      default:
        break;
    }

    this.onEvent?.(msg);
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 1400);
  }
}

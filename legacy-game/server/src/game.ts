import type {
  Anim,
  ClientMsg,
  DropState,
  FloatText,
  JobId,
  MobState,
  PlayerState,
  Portal,
  Potions,
  ProjState,
  ServerMsg,
  StatKey,
  Stats,
} from '../../shared/protocol';
import {
  FIRST_JOB_LEVEL,
  FIRST_JOBS,
  JOB_INFO,
  MAX_LEVEL,
  MOB_INFO,
  POTIONS,
  SKILLS,
  accuracyFor,
  damageRange,
  expForNext,
  hitChance,
  isJob,
  isPotion,
  magicAttackFor,
  maxHpFor,
  maxMpFor,
  skillMpCost,
  skillPercent,
  weaponAttackFor,
} from '../../shared/classes';
import { ITEMS, isItem, itemsForJob } from '../../shared/items';
import { standOn } from '../../shared/terrain';
import { MAPS, MOB_INFO as MOB_DEFS, START_MAP } from './maps';
import type { SavedChar } from './persistence';

const GRAVITY = 1900;
const JUMP_V = -645;
const RUN_SPEED = 235;
const MAX_FALL = 1500;
const PLAYER_W = 26;
const PLAYER_H = 44;
const ATTACK_ANIM = 0.34;
const MOB_RESPAWN_SEC = 8;
const SNAP_INTERVAL = 1 / 20;
const TEXT_TTL_MS = 1100;
const DROP_TTL_MS = 30000;
const POTION_CD = 0.6;
const REGEN_HP = 1.5;
const REGEN_MP = 1.5;

const MELEE_SKILLS = new Set(['powerStrike', 'slashBlast', 'doubleStab', 'flashFist']);

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

export interface Conn {
  id: string;
  send: (msg: ServerMsg) => void;
  close: () => void;
  player: Player | null;
}

interface Input {
  l: boolean;
  r: boolean;
  u: boolean;
  d: boolean;
  j: boolean;
  a: boolean;
}

interface Drop {
  id: string;
  mapId: string;
  item: string;
  x: number;
  y: number;
  born: number;
}

export interface Player {
  id: string;
  connId: string;
  name: string;
  job: JobId;
  mapId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
  onGround: boolean;
  /** Terrain segment the character stands on, 0 when airborne. */
  seg: number;
  jumpHeld: boolean;
  dropT: number;
  attackCd: number;
  attackT: number;
  atkDir: -1 | 1;
  anim: Anim;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  level: number;
  exp: number;
  mesos: number;
  stats: Stats;
  ap: number;
  sp: number;
  skills: Record<string, number>;
  skill: string | null;
  potions: Potions;
  items: Record<string, number>;
  equipped: string | null;
  potionCd: number;
  invuln: number;
  hurtT: number;
  knockT: number;
  knockVx: number;
  input: Input;
}

interface Mob {
  id: string;
  kind: MobState['kind'];
  mapId: string;
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  facing: -1 | 1;
  dir: -1 | 1;
  wanderT: number;
  hurtT: number;
  dead: boolean;
  respawnT: number;
}

interface Proj {
  id: string;
  kind: ProjState['kind'];
  mapId: string;
  x: number;
  y: number;
  vx: number;
  dir: -1 | 1;
  ownerId: string;
  pct: number;
  hits: number;
  life: number;
}

interface Text {
  id: number;
  mapId: string;
  x: number;
  y: number;
  text: string;
  color: string;
  born: number;
  big?: boolean;
}

function startingStats(): Stats {
  return { str: 4, dex: 4, int: 4, luk: 4 };
}

function cleanSkills(job: JobId, raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const id of JOB_INFO[job].skills) {
    const value = (raw as Record<string, unknown>)[id];
    if (typeof value === 'number' && value > 0) out[id] = Math.min(SKILLS[id].max, Math.floor(value));
  }
  return out;
}

function cleanStats(job: JobId, raw: unknown, level: number): Stats {
  const base = startingStats();
  const stats = { ...base };
  if (raw && typeof raw === 'object') {
    for (const key of ['str', 'dex', 'int', 'luk'] as StatKey[]) {
      const value = (raw as Record<string, unknown>)[key];
      if (typeof value === 'number' && Number.isFinite(value)) {
        stats[key] = clamp(Math.floor(value), 4, 4 + level * 5 + 5);
      }
    }
  }
  const spent = stats.str + stats.dex + stats.int + stats.luk - 16;
  const allowedAp = Math.max(0, (level - 1) * 5 + 5);
  if (spent > allowedAp) {
    // Corrupt or hand-edited save: refill the job's primary stat instead.
    const info = JOB_INFO[job];
    const refund = spent - allowedAp;
    stats[info.primary] = Math.max(4, stats[info.primary] - refund);
  }
  return stats;
}

function equipBonus(p: Player): { atk: number; matk: number } {
  const def = p.equipped ? ITEMS[p.equipped] : undefined;
  return { atk: def?.atk ?? 0, matk: def?.matk ?? 0 };
}

function toState(p: Player): PlayerState {
  const bonus = equipBonus(p);
  const range = damageRange(p.job, p.stats, p.level, bonus.atk, bonus.matk);
  return {
    id: p.id,
    name: p.name,
    job: p.job,
    x: Math.round(p.x * 10) / 10,
    y: Math.round(p.y * 10) / 10,
    facing: p.facing,
    anim: p.anim,
    atk: clamp(p.attackT / ATTACK_ANIM, 0, 1),
    hp: Math.max(0, Math.round(p.hp)),
    maxHp: p.maxHp,
    mp: Math.max(0, Math.round(p.mp)),
    maxMp: p.maxMp,
    level: p.level,
    exp: Math.round(p.exp),
    expNext: expForNext(p.level),
    mesos: p.mesos,
    stats: { ...p.stats },
    ap: p.ap,
    sp: p.sp,
    skills: { ...p.skills },
    skill: p.skill,
    potions: { ...p.potions },
    items: { ...p.items },
    equipped: p.equipped,
    weaponAtk: weaponAttackFor(p.job, p.level) + bonus.atk,
    magicAtk: magicAttackFor(p.job, p.level) + bonus.matk,
    dmgMin: range.min,
    dmgMax: range.max,
  };
}

export class Game {
  readonly conns = new Map<string, Conn>();
  readonly players = new Map<string, Player>();
  readonly mobs = new Map<string, Mob>();

  private readonly projs = new Map<string, Proj>();
  private readonly drops = new Map<string, Drop>();
  private texts: Text[] = [];
  private seq = 1;
  private textSeq = 1;
  private snapAcc = 0;
  private saved: Record<string, SavedChar>;

  constructor(saved: Record<string, SavedChar>, private readonly persist: () => void) {
    this.saved = saved;
    for (const def of Object.values(MAPS)) {
      for (const spawn of def.mobs) {
        const mobInfo = MOB_DEFS[spawn.kind];
        const mob: Mob = {
          id: `m${this.seq++}`,
          kind: spawn.kind,
          mapId: def.info.id,
          homeX: spawn.x,
          homeY: spawn.y,
          x: spawn.x,
          y: spawn.y,
          vx: 0,
          vy: 0,
          hp: mobInfo.hp,
          maxHp: mobInfo.hp,
          facing: 1,
          dir: 1,
          wanderT: Math.random() * 2,
          hurtT: 0,
          dead: false,
          respawnT: 0,
        };
        this.mobs.set(mob.id, mob);
      }
    }
  }

  get playerCount(): number {
    return this.players.size;
  }

  addConn(send: (msg: ServerMsg) => void, close: () => void): Conn {
    const conn: Conn = { id: `c${this.seq++}`, send, close, player: null };
    this.conns.set(conn.id, conn);
    return conn;
  }

  removeConn(conn: Conn): void {
    const p = conn.player;
    if (p) {
      // Capture the live character into the save copy before it leaves `players`,
      // so a coalesced save cannot run after the player is gone and lose state.
      this.serialize();
      this.players.delete(p.id);
      for (const [id, proj] of this.projs) {
        if (proj.ownerId === p.id) this.projs.delete(id);
      }
      this.broadcast({ t: 'sys', text: `${p.name} left the world.` }, p.id);
      this.persist();
    }
    this.conns.delete(conn.id);
  }

  handleMessage(conn: Conn, raw: string): void {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw) as ClientMsg;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.t) {
      case 'join':
        this.join(conn, typeof msg.name === 'string' ? msg.name : '', msg.job);
        break;
      case 'input': {
        const p = conn.player;
        if (!p) return;
        p.input = {
          l: !!msg.l,
          r: !!msg.r,
          u: !!msg.u,
          d: !!msg.d,
          j: !!msg.j,
          a: !!msg.a,
        };
        break;
      }
      case 'chat': {
        const p = conn.player;
        if (!p) return;
        const text = String(msg.text ?? '')
          .replace(/[\u0000-\u001f\u007f]/g, '')
          .trim()
          .slice(0, 120);
        if (!text) return;
        this.broadcast({ t: 'chat', from: p.name, job: p.job, text });
        break;
      }
      case 'alloc': {
        const p = conn.player;
        if (!p) return;
        const stat = msg.stat;
        if (stat !== 'str' && stat !== 'dex' && stat !== 'int' && stat !== 'luk') return;
        if (p.ap <= 0) return;
        p.ap -= 1;
        p.stats[stat] += 1;
        this.persist();
        break;
      }
      case 'skill': {
        const p = conn.player;
        if (!p) return;
        const id = String(msg.id ?? '');
        const skill = SKILLS[id];
        if (!skill || !JOB_INFO[p.job].skills.includes(id)) return;
        if (p.sp <= 0) return;
        const level = p.skills[id] ?? 0;
        if (level >= skill.max) return;
        p.skills[id] = level + 1;
        p.sp -= 1;
        this.recalc(p);
        this.persist();
        break;
      }
      case 'select': {
        const p = conn.player;
        if (!p) return;
        if (msg.id === null) {
          p.skill = null;
          return;
        }
        const id = String(msg.id ?? '');
        if (!JOB_INFO[p.job].skills.includes(id) || !SKILLS[id] || SKILLS[id].kind !== 'attack') return;
        if ((p.skills[id] ?? 0) <= 0) return;
        p.skill = id;
        this.persist();
        break;
      }
      case 'equip': {
        const p = conn.player;
        if (!p) return;
        const id = String(msg.item ?? '');
        const def = ITEMS[id];
        if (!def || def.kind !== 'weapon' || (p.items[id] ?? 0) <= 0) return;
        if (def.job && def.job !== p.job) {
          this.toast(p, `A ${JOB_INFO[p.job].name} cannot equip the ${def.name}.`, 'warn');
          return;
        }
        p.equipped = p.equipped === id ? null : id;
        this.persist();
        break;
      }
      case 'advance': {
        const p = conn.player;
        if (!p) return;
        this.advance(p, msg.job);
        break;
      }
      case 'buy': {
        const p = conn.player;
        if (!p) return;
        if (!isPotion(msg.item)) return;
        const npc = this.npcNear(p);
        if (!npc) {
          this.toast(p, 'There is no merchant here.', 'warn');
          return;
        }
        const potion = POTIONS[msg.item];
        if (p.mesos < potion.price) {
          this.toast(p, 'Not enough mesos.', 'warn');
          return;
        }
        p.mesos -= potion.price;
        p.potions[msg.item] += 1;
        this.persist();
        break;
      }
      case 'use': {
        const p = conn.player;
        if (!p) return;
        if (!isPotion(msg.item)) return;
        if (p.potionCd > 0) return;
        const potion = POTIONS[msg.item];
        if (p.potions[msg.item] <= 0) {
          this.toast(p, `You have no ${potion.name}.`, 'warn');
          return;
        }
        const healedHp = potion.hp > 0 && p.hp < p.maxHp;
        const healedMp = potion.mp > 0 && p.mp < p.maxMp;
        if (!healedHp && !healedMp) {
          this.toast(p, 'You are already at full health and mana.', 'info');
          return;
        }
        p.potions[msg.item] -= 1;
        p.potionCd = POTION_CD;
        if (potion.hp > 0) {
          p.hp = Math.min(p.maxHp, p.hp + potion.hp);
          this.addText(p.mapId, p.x, p.y - 58, `+${potion.hp}`, '#9cf58a');
        }
        if (potion.mp > 0) {
          p.mp = Math.min(p.maxMp, p.mp + potion.mp);
          this.addText(p.mapId, p.x + 18, p.y - 74, `+${potion.mp} MP`, '#8ec5ff');
        }
        this.persist();
        break;
      }
      default:
        break;
    }
  }

  private join(conn: Conn, rawName: string, requested: unknown): void {
    if (conn.player) return;
    const name = rawName.trim();
    if (!/^[A-Za-z0-9_]{2,12}$/.test(name)) {
      conn.send({ t: 'denied', text: 'Names must be 2-12 letters, numbers or underscores.' });
      return;
    }
    const key = name.toLowerCase();
    for (const other of this.players.values()) {
      if (other.name.toLowerCase() === key) {
        conn.send({ t: 'denied', text: 'That character is already online.' });
        return;
      }
    }

    const job: JobId = isJob(requested) ? requested : 'beginner';
    const save = this.saved[key];
    const level = save && save.level > 0 ? clamp(Math.floor(save.level), 1, MAX_LEVEL) : 1;
    const mapId = save && MAPS[save.mapId] ? save.mapId : START_MAP;
    const map = MAPS[mapId];
    const stats = cleanStats(job, save?.stats, level);
    const skills = cleanSkills(job, save?.skills);
    const potions: Potions = {
      red: clamp(Math.floor(save?.potions?.red ?? 10), 0, 999),
      blue: clamp(Math.floor(save?.potions?.blue ?? 3), 0, 999),
      orange: clamp(Math.floor(save?.potions?.orange ?? 0), 0, 999),
    };
    const items: Record<string, number> = {};
    for (const [id, qty] of Object.entries(save?.items ?? {})) {
      if (!isItem(id)) continue;
      const count = Math.floor(qty);
      if (count > 0) items[id] = Math.min(999, count);
    }
    if (Object.keys(items).length === 0) items.trainingBlade = 1;
    const equipped = save?.equipped && items[save.equipped] ? save.equipped : null;

    const p: Player = {
      id: `p${this.seq++}`,
      connId: conn.id,
      name,
      job,
      mapId: map.info.id,
      x: clamp(save?.x ?? map.spawn.x, PLAYER_W, map.info.width - PLAYER_W),
      y: clamp(save?.y ?? map.spawn.y, 0, map.info.height),
      vx: 0,
      vy: 0,
      facing: 1,
      onGround: true,
      seg: 0,
      jumpHeld: false,
      dropT: 0,
      attackCd: 0,
      attackT: 0,
      atkDir: 1,
      anim: 'idle',
      hp: 1,
      maxHp: maxHpFor(job, level),
      mp: 1,
      maxMp: maxMpFor(job, level, skills.mpBoost ?? 0),
      level,
      exp: Math.max(0, Math.floor(save?.exp ?? 0)),
      mesos: Math.max(0, Math.floor(save?.mesos ?? 0)),
      stats,
      ap: clamp(Math.floor(save?.ap ?? (level - 1) * 5 + 5 - (stats.str + stats.dex + stats.int + stats.luk - 16)), 0, 999),
      sp: clamp(Math.floor(save?.sp ?? 0), 0, 999),
      skills,
      skill: null,
      potions,
      items,
      equipped,
      potionCd: 0,
      invuln: 1,
      hurtT: 0,
      knockT: 0,
      knockVx: 0,
      input: { l: false, r: false, u: false, d: false, j: false, a: false },
    };
    if (save?.skill && JOB_INFO[job].skills.includes(save.skill) && SKILLS[save.skill]?.kind === 'attack') {
      p.skill = save.skill;
    }
    p.hp = p.maxHp;
    p.mp = p.maxMp;

    // Settle onto the terrain after the map loads.
    const stand = standOn(map.terrain, p.x, p.y);
    p.x = stand.x;
    p.y = stand.y;
    p.seg = stand.seg;

    conn.player = p;
    this.players.set(p.id, p);
    conn.send({
      t: 'welcome',
      youId: p.id,
      player: toState(p),
      map: map.info,
      surfaces: map.surfaces,
      portals: map.portals,
      npcs: map.npcs,
    });
    this.broadcast({ t: 'sys', text: `${name} has entered the world.` }, p.id);
    this.persist();
  }

  private recalc(p: Player): void {
    p.maxHp = maxHpFor(p.job, p.level);
    p.maxMp = maxMpFor(p.job, p.level, p.skills.mpBoost ?? 0);
    p.hp = clamp(p.hp, 0, p.maxHp);
    p.mp = clamp(p.mp, 0, p.maxMp);
  }

  private advance(p: Player, requested: JobId): void {
    if (p.job !== 'beginner') {
      this.toast(p, 'You have already chosen a job.', 'warn');
      return;
    }
    if (p.level < FIRST_JOB_LEVEL) {
      this.toast(p, `You must reach level ${FIRST_JOB_LEVEL} to advance.`, 'warn');
      return;
    }
    if (!FIRST_JOBS.includes(requested)) return;
    p.job = requested;
    p.sp += 1;
    p.skills = cleanSkills(p.job, p.skills);
    if (p.skill && !JOB_INFO[p.job].skills.includes(p.skill)) p.skill = null;
    this.recalc(p);
    p.hp = p.maxHp;
    p.mp = p.maxMp;
    this.sendTo(p, { t: 'toast', text: `Job advancement complete: ${JOB_INFO[p.job].name}!`, kind: 'levelup' });
    this.addText(p.mapId, p.x, p.y - 84, 'JOB ADVANCEMENT', '#ffe27a', true);
    this.broadcast({ t: 'sys', text: `${p.name} became a ${JOB_INFO[p.job].name}.` }, p.id);
    this.persist();
  }

  private npcNear(p: Player): { id: string } | null {
    const map = MAPS[p.mapId];
    for (const npc of map.npcs) {
      if (Math.abs(npc.x - p.x) < 110 && Math.abs(npc.y - p.y) < 120) return npc;
    }
    return null;
  }

  serialize(): Record<string, SavedChar> {
    const out: Record<string, SavedChar> = { ...this.saved };
    for (const p of this.players.values()) {
      out[p.name.toLowerCase()] = {
        name: p.name,
        job: p.job,
        level: p.level,
        exp: Math.round(p.exp),
        mesos: p.mesos,
        mapId: p.mapId,
        x: Math.round(p.x),
        y: Math.round(p.y),
        stats: { ...p.stats },
        ap: p.ap,
        sp: p.sp,
        skills: { ...p.skills },
        potions: { ...p.potions },
        items: { ...p.items },
        equipped: p.equipped,
        skill: p.skill,
      };
    }
    // Keep the in-memory copy current so a later save (for example after the
    // player disconnects and leaves `players`) cannot resurrect stale data.
    this.saved = out;
    return out;
  }

  tick(dt: number): void {
    for (const p of this.players.values()) this.updatePlayer(p, dt);
    for (const mob of this.mobs.values()) this.updateMob(mob, dt);
    for (const proj of [...this.projs.values()]) this.updateProj(proj, dt);

    const dropCutoff = Date.now() - DROP_TTL_MS;
    for (const [id, drop] of this.drops) {
      if (drop.born < dropCutoff) this.drops.delete(id);
    }

    const cutoff = Date.now() - TEXT_TTL_MS;
    if (this.texts.length > 0 && this.texts[0].born < cutoff) {
      this.texts = this.texts.filter((t) => t.born >= cutoff);
    }
    if (this.texts.length > 240) this.texts = this.texts.slice(-240);

    this.snapAcc += dt;
    if (this.snapAcc >= SNAP_INTERVAL) {
      this.snapAcc = 0;
      this.broadcastSnapshots();
    }
  }

  private speedOf(p: Player): number {
    const info = JOB_INFO[p.job];
    let bonus = 0;
    if (p.job === 'thief') bonus += (p.skills.nimbleBody ?? 0) * 0.01;
    if (p.job === 'pirate') bonus += (p.skills.quickMotion ?? 0) * 0.01;
    return RUN_SPEED * info.speed * (1 + bonus);
  }

  private updatePlayer(p: Player, dt: number): void {
    const map = MAPS[p.mapId];

    p.attackCd = Math.max(0, p.attackCd - dt);
    p.attackT = Math.max(0, p.attackT - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    p.hurtT = Math.max(0, p.hurtT - dt);
    p.dropT = Math.max(0, p.dropT - dt);
    p.knockT = Math.max(0, p.knockT - dt);
    p.potionCd = Math.max(0, p.potionCd - dt);
    p.mp = Math.min(p.maxMp, p.mp + REGEN_MP * dt);
    p.hp = Math.min(p.maxHp, p.hp + REGEN_HP * dt);

    const input = p.input;
    let vx = 0;
    if (p.knockT > 0) {
      vx = p.knockVx;
      p.knockVx *= 0.86;
    } else {
      const speed = this.speedOf(p) * (p.onGround ? 1 : 0.92);
      if (input.l) vx -= speed;
      if (input.r) vx += speed;
      if (input.l && !input.r) p.facing = -1;
      if (input.r && !input.l) p.facing = 1;
    }
    p.vx = vx;
    p.x = clamp(p.x + vx * dt, PLAYER_W, map.info.bounds.right - PLAYER_W);

    // Follow the terrain chain: y tracks the slope, and stepping past the last
    // segment of a platform drops the character off its edge.
    if (p.onGround && p.seg) {
      const current = map.terrain.get(p.seg) ?? map.surfaces[0];
      const walk = map.terrain.walk(current, p.x);
      if (walk) {
        p.seg = walk.segment.id;
        p.y = walk.y;
      } else {
        p.onGround = false;
        p.vy = 0;
      }
    }

    if (input.j && !p.jumpHeld && p.knockT <= 0) {
      if (p.onGround && input.d) {
        p.dropT = 0.3;
        p.onGround = false;
        p.vy = 90;
      } else if (p.onGround) {
        p.vy = JUMP_V;
        p.onGround = false;
      }
    }
    p.jumpHeld = input.j;

    const prevY = p.y;
    if (!p.onGround) {
      p.vy = Math.min(p.vy + GRAVITY * dt, MAX_FALL);
      p.y += p.vy * dt;

      if (p.vy >= 0) {
        // Catch a surface crossed between last frame and this one.
        const hit = map.terrain.landingAt(p.x, prevY - 1, p.y + 1);
        const droppedThrough = p.dropT > 0 && hit?.segment.id === p.seg;
        if (hit && !droppedThrough) {
          p.y = hit.y;
          p.vy = 0;
          p.onGround = true;
          p.seg = hit.segment.id;
        }
      }
    }

    if (p.y > map.info.bounds.bottom + 120) {
      p.x = map.spawn.x;
      p.y = map.spawn.y;
      p.vy = 0;
      p.onGround = true;
    }

    if (input.a && p.attackCd <= 0 && p.knockT <= 0) this.startAttack(p);

    if (input.u) {
      for (const portal of map.portals) {
        if (this.insidePortal(p, portal)) {
          this.travel(p, portal);
          return;
        }
      }
    }

    this.pickupNear(p);

    p.anim = p.hurtT > 0 ? 'hurt' : p.attackT > 0 ? 'attack' : !p.onGround ? 'jump' : Math.abs(vx) > 20 ? 'run' : 'idle';
  }

  private spawnDrop(mapId: string, x: number, y: number, item: string): void {
    const drop: Drop = { id: `d${this.seq++}`, mapId, item, x, y, born: Date.now() };
    this.drops.set(drop.id, drop);
  }

  /** Walk-over pickup, so no extra key is needed on top of the attack keys. */
  private pickupNear(p: Player): void {
    for (const [id, drop] of this.drops) {
      if (drop.mapId !== p.mapId) continue;
      if (Date.now() - drop.born < 250) continue;
      if (Math.abs(drop.x - p.x) > 36) continue;
      if (drop.y < p.y - 70 || drop.y > p.y + 90) continue;
      this.drops.delete(id);
      p.items[drop.item] = (p.items[drop.item] ?? 0) + 1;
      const def = ITEMS[drop.item];
      this.addText(p.mapId, p.x, p.y - 72, `+ ${def?.name ?? 'Item'}`, '#ffe9a3');
      this.toast(p, `Picked up ${def?.name ?? 'an item'}.`, 'info');
      this.persist();
    }
  }

  private insidePortal(p: Player, portal: Portal): boolean {
    return (
      p.x + PLAYER_W / 2 > portal.x - portal.w / 2 &&
      p.x - PLAYER_W / 2 < portal.x + portal.w / 2 &&
      p.y > portal.y - portal.h &&
      p.y < portal.y + 18
    );
  }

  private travel(p: Player, portal: Portal): void {
    const target = MAPS[portal.to];
    if (!target) return;
    p.mapId = target.info.id;
    p.x = clamp(portal.spawnX, PLAYER_W, target.info.bounds.right - PLAYER_W);
    p.y = portal.spawnY;
    p.vy = 0;
    p.vx = 0;
    p.onGround = true;
    p.dropT = 0;
    const stand = standOn(target.terrain, p.x, p.y);
    p.x = stand.x;
    p.y = stand.y;
    p.seg = stand.seg;
    for (const [id, proj] of this.projs) {
      if (proj.ownerId === p.id) this.projs.delete(id);
    }
    this.sendTo(p, { t: 'map', map: target.info, surfaces: target.surfaces, portals: target.portals, npcs: target.npcs });
    this.persist();
  }

  private activeSkill(p: Player): { id: string; level: number; pct: number; hits: number; targets: number; mp: number; melee: boolean } | null {
    const id = p.skill;
    if (!id) return null;
    const skill = SKILLS[id];
    const level = p.skills[id] ?? 0;
    if (!skill || level <= 0) return null;
    return {
      id,
      level,
      pct: skillPercent(skill, level),
      hits: skill.hits,
      targets: skill.targets,
      mp: skillMpCost(skill, level),
      melee: MELEE_SKILLS.has(id),
    };
  }

  private startAttack(p: Player): void {
    const info = JOB_INFO[p.job];
    const skill = this.activeSkill(p);
    const mp = skill ? skill.mp : 0;
    if (p.mp < mp) {
      this.toast(p, 'Not enough MP.', 'warn');
      p.attackCd = 0.4;
      return;
    }
    p.mp -= mp;
    p.atkDir = p.facing;
    p.attackT = ATTACK_ANIM;

    const pct = skill ? skill.pct : 100;
    const hits = skill ? skill.hits : 1;
    const targets = skill ? skill.targets : 1;
    const melee = skill ? skill.melee : true;
    p.attackCd = skill ? (hits > 1 ? 0.72 : 0.84) : 0.58;

    if (melee) {
      this.meleeAttack(p, pct, hits, targets);
      return;
    }

    const kind: ProjState['kind'] =
      info.style === 'arrow' ? 'arrow' : info.style === 'bolt' ? 'bolt' : info.style === 'star' ? 'star' : 'bullet';
    const speed = kind === 'arrow' ? 900 : kind === 'bolt' ? 620 : kind === 'star' ? 820 : 950;
    const rangeBonus = 1 + (p.job === 'bowman' ? (p.skills.eyeOfAmazon ?? 0) * 0.02 : 0);
    const proj: Proj = {
      id: `r${this.seq++}`,
      kind,
      mapId: p.mapId,
      x: p.x + p.facing * 18,
      y: p.y - 30,
      vx: p.facing * speed,
      dir: p.facing,
      ownerId: p.id,
      pct,
      hits,
      life: 1.4 * rangeBonus,
    };
    this.projs.set(proj.id, proj);
  }

  private rollDamage(p: Player, pct: number): number {
    const bonus = equipBonus(p);
    const range = damageRange(p.job, p.stats, p.level, bonus.atk, bonus.matk);
    const base = range.min + Math.random() * (range.max - range.min);
    return Math.max(1, Math.round((base * pct) / 100));
  }

  private meleeAttack(p: Player, pct: number, hits: number, targets: number): void {
    const reach = JOB_INFO[p.job].reach;
    const dir = p.atkDir;
    const x1 = dir === 1 ? p.x - 6 : p.x - reach;
    const x2 = dir === 1 ? p.x + reach : p.x + 6;
    const y1 = p.y - PLAYER_H - 16;
    const y2 = p.y + 6;

    const inRange: Mob[] = [];
    for (const mob of this.mobs.values()) {
      if (mob.dead || mob.mapId !== p.mapId) continue;
      const def = MOB_INFO[mob.kind];
      const mx1 = mob.x - def.w / 2;
      const mx2 = mob.x + def.w / 2;
      const my1 = mob.y - def.h;
      const my2 = mob.y;
      if (mx2 < x1 || mx1 > x2 || my2 < y1 || my1 > y2) continue;
      inRange.push(mob);
    }
    inRange.sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x));

    for (const mob of inRange.slice(0, Math.max(1, targets))) {
      for (let i = 0; i < hits; i++) {
        if (mob.dead) break;
        this.applyHit(mob, p, pct);
      }
    }
  }

  private applyHit(mob: Mob, p: Player, pct: number): void {
    const info = MOB_INFO[mob.kind];
    const accuracy = accuracyFor(p.stats, p.level);
    if (Math.random() > hitChance(accuracy, p.level, info)) {
      this.addText(mob.mapId, mob.x, mob.y - 40, 'MISS', '#cfd8e3');
      return;
    }
    const raw = this.rollDamage(p, pct);
    const dmg = Math.max(1, raw - info.def);
    mob.hp -= dmg;
    mob.hurtT = 0.18;
    this.addText(mob.mapId, mob.x + (Math.random() * 18 - 9), mob.y - 36, String(dmg), dmg > raw * 0.95 ? '#ffe27a' : '#ffffff');
    if (mob.hp <= 0) this.killMob(mob, p);
  }

  private killMob(mob: Mob, player: Player): void {
    const def = MOB_INFO[mob.kind];
    mob.dead = true;
    mob.hp = 0;
    mob.respawnT = MOB_RESPAWN_SEC;
    const mesos = def.mesos[0] + Math.floor(Math.random() * (def.mesos[1] - def.mesos[0] + 1));
    player.mesos += mesos;
    this.addText(mob.mapId, mob.x, mob.y - 58, `+${def.exp} EXP`, '#9cf58a');
    this.addText(mob.mapId, mob.x + 14, mob.y - 76, `+${mesos} mesos`, '#ffd76b');

    const roll = Math.random();
    if (roll < 0.14) {
      player.potions.red += 1;
      this.addText(mob.mapId, mob.x - 12, mob.y - 94, 'Red Potion', '#ff9d9d');
    } else if (roll < 0.19) {
      player.potions.blue += 1;
      this.addText(mob.mapId, mob.x - 12, mob.y - 94, 'Blue Potion', '#9dc4ff');
    } else if (roll < 0.5) {
      // Item pouch: mostly collectibles, occasionally a weapon this job can use.
      const weaponRoll = Math.random();
      let itemId = 'snailShell';
      if (weaponRoll < 0.2) {
        const options = itemsForJob(player.job);
        itemId = options[Math.floor(Math.random() * options.length)]?.id ?? 'trainingBlade';
      } else if (weaponRoll < 0.55) {
        itemId = 'mushroomCap';
      } else if (weaponRoll < 0.8) {
        itemId = 'roughLeaf';
      }
      this.spawnDrop(mob.mapId, mob.x, mob.y - 12, itemId);
    }

    this.gainExp(player, def.exp);
    this.persist();
  }

  private gainExp(p: Player, amount: number): void {
    if (p.level >= MAX_LEVEL) return;
    p.exp += amount;
    let next = expForNext(p.level);
    let leveled = false;
    while (p.level < MAX_LEVEL && next > 0 && p.exp >= next) {
      p.exp -= next;
      p.level += 1;
      p.ap += 5;
      p.sp += 3;
      leveled = true;
      this.recalc(p);
      p.hp = p.maxHp;
      p.mp = p.maxMp;
      next = expForNext(p.level);
      this.sendTo(p, {
        t: 'toast',
        text: `Level up! You are now level ${p.level} (+5 AP, +3 SP).`,
        kind: 'levelup',
      });
      this.addText(p.mapId, p.x, p.y - 84, 'LEVEL UP!', '#ffe27a', true);
    }
    if (p.level >= MAX_LEVEL) p.exp = 0;
    if (leveled) this.persist();
  }

  private hitPlayer(p: Player, dmg: number, fromX: number): void {
    const reduction = 1 - 0.01 * (p.job === 'warrior' ? p.skills.ironBody ?? 0 : 0);
    const taken = Math.max(1, Math.round(dmg * reduction));
    p.hp -= taken;
    p.invuln = 1;
    p.hurtT = 0.35;
    p.knockT = 0.22;
    p.knockVx = (p.x < fromX ? -1 : 1) * 240;
    this.addText(p.mapId, p.x, p.y - 52, `-${taken}`, '#ff6d6d', true);
    if (p.hp <= 0) this.knockOut(p);
  }

  private knockOut(p: Player): void {
    const map = MAPS[p.mapId];
    const lost = Math.min(p.exp, Math.floor(expForNext(p.level) * 0.1));
    p.exp = Math.max(0, p.exp - lost);
    p.hp = p.maxHp;
    p.mp = p.maxMp;
    p.x = map.spawn.x;
    p.y = map.spawn.y;
    p.vy = 0;
    p.onGround = true;
    p.invuln = 3;
    p.knockT = 0;
    p.hurtT = 0;
    this.sendTo(p, {
      t: 'toast',
      text: `You were knocked out and lost ${lost} EXP. Recovering at ${map.info.name}.`,
      kind: 'warn',
    });
    this.persist();
  }

  private updateMob(mob: Mob, dt: number): void {
    if (mob.dead) {
      mob.respawnT -= dt;
      if (mob.respawnT <= 0) {
        mob.dead = false;
        mob.hp = mob.maxHp;
        mob.x = mob.homeX;
        mob.y = mob.homeY;
        mob.vy = 0;
        mob.hurtT = 0;
      }
      return;
    }

    const def = MOB_INFO[mob.kind];
    const map = MAPS[mob.mapId];
    mob.hurtT = Math.max(0, mob.hurtT - dt);

    let target: Player | null = null;
    let bestDist = Infinity;
    for (const p of this.players.values()) {
      if (p.mapId !== mob.mapId) continue;
      const dx = Math.abs(p.x - mob.x);
      const dy = Math.abs(p.y - mob.y);
      if (dx < 260 && dy < 110 && dx < bestDist) {
        bestDist = dx;
        target = p;
      }
    }

    let dir = mob.dir;
    if (target) {
      dir = target.x < mob.x ? -1 : 1;
      mob.vx = dir * def.speed;
    } else {
      mob.wanderT -= dt;
      if (mob.wanderT <= 0) {
        mob.wanderT = 0.8 + Math.random() * 2.2;
        dir = Math.random() < 0.5 ? -1 : 1;
      }
      if (mob.x - mob.homeX > 140) dir = -1;
      if (mob.homeX - mob.x > 140) dir = 1;
      mob.vx = dir * def.speed * 0.55;
    }
    mob.dir = dir;
    mob.facing = dir;
    mob.x = clamp(mob.x + mob.vx * dt, def.w / 2, map.info.width - def.w / 2);

    const prevY = mob.y;
    mob.vy = Math.min(mob.vy + GRAVITY * dt, MAX_FALL);
    mob.y += mob.vy * dt;
    if (mob.vy >= 0) {
      const hit = map.terrain.landingAt(mob.x, prevY - 1, mob.y + 1);
      if (hit) {
        mob.y = hit.y;
        mob.vy = 0;
      }
    }
    if (mob.y > map.info.bounds.bottom + 160) {
      mob.x = mob.homeX;
      mob.y = 80;
      mob.vy = 0;
    }

    for (const p of this.players.values()) {
      if (p.mapId !== mob.mapId || p.invuln > 0) continue;
      const overlapX = Math.abs(p.x - mob.x) < def.w / 2 + PLAYER_W / 2;
      const overlapY = p.y > mob.y - def.h - 8 && p.y - PLAYER_H < mob.y;
      if (overlapX && overlapY) {
        this.hitPlayer(p, def.damage, mob.x);
        break;
      }
    }
  }

  private updateProj(proj: Proj, dt: number): void {
    proj.x += proj.vx * dt;
    proj.life -= dt;
    const map = MAPS[proj.mapId];
    if (proj.life <= 0 || proj.x < -60 || proj.x > map.info.width + 60) {
      this.projs.delete(proj.id);
      return;
    }
    const owner = this.players.get(proj.ownerId);
    if (!owner) {
      this.projs.delete(proj.id);
      return;
    }
    for (const mob of this.mobs.values()) {
      if (mob.dead || mob.mapId !== proj.mapId) continue;
      const def = MOB_INFO[mob.kind];
      if (
        proj.x + 8 > mob.x - def.w / 2 &&
        proj.x - 8 < mob.x + def.w / 2 &&
        proj.y + 6 > mob.y - def.h &&
        proj.y - 6 < mob.y
      ) {
        for (let i = 0; i < proj.hits; i++) {
          if (mob.dead) break;
          this.applyHit(mob, owner, proj.pct);
        }
        this.projs.delete(proj.id);
        return;
      }
    }
  }

  private addText(mapId: string, x: number, y: number, text: string, color: string, big = false): void {
    this.texts.push({ id: this.textSeq++, mapId, x, y, text, color, born: Date.now(), big });
  }

  private snapFor(p: Player): ServerMsg {
    const players: PlayerState[] = [];
    for (const other of this.players.values()) {
      if (other.mapId === p.mapId) players.push(toState(other));
    }
    const mobs: MobState[] = [];
    for (const mob of this.mobs.values()) {
      if (mob.mapId !== p.mapId || mob.dead) continue;
      mobs.push({
        id: mob.id,
        kind: mob.kind,
        x: Math.round(mob.x * 10) / 10,
        y: Math.round(mob.y * 10) / 10,
        facing: mob.facing,
        hp: Math.max(0, Math.round(mob.hp)),
        maxHp: mob.maxHp,
        hurt: clamp(mob.hurtT / 0.18, 0, 1),
      });
    }
    const projs: ProjState[] = [];
    for (const proj of this.projs.values()) {
      if (proj.mapId !== p.mapId) continue;
      projs.push({ id: proj.id, kind: proj.kind, x: Math.round(proj.x), y: Math.round(proj.y), dir: proj.dir });
    }
    const cutoff = Date.now() - TEXT_TTL_MS;
    const texts: FloatText[] = [];
    for (const text of this.texts) {
      if (text.mapId !== p.mapId || text.born < cutoff) continue;
      texts.push({ id: text.id, x: Math.round(text.x), y: Math.round(text.y), text: text.text, color: text.color, big: text.big });
    }
    const drops: DropState[] = [];
    for (const drop of this.drops.values()) {
      if (drop.mapId !== p.mapId) continue;
      drops.push({ id: drop.id, item: drop.item, x: Math.round(drop.x), y: Math.round(drop.y) });
    }
    return { t: 'snap', time: Date.now(), players, mobs, projs, drops, texts };
  }

  private broadcastSnapshots(): void {
    for (const conn of this.conns.values()) {
      if (!conn.player) continue;
      conn.send(this.snapFor(conn.player));
    }
  }

  private broadcast(msg: ServerMsg, exceptPlayerId?: string): void {
    for (const conn of this.conns.values()) {
      if (!conn.player) continue;
      if (exceptPlayerId && conn.player.id === exceptPlayerId) continue;
      conn.send(msg);
    }
  }

  private sendTo(p: Player, msg: ServerMsg): void {
    const conn = this.conns.get(p.connId);
    conn?.send(msg);
  }

  private toast(p: Player, text: string, kind: 'info' | 'warn' | 'levelup'): void {
    this.sendTo(p, { t: 'toast', text, kind });
  }
}

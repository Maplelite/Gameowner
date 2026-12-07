import { JOB_INFO, MOB_INFO } from '../../shared/classes';
import { ITEMS } from '../../shared/items';
import { drawItemIcon } from './icons';
import { isVertical, leftOf, rightOf, yAt, type TerrainSegment } from '../../shared/terrain';
import type {
  DropState,
  JobId,
  MapInfo,
  MobKind,
  MobState,
  Npc,
  PlayerState,
  Portal,
  ProjState,
  Theme,
} from '../../shared/protocol';

export interface SceneText {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  big?: boolean;
}

export interface Scene {
  map: MapInfo | null;
  surfaces: TerrainSegment[];
  portals: Portal[];
  npcs: Npc[];
  players: PlayerState[];
  mobs: MobState[];
  projs: ProjState[];
  drops: DropState[];
  texts: SceneText[];
  selfId: string;
}

const TAU = Math.PI * 2;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrap(x: number, span: number): number {
  return ((x % span) + span) % span;
}

/* ---------------------------------- background ---------------------------------- */

function cloud(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(x, y, 46 * s, 20 * s, 0, 0, TAU);
  ctx.ellipse(x + 34 * s, y + 6 * s, 30 * s, 15 * s, 0, 0, TAU);
  ctx.ellipse(x - 32 * s, y + 7 * s, 26 * s, 13 * s, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function hill(ctx: CanvasRenderingContext2D, x: number, baseY: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, baseY);
  ctx.quadraticCurveTo(x + w / 2, baseY - h, x + w, baseY);
  ctx.closePath();
  ctx.fill();
}

function drawTree(ctx: CanvasRenderingContext2D, x: number, baseY: number, s: number): void {
  ctx.fillStyle = '#7a5a3c';
  ctx.fillRect(x - 9 * s, baseY - 120 * s, 18 * s, 120 * s);
  ctx.fillStyle = '#4f8f55';
  ctx.beginPath();
  ctx.arc(x, baseY - 140 * s, 54 * s, 0, TAU);
  ctx.arc(x - 44 * s, baseY - 112 * s, 38 * s, 0, TAU);
  ctx.arc(x + 46 * s, baseY - 114 * s, 36 * s, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.arc(x - 12 * s, baseY - 158 * s, 26 * s, 0, TAU);
  ctx.fill();
}

function drawHouse(ctx: CanvasRenderingContext2D, x: number, baseY: number, seed: number): void {
  const w = 150 + hash(seed * 3) * 46;
  const h = 96 + hash(seed * 7) * 34;
  ctx.fillStyle = '#f4e2bf';
  ctx.fillRect(x, baseY - h, w, h);
  ctx.fillStyle = 'rgba(180,150,110,0.35)';
  ctx.fillRect(x, baseY - h * 0.4, w, 3);

  ctx.fillStyle = '#c4603f';
  ctx.beginPath();
  ctx.moveTo(x - 14, baseY - h);
  ctx.lineTo(x + w / 2, baseY - h - 56);
  ctx.lineTo(x + w + 14, baseY - h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath();
  ctx.moveTo(x - 14, baseY - h);
  ctx.lineTo(x + w / 2, baseY - h - 56);
  ctx.lineTo(x + w / 2, baseY - h);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#7a5236';
  ctx.fillRect(x + w / 2 - 15, baseY - 56, 30, 56);
  ctx.fillStyle = '#ffd97a';
  ctx.fillRect(x + w * 0.16, baseY - h + 26, 22, 22);
  ctx.fillRect(x + w * 0.72, baseY - h + 26, 22, 22);
  ctx.strokeStyle = 'rgba(90,60,40,0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + w * 0.16, baseY - h + 26, 22, 22);
  ctx.strokeRect(x + w * 0.72, baseY - h + 26, 22, 22);
}

function drawTown(ctx: CanvasRenderingContext2D, camX: number, camY: number, W: number, H: number, t: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#7fcdec');
  sky.addColorStop(0.55, '#d9f1ff');
  sky.addColorStop(1, '#fdf1d2');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = '#fff7cf';
  ctx.beginPath();
  ctx.arc(W * 0.79, H * 0.17 - camY * 0.05, 82, 0, TAU);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#fffbe0';
  ctx.beginPath();
  ctx.arc(W * 0.79, H * 0.17 - camY * 0.05, 42, 0, TAU);
  ctx.fill();

  const span = W + 700;
  for (let i = 0; i < 7; i++) {
    const x = wrap(i * 360 + t * 5 - camX * 0.12, span) - 220;
    const y = 40 + hash(i) * 140 - camY * 0.08;
    cloud(ctx, x, y, 0.6 + hash(i + 19) * 0.7, 0.8);
  }

  const baseY = H * 0.72 - camY * 0.16;
  ctx.globalAlpha = 1;
  hill(ctx, wrap(-200 - camX * 0.18, W + 1000) - 300, baseY, 900, 230, '#b3d8a5');
  hill(ctx, wrap(500 - camX * 0.18, W + 1000) - 300, baseY + 16, 1000, 250, '#a3ce96');

  const houseSpan = W + 900;
  for (let i = 0; i < 6; i++) {
    const x = wrap(i * 430 - camX * 0.45, houseSpan) - 420;
    drawHouse(ctx, x, baseY + 40, i);
  }

  ctx.fillStyle = '#c9dfa9';
  ctx.fillRect(0, H * 0.86, W, H * 0.14);
  ctx.fillStyle = 'rgba(120,170,110,0.5)';
  for (let i = 0; i < 40; i++) {
    const x = wrap(i * 61 - camX * 0.7, W + 80) - 40;
    ctx.fillRect(x, H * 0.87 + hash(i) * H * 0.1, 3, 6);
  }
}

function drawMeadow(ctx: CanvasRenderingContext2D, camX: number, camY: number, W: number, H: number, t: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#79c8ec');
  sky.addColorStop(0.5, '#c8ecf9');
  sky.addColorStop(1, '#f3f9d8');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = '#fff4b8';
  ctx.beginPath();
  ctx.arc(W * 0.2, H * 0.16 - camY * 0.05, 66, 0, TAU);
  ctx.fill();
  ctx.restore();

  for (let i = 0; i < 5; i++) {
    const x = wrap(i * 420 + t * 7 - camX * 0.1, W + 700) - 220;
    cloud(ctx, x, 50 + hash(i + 3) * 90 - camY * 0.08, 0.7 + hash(i) * 0.6, 0.85);
  }

  const base = H * 0.68 - camY * 0.18;
  for (let i = 0; i < 5; i++) {
    const x = wrap(i * 520 - camX * 0.2, W + 1000) - 350;
    ctx.fillStyle = '#8fbfa0';
    ctx.beginPath();
    ctx.moveTo(x, base + 90);
    ctx.lineTo(x + 220, base - 150);
    ctx.lineTo(x + 470, base + 90);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.moveTo(x + 220, base - 150);
    ctx.lineTo(x + 300, base - 40);
    ctx.lineTo(x + 160, base - 40);
    ctx.closePath();
    ctx.fill();
  }

  for (let i = 0; i < 4; i++) {
    const x = wrap(i * 640 - camX * 0.42, W + 900) - 320;
    drawTree(ctx, x, base + 130, 1 + hash(i) * 0.3);
  }

  ctx.fillStyle = '#a9d98c';
  ctx.fillRect(0, H * 0.82, W, H * 0.18);
  for (let i = 0; i < 70; i++) {
    const x = wrap(i * 41 - camX * 0.75, W + 60) - 30;
    const y = H * 0.84 + hash(i * 2) * H * 0.13;
    ctx.fillStyle = hash(i * 5) > 0.55 ? '#f6d05f' : '#f0f6c8';
    ctx.fillRect(x, y, 3, 3);
  }
}

function drawForest(ctx: CanvasRenderingContext2D, camX: number, camY: number, W: number, H: number, t: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0d1f1c');
  sky.addColorStop(0.5, '#17352f');
  sky.addColorStop(1, '#0b1b1a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#2f5a44';
  for (let i = 0; i < 8; i++) {
    const x = wrap(i * 300 - camX * 0.12, W + 700) - 200;
    const h = 320 + hash(i) * 200;
    ctx.beginPath();
    ctx.moveTo(x, H);
    ctx.quadraticCurveTo(x + 110, H - h, x + 300, H);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#204034';
  for (let i = 0; i < 12; i++) {
    const x = wrap(i * 210 - camX * 0.34, W + 500) - 180;
    const trunkTop = H * 0.08 - camY * 0.06;
    ctx.fillRect(x, trunkTop, 30 + hash(i) * 16, H);
  }

  ctx.fillStyle = '#16302a';
  for (let i = 0; i < 12; i++) {
    const x = wrap(i * 210 - camX * 0.34, W + 500) - 180;
    ctx.beginPath();
    ctx.arc(x + 24, H * 0.5 - camY * 0.1, 120 + hash(i * 3) * 60, 0, TAU);
    ctx.fill();
  }

  for (let i = 0; i < 16; i++) {
    const x = wrap(i * 173 - camX * 0.5, W + 220) - 110;
    const y = H * 0.78 + hash(i) * H * 0.16;
    const glow = ctx.createRadialGradient(x, y, 1, x, y, 34);
    glow.addColorStop(0, 'rgba(120,240,205,0.32)');
    glow.addColorStop(1, 'rgba(120,240,205,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 34, y - 34, 68, 68);
    ctx.fillStyle = '#7ff0c8';
    ctx.fillRect(x - 1, y - 6, 3, 7);
    ctx.beginPath();
    ctx.arc(x, y - 7, 5, Math.PI, 0);
    ctx.fill();
  }

  for (let i = 0; i < 4; i++) {
    const y = H * 0.5 + i * 42 - camY * 0.2;
    const x = wrap(i * 420 + t * 6 - camX * 0.4, W + 800) - 400;
    const mist = ctx.createLinearGradient(x, y, x + 620, y);
    mist.addColorStop(0, 'rgba(120,200,190,0)');
    mist.addColorStop(0.5, 'rgba(120,200,190,0.08)');
    mist.addColorStop(1, 'rgba(120,200,190,0)');
    ctx.fillStyle = mist;
    ctx.fillRect(x, y, 620, 30);
  }
}

function drawRocky(ctx: CanvasRenderingContext2D, camX: number, camY: number, W: number, H: number, t: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#5b3a2c');
  sky.addColorStop(0.45, '#b06a3f');
  sky.addColorStop(0.75, '#e2a066');
  sky.addColorStop(1, '#f0c996');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = '#ffd9a0';
  ctx.beginPath();
  ctx.arc(W * 0.72, H * 0.26 - camY * 0.04, 60, 0, TAU);
  ctx.fill();
  ctx.restore();

  for (let i = 0; i < 5; i++) {
    const x = wrap(i * 420 + t * 4 - camX * 0.1, W + 700) - 220;
    cloud(ctx, x, 60 + hash(i + 2) * 90 - camY * 0.06, 0.8 + hash(i) * 0.5, 0.28);
  }

  const base = H * 0.74 - camY * 0.18;
  for (let i = 0; i < 6; i++) {
    const x = wrap(i * 380 - camX * 0.16, W + 900) - 300;
    const h = 150 + hash(i * 5) * 190;
    ctx.fillStyle = i % 2 === 0 ? '#8a4a33' : '#9c5a3d';
    ctx.beginPath();
    ctx.moveTo(x, base + 40);
    ctx.lineTo(x + 60, base - h);
    ctx.lineTo(x + 150, base - h * 0.72);
    ctx.lineTo(x + 240, base + 40);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,220,170,0.2)';
    ctx.beginPath();
    ctx.moveTo(x + 60, base - h);
    ctx.lineTo(x + 150, base - h * 0.72);
    ctx.lineTo(x + 120, base + 40);
    ctx.lineTo(x + 40, base + 40);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#c98a55';
  ctx.fillRect(0, H * 0.84, W, H * 0.16);
  for (let i = 0; i < 60; i++) {
    const x = wrap(i * 47 - camX * 0.8, W + 60) - 30;
    const y = H * 0.86 + hash(i * 4) * H * 0.12;
    ctx.fillStyle = hash(i * 7) > 0.7 ? '#f4c98b' : 'rgba(120,70,40,0.5)';
    ctx.fillRect(x, y, 4, 3);
  }

  for (let i = 0; i < 10; i++) {
    const x = wrap(i * 310 - camX * 0.55, W + 400) - 120;
    const y = H * 0.9 + hash(i) * 40;
    ctx.fillStyle = '#7a4530';
    ctx.beginPath();
    ctx.ellipse(x, y, 16 + hash(i * 2) * 12, 7, 0, 0, TAU);
    ctx.fill();
  }
}

/* ---------------------------------- surfaces ---------------------------------- */

const PALETTES: Record<Theme, { top: string; topDark: string; body: string; body2: string }> = {
  town: { top: '#7ecb60', topDark: '#4f9740', body: '#a97c52', body2: '#8f6642' },
  meadow: { top: '#8bdc6d', topDark: '#57a844', body: '#8b6640', body2: '#72523a' },
  forest: { top: '#5f9b74', topDark: '#3b6b52', body: '#3c4a52', body2: '#2f3a41' },
  rocky: { top: '#c98a55', topDark: '#8f5b34', body: '#7d4a33', body2: '#673b28' },
};

/** Draws the terrain graph: each segment is a sloped slab, not a box. */
function drawSurfaces(ctx: CanvasRenderingContext2D, surfaces: TerrainSegment[], theme: Theme, map: MapInfo | null): void {
  const pal = PALETTES[theme];
  const bottom = map ? map.bounds.bottom : 720;

  for (const seg of surfaces) {
    if (isVertical(seg)) continue;
    const stone = seg.kind === 'stone';
    const roof = seg.kind === 'roof';
    const body = stone ? '#5d6b72' : roof ? '#a4503a' : pal.body;
    const body2 = stone ? '#48555c' : roof ? '#8c3f2d' : pal.body2;
    const top = stone ? '#9aa7ad' : roof ? '#c9603f' : pal.top;
    const topDark = stone ? '#77858c' : roof ? '#9d4630' : pal.topDark;

    const left = leftOf(seg);
    const right = rightOf(seg);
    const depth = seg.kind === 'ground' ? Math.max(48, bottom - yAt(seg, left)) : 22;

    ctx.beginPath();
    ctx.moveTo(seg.x1, seg.y1);
    ctx.lineTo(seg.x2, seg.y2);
    ctx.lineTo(seg.x2, seg.y2 + depth);
    ctx.lineTo(seg.x1, seg.y1 + depth);
    ctx.closePath();
    ctx.fillStyle = body;
    ctx.fill();

    ctx.fillStyle = body2;
    for (let x = left + 8; x < right - 8; x += 22) {
      const surface = yAt(seg, x);
      const hy = surface + 22 + Math.floor(hash(left + x) * 3) * 8;
      if (hy > surface + depth - 4) continue;
      ctx.fillRect(x, hy, 9, 5);
    }

    if (roof) {
      ctx.strokeStyle = 'rgba(255,220,190,0.18)';
      ctx.lineWidth = 1;
      for (let x = left; x < right; x += 18) {
        const surface = yAt(seg, x);
        ctx.beginPath();
        ctx.moveTo(x, surface);
        ctx.lineTo(x, surface + 8);
        ctx.stroke();
      }
    }

    ctx.beginPath();
    ctx.moveTo(seg.x1, seg.y1 - 4);
    ctx.lineTo(seg.x2, seg.y2 - 4);
    ctx.strokeStyle = top;
    ctx.lineWidth = 9;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(seg.x1, seg.y1 + 4);
    ctx.lineTo(seg.x2, seg.y2 + 4);
    ctx.strokeStyle = topDark;
    ctx.lineWidth = 3;
    ctx.stroke();

    if (!stone && !roof) {
      ctx.fillStyle = top;
      for (let x = left + 5; x < right - 5; x += 13) {
        const surface = yAt(seg, x);
        const h = 3 + Math.floor(hash(left + x * 1.7) * 4);
        ctx.fillRect(x, surface - 4 - h, 3, h);
      }
    }
  }
}

/* ---------------------------------- portals & npcs ---------------------------------- */

const dropIcons = new Map<string, HTMLCanvasElement>();

function dropIcon(itemId: string): HTMLCanvasElement {
  let canvas = dropIcons.get(itemId);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 48;
    const def = ITEMS[itemId];
    if (def) drawItemIcon(canvas, def);
    dropIcons.set(itemId, canvas);
  }
  return canvas;
}

function drawDrops(ctx: CanvasRenderingContext2D, drops: DropState[], t: number): void {
  for (const drop of drops) {
    const bob = Math.sin(t * 3 + drop.x * 0.05) * 3;
    const y = drop.y - 16 + bob;

    const glow = ctx.createRadialGradient(drop.x, y, 2, drop.x, y, 24);
    glow.addColorStop(0, 'rgba(255,236,170,0.5)');
    glow.addColorStop(1, 'rgba(255,236,170,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(drop.x, y, 24, 0, TAU);
    ctx.fill();

    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(drop.x, drop.y - 2, 9, 3, 0, 0, TAU);
    ctx.fill();

    ctx.drawImage(dropIcon(drop.item), Math.round(drop.x - 14), Math.round(y - 14), 28, 28);
  }
}

function drawPortals(ctx: CanvasRenderingContext2D, portals: Portal[], t: number): void {
  for (const portal of portals) {
    const cx = portal.x;
    const base = portal.y;
    const h = portal.h;
    const pulse = 0.5 + Math.sin(t * 3 + portal.x * 0.01) * 0.5;

    const glow = ctx.createRadialGradient(cx, base - h / 2, 4, cx, base - h / 2, h * 0.8);
    glow.addColorStop(0, 'rgba(255,232,160,0.85)');
    glow.addColorStop(0.45, 'rgba(255,190,80,0.32)');
    glow.addColorStop(1, 'rgba(255,190,80,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse(cx, base - h / 2, portal.w * 0.7, h * 0.62, 0, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = `rgba(255,238,180,${0.35 + pulse * 0.45})`;
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(cx, base - h / 2, portal.w * 0.26 + i * 6, h * 0.38 + i * 5, 0, t * (1 + i * 0.5), TAU);
      ctx.stroke();
    }

    ctx.font = `700 12px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = portal.label;
    const lw = ctx.measureText(label).width + 18;
    ctx.fillStyle = 'rgba(18,14,10,0.72)';
    rr(ctx, cx - lw / 2, base - h - 34, lw, 20, 10);
    ctx.fill();
    ctx.fillStyle = '#ffeab4';
    ctx.fillText(label, cx, base - h - 24);

    const bob = Math.sin(t * 4) * 3;
    ctx.fillStyle = `rgba(255,245,200,${0.4 + pulse * 0.5})`;
    ctx.beginPath();
    ctx.moveTo(cx, base - h - 40 + bob);
    ctx.lineTo(cx - 6, base - h - 32 + bob);
    ctx.lineTo(cx + 6, base - h - 32 + bob);
    ctx.closePath();
    ctx.fill();
  }
}

function drawNpc(ctx: CanvasRenderingContext2D, npc: Npc, t: number): void {
  const x = Math.round(npc.x);
  const y = Math.round(npc.y);
  const bob = Math.sin(t * 1.8 + npc.x * 0.02) * 1.2;

  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(x, y + 1, 16, 5, 0, 0, TAU);
  ctx.fill();

  // wooden stall
  ctx.fillStyle = '#8a5a30';
  ctx.fillRect(x - 46, y - 54, 92, 8);
  ctx.fillRect(x - 42, y - 46, 6, 46);
  ctx.fillRect(x + 36, y - 46, 6, 46);
  ctx.fillStyle = '#c4603f';
  ctx.beginPath();
  ctx.moveTo(x - 52, y - 54);
  ctx.lineTo(x + 52, y - 54);
  ctx.lineTo(x + 44, y - 66);
  ctx.lineTo(x - 44, y - 66);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,240,200,0.85)';
  ctx.font = `800 9px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('POTIONS', x, y - 60);

  ctx.save();
  ctx.translate(x, y - bob);
  // apron and skirt
  ctx.fillStyle = '#6f8fc0';
  rr(ctx, -13, -40, 26, 40, 6);
  ctx.fill();
  ctx.fillStyle = '#f3ead2';
  ctx.fillRect(-9, -32, 18, 30);
  // head
  ctx.fillStyle = '#f4c9a2';
  ctx.beginPath();
  ctx.arc(0, -52, 12, 0, TAU);
  ctx.fill();
  // hair
  ctx.fillStyle = '#7a4a2a';
  ctx.beginPath();
  ctx.arc(0, -55, 12.5, Math.PI * 1.05, Math.PI * 1.95);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -66, 6, 0, TAU);
  ctx.fill();
  // face
  ctx.fillStyle = '#3a2a22';
  ctx.fillRect(-5, -53, 2.5, 3);
  ctx.fillRect(2.5, -53, 2.5, 3);
  ctx.fillStyle = 'rgba(220,130,120,0.5)';
  ctx.fillRect(-8, -48, 4, 2);
  ctx.fillRect(4, -48, 4, 2);
  ctx.restore();

  ctx.font = `700 11px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = npc.name;
  const lw = ctx.measureText(label).width + 16;
  ctx.fillStyle = 'rgba(20,40,20,0.72)';
  rr(ctx, x - lw / 2, y - 92, lw, 17, 8);
  ctx.fill();
  ctx.fillStyle = '#d7f0b4';
  ctx.fillText(label, x, y - 83);

  const pulse = 0.6 + Math.sin(t * 4) * 0.4;
  ctx.fillStyle = `rgba(255,236,170,${pulse})`;
  ctx.font = `800 13px ${MONO}`;
  ctx.fillText('!', x, y - 104);
}

/* ---------------------------------- characters ---------------------------------- */

function drawWeapon(ctx: CanvasRenderingContext2D, job: JobId, tint?: string): void {
  const style = JOB_INFO[job].style;
  if (style === 'melee') {
    const long = job === 'warrior';
    ctx.fillStyle = '#7c4a2a';
    ctx.fillRect(-2, -9, 4, 10);
    ctx.fillStyle = '#e2c072';
    ctx.fillRect(-7, -12, 14, 4);
    ctx.fillStyle = tint ?? '#d7dde6';
    ctx.fillRect(-3, long ? -44 : -32, 6, long ? 33 : 21);
    ctx.beginPath();
    ctx.moveTo(-3, long ? -44 : -32);
    ctx.lineTo(0, long ? -50 : -38);
    ctx.lineTo(3, long ? -44 : -32);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(-2, long ? -42 : -30, 2, long ? 26 : 16);
    return;
  }
  if (style === 'arrow') {
    ctx.strokeStyle = '#8a5a30';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(2, -22, 18, -1.15, 1.15);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(9, -38);
    ctx.lineTo(9, -6);
    ctx.stroke();
    return;
  }
  if (style === 'bolt') {
    ctx.fillStyle = '#6f4a2c';
    ctx.fillRect(-2, -34, 4, 34);
    ctx.save();
    ctx.shadowColor = 'rgba(160,140,255,0.9)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#c7b5ff';
    ctx.beginPath();
    ctx.arc(0, -38, 6, 0, TAU);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (style === 'star') {
    ctx.strokeStyle = '#c8cfdd';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(6, -26);
    ctx.lineTo(14, -30);
    ctx.stroke();
    ctx.fillStyle = '#ffe27a';
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU - Math.PI / 2;
      const x = 12 + Math.cos(a) * 6;
      const y = -34 + Math.sin(a) * 6;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    return;
  }
  if (style === 'fist') {
    ctx.fillStyle = '#8a6a3c';
    ctx.fillRect(-4, -28, 9, 11);
    ctx.fillStyle = '#c9a86a';
    ctx.fillRect(-4, -30, 9, 4);
    ctx.fillStyle = '#b9822a';
    ctx.fillRect(5, -22, 3, 4);
    return;
  }
  // bullet
  ctx.fillStyle = '#4a4a58';
  ctx.fillRect(-2, -28, 14, 6);
  ctx.fillRect(4, -22, 5, 10);
  ctx.fillStyle = '#8f8fa8';
  ctx.fillRect(10, -27, 3, 4);
}

function drawPlayer(ctx: CanvasRenderingContext2D, p: PlayerState, t: number, self: boolean): void {
  const info = JOB_INFO[p.job];
  const x = Math.round(p.x);
  const y = Math.round(p.y);
  const jumping = p.anim === 'jump';
  const running = p.anim === 'run';
  const cycle = t * 10 + p.x * 0.04;
  const bob = running ? Math.abs(Math.sin(cycle)) * 1.8 : Math.sin(t * 1.6 + p.x * 0.01) * 0.6;

  ctx.fillStyle = 'rgba(0,0,0,0.24)';
  ctx.beginPath();
  ctx.ellipse(x, y + 1, 14, 4.5, 0, 0, TAU);
  ctx.fill();

  if (self) {
    ctx.strokeStyle = 'rgba(245,207,107,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x, y + 1, 17, 6, 0, 0, TAU);
    ctx.stroke();
  }

  ctx.save();
  ctx.translate(x, y - bob - (jumping ? 3 : 0));
  ctx.scale(p.facing, 1);

  const skin = '#f4c9a2';
  const skinShade = '#dba87f';
  const pants = '#3c3a52';
  const boot = '#282338';

  const legA = running ? Math.sin(cycle) * 4 : 0;
  const legB = running ? -Math.sin(cycle) * 4 : 0;

  ctx.fillStyle = pants;
  ctx.fillRect(-8, -14 + Math.max(0, legA), 7, 12);
  ctx.fillRect(1, -14 + Math.max(0, legB), 7, 12);
  ctx.fillStyle = boot;
  ctx.fillRect(-9, -4 + Math.max(0, legA), 9, 4);
  ctx.fillRect(1, -4 + Math.max(0, legB), 9, 4);

  ctx.fillStyle = skinShade;
  ctx.fillRect(-13, -31, 5, 13);

  ctx.fillStyle = info.color;
  ctx.fillRect(-9, -33, 18, 20);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(-9, -17, 18, 4);
  ctx.fillStyle = '#f7d98b';
  ctx.fillRect(-4, -32, 3, 14);
  ctx.fillStyle = '#4a3c2c';
  ctx.fillRect(-9, -15, 18, 3);

  ctx.fillStyle = skin;
  ctx.fillRect(-10, -50, 20, 17);
  ctx.fillStyle = skinShade;
  ctx.fillRect(-10, -35, 20, 2);

  ctx.fillStyle = info.accent;
  ctx.fillRect(-11, -53, 22, 8);
  ctx.fillRect(-11, -46, 5, 10);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(-11, -46, 22, 2);

  ctx.fillStyle = '#2a2233';
  ctx.fillRect(1, -43, 3, 4);
  ctx.fillRect(7, -43, 3, 4);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(1, -43, 1, 1);
  ctx.fillRect(7, -43, 1, 1);
  ctx.fillStyle = '#b3765a';
  ctx.fillRect(3, -37, 5, 1);

  const swinging = p.anim === 'attack';
  const progress = swinging ? 1 - p.atk : 0;
  ctx.save();
  ctx.translate(7, -28);
  if (swinging) ctx.rotate(-1.15 + progress * 2.2);
  drawWeapon(ctx, p.job, p.equipped ? ITEMS[p.equipped]?.icon.color : undefined);
  ctx.restore();
  ctx.fillStyle = skin;
  ctx.fillRect(4, -28, 5, 11);

  ctx.restore();

  if (swinging && info.style === 'melee') {
    ctx.save();
    ctx.translate(x + p.facing * 22, y - 28);
    ctx.scale(p.facing, 1);
    ctx.fillStyle = `rgba(255,255,255,${0.3 * p.atk})`;
    ctx.beginPath();
    ctx.ellipse(6, 0, 32, 24, -0.45, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  if (swinging && info.style === 'bolt') {
    ctx.save();
    ctx.globalAlpha = p.atk * 0.7;
    const glow = ctx.createRadialGradient(x + p.facing * 16, y - 32, 1, x + p.facing * 16, y - 32, 26);
    glow.addColorStop(0, 'rgba(210,190,255,0.95)');
    glow.addColorStop(1, 'rgba(150,120,255,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x + p.facing * 16, y - 32, 26, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

function drawNameTag(ctx: CanvasRenderingContext2D, p: PlayerState, self: boolean): void {
  const x = Math.round(p.x);
  const top = Math.round(p.y) - 62;
  const label = p.name;
  ctx.font = `700 12px ${MONO}`;
  const w = ctx.measureText(label).width + 18;
  ctx.fillStyle = self ? 'rgba(58,42,18,0.85)' : 'rgba(14,12,20,0.72)';
  rr(ctx, x - w / 2, top, w, 18, 9);
  ctx.fill();
  if (self) {
    ctx.strokeStyle = 'rgba(245,207,107,0.75)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = self ? '#ffeab4' : '#f1ecfb';
  ctx.fillText(label, x, top + 9);

  if (!self && p.hp < p.maxHp) {
    const bw = 44;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - bw / 2, top + 22, bw, 4);
    ctx.fillStyle = '#ff6b6b';
    ctx.fillRect(x - bw / 2, top + 22, bw * Math.max(0, p.hp / p.maxHp), 4);
  }
}

/* ---------------------------------- mobs ---------------------------------- */

interface MobPaint {
  body: string;
  bodyDark: string;
  accent: string;
  accent2: string;
}

const MOB_PAINT: Record<MobKind, MobPaint> = {
  snail: { body: '#e2c08a', bodyDark: '#c9a06a', accent: '#b98a4b', accent2: '#f0d7a8' },
  blueSnail: { body: '#a8c8ee', bodyDark: '#7fa6d2', accent: '#5b7fbf', accent2: '#d7e8ff' },
  redSnail: { body: '#e2a08a', bodyDark: '#c47f6a', accent: '#b7523d', accent2: '#f7c9b8' },
  shroom: { body: '#f0e2c0', bodyDark: '#d8c49c', accent: '#c89a52', accent2: '#fff2d0' },
  orangeMushroom: { body: '#f6e7c8', bodyDark: '#dcc8a0', accent: '#e8792f', accent2: '#ffd7a8' },
  greenMushroom: { body: '#eef0d8', bodyDark: '#d3d8b4', accent: '#6dae4a', accent2: '#d6f0b8' },
  slime: { body: '#8fe0bb', bodyDark: '#4fbf95', accent: '#38a87e', accent2: '#d9fff0' },
  bubbling: { body: '#8fc4ee', bodyDark: '#5d94c8', accent: '#3f74b5', accent2: '#d9ecff' },
  pig: { body: '#f0b6b6', bodyDark: '#d49595', accent: '#e88d8d', accent2: '#ffdada' },
  ribbonPig: { body: '#f2a8b8', bodyDark: '#d1899a', accent: '#d34d6b', accent2: '#ffd3dd' },
  stump: { body: '#b98a5c', bodyDark: '#966b44', accent: '#7d5a3f', accent2: '#6dab52' },
  darkStump: { body: '#6f5540', bodyDark: '#4f3c2d', accent: '#3d2c20', accent2: '#4f7d3c' },
  stirge: { body: '#8f7ac8', bodyDark: '#6b57a0', accent: '#4f3f80', accent2: '#e2d6ff' },
  wildBoar: { body: '#9a6a44', bodyDark: '#7a5032', accent: '#5e3c24', accent2: '#f0e0c8' },
  fireBoar: { body: '#c25a34', bodyDark: '#96412a', accent: '#6e2c1c', accent2: '#ffd27a' },
};

function drawSnail(ctx: CanvasRenderingContext2D, x: number, y: number, paint: MobPaint, w: number, h: number, t: number): void {
  const sway = Math.sin(t * 3) * 1.5;
  ctx.fillStyle = paint.body;
  rr(ctx, x - w / 2, y - h * 0.5, w, h * 0.5, h * 0.25);
  ctx.fill();
  ctx.fillStyle = paint.bodyDark;
  ctx.fillRect(x - w / 2 + 3, y - 4, w - 6, 3);

  ctx.fillStyle = paint.accent;
  ctx.beginPath();
  ctx.arc(x + 2, y - h * 0.62, h * 0.55, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = paint.accent2;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x + 2, y - h * 0.62, h * 0.36, 0, TAU * 0.82);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + 3, y - h * 0.62, h * 0.18, 0, TAU * 0.95);
  ctx.stroke();

  ctx.strokeStyle = paint.body;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - w * 0.34, y - h * 0.5);
  ctx.lineTo(x - w * 0.42, y - h * 0.92 + sway);
  ctx.moveTo(x - w * 0.18, y - h * 0.52);
  ctx.lineTo(x - w * 0.24, y - h * 1.0 + sway);
  ctx.stroke();
  ctx.fillStyle = '#2c2018';
  ctx.beginPath();
  ctx.arc(x - w * 0.42, y - h * 0.94 + sway, 2.2, 0, TAU);
  ctx.arc(x - w * 0.24, y - h * 1.02 + sway, 2.2, 0, TAU);
  ctx.fill();
}

function drawMushroom(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  paint: MobPaint,
  w: number,
  h: number,
  t: number,
  grumpy: boolean,
): void {
  const brace = Math.sin(t * 3) * 1.4;
  const capY = y - h * 0.72 + brace;
  ctx.fillStyle = paint.body;
  rr(ctx, x - w * 0.32, capY + 2, w * 0.64, y - capY - 2, 6);
  ctx.fill();
  ctx.fillStyle = paint.bodyDark;
  ctx.fillRect(x - w * 0.32, y - 5, w * 0.64, 3);

  ctx.fillStyle = paint.accent;
  ctx.beginPath();
  ctx.ellipse(x, capY, w * 0.56, h * 0.42, 0, Math.PI, 0);
  ctx.fill();
  ctx.fillRect(x - w * 0.56, capY - 3, w * 1.12, 5);
  ctx.fillStyle = paint.accent2;
  const spots: [number, number, number][] = [
    [-0.3, -0.2, 0.1],
    [0.02, -0.28, 0.14],
    [0.3, -0.16, 0.09],
  ];
  for (const [sx, sy, sr] of spots) {
    ctx.beginPath();
    ctx.arc(x + sx * w, capY + sy * h, sr * w, 0, TAU);
    ctx.fill();
  }

  ctx.fillStyle = '#3a2a22';
  const eyeY = capY + h * 0.2;
  ctx.fillRect(x - w * 0.18, eyeY, 4, grumpy ? 3 : 5);
  ctx.fillRect(x + w * 0.06, eyeY, 4, grumpy ? 3 : 5);
  if (grumpy) {
    ctx.fillStyle = paint.accent;
    ctx.fillRect(x - w * 0.2, eyeY - 3, 6, 2);
    ctx.fillRect(x + w * 0.06, eyeY - 3, 6, 2);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(x - 3, capY + h * 0.34, 7, 2);
}

function drawGel(ctx: CanvasRenderingContext2D, x: number, y: number, paint: MobPaint, w: number, h: number, t: number): void {
  const squash = Math.sin(t * 4 + x * 0.05) * 2.4;
  const top = y - h - squash;
  const grad = ctx.createLinearGradient(0, top, 0, y);
  grad.addColorStop(0, paint.accent2);
  grad.addColorStop(0.45, paint.body);
  grad.addColorStop(1, paint.bodyDark);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(x - w / 2, y);
  ctx.quadraticCurveTo(x - w / 2, top - 4, x, top);
  ctx.quadraticCurveTo(x + w / 2, top - 4, x + w / 2, y);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.beginPath();
  ctx.ellipse(x - w * 0.2, top + h * 0.26, w * 0.16, h * 0.1, -0.4, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#123a2e';
  ctx.fillRect(x - w * 0.24, top + h * 0.42, 4, 5);
  ctx.fillRect(x + w * 0.12, top + h * 0.42, 4, 5);
  ctx.fillStyle = 'rgba(255,140,150,0.5)';
  ctx.fillRect(x - w * 0.34, top + h * 0.62, 4, 2);
  ctx.fillRect(x + w * 0.24, top + h * 0.62, 4, 2);
}

function drawPig(ctx: CanvasRenderingContext2D, x: number, y: number, paint: MobPaint, w: number, h: number, t: number, ribbon: boolean): void {
  const bounce = Math.abs(Math.sin(t * 6 + x * 0.03)) * 1.6;
  const top = y - h - bounce;
  ctx.fillStyle = paint.body;
  ctx.beginPath();
  ctx.ellipse(x, top + h * 0.55, w * 0.48, h * 0.45, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = paint.bodyDark;
  for (const lx of [-0.3, -0.08, 0.16, 0.34]) {
    ctx.fillRect(x + lx * w, y - 9, 7, 9);
  }

  ctx.fillStyle = paint.body;
  ctx.beginPath();
  ctx.arc(x + w * 0.42, top + h * 0.45, h * 0.34, 0, TAU);
  ctx.fill();
  ctx.fillStyle = paint.accent;
  ctx.beginPath();
  ctx.ellipse(x + w * 0.56, top + h * 0.48, w * 0.12, h * 0.16, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#7d4444';
  ctx.beginPath();
  ctx.arc(x + w * 0.52, top + h * 0.46, 1.6, 0, TAU);
  ctx.arc(x + w * 0.61, top + h * 0.46, 1.6, 0, TAU);
  ctx.fill();

  ctx.fillStyle = paint.bodyDark;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.28, top + h * 0.2);
  ctx.lineTo(x + w * 0.38, top + h * 0.02);
  ctx.lineTo(x + w * 0.44, top + h * 0.24);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#3a2222';
  ctx.beginPath();
  ctx.arc(x + w * 0.44, top + h * 0.36, 2.4, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = paint.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x - w * 0.46, top + h * 0.42, 5, -1.2, 1.4);
  ctx.stroke();

  if (ribbon) {
    ctx.fillStyle = '#d34d6b';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.3, top + h * 0.08);
    ctx.lineTo(x + w * 0.2, top - 6);
    ctx.lineTo(x + w * 0.36, top + h * 0.02);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + w * 0.3, top + h * 0.08);
    ctx.lineTo(x + w * 0.42, top - 6);
    ctx.lineTo(x + w * 0.4, top + h * 0.06);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffd3dd';
    ctx.beginPath();
    ctx.arc(x + w * 0.32, top + h * 0.06, 2.4, 0, TAU);
    ctx.fill();
  }
}

function drawStump(ctx: CanvasRenderingContext2D, x: number, y: number, paint: MobPaint, w: number, h: number, t: number, dark: boolean): void {
  const sway = Math.sin(t * 2.4) * 1.5;
  ctx.fillStyle = paint.bodyDark;
  ctx.beginPath();
  ctx.moveTo(x - w * 0.42, y);
  ctx.lineTo(x - w * 0.3, y - h * 0.78);
  ctx.lineTo(x + w * 0.3, y - h * 0.78);
  ctx.lineTo(x + w * 0.42, y);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = paint.body;
  ctx.beginPath();
  ctx.ellipse(x, y - h * 0.78, w * 0.32, h * 0.14, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = paint.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(x, y - h * 0.78, w * 0.16, h * 0.07, 0, 0, TAU);
  ctx.stroke();

  ctx.fillStyle = paint.accent2;
  ctx.beginPath();
  ctx.ellipse(x - w * 0.2, y - h * 0.92 + sway, w * 0.24, h * 0.14, -0.35, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(x + w * 0.22, y - h * 0.88 + sway, w * 0.2, h * 0.12, 0.4, 0, TAU);
  ctx.fill();

  ctx.fillStyle = dark ? '#ffd56a' : '#2f2118';
  ctx.fillRect(x - w * 0.18, y - h * 0.52, 5, 5);
  ctx.fillRect(x + w * 0.06, y - h * 0.52, 5, 5);
  if (dark) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#ffcf5a';
    ctx.beginPath();
    ctx.arc(x - w * 0.18 + 2, y - h * 0.5, 9, 0, TAU);
    ctx.arc(x + w * 0.06 + 2, y - h * 0.5, 9, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#2b1c14';
  ctx.fillRect(x - w * 0.08, y - h * 0.4, 8, 3);
}

function drawStirge(ctx: CanvasRenderingContext2D, x: number, y: number, paint: MobPaint, w: number, h: number, t: number): void {
  const flap = Math.sin(t * 16 + x * 0.05);
  const cy = y - h * 1.5 - Math.sin(t * 3) * 4;

  ctx.fillStyle = paint.accent;
  ctx.beginPath();
  ctx.moveTo(x - 4, cy);
  ctx.quadraticCurveTo(x - w * 0.6, cy - 10 - flap * 12, x - w * 0.62, cy + 8);
  ctx.quadraticCurveTo(x - w * 0.3, cy + 4, x - 4, cy + 6);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x + 4, cy);
  ctx.quadraticCurveTo(x + w * 0.6, cy - 10 + flap * 12, x + w * 0.62, cy + 8);
  ctx.quadraticCurveTo(x + w * 0.3, cy + 4, x + 4, cy + 6);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = paint.body;
  ctx.beginPath();
  ctx.ellipse(x, cy + 2, w * 0.22, h * 0.5, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = paint.bodyDark;
  ctx.beginPath();
  ctx.arc(x, cy - h * 0.4, w * 0.18, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#fff2b0';
  ctx.beginPath();
  ctx.arc(x - 4, cy - h * 0.44, 1.8, 0, TAU);
  ctx.arc(x + 4, cy - h * 0.44, 1.8, 0, TAU);
  ctx.fill();
  ctx.fillStyle = paint.accent2;
  ctx.fillRect(x - 1, cy - h * 0.24, 2, 4);
}

function drawBoar(ctx: CanvasRenderingContext2D, x: number, y: number, paint: MobPaint, w: number, h: number, t: number, fire: boolean): void {
  const bounce = Math.abs(Math.sin(t * 7 + x * 0.04)) * 2;
  const top = y - h - bounce;

  if (fire) {
    for (let i = 0; i < 5; i++) {
      const fx = x - w * 0.3 + i * (w * 0.16);
      const seg = 12 + Math.sin(t * 12 + i) * 5;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,170,60,0.85)' : 'rgba(255,110,40,0.8)';
      ctx.beginPath();
      ctx.moveTo(fx - 5, top + h * 0.24);
      ctx.quadraticCurveTo(fx, top + h * 0.1 - seg, fx + 5, top + h * 0.24);
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.fillStyle = paint.body;
  ctx.beginPath();
  ctx.ellipse(x, top + h * 0.58, w * 0.46, h * 0.42, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = paint.bodyDark;
  for (const lx of [-0.3, -0.1, 0.14, 0.32]) {
    ctx.fillRect(x + lx * w, y - 11, 8, 11);
  }

  ctx.fillStyle = paint.body;
  ctx.beginPath();
  ctx.arc(x + w * 0.4, top + h * 0.5, h * 0.3, 0, TAU);
  ctx.fill();
  ctx.fillStyle = paint.accent;
  ctx.beginPath();
  ctx.ellipse(x + w * 0.56, top + h * 0.56, w * 0.1, h * 0.14, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = paint.accent2;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.46, top + h * 0.64);
  ctx.lineTo(x + w * 0.58, top + h * 0.5);
  ctx.lineTo(x + w * 0.52, top + h * 0.66);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x + w * 0.38, top + h * 0.64);
  ctx.lineTo(x + w * 0.3, top + h * 0.5);
  ctx.lineTo(x + w * 0.34, top + h * 0.66);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#2b1a12';
  ctx.beginPath();
  ctx.arc(x + w * 0.46, top + h * 0.38, 2.6, 0, TAU);
  ctx.fill();

  ctx.fillStyle = paint.bodyDark;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.24, top + h * 0.2);
  ctx.lineTo(x + w * 0.3, top - 4);
  ctx.lineTo(x + w * 0.4, top + h * 0.22);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = paint.accent;
  ctx.beginPath();
  ctx.ellipse(x - w * 0.44, top + h * 0.44, 4, 7, 0.6, 0, TAU);
  ctx.fill();
}

function drawMob(ctx: CanvasRenderingContext2D, mob: MobState, t: number): void {
  const x = Math.round(mob.x);
  const y = Math.round(mob.y);
  const paint = MOB_PAINT[mob.kind];
  const info = MOB_INFO[mob.kind];
  const w = info.w;
  const h = info.h;

  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(x, y + 1, Math.max(12, w * 0.4), 4, 0, 0, TAU);
  ctx.fill();

  switch (mob.kind) {
    case 'snail':
    case 'blueSnail':
    case 'redSnail':
      drawSnail(ctx, x, y, paint, w, h, t);
      break;
    case 'shroom':
    case 'orangeMushroom':
    case 'greenMushroom':
      drawMushroom(ctx, x, y, paint, w, h, t, mob.kind === 'greenMushroom');
      break;
    case 'slime':
    case 'bubbling':
      drawGel(ctx, x, y, paint, w, h, t);
      break;
    case 'pig':
    case 'ribbonPig':
      drawPig(ctx, x, y, paint, w, h, t, mob.kind === 'ribbonPig');
      break;
    case 'stump':
    case 'darkStump':
      drawStump(ctx, x, y, paint, w, h, t, mob.kind === 'darkStump');
      break;
    case 'stirge':
      drawStirge(ctx, x, y, paint, w, h, t);
      break;
    case 'wildBoar':
    case 'fireBoar':
      drawBoar(ctx, x, y, paint, w, h, t, mob.kind === 'fireBoar');
      break;
    default:
      break;
  }

  if (mob.hurt > 0) {
    ctx.save();
    ctx.globalAlpha = mob.hurt * 0.5;
    ctx.fillStyle = '#ffffff';
    rr(ctx, x - w / 2, y - h - 14, w, h + 14, 10);
    ctx.fill();
    ctx.restore();
  }

  if (mob.hp < mob.maxHp) {
    ctx.font = `700 10px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    const tw = ctx.measureText(info.name).width + 10;
    rr(ctx, x - tw / 2, y - h - 44, tw, 13, 6);
    ctx.fill();
    ctx.fillStyle = '#e8e2f0';
    ctx.fillText(info.name, x, y - h - 37);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(x - 20, y - h - 29, 40, 4);
    ctx.fillStyle = '#ff6b6b';
    ctx.fillRect(x - 20, y - h - 29, 40 * Math.max(0, mob.hp / mob.maxHp), 4);
  }
}

/* ---------------------------------- effects ---------------------------------- */

function drawProjectiles(ctx: CanvasRenderingContext2D, projs: ProjState[], t: number): void {
  for (const proj of projs) {
    if (proj.kind === 'arrow') {
      ctx.strokeStyle = '#e6d2a8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(proj.x - proj.dir * 14, proj.y);
      ctx.lineTo(proj.x + proj.dir * 6, proj.y);
      ctx.stroke();
      ctx.fillStyle = '#f5cf6b';
      ctx.beginPath();
      ctx.moveTo(proj.x + proj.dir * 12, proj.y);
      ctx.lineTo(proj.x + proj.dir * 2, proj.y - 4);
      ctx.lineTo(proj.x + proj.dir * 2, proj.y + 4);
      ctx.closePath();
      ctx.fill();
    } else if (proj.kind === 'bullet') {
      ctx.fillStyle = '#ffe27a';
      ctx.fillRect(proj.x - 6, proj.y - 1.5, 12, 3);
      ctx.fillStyle = 'rgba(255,226,122,0.45)';
      ctx.fillRect(proj.x - proj.dir * 20, proj.y - 1, 14, 2);
    } else if (proj.kind === 'star') {
      ctx.save();
      ctx.translate(proj.x, proj.y);
      ctx.rotate(t * 14 * proj.dir);
      ctx.fillStyle = '#ffe27a';
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU - Math.PI / 2;
        const px = Math.cos(a) * 7;
        const py = Math.sin(a) * 7;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else {
      const pulse = 0.8 + Math.sin(t * 18) * 0.2;
      const glow = ctx.createRadialGradient(proj.x, proj.y, 1, proj.x, proj.y, 16 * pulse);
      glow.addColorStop(0, 'rgba(220,205,255,0.95)');
      glow.addColorStop(0.5, 'rgba(150,120,255,0.55)');
      glow.addColorStop(1, 'rgba(150,120,255,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, 16 * pulse, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#f2ecff';
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, 4.5, 0, TAU);
      ctx.fill();
    }
  }
}

function drawTexts(ctx: CanvasRenderingContext2D, texts: SceneText[]): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const text of texts) {
    const p = Math.min(1, text.age / 0.95);
    const alpha = 1 - p * p;
    const rise = 30 * p;
    const pop = text.big ? 1.15 + Math.sin(Math.min(1, p * 4) * Math.PI) * 0.35 : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(text.x, text.y - rise);
    ctx.scale(pop, pop);
    ctx.font = `900 ${text.big ? 20 : 15}px ${MONO}`;
    ctx.lineWidth = text.big ? 5 : 3;
    ctx.strokeStyle = 'rgba(20,12,8,0.8)';
    ctx.strokeText(text.text, 0, 0);
    ctx.fillStyle = text.color;
    ctx.fillText(text.text, 0, 0);
    ctx.restore();
  }
}

function drawVignette(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
}

/* ---------------------------------- entry ---------------------------------- */

export function render(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  camX: number,
  camY: number,
  W: number,
  H: number,
  now: number,
): void {
  const t = now / 1000;
  const theme: Theme = scene.map?.theme ?? 'town';

  drawBackground(ctx, theme, camX, camY, W, H, t);

  ctx.save();
  ctx.translate(-Math.round(camX), -Math.round(camY));

  drawSurfaces(ctx, scene.surfaces, theme, scene.map);
  drawDrops(ctx, scene.drops, t);
  drawPortals(ctx, scene.portals, t);
  for (const npc of scene.npcs) drawNpc(ctx, npc, t);

  const mobs = [...scene.mobs].sort((a, b) => a.y - b.y);
  const players = [...scene.players].sort((a, b) => a.y - b.y);

  for (const mob of mobs) drawMob(ctx, mob, t);
  drawProjectiles(ctx, scene.projs, t);
  for (const p of players) drawPlayer(ctx, p, t, p.id === scene.selfId);
  for (const p of players) drawNameTag(ctx, p, p.id === scene.selfId);
  drawTexts(ctx, scene.texts);

  ctx.restore();
  drawVignette(ctx, W, H);
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  theme: Theme,
  camX: number,
  camY: number,
  W: number,
  H: number,
  t: number,
): void {
  if (theme === 'forest') drawForest(ctx, camX, camY, W, H, t);
  else if (theme === 'rocky') drawRocky(ctx, camX, camY, W, H, t);
  else if (theme === 'meadow') drawMeadow(ctx, camX, camY, W, H, t);
  else drawTown(ctx, camX, camY, W, H, t);
}

export function drawMinimap(canvas: HTMLCanvasElement, scene: Scene): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(20,32,26,0.72)';
  ctx.fillRect(0, 0, W, H);

  const map = scene.map;
  if (!map) return;

  const pad = 8;
  const s = Math.min((W - pad * 2) / map.width, (H - pad * 2) / map.height);
  const ox = pad + (W - pad * 2 - map.width * s) / 2;
  const oy = pad + (H - pad * 2 - map.height * s) / 2;
  const px = (x: number): number => ox + x * s;
  const py = (y: number): number => oy + y * s;

  ctx.strokeStyle = 'rgba(150,200,150,0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const seg of scene.surfaces) {
    if (isVertical(seg)) continue;
    ctx.moveTo(px(seg.x1), py(seg.y1));
    ctx.lineTo(px(seg.x2), py(seg.y2));
  }
  ctx.stroke();

  ctx.fillStyle = '#ffd76b';
  for (const portal of scene.portals) {
    ctx.fillRect(px(portal.x) - 2, py(portal.y - portal.h) - 1, 4, 4);
  }

  ctx.fillStyle = '#8fe0a0';
  for (const npc of scene.npcs) {
    ctx.fillRect(px(npc.x) - 2, py(npc.y - 20) - 2, 4, 4);
  }

  ctx.fillStyle = 'rgba(255,110,110,0.9)';
  for (const mob of scene.mobs) {
    ctx.fillRect(px(mob.x) - 1, py(mob.y - 12) - 1, 2, 2);
  }

  for (const p of scene.players) {
    const self = p.id === scene.selfId;
    ctx.fillStyle = self ? '#ffffff' : 'rgba(140,220,255,0.95)';
    ctx.beginPath();
    ctx.arc(px(p.x), py(p.y - 20), self ? 2.6 : 2, 0, TAU);
    ctx.fill();
  }
}

import { FIRST_JOBS, JOB_INFO } from '../../shared/classes';
import type { Npc, PlayerState, PotionId } from '../../shared/protocol';
import { Camera } from './camera';
import { Hud } from './hud';
import { Net } from './net';
import { drawMinimap, render, type Scene } from './render';
import { Windows } from './windows';

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const minimap = document.getElementById('minimap') as HTMLCanvasElement;
const ctx = canvas.getContext('2d', { alpha: false });
if (!ctx) throw new Error('Canvas 2D is not available in this browser.');

const hud = new Hud();
const net = new Net();
const windows = new Windows({
  alloc: (stat) => net.alloc(stat),
  raiseSkill: (id) => net.raiseSkill(id),
  selectSkill: (id) => net.selectSkill(id),
  advance: (job) => net.advance(job),
  buy: (item) => net.buy(item),
  equip: (item) => net.equip(item),
});

const nameInput = document.getElementById('name-input') as HTMLInputElement;
const playBtn = document.getElementById('play-btn') as HTMLButtonElement;
const jobPreview = document.getElementById('job-preview') as HTMLDivElement;
const chatEntry = document.getElementById('chat-entry') as HTMLDivElement;
const chatInput = document.getElementById('chat-input') as HTMLInputElement;

const MOVE_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Space',
  'KeyZ',
  'KeyX',
  'KeyA',
  'KeyD',
  'KeyW',
]);

let joined = false;
let chatOpen = false;
const keys = new Set<string>();
const camera = new Camera();
let lastInputJson = '';
let lastInputAt = 0;
let nearNpc: Npc | null = null;

function resize(): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(320, canvas.clientWidth);
  const h = Math.max(240, canvas.clientHeight);
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx!.imageSmoothingEnabled = false;
}

window.addEventListener('resize', resize);

/* ---------------------------------- login ---------------------------------- */

function buildJobPreview(): void {
  for (const job of FIRST_JOBS) {
    const info = JOB_INFO[job];
    const card = document.createElement('div');
    card.className = 'job-preview-card';
    const dot = document.createElement('span');
    dot.className = 'cls-dot';
    dot.style.background = info.color;
    const name = document.createElement('strong');
    name.textContent = info.name;
    const blurb = document.createElement('small');
    blurb.textContent = `${info.primary.toUpperCase()} / ${info.secondary.toUpperCase()}`;
    card.append(dot, name, blurb);
    jobPreview.appendChild(card);
  }
}

function submitJoin(): void {
  const name = nameInput.value.trim();
  if (!/^[A-Za-z0-9_]{2,12}$/.test(name)) {
    hud.loginError('Names must be 2-12 letters, numbers or underscores.');
    nameInput.focus();
    return;
  }
  hud.clearLoginError();
  playBtn.disabled = true;
  playBtn.textContent = 'Connecting…';
  try {
    localStorage.setItem('gameowner.name', name);
  } catch {
    /* storage may be unavailable */
  }
  net.join(name, 'beginner');
}

playBtn.addEventListener('click', submitJoin);
nameInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') submitJoin();
});

/* ---------------------------------- chat ---------------------------------- */

function openChat(): void {
  chatOpen = true;
  keys.clear();
  chatEntry.classList.remove('hidden');
  chatInput.value = '';
  chatInput.focus();
}

function closeChat(): void {
  chatOpen = false;
  chatEntry.classList.add('hidden');
  chatInput.blur();
}

chatInput.addEventListener('keydown', (event) => {
  event.stopPropagation();
  if (event.key === 'Enter') {
    const text = chatInput.value.trim();
    if (text) net.chat(text);
    closeChat();
  } else if (event.key === 'Escape') {
    closeChat();
  }
});

/* ---------------------------------- windows ---------------------------------- */

function potionKey(item: PotionId): void {
  if (!joined) return;
  net.usePotion(item);
}

for (const slot of Array.from(document.querySelectorAll<HTMLButtonElement>('#potions .slot'))) {
  const item = slot.dataset.item as PotionId | undefined;
  if (!item) continue;
  slot.addEventListener('click', () => potionKey(item));
}

function tryOpenShop(): boolean {
  if (!nearNpc) return false;
  windows.openShop(nearNpc.name);
  return true;
}

/* ---------------------------------- input ---------------------------------- */

window.addEventListener('keydown', (event) => {
  if (chatOpen) {
    if (event.code === 'Escape') closeChat();
    return;
  }

  if (event.code === 'Escape') {
    windows.closeAll();
    return;
  }

  if (event.code === 'Enter' && joined) {
    event.preventDefault();
    openChat();
    return;
  }

  if (!joined) return;

  if (event.code === 'KeyS') {
    event.preventDefault();
    windows.toggle('stat');
    return;
  }
  if (event.code === 'KeyK') {
    event.preventDefault();
    windows.toggle('skill');
    return;
  }
  if (event.code === 'KeyI') {
    event.preventDefault();
    windows.toggle('inv');
    return;
  }
  if (event.code === 'KeyQ') {
    event.preventDefault();
    potionKey('red');
    return;
  }
  if (event.code === 'KeyE') {
    event.preventDefault();
    potionKey('blue');
    return;
  }
  if (event.code === 'KeyR') {
    event.preventDefault();
    potionKey('orange');
    return;
  }
  if ((event.code === 'ArrowUp' || event.code === 'KeyW') && tryOpenShop()) {
    event.preventDefault();
    return;
  }

  if (MOVE_KEYS.has(event.code)) event.preventDefault();
  keys.add(event.code);
});

window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
});

window.addEventListener('blur', () => {
  keys.clear();
});

/* ---------------------------------- touch ---------------------------------- */

const touchLayer = document.getElementById('touch');
const isTouch = (() => {
  try {
    return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  } catch {
    return false;
  }
})();

if (touchLayer && isTouch) {
  touchLayer.classList.remove('hidden');
  document.body.classList.add('touch-mode');
}

for (const button of Array.from(document.querySelectorAll<HTMLElement>('[data-key]'))) {
  const code = button.dataset.key;
  if (!code) continue;
  const press = (event: PointerEvent): void => {
    event.preventDefault();
    button.classList.add('active');
    keys.add(code);
  };
  const release = (event: PointerEvent): void => {
    event.preventDefault();
    button.classList.remove('active');
    keys.delete(code);
  };
  button.addEventListener('pointerdown', press);
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('pointerleave', release);
  button.addEventListener('contextmenu', (event) => event.preventDefault());
}

for (const button of Array.from(document.querySelectorAll<HTMLElement>('[data-act]'))) {
  const action = button.dataset.act as 'stat' | 'skill' | 'inv';
  button.addEventListener('click', () => {
    if (!joined) return;
    windows.toggle(action);
  });
}

function currentInput(): { l: boolean; r: boolean; u: boolean; d: boolean; j: boolean; a: boolean } {
  return {
    l: keys.has('ArrowLeft') || keys.has('KeyA'),
    r: keys.has('ArrowRight') || keys.has('KeyD'),
    u: keys.has('ArrowUp') || keys.has('KeyW'),
    d: keys.has('ArrowDown'),
    j: keys.has('KeyZ') || keys.has('Space'),
    a: keys.has('KeyX'),
  };
}

/* ---------------------------------- network events ---------------------------------- */

net.onStatus = (text, tone) => hud.setStatus(text, tone);

net.onEvent = (msg) => {
  switch (msg.t) {
    case 'welcome': {
      joined = true;
      hud.showGame();
      hud.setMapName(msg.map.name);
      hud.system(`${msg.player.name} — ${JOB_INFO[msg.player.job].name} Lv.${msg.player.level}`);
      hud.system('S: stats · K: skills · I: inventory · Q/E/R: potions');
      playBtn.disabled = false;
      playBtn.textContent = 'Enter the world';
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      camera.setViewport(W, H);
      camera.setBounds(msg.map.bounds);
      camera.snap(msg.player.x, msg.player.y - H * 0.12);
      break;
    }
    case 'map':
      hud.setMapName(msg.map.name);
      hud.toast(`Entering ${msg.map.name}`, 'info');
      windows.close('shop');
      break;
    case 'chat':
      hud.chat(msg.from, msg.job, msg.text);
      break;
    case 'sys':
      hud.system(msg.text);
      break;
    case 'toast':
      if (msg.kind === 'levelup') {
        hud.banner(msg.text);
        hud.toast(msg.text, 'levelup');
      } else {
        hud.toast(msg.text, msg.kind);
      }
      break;
    case 'denied':
      hud.loginError(msg.text);
      joined = false;
      playBtn.disabled = false;
      playBtn.textContent = 'Enter the world';
      break;
    default:
      break;
  }
};

/* ---------------------------------- loop ---------------------------------- */

let lastFrame = performance.now();

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  const view = net.sample(now);
  const self: PlayerState | null = view.players.find((p) => p.id === net.youId) ?? null;

  const W = canvas.clientWidth;
  const H = canvas.clientHeight;

  if (net.map) {
    camera.setViewport(W, H);
    camera.setBounds(net.map.bounds);
    if (self) camera.update(self.x, self.y - H * 0.12, dt);
    const scene: Scene = {
      map: net.map,
      surfaces: net.surfaces,
      portals: net.portals,
      npcs: net.npcs,
      players: view.players,
      mobs: view.mobs,
      projs: view.projs,
      drops: view.drops,
      texts: view.texts,
      selfId: net.youId,
    };
    render(ctx!, scene, camera.x, camera.y, W, H, now);
    drawMinimap(minimap, scene);
    if (self) {
      hud.update(self);
      windows.update(self);
    }
  }

  if (joined && self) {
    nearNpc = null;
    for (const npc of net.npcs) {
      if (Math.abs(npc.x - self.x) < 110 && Math.abs(npc.y - self.y) < 130) {
        nearNpc = npc;
        break;
      }
    }
    if (!nearNpc && windows.isOpen('shop')) windows.close('shop');
    hud.setPrompt(nearNpc && !windows.isOpen('shop') ? `↑  Talk to ${nearNpc.name}` : null);

    const input = currentInput();
    const json = JSON.stringify(input);
    if (json !== lastInputJson || now - lastInputAt > 400) {
      lastInputJson = json;
      lastInputAt = now;
      net.input(input);
    }
  }
}

/* ---------------------------------- boot ---------------------------------- */

// Read-only handle used by the automated browser checks.
(window as unknown as Record<string, unknown>).__gameowner = {
  camera,
  net,
  self: () => net.sample(performance.now()).players.find((p) => p.id === net.youId) ?? null,
};

buildJobPreview();
resize();
try {
  const stored = localStorage.getItem('gameowner.name');
  if (stored) nameInput.value = stored;
} catch {
  /* ignore */
}
nameInput.focus();
net.connect();
requestAnimationFrame(frame);

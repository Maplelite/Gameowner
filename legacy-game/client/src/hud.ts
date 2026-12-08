import { JOB_INFO } from '../../shared/classes';
import type { JobId, PlayerState } from '../../shared/protocol';

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`HUD element #${id} is missing`);
  return found as T;
}

export class Hud {
  private readonly hud = el('hud');
  private readonly login = el('login');
  private readonly nameEl = el('hud-name');
  private readonly jobEl = el('hud-job');
  private readonly levelEl = el('hud-level');
  private readonly portrait = el('portrait');
  private readonly hpFill = el('hp-fill');
  private readonly hpText = el('hp-text');
  private readonly mpFill = el('mp-fill');
  private readonly mpText = el('mp-text');
  private readonly expFill = el('exp-fill');
  private readonly expText = el('exp-text');
  private readonly mesosEl = el('hud-mesos');
  private readonly mapEl = el('map-name');
  private readonly chatLog = el('chatlog');
  private readonly toasts = el('toasts');
  private readonly bannerEl = el('banner');
  private readonly loginErrorEl = el('login-error');
  private readonly statusEl = el('status');
  private readonly potEls = { red: el('pot-red'), blue: el('pot-blue'), orange: el('pot-orange') };
  private readonly promptEl = el('prompt');

  private lastJob: JobId | null = null;

  update(p: PlayerState): void {
    if (this.lastJob !== p.job) {
      const info = JOB_INFO[p.job];
      this.jobEl.textContent = info.name;
      this.portrait.textContent = info.name.charAt(0);
      this.portrait.style.background = info.color;
      this.lastJob = p.job;
      this.nameEl.textContent = p.name;
    }
    const hpPct = Math.max(0, Math.min(100, (p.hp / Math.max(1, p.maxHp)) * 100));
    const mpPct = Math.max(0, Math.min(100, (p.mp / Math.max(1, p.maxMp)) * 100));
    const expPct = p.expNext > 0 ? Math.max(0, Math.min(100, (p.exp / p.expNext) * 100)) : 100;
    this.hpFill.style.width = `${hpPct}%`;
    this.mpFill.style.width = `${mpPct}%`;
    this.expFill.style.width = `${expPct}%`;
    this.hpText.textContent = `${Math.round(p.hp)} / ${p.maxHp}`;
    this.mpText.textContent = `${Math.round(p.mp)} / ${p.maxMp}`;
    this.expText.textContent = p.expNext > 0 ? `${expPct.toFixed(2)}%` : 'MAX';
    this.levelEl.textContent = `Lv.${p.level}`;
    this.mesosEl.textContent = String(p.mesos);
    this.potEls.red.textContent = String(p.potions.red);
    this.potEls.blue.textContent = String(p.potions.blue);
    this.potEls.orange.textContent = String(p.potions.orange);
  }

  setMapName(name: string): void {
    this.mapEl.textContent = name;
  }

  setPrompt(text: string | null): void {
    if (!text) {
      this.promptEl.classList.add('hidden');
      return;
    }
    this.promptEl.textContent = text;
    this.promptEl.classList.remove('hidden');
  }

  showGame(): void {
    this.login.classList.add('hidden');
    this.hud.classList.remove('hidden');
  }

  hideGame(): void {
    this.hud.classList.add('hidden');
    this.login.classList.remove('hidden');
  }

  loginError(text: string): void {
    this.loginErrorEl.textContent = text;
  }

  clearLoginError(): void {
    this.loginErrorEl.textContent = '';
  }

  chat(from: string, job: JobId, text: string): void {
    const line = document.createElement('div');
    line.className = 'chat-line';
    const who = document.createElement('b');
    who.textContent = from;
    who.style.color = JOB_INFO[job]?.accent ?? '#ffe27a';
    const body = document.createElement('span');
    body.textContent = `: ${text}`;
    line.append(who, body);
    this.appendChat(line);
  }

  system(text: string): void {
    const line = document.createElement('div');
    line.className = 'chat-line sys';
    line.textContent = text;
    this.appendChat(line);
  }

  toast(text: string, kind: 'info' | 'warn' | 'levelup' = 'info'): void {
    const node = document.createElement('div');
    node.className = `toast ${kind}`;
    node.textContent = text;
    this.toasts.appendChild(node);
    window.setTimeout(() => node.remove(), 3400);
  }

  banner(text: string): void {
    this.bannerEl.textContent = text;
    this.bannerEl.classList.remove('show');
    void this.bannerEl.offsetWidth;
    this.bannerEl.classList.add('show');
  }

  setStatus(text: string | null, tone: 'ok' | 'warn' = 'ok'): void {
    if (!text) {
      this.statusEl.classList.add('hidden');
      return;
    }
    this.statusEl.textContent = text;
    this.statusEl.classList.toggle('warn', tone === 'warn');
    this.statusEl.classList.remove('hidden');
  }

  private appendChat(line: HTMLElement): void {
    this.chatLog.appendChild(line);
    while (this.chatLog.children.length > 8) {
      this.chatLog.firstElementChild?.remove();
    }
  }
}

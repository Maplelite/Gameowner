import {
  FIRST_JOBS,
  FIRST_JOB_LEVEL,
  JOB_INFO,
  POTIONS,
  POTION_IDS,
  SECOND_JOB_LEVEL,
  SKILLS,
  accuracyFor,
} from '../../shared/classes';
import { ITEMS, ITEM_IDS } from '../../shared/items';
import type { ItemDef } from '../../shared/items';
import type { JobId, PlayerState, PotionId, StatKey } from '../../shared/protocol';
import { drawItemIcon } from './icons';

type WindowName = 'stat' | 'skill' | 'shop' | 'inv';

export interface WindowActions {
  alloc(stat: StatKey): void;
  raiseSkill(id: string): void;
  selectSkill(id: string | null): void;
  advance(job: JobId): void;
  buy(item: PotionId): void;
  equip(item: string): void;
}

const STAT_LABELS: [StatKey, string][] = [
  ['str', 'STR'],
  ['dex', 'DEX'],
  ['int', 'INT'],
  ['luk', 'LUK'],
];

function q<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector(selector);
  if (!found) throw new Error(`missing element ${selector}`);
  return found as T;
}

export class Windows {
  private readonly host: HTMLElement;
  private readonly statWin: HTMLElement;
  private readonly skillWin: HTMLElement;
  private readonly shopWin: HTMLElement;
  private readonly shopMsg: HTMLElement;
  private readonly shopMesos: HTMLElement;
  private readonly statRows: HTMLElement;
  private readonly skillRows: HTMLElement;
  private readonly jobBox: HTMLElement;
  private readonly invWin: HTMLElement;
  private readonly invGrid: HTMLElement;
  private readonly invDetail: HTMLElement;

  private statSig = '';
  private skillSig = '';
  private shopSig = '';
  private invSig = '';
  private invTab: 'weapon' | 'etc' = 'weapon';
  private lastSelf: PlayerState | null = null;
  private lastJob: JobId | null = null;

  constructor(private readonly actions: WindowActions) {
    const host = document.getElementById('windows');
    if (!host) throw new Error('missing #windows');
    this.host = host;

    this.host.innerHTML = `
      <div class="ms-window win-stat hidden" data-win="stat">
        <div class="ms-title"><span>Character Statistics</span><button class="ms-close" data-close="stat" title="Close">×</button></div>
        <div class="ms-body">
          <div class="stat-top">
            <div class="stat-portrait" id="stat-portrait">B</div>
            <div class="stat-id">
              <div class="stat-name" id="stat-name">Hero</div>
              <div class="stat-job" id="stat-job">Beginner</div>
              <div class="stat-hpl"><span>HP</span><b id="stat-hp">0 / 0</b></div>
              <div class="stat-hpl"><span>MP</span><b id="stat-mp">0 / 0</b></div>
            </div>
          </div>
          <div class="stat-lines">
            <div class="stat-line"><span>Level</span><b id="stat-level">1</b></div>
            <div class="stat-line"><span>EXP</span><b id="stat-exp">0 / 15</b></div>
            <div class="stat-line"><span>Mesos</span><b id="stat-mesos">0</b></div>
            <div class="stat-line"><span>Damage</span><b id="stat-dmg">1 ~ 2</b></div>
            <div class="stat-line"><span>Accuracy</span><b id="stat-acc">0</b></div>
            <div class="stat-line"><span>W.ATK / M.ATK</span><b id="stat-atk">0 / 0</b></div>
          </div>
          <div class="ap-line"><span>AP</span><b id="stat-ap">0</b><span class="ap-note">5 AP per level</span></div>
          <div class="stat-rows" id="stat-rows"></div>
          <div class="job-box" id="job-box"></div>
        </div>
      </div>

      <div class="ms-window win-skill hidden" data-win="skill">
        <div class="ms-title"><span>Skills</span><button class="ms-close" data-close="skill" title="Close">×</button></div>
        <div class="ms-body">
          <div class="sp-line"><span>SP</span><b id="skill-sp">0</b><span class="ap-note">3 SP per level</span></div>
          <div class="skill-rows" id="skill-rows"></div>
          <div class="skill-foot">Click an attack skill to use it with <kbd>X</kbd>.</div>
        </div>
      </div>

      <div class="ms-window win-shop hidden" data-win="shop">
        <div class="ms-title"><span>Sera's Potion Shop</span><button class="ms-close" data-close="shop" title="Close">×</button></div>
        <div class="ms-body">
          <div class="shop-mesos">Mesos <b id="shop-mesos">0</b></div>
          <div class="shop-rows" id="shop-rows"></div>
          <div class="shop-foot">Walk away from Sera to close the shop.</div>
        </div>
      </div>

      <div class="ms-window win-inv hidden" data-win="inv">
        <div class="ms-title"><span>Inventory</span><button class="ms-close" data-close="inv" title="Close">×</button></div>
        <div class="ms-body">
          <div class="inv-tabs">
            <button type="button" class="inv-tab active" data-tab="weapon">Equip</button>
            <button type="button" class="inv-tab" data-tab="etc">Etc</button>
          </div>
          <div class="inv-grid" id="inv-grid"></div>
          <div class="inv-detail" id="inv-detail">Click a weapon to equip or unequip it.</div>
        </div>
      </div>
    `;

    this.statWin = q(this.host, '[data-win="stat"]');
    this.skillWin = q(this.host, '[data-win="skill"]');
    this.shopWin = q(this.host, '[data-win="shop"]');
    this.shopMsg = q(this.host, '.win-shop .ms-title span');
    this.shopMesos = q(this.host, '#shop-mesos');
    this.statRows = q(this.host, '#stat-rows');
    this.skillRows = q(this.host, '#skill-rows');
    this.jobBox = q(this.host, '#job-box');
    this.invWin = q(this.host, '[data-win="inv"]');
    this.invGrid = q(this.host, '#inv-grid');
    this.invDetail = q(this.host, '#inv-detail');

    for (const button of Array.from(this.host.querySelectorAll<HTMLElement>('[data-close]'))) {
      button.addEventListener('click', () => this.close(button.dataset.close as WindowName));
    }

    for (const tab of Array.from(this.host.querySelectorAll<HTMLButtonElement>('.inv-tab'))) {
      tab.addEventListener('click', () => {
        this.invTab = (tab.dataset.tab as 'weapon' | 'etc') ?? 'weapon';
        for (const other of Array.from(this.host.querySelectorAll<HTMLButtonElement>('.inv-tab'))) {
          other.classList.toggle('active', other === tab);
        }
        this.invSig = '';
        if (this.lastSelf) this.renderInventory(this.lastSelf);
      });
    }

    this.buildStatRows();
    this.buildShopRows();
  }

  private buildStatRows(): void {
    const frag = document.createDocumentFragment();
    for (const [key, label] of STAT_LABELS) {
      const row = document.createElement('div');
      row.className = 'stat-row';
      const name = document.createElement('span');
      name.textContent = label;
      const value = document.createElement('b');
      value.id = `stat-${key}`;
      value.textContent = '4';
      const plus = document.createElement('button');
      plus.className = 'ap-plus';
      plus.type = 'button';
      plus.dataset.stat = key;
      plus.textContent = '+';
      plus.title = `Add 1 AP to ${label}`;
      plus.addEventListener('click', () => this.actions.alloc(key));
      row.append(name, value, plus);
      frag.appendChild(row);
    }
    this.statRows.appendChild(frag);
  }

  private buildShopRows(): void {
    const rows = q(this.host, '#shop-rows');
    for (const id of POTION_IDS) {
      const potion = POTIONS[id];
      const row = document.createElement('div');
      row.className = 'shop-row';
      const dot = document.createElement('i');
      dot.className = 'potion-dot';
      dot.style.background = potion.color;
      const name = document.createElement('span');
      name.className = 'shop-name';
      name.textContent = potion.name;
      const heal = document.createElement('span');
      heal.className = 'shop-heal';
      heal.textContent = potion.hp > 0 ? `+${potion.hp} HP` : `+${potion.mp} MP`;
      const price = document.createElement('b');
      price.className = 'shop-price';
      price.textContent = `${potion.price}`;
      const buy = document.createElement('button');
      buy.type = 'button';
      buy.className = 'shop-buy';
      buy.textContent = 'Buy';
      buy.addEventListener('click', () => this.actions.buy(id));
      row.append(dot, name, heal, price, buy);
      rows.appendChild(row);
    }
  }

  isOpen(name: WindowName): boolean {
    return !this.windowFor(name).classList.contains('hidden');
  }

  private windowFor(name: WindowName): HTMLElement {
    if (name === 'stat') return this.statWin;
    if (name === 'skill') return this.skillWin;
    if (name === 'shop') return this.shopWin;
    return this.invWin;
  }

  open(name: WindowName): void {
    this.windowFor(name).classList.remove('hidden');
  }

  close(name: WindowName): void {
    this.windowFor(name).classList.add('hidden');
  }

  toggle(name: WindowName): void {
    if (this.isOpen(name)) this.close(name);
    else this.open(name);
  }

  closeAll(): void {
    this.close('stat');
    this.close('skill');
    this.close('shop');
    this.close('inv');
  }

  anyOpen(): boolean {
    return (
      !this.statWin.classList.contains('hidden') ||
      !this.skillWin.classList.contains('hidden') ||
      !this.shopWin.classList.contains('hidden') ||
      !this.invWin.classList.contains('hidden')
    );
  }

  openShop(npcName: string): void {
    this.shopMsg.textContent = `${npcName}'s Potion Shop`;
    this.open('shop');
  }

  update(self: PlayerState): void {
    this.lastSelf = self;
    this.renderStat(self);
    this.renderSkills(self);
    this.renderShop(self);
    this.renderInventory(self);
  }

  private renderInventory(p: PlayerState): void {
    const entries = ITEM_IDS.filter((id) => (p.items[id] ?? 0) > 0 && ITEMS[id].kind === this.invTab);
    const signature = `${this.invTab}|${p.equipped}|${entries.map((id) => `${id}:${p.items[id]}`).join(',')}`;
    if (signature === this.invSig) return;
    this.invSig = signature;

    this.invGrid.innerHTML = '';
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'inv-empty';
      empty.textContent =
        this.invTab === 'weapon' ? 'No weapons yet. Defeat monsters to find some.' : 'No collectibles yet.';
      this.invGrid.appendChild(empty);
      return;
    }

    for (const id of entries) {
      const def = ITEMS[id];
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'inv-cell';
      cell.classList.toggle('equipped', p.equipped === id);
      cell.title = `${def.name} — ${def.desc}`;

      const icon = document.createElement('canvas');
      icon.width = 56;
      icon.height = 56;
      icon.className = 'inv-icon';
      drawItemIcon(icon, def);

      const count = document.createElement('span');
      count.className = 'inv-count';
      count.textContent = String(p.items[id]);

      cell.append(icon, count);
      cell.addEventListener('click', () => {
        if (def.kind === 'weapon') this.actions.equip(id);
        this.showItem(def, p.equipped === id);
      });
      this.invGrid.appendChild(cell);
    }
  }

  private showItem(def: ItemDef, equipped: boolean): void {
    const stat = def.atk ? ` · +${def.atk} W.ATK` : def.matk ? ` · +${def.matk} M.ATK` : '';
    this.invDetail.textContent = `${def.name}${equipped ? ' (equipped)' : ''}${stat} — ${def.desc}`;
  }

  private renderStat(p: PlayerState): void {
    const sig = [
      p.level,
      p.exp,
      p.expNext,
      p.hp,
      p.maxHp,
      p.mp,
      p.maxMp,
      p.mesos,
      p.ap,
      p.job,
      p.dmgMin,
      p.dmgMax,
      p.weaponAtk,
      p.magicAtk,
      p.stats.str,
      p.stats.dex,
      p.stats.int,
      p.stats.luk,
    ].join('|');
    const jobChanged = this.lastJob !== p.job;
    if (sig === this.statSig && !jobChanged) return;
    this.statSig = sig;
    this.lastJob = p.job;

    const info = JOB_INFO[p.job];
    q<HTMLElement>(this.statWin, '#stat-name').textContent = p.name;
    q<HTMLElement>(this.statWin, '#stat-job').textContent = `${info.name} · ${info.primary.toUpperCase()} / ${info.secondary.toUpperCase()}`;
    const portrait = q<HTMLElement>(this.statWin, '#stat-portrait');
    portrait.textContent = info.name.charAt(0);
    portrait.style.background = info.color;
    q<HTMLElement>(this.statWin, '#stat-hp').textContent = `${p.hp} / ${p.maxHp}`;
    q<HTMLElement>(this.statWin, '#stat-mp').textContent = `${p.mp} / ${p.maxMp}`;
    q<HTMLElement>(this.statWin, '#stat-level').textContent = String(p.level);
    q<HTMLElement>(this.statWin, '#stat-exp').textContent =
      p.expNext > 0 ? `${Math.floor(p.exp)} / ${p.expNext}` : 'MAX';
    q<HTMLElement>(this.statWin, '#stat-mesos').textContent = String(p.mesos);
    q<HTMLElement>(this.statWin, '#stat-dmg').textContent = `${p.dmgMin} ~ ${p.dmgMax}`;
    q<HTMLElement>(this.statWin, '#stat-acc').textContent = String(accuracyFor(p.stats, p.level));
    q<HTMLElement>(this.statWin, '#stat-atk').textContent = `${p.weaponAtk} / ${p.magicAtk}`;
    q<HTMLElement>(this.statWin, '#stat-ap').textContent = String(p.ap);

    for (const [key] of STAT_LABELS) {
      q<HTMLElement>(this.statWin, `#stat-${key}`).textContent = String(p.stats[key]);
    }
    for (const button of Array.from(this.statRows.querySelectorAll<HTMLButtonElement>('.ap-plus'))) {
      button.disabled = p.ap <= 0;
    }

    if (jobChanged) this.renderJobBox(p);
    else this.updateJobBox(p);
  }

  private renderJobBox(p: PlayerState): void {
    this.jobBox.innerHTML = '';
    if (p.job !== 'beginner') {
      const line = document.createElement('div');
      line.className = 'job-line';
      line.textContent =
        p.level >= SECOND_JOB_LEVEL
          ? `${JOB_INFO[p.job].name} · 2nd job advancement at level ${SECOND_JOB_LEVEL} (coming soon).`
          : `${JOB_INFO[p.job].name} · 2nd job advancement at level ${SECOND_JOB_LEVEL}.`;
      this.jobBox.appendChild(line);
      return;
    }

    const title = document.createElement('div');
    title.className = 'job-line';
    title.id = 'job-hint';
    this.jobBox.appendChild(title);
    this.updateJobBox(p);

    if (p.level < FIRST_JOB_LEVEL) return;
    const grid = document.createElement('div');
    grid.className = 'job-grid';
    for (const job of FIRST_JOBS) {
      const info = JOB_INFO[job];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'job-card';
      const dot = document.createElement('i');
      dot.style.background = info.color;
      const label = document.createElement('b');
      label.textContent = info.name;
      const sub = document.createElement('small');
      sub.textContent = `${info.primary.toUpperCase()} / ${info.secondary.toUpperCase()}`;
      card.append(dot, label, sub);
      card.addEventListener('click', () => this.actions.advance(job));
      grid.appendChild(card);
    }
    this.jobBox.appendChild(grid);
  }

  private updateJobBox(p: PlayerState): void {
    const hint = document.getElementById('job-hint');
    if (!hint) return;
    hint.textContent =
      p.level >= FIRST_JOB_LEVEL
        ? 'You can advance your job now. Choose a path:'
        : `1st job advancement unlocks at level ${FIRST_JOB_LEVEL} (you are ${p.level}).`;
    hint.classList.toggle('ready', p.level >= FIRST_JOB_LEVEL);
  }

  private renderSkills(p: PlayerState): void {
    const signature = [p.job, p.sp, ...JOB_INFO[p.job].skills.map((id) => `${id}:${p.skills[id] ?? 0}`), p.skill].join('|');
    if (signature === this.skillSig) return;
    this.skillSig = signature;
    q<HTMLElement>(this.skillWin, '#skill-sp').textContent = String(p.sp);

    this.skillRows.innerHTML = '';
    const ids = JOB_INFO[p.job].skills;
    if (ids.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'skill-empty';
      empty.textContent = `Beginners have no skills. Advance at level ${FIRST_JOB_LEVEL} to open a skill tree.`;
      this.skillRows.appendChild(empty);
      return;
    }

    for (const id of ids) {
      const skill = SKILLS[id];
      const level = p.skills[id] ?? 0;
      const row = document.createElement('div');
      row.className = 'skill-row';
      row.classList.toggle('selected', p.skill === id);
      row.classList.toggle('passive', skill.kind === 'passive');

      const head = document.createElement('div');
      head.className = 'skill-head';
      const name = document.createElement('b');
      name.textContent = skill.name;
      const lvl = document.createElement('span');
      lvl.className = 'skill-lvl';
      lvl.textContent = `Lv.${level} / ${skill.max}`;
      head.append(name, lvl);

      const blurb = document.createElement('small');
      blurb.textContent =
        skill.kind === 'attack'
          ? `${skill.dmgBase}%${skill.hits > 1 ? ` × ${skill.hits} hits` : ''} · ${skill.mp} MP${skill.targets > 1 ? ` · ${skill.targets} targets` : ''}`
          : skill.blurb;

      const plus = document.createElement('button');
      plus.type = 'button';
      plus.className = 'sp-plus';
      plus.textContent = '+';
      plus.title = `Spend 1 SP on ${skill.name}`;
      plus.disabled = p.sp <= 0 || level >= skill.max;
      plus.addEventListener('click', (event) => {
        event.stopPropagation();
        this.actions.raiseSkill(id);
      });

      row.append(head, blurb, plus);
      if (skill.kind === 'attack') {
        row.title = 'Click to make this your attack skill';
        row.addEventListener('click', () => {
          if (level <= 0) return;
          this.actions.selectSkill(p.skill === id ? null : id);
        });
      }
      this.skillRows.appendChild(row);
      if (skill.kind === 'attack' && p.skill === id) row.classList.add('active-skill');
    }
  }

  private renderShop(p: PlayerState): void {
    const sig = `${p.mesos}|${p.potions.red}|${p.potions.blue}|${p.potions.orange}`;
    if (sig === this.shopSig) return;
    this.shopSig = sig;
    this.shopMesos.textContent = String(p.mesos);
    const rows = Array.from(this.host.querySelectorAll<HTMLElement>('#shop-rows .shop-row'));
    POTION_IDS.forEach((id, index) => {
      const row = rows[index];
      if (!row) return;
      const count = p.potions[id];
      let badge = row.querySelector<HTMLElement>('.shop-count');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'shop-count';
        row.appendChild(badge);
      }
      badge.textContent = `owned ${count}`;
      const buy = row.querySelector<HTMLButtonElement>('.shop-buy');
      if (buy) buy.disabled = p.mesos < POTIONS[id].price;
    });
  }
}

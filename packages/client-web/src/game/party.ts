import { create } from 'zustand';
import type { P2DCamera } from '@mmorpg/render-core';
import {
  type HeldInvite,
  type PartyClient,
  type PartyNotice,
  type PartyStateView,
} from '@mmorpg/module-parties/client';
import { t } from './api.js';
import { nameShown, useUi } from '../store.js';
import { Overheads } from './overhead.js';
import { playerActions, playerTones, usePlayerUi } from './player-menu.js';

/** The party's colour: names over members' heads, and the window's leader mark. It is the
 * colour chat gives the party channel, so a party reads as one thing. */
export const PARTY_COLOR = '#7fd6ff';

interface PartyUi {
  /** The connection's party client; undefined without the parties module. */
  client: PartyClient | undefined;
  state: PartyStateView;
  invites: HeldInvite[];
  /** The party window is open (P on a computer, the Party button on a phone). */
  open: boolean;
  toggle(open?: boolean): void;
}

const NONE: PartyStateView = { id: 0, lootRule: '', max: 0, members: [] };

/** The party window's state (B7.5), apart from the other screens' stores. */
export const useParty = create<PartyUi>((set, get) => ({
  client: undefined,
  state: NONE,
  invites: [],
  open: false,
  toggle: (open) => set({ open: open ?? !get().open }),
}));

/** How high over the feet a member's tag reaches, in map pixels. */
const HEIGHT = 56;

/** A notice's text: its string key with the parameters, a loot rule's name translated. */
export function noticeText(n: PartyNotice): string {
  const params = { ...n.params };
  if (params.rule) params.rule = t(params.rule);
  return t(n.messageKey, params);
}

/**
 * The player's party on screen (B7.5): the window's state (`useParty`), the notices as HUD
 * lines, and the members' names in the party colour with a small HP bar over their heads
 * (plain shapes and the game's font). The server decides everything.
 */
export class Party {
  readonly tags: Overheads;
  private client: PartyClient | undefined;
  private readonly stops: (() => void)[] = [];
  private you = 0;
  /** Notices shown (tests, debugging). */
  readonly counts = { notices: 0 };

  constructor(
    view: P2DCamera,
    private readonly where: (entity: number) => { x: number; y: number; z: number } | undefined,
    private readonly notice: (text: string) => void,
  ) {
    this.tags = new Overheads(view, document.body, 'party-tags');
    // The player menu and the name colours (B7.6b): this module adds its own, the menu names none.
    this.menuStops.push(
      playerActions.add({
        id: 'parties.invite',
        label: 'parties.menu.invite',
        order: 40,
        applies: (p) => this.canInvite(p.facts.party),
        run: (p) => this.client?.invite(p.name),
      }),
      playerTones.add({
        id: 'parties',
        order: 10,
        colorOf: (p) => {
          const own = useParty.getState().state.id;
          return own !== 0 && p.facts.party === String(own) ? 'party' : undefined;
        },
      }),
    );
  }

  private readonly menuStops: (() => void)[] = [];

  /**
   * Whether the party invite shows for a player in the party `theirs` (undefined: none): they
   * are in none, and the player is in none or leads theirs with room. The server checks it
   * again.
   */
  private canInvite(theirs: string | undefined): boolean {
    if (!this.client || theirs !== undefined) return false;
    const { state } = useParty.getState();
    if (state.id === 0) return true;
    const leads = state.members.some((m) => m.leader && m.id === this.you);
    return leads && state.members.length < state.max;
  }

  /** The player's own character id (its own tag is not drawn). */
  setYou(characterId: number): void {
    this.you = characterId;
  }

  /** The connection's party client (a rejoin brings a new one); undefined: no parties. */
  use(client: PartyClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    this.client = client;
    useParty.setState({
      client,
      state: client?.state ?? NONE,
      invites: client?.live() ?? [],
    });
    if (!client) return;
    this.stops.push(
      client.onState((state) => useParty.setState({ state })),
      client.onInvites((invites) => useParty.setState({ invites })),
      client.onNotice((n) => {
        this.counts.notices++;
        this.notice(noticeText(n));
      }),
    );
  }

  private readonly tag = {
    x: 0,
    y: 0,
    z: 0,
    text: '',
    hp: 1,
    bar: true,
    height: HEIGHT,
    boss: false,
    dead: false,
    color: PARTY_COLOR,
    nameHidden: false,
  };

  /** One frame: each member on the map, drawn, gets its name and HP bar. */
  update(width: number, height: number): void {
    const state = useParty.getState().state;
    if (state.members.length === 0 && this.tags.count === 0) return;
    this.tags.begin();
    const playersOn = usePlayerUi.getState().ready;
    for (const m of state.members) {
      if (!m.online || m.entity === 0 || m.id === this.you) continue;
      const at = this.where(m.entity);
      if (!at) continue;
      const tag = this.tag;
      tag.x = at.x;
      tag.y = at.y;
      tag.z = at.z;
      tag.text = `${m.name} ${t('parties.ui.level', { level: m.level })}`;
      tag.hp = m.hp / 100;
      tag.dead = m.hp === 0;
      // The player layer already writes the name (in the party colour) under the feet.
      tag.nameHidden = playersOn && nameShown(useUi.getState(), 'others');
      this.tags.show(m.entity, tag, width, height);
    }
    this.tags.end();
  }

  /** The tag over a member's entity (tests, debugging). */
  tagOf(entity: number) {
    return this.tags.tag(entity);
  }

  /** The invites that ended on the clock go. */
  sweep(): void {
    if (this.client && useParty.getState().invites.length > 0) this.client.live();
  }

  /** Play ended: the window empties and the tags go. */
  reset(): void {
    this.use(undefined);
    this.tags.clear();
    useParty.setState({ open: false, state: NONE, invites: [] });
  }
}

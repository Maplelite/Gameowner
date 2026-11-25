import { symbolUrl, useGuild } from './guild.js';
import type { P2DCamera } from '@mmorpg/render-core';
import type { PlayersClient } from '@mmorpg/module-players/client';
import { nameShown, useUi } from '../store.js';
import { t } from './api.js';
import { Overheads, type TagLook } from './overhead.js';
import { assetUrl, playerBadges } from './player-badges.js';
import { playerActions, playerTones, usePlayerUi, type PlayerRef } from './player-menu.js';

/** Name colours of PvP (the owner's rules of 16 November). */
export const PK_PINK = '#ff7ad9';
export const PK_RED = '#ff3b30';

/** A #rrggbb colour and how solid it is, as a CSS colour. */
function rgba(hex: string, opacity: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${opacity})`;
}

/** The menu closes when the player walks this far (map pixels) from where it opened. */
const WALK_AWAY = 48;

/**
 * Players on screen (B7.6b): the name tags under every player's feet (the player's own
 * too), with a guild line when a guild module gives one, in the party or friend colour; and
 * the player menu a click or tap on another player opens. The server decides who is where
 * and what is possible; this draws and asks.
 */
export class Players {
  readonly tags: Overheads;
  private client: PlayersClient | undefined;
  private readonly stops: (() => void)[] = [];
  private you = 0;
  private openedAt: { x: number; y: number } | undefined;

  constructor(
    view: P2DCamera,
    private readonly where: (entity: number) => { x: number; y: number; z: number } | undefined,
    /** Where the player's own body stands now. */
    private readonly selfAt: () => { x: number; y: number } | undefined,
  ) {
    this.tags = new Overheads(view, document.body, 'player-tags');
    // The menu's first entry: every player has a profile.
    this.stops.push(
      playerActions.add({
        id: 'players.profile',
        label: 'players.menu.profile',
        order: 10,
        applies: () => this.client !== undefined,
        run: (p) => this.openProfile(p.character),
      }),
    );
  }

  /** The player's own character id. */
  setYou(characterId: number): void {
    this.you = characterId;
  }

  /** The connection's players client (a rejoin brings a new one); undefined: no players. */
  use(client: PlayersClient | undefined): void {
    this.listen();
    this.client = client;
    this.tags.clear();
    const ui = usePlayerUi.getState();
    ui.closeMenu();
    ui.closeProfile();
    usePlayerUi.setState({
      ready: client !== undefined,
      lookup: (character) => client?.ofCharacter(character),
    });
    if (!client) return;
    const bump = () => usePlayerUi.setState((s) => ({ version: s.version + 1 }));
    const answered = client.onProfile((view) => usePlayerUi.getState().setProfile(view));
    const changed = client.onChange(bump);
    // What the game shows of names until the player chooses (the editor's settings).
    const styled = client.onStyle(() =>
      useUi.getState().setNameDefaults({ ...client.style.defaults }),
    );
    // The player's choice about the gear is told to the server as they enter and when it changes.
    client.setShareGear(useUi.getState().shareGear);
    const shared = useUi.subscribe((s, was) => {
      if (s.shareGear !== was.shareGear) client.setShareGear(s.shareGear);
    });
    this.listenStops = [answered, changed, styled, shared];
  }

  private listenStops: (() => void)[] = [];
  private listen(): void {
    for (const stop of this.listenStops.splice(0)) stop();
  }

  /** The player a body belongs to, as the menu knows them; undefined for anything else. */
  playerOf(entity: number): PlayerRef | undefined {
    return this.client?.ofEntity(entity);
  }

  /**
   * A click or tap on a body: another player's opens the menu there and the tap is taken
   * (it picks no target, so a click never attacks a player); true when it was. Anything
   * else, and the player's own body, is left to the others.
   */
  tapped(entity: number, at: { x: number; y: number } | undefined): boolean {
    const p = this.playerOf(entity);
    if (!p || p.character === this.you) return false;
    const me = this.selfAt();
    this.openedAt = me ? { x: me.x, y: me.y } : undefined;
    usePlayerUi.getState().openMenu(p.character, at ?? { x: innerWidth / 2, y: innerHeight / 2 });
    return true;
  }

  openProfile(character: number): void {
    usePlayerUi.getState().openProfile(character);
    this.client?.askProfile(character);
  }

  private readonly tag = {
    x: 0,
    y: 0,
    z: 0,
    text: '',
    hp: 1,
    bar: false,
    height: 0,
    boss: false,
    dead: false,
    color: '#f4f1e8',
    below: true,
    nameHidden: false,
    title: '',
    titleColor: '',
    sub: '',
    subIcon: '',
    look: undefined as TagLook | undefined,
    lookKey: '',
  };
  /** The look made last per body: made again only when its key changes. */
  private readonly looks = new Map<number, { key: string; look: TagLook }>();

  /**
   * One frame: each player on the map that is drawn gets a name tag; the menu closes when its
   * player left the map or the viewer walked away.
   */
  update(width: number, height: number): void {
    const client = this.client;
    if (!client && this.tags.count === 0) return;
    const ui = useUi.getState();
    this.tags.begin();
    const myGuild = useGuild.getState().state.name || undefined;
    if (client) {
      for (const p of client.all()) {
        const mine = p.character === this.you;
        if (!nameShown(ui, mine ? 'mine' : 'others')) continue;
        const at = this.where(p.entity);
        if (!at) continue;
        const { style } = client;
        const tag = this.tag;
        tag.x = at.x;
        tag.y = at.y;
        tag.z = at.z;
        tag.text = style.showLevel
          ? `${t('players.menu.level', { level: p.level })} ${p.name}`
          : p.name;
        // A PvP colour (pink: in combat lately; red: killed someone who was not fighting) over
        // every other colour, staff's and your own name's included (owner, 16 November). Then
        // staff colours, a worn label ring's colour, and who the player is to us.
        const tone = mine ? undefined : playerTones.colorOf(p);
        const pk = p.facts.pk === 'red' ? PK_RED : p.facts.pk === 'pink' ? PK_PINK : '';
        tag.color =
          pk ||
          p.text ||
          (ui.plainRings ? '' : p.frameColor) ||
          (mine
            ? style.colors.self
            : tone === 'party'
              ? style.colors.party
              : tone === 'friend'
                ? style.colors.friend
                : (tone ?? style.colors.other));
        // The title the player shows (C5), under the name.
        tag.title = p.facts.title ?? '';
        tag.titleColor = p.facts.titleColor ?? '';
        tag.sub = style.showGuild ? (p.facts.guild ?? '') : '';
        // The guild symbol beside it (b77k): everyone's, only the player's guild's, or none.
        const symbols = ui.guildSymbols;
        tag.subIcon =
          tag.sub && symbols !== 'none' && (symbols === 'all' || p.facts.guild === myGuild)
            ? symbolUrl(p.facts.guildSymbol)
            : '';
        const badges =
          style.badgesOn && nameShown(ui, 'badges')
            ? p.badges.flatMap((id) => playerBadges.resolve(id, style.badges) ?? [])
            : [];
        const box = p.box ? rgba(p.box, style.boxOpacity) : rgba(style.boxColor, style.boxOpacity);
        const frame = p.frame && !ui.plainRings ? assetUrl(p.frame) : '';
        const key = `${style.textSize}|${box}|${style.colors.guild}|${frame}|${badges
          .map((b) => `${b.text}${b.icon}${b.color}${b.label}`)
          .join(',')}`;
        let made = this.looks.get(p.entity);
        if (made?.key !== key) {
          made = {
            key,
            look: { size: style.textSize, box, subColor: style.colors.guild, frame, badges },
          };
          this.looks.set(p.entity, made);
        }
        tag.look = made.look;
        tag.lookKey = key;
        this.tags.show(p.entity, tag, width, height);
      }
    }
    this.tags.end();
    if (this.looks.size > this.tags.count + 8) {
      for (const entity of this.looks.keys()) if (!this.tags.tag(entity)) this.looks.delete(entity);
    }
    const menu = usePlayerUi.getState().menu;
    if (menu) {
      const self = this.selfAt();
      const gone = !client?.ofCharacter(menu.character);
      const walked =
        self !== undefined &&
        this.openedAt !== undefined &&
        Math.hypot(self.x - this.openedAt.x, self.y - this.openedAt.y) > WALK_AWAY;
      if (gone || walked) usePlayerUi.getState().closeMenu();
    }
  }

  /** The tag over a player's body (tests, debugging). */
  tagOf(entity: number) {
    return this.tags.tag(entity);
  }

  /** Play ended: the menu and the tags go. */
  reset(): void {
    this.use(undefined);
    this.tags.clear();
    this.looks.clear();
  }

  dispose(): void {
    this.reset();
    for (const stop of this.stops.splice(0)) stop();
    this.tags.dispose();
  }

  /** The text of a player's menu title. */
  static title(p: PlayerRef): string {
    return `${p.name} ${t('players.menu.level', { level: p.level })}`;
  }
}

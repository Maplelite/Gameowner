import { create } from 'zustand';
import { readLook, savedLooksGeneration } from './saved-looks.js';
import type { P2DCamera, PaperdollLibrary, SheetDef } from '@mmorpg/render-core';
import { type MobLook } from '@mmorpg/shared';
import type { DialogueView, NpcClient, NpcState } from '@mmorpg/module-npcs/client';
import { currentLocale, stringsVersion, t } from './api.js';
import { dialogue, pagesOf, type DialoguePage } from './dialogue.js';
import { bodyOfLook, heightOfLook, type MonsterBody } from './monsters.js';
import { Overheads } from './overhead.js';
import { SpeechBalloons } from './balloon.js';

/** The NPCs' name tags' colour (design 8.2: neutral targets such as NPCs are yellow). */
export const NPC_TAG_COLOR = '#ffe45c';

/** A role button's choice id in the dialogue box. */
const ROLE = 'role:';

/** What the HUD offers for the context key: the nearest NPC in talk range. */
interface NpcsUi {
  near: { entity: number; name: string } | null;
  /** Speaks to the NPC offered (the HUD's button; the key does the same). */
  talk: () => void;
}

export const useNpcs = create<NpcsUi>(() => ({ near: null, talk: () => {} }));

/** The Npcs of the world now playing, for the quest log's "nearby" (undefined out of play). */
let active: { shown(): { npc: number }[] } | undefined;

/** The ids of the NPCs the player's client knows about now: the ones around them. */
export function npcsNearby(): Set<number> {
  return new Set((active?.shown() ?? []).map((n) => n.npc));
}

/** What the NPCs on screen need from the world. */
export interface NpcsDeps {
  view: P2DCamera;
  /** The LPC monster sheets once loaded (an NPC drawn whole uses one). */
  sheets(): Map<string, SheetDef> | undefined;
  /** Where an entity is drawn now (its feet), or undefined when it is not drawn. */
  where(entity: number): { x: number; y: number; z: number } | undefined;
  /** Whether a body lies dead (a guard or an escort that fell). */
  dead(entity: number): boolean;
  /** A short message on the HUD. */
  notice(text: string): void;
}

/**
 * The NPCs on screen (B6.6): which entity is which NPC (npcs' client half), how each is
 * drawn (its look, as a monster's: a paper doll or a whole LPC sheet), its name tag in the
 * NPCs' colour and the marker over its head (plain shapes), the nearest one in talk range
 * for the context key, and its conversation in the dialogue box with its own sprite drawn
 * larger beside the text. The server decides everything.
 */
export class Npcs {
  readonly tags: Overheads;
  /** The chat balloons the NPCs say their lines in (a MapleStory v83 balloon over the head). */
  readonly balloons: SpeechBalloons;
  private client: NpcClient | undefined;
  private readonly stops: (() => void)[] = [];
  /**
   * Each look parsed once, and each name's text (until the map changes, or another string
   * table loads: a publish or another language, `namesIn` and `namesOn`).
   */
  private readonly parsed = new Map<string, MobLook>();
  private parsedOn = savedLooksGeneration();
  private readonly names = new Map<string, string>();
  private namesIn = currentLocale();
  private namesOn = stringsVersion();
  /** The dialogue the server answered last, while it shows. */
  private talk: { entity: number; id: number } | null = null;
  /** Called when an NPC's look, or whether it is shown, changes: it is drawn again. */
  onLook: (entity: number) => void = () => {};
  private width = 0;
  private height = 0;
  /** What was talked to and shown (tests, debugging). */
  readonly counts = { talks: 0, dialogues: 0, refused: 0, said: 0 };

  constructor(private readonly deps: NpcsDeps) {
    this.tags = new Overheads(deps.view, document.body, 'npc-tags');
    this.balloons = new SpeechBalloons(deps.view, document.body, 'npc-balloons');
    useNpcs.setState({ talk: () => this.talkNear() });
  }

  /** The connection's NPC client (a rejoin brings a new one); undefined: no npcs. */
  use(client: NpcClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    // A talk on the old connection ends with it.
    if (client !== this.client && this.talk) dialogue.close('game');
    this.client = client;
    active = client ? this : undefined;
    if (!client) return;
    this.stops.push(
      client.onChange((entity) => this.onLook(entity)),
      client.onDialogue((d) => this.dialogue(d)),
      client.onClosed((entity) => {
        if (this.talk?.entity === entity) dialogue.close('game');
      }),
      client.onRefused((_entity, key) => {
        this.counts.refused++;
        this.deps.notice(t(key));
      }),
      client.onSay((entity, text, ms) => {
        this.counts.said++;
        this.balloons.say(entity, t(text), ms);
      }),
    );
  }

  /** A hit or a heal said an NPC's HP: a guard's or an escort's bar follows. */
  setHp(entity: number, hp: number, maxHp: number): void {
    this.client?.setHp(entity, hp, maxHp);
  }

  /** A body stood up again. */
  revived(entity: number): void {
    this.client?.setWhole(entity);
  }

  /** Whether an entity is an NPC the server named. */
  isNpc(entity: number): boolean {
    return this.client?.has(entity) ?? false;
  }

  /** Whether a tap on this entity speaks to it: an NPC the server named that talks. */
  canTalk(entity: number): boolean {
    return this.client?.get(entity)?.talk === true;
  }

  get(entity: number): NpcState | undefined {
    return this.client?.get(entity);
  }

  private lookOf(text: string): MobLook {
    // Parsed again once the saved looks have changed.
    if (this.parsedOn !== savedLooksGeneration()) {
      this.parsed.clear();
      this.parsedOn = savedLooksGeneration();
    }
    let look = this.parsed.get(text);
    if (!look) {
      look = readLook(text);
      if (this.parsed.size > 256) this.parsed.clear();
      this.parsed.set(text, look);
    }
    return look;
  }

  /**
   * What draws an entity when it is an NPC: null when it is none; undefined while its art
   * loads, or when this player does not see it (its placement's condition); else its body.
   */
  body(entity: number, library: PaperdollLibrary | undefined): MonsterBody | undefined | null {
    const npc = this.client?.get(entity);
    if (!npc) return null;
    if (!npc.shown) return undefined;
    return bodyOfLook(this.lookOf(npc.look), this.deps.sheets(), library);
  }

  /**
   * The animation an NPC plays while it stands (its placement's idle animation), or
   * undefined when it is no NPC. One the paper dolls lack plays as `idle`.
   */
  idleOf(entity: number, has: (animation: string) => boolean): string | undefined {
    const idle = this.client?.get(entity)?.idle;
    return idle === undefined ? undefined : has(idle) ? idle : 'idle';
  }

  /** The body for a look's text (the dialogue box's portrait). */
  bodyOfText(look: string, library: PaperdollLibrary | undefined): MonsterBody | undefined {
    return bodyOfLook(this.lookOf(look), this.deps.sheets(), library);
  }

  /**
   * The nearest NPC drawn and shown within its talk range of (x, y), and how far it is;
   * undefined when none is near.
   */
  nearest(x: number, y: number): { entity: number; distance: number } | undefined {
    const entity = this.client?.nearest(x, y, this.deps.where) ?? 0;
    return entity === 0 ? undefined : { entity, distance: this.client!.distance };
  }

  /** Asks to speak to an NPC (a click, a tap, the context key or the HUD's button). */
  talkTo(entity: number): void {
    if (!this.client) return;
    this.counts.talks++;
    this.client.talk(entity);
  }

  private talkNear(): void {
    const near = useNpcs.getState().near;
    if (near) this.talkTo(near.entity);
  }

  /** The server's answer: the greeting in pages, the role buttons on the last one. */
  private dialogue(d: DialogueView): void {
    const client = this.client;
    if (!client) return;
    this.counts.dialogues++;
    const pages: DialoguePage[] = pagesOf(d.text ? t(d.text) : '').map((text) => ({
      text,
      choices: [],
    }));
    pages[pages.length - 1]!.choices = d.buttons.map((b) => ({
      id: `${ROLE}${b.role}`,
      label: t(b.label),
    }));
    const speaker = {
      entity: d.entity,
      name: d.name ? t(d.name) : t('npcs.ui.stranger'),
      look: d.look,
    };
    const id = dialogue.show(speaker, pages, {
      choose: (choice) => {
        if (!choice.startsWith(ROLE)) return;
        client.chooseRole(d.entity, choice.slice(ROLE.length));
        dialogue.close('game');
      },
      closed: (by) => {
        if (this.talk?.id === id) this.talk = null;
        if (by === 'player') client.close(d.entity);
      },
    });
    this.talk = { entity: d.entity, id };
  }

  /**
   * One frame: the name tags and markers over the NPCs drawn, and the one the context key
   * would speak to (`self` is where the player stands; undefined while it cannot).
   */
  update(width: number, height: number, self: { x: number; y: number } | undefined): void {
    this.width = width;
    this.height = height;
    const renamed = this.stringsChanged();
    const client = this.client;
    if (client && (client.size > 0 || this.tags.count > 0)) {
      this.tags.begin();
      client.forEach(this.tagOne);
      this.tags.end();
    }
    // The balloons stand over the heads, and go when their time is up.
    this.balloons.update(width, height, this.deps.where, this.headOf);
    // Every frame, with no new objects: only a change of the NPC offered, or of the names'
    // text, touches the HUD.
    const near = self && client ? client.nearest(self.x, self.y, this.deps.where) : 0;
    const was = useNpcs.getState().near;
    if (near !== (was?.entity ?? 0) || (renamed && near !== 0)) {
      const npc = near === 0 ? undefined : client?.get(near);
      useNpcs.setState({
        near: npc
          ? { entity: npc.entity, name: npc.name ? t(npc.name) : t('npcs.ui.stranger') }
          : null,
      });
    }
  }

  private readonly tag = {
    x: 0,
    y: 0,
    z: 0,
    text: '',
    hp: 1,
    bar: false,
    height: 0,
    /** The name hangs under the feet like a player's; the marker stands over the head. */
    below: true,
    markHeight: 64,
    boss: false,
    dead: false,
    color: NPC_TAG_COLOR,
    marker: '',
  };

  /** Made once: a frame walks the NPCs with no new function. */
  private readonly tagOne = (npc: NpcState, entity: number): void => {
    if (!npc.shown) return;
    const at = this.deps.where(entity);
    if (!at) return;
    const s = this.tag;
    s.x = at.x;
    s.y = at.y;
    s.z = at.z;
    s.text = this.nameOf(npc.name);
    s.markHeight = heightOfLook(this.lookOf(npc.look), this.deps.sheets());
    s.marker = npc.marker === 'none' ? '' : npc.marker;
    // A guard or an escort shows its HP bar once it is hurt.
    s.hp = npc.maxHp > 0 ? npc.hp / npc.maxHp : 1;
    s.bar = npc.maxHp > 0 && npc.hp < npc.maxHp;
    s.dead = npc.maxHp > 0 && this.deps.dead(entity);
    this.tags.show(entity, s, this.width, this.height);
  };

  /** How high an NPC's body reaches, in pixels: a balloon's tail hangs over its head. */
  private readonly headOf = (entity: number): number => {
    const look = this.client?.get(entity)?.look;
    return look === undefined ? 0 : heightOfLook(this.lookOf(look), this.deps.sheets());
  };

  /**
   * Whether another string table loaded since the names were worked out (a publish or
   * another language): their text is forgotten, to be worked out again.
   */
  private stringsChanged(): boolean {
    if (this.namesIn === currentLocale() && this.namesOn === stringsVersion()) return false;
    this.names.clear();
    this.namesIn = currentLocale();
    this.namesOn = stringsVersion();
    return true;
  }

  /** A name's text, worked out once (not every frame). */
  private nameOf(key: string): string {
    let text = this.names.get(key);
    if (text === undefined) this.names.set(key, (text = key ? t(key) : ''));
    return text;
  }

  /** About once a second: NPCs that stayed off the screen are forgotten. */
  sweep(present: (entity: number) => boolean): void {
    this.client?.sweep(present);
  }

  /** A map change: the conversation ends, the tags go (the new map's NPCs come anew). */
  clear(): void {
    dialogue.close('game');
    this.tags.clear();
    this.balloons.clear();
    this.names.clear();
    useNpcs.setState({ near: null });
  }

  /** Leaving the world: everything goes. */
  reset(): void {
    this.clear();
    this.use(undefined);
  }

  /** The NPCs known and how each shows (tests, debugging). */
  shown(): {
    entity: number;
    npc: number;
    name: string;
    marker: string;
    tag: string;
    /** The HP fraction the tag's bar shows, and whether the bar shows. */
    hp: number;
    bar: boolean;
  }[] {
    const out: ReturnType<Npcs['shown']> = [];
    this.client?.forEach((n) => {
      if (!n.shown) return;
      const tag = this.tags.tag(n.entity);
      out.push({
        entity: n.entity,
        npc: n.npc,
        name: n.name,
        marker: tag?.marker ?? '',
        tag: tag?.text ?? '',
        hp: tag?.hp ?? 1,
        bar: tag?.bar ?? false,
      });
    });
    return out;
  }
}

import { setSceneWeather, setWeather, type WeatherData } from '../ui/Weather.js';
import * as THREE from 'three';
import { useUi } from '../store.js';
import {
  ConnectionClosedError,
  GameClient,
  Rejoin,
  rejoinable,
  type Input,
  type RejoinStep,
  type Storage,
} from '@mmorpg/client-core';
import {
  atmosphereFromData,
  CharacterLayer,
  composeFrame,
  MapView,
  ObjectLayer,
  objectAtlasFromData,
  NodeLayer,
  PLATFORMER_CAMERA,
  PortalLayer,
  SheetLayer,
  tilesetFromData,
  type AtmosphereData,
  type Direction,
  type Look,
  type PaperdollLibrary,
  type SheetDef,
  type SpritePreset,
  type SpriteTint,
  type Tileset,
} from '@mmorpg/render-core';
import {
  decodeChunks,
  starterPlatformerMap,
  surfaceAt,
  surfaceZ,
  type LayerName,
  type MapGrid,
  type Obstacle,
  type PlatformerMap,
  type UpdatedPayload,
} from '@mmorpg/shared';
import { AudioClient, type AudioOut, type ClientAudioDef } from '@mmorpg/module-audio/client';
import { ChatClient } from '@mmorpg/module-chat/client';
import { FactionClient } from '@mmorpg/module-factions/client';
import { FriendClient } from '@mmorpg/module-friends/client';
import { PvpClient } from '@mmorpg/module-pvp/client';
import { GuildClient } from '@mmorpg/module-guilds/client';
import { TradeClient } from '@mmorpg/module-trade/client';
import { AuctionClient } from '@mmorpg/module-auction/client';
import { CashClient } from '@mmorpg/module-cash-shop/client';
import { WantedClient } from '@mmorpg/module-wanted/client';
import { HotTimeClient } from '@mmorpg/module-hot-time/client';
import { TitlesClient } from '@mmorpg/module-titles/client';
import { SeasonPassClient } from '@mmorpg/module-season-pass/client';
import { PetsClient } from '@mmorpg/module-pets/client';
import { PartyClient } from '@mmorpg/module-parties/client';
import { PlayersClient } from '@mmorpg/module-players/client';
import { MovementClient } from '@mmorpg/module-movement/client';
import { useContextPick, type ContextPick } from './context.js';
import { clearCoords, setCoords } from './coords.js';
import { portalRefused, usePortal } from '@mmorpg/module-core-world/client';
import { EventClient } from '@mmorpg/module-events/client';
import { InventoryClient } from '@mmorpg/module-inventory/client';
import { EnhancementClient } from '@mmorpg/module-enhancement/client';
import { MailClient } from '@mmorpg/module-mail/client';
import { QuestClient } from '@mmorpg/module-quests/client';
import { CraftClient, type MapNode } from '@mmorpg/module-crafting/client';
import { ShopClient } from '@mmorpg/module-shops/client';
import { hintsMessage } from '@mmorpg/module-hints/client';
import { LootClient } from '@mmorpg/module-loot/client';
import { NpcClient } from '@mmorpg/module-npcs/client';
import { LookClient, type LookData } from '@mmorpg/module-paperdoll/client';
import { TargetClient, type TargetState } from '@mmorpg/module-targeting/client';
import {
  enteredWorld,
  enterRefused,
  enterWorld,
  mapEntered,
  resumeWorld,
} from '@mmorpg/module-sessions/client';
import type { DemoLooks } from '../demo/crowd.js';
import type { Stage } from '../render/stage.js';
import { api, ApiError, stringsVersion, t } from './api.js';
import { UpdateNeededError, type WorldRunner } from './actions.js';
import {
  Progress,
  type DeviceContent,
  type MapPayload,
  type PortalInfo,
  type Screens,
} from './content.js';
import { attachBoss, useBoss } from './boss.js';
import { attachDungeon, useDungeon } from './dungeon.js';
import { useHints } from './hints.js';
import { attachThemes } from './theme.js';
import { Hud, useHud } from './hud.js';
import { fitLook, loadPreset } from './looks.js';
import { loadSavedLooks, namesSavedLook } from './saved-looks.js';
import { useInventory } from './inventory.js';
import { useMail } from './mail.js';
import { useScrolls } from './scrolls.js';
import { resetPlayerWindows, usePlayerWindows } from './player-windows.js';
import { QuestPointer, useQuests } from './quests.js';
import { useCrafting } from './crafting.js';
import { useShops } from './shops.js';
import { DamageNumbers } from './numbers.js';
import { GroundLoot } from './loot.js';
import { Targeting } from './targeting.js';
import { useGame, type WorldSummary } from './state.js';
import { Fight } from './fight.js';
import { dialogue, setPortraitPainter, type DialogueSpeaker } from './dialogue.js';
import {
  setLookPainter,
  setSelfHeadPainter,
  setSelfPainter,
  setTryOnPainter,
} from './self-portrait.js';
import { Npcs } from './npcs.js';
import { Events } from './events.js';
import { Chat } from './chat.js';
import { EventDialogue } from './event-dialogue.js';
import { Factions } from './factions.js';
import { Friends } from './friends.js';
import { Pvp } from './pvp.js';
import { Guild } from './guild.js';
import { Trade } from './trade.js';
import { Auction } from './auction.js';
import { CashShop } from './cash-shop.js';
import { Wanted } from './wanted.js';
import { HotTime } from './hot-time.js';
import { Titles } from './titles.js';
import { SeasonPass } from './season-pass.js';
import { Pets } from './pets.js';
import { Party } from './party.js';
import { Players } from './players.js';
import { composeAtlas, payloadTilesets } from './tilesets.js';

/** How a drawn entity looks now (tests and debugging, B5.9b). */
export interface DrawnBody {
  kind: 'doll' | 'sheet';
  animation: string | undefined;
  opacity: number;
  /** A sheet with no death frames: pixels sunk and the opacity the fade-and-sink leaves. */
  sunk: number;
  fade: number;
  tint: { r: number; g: number; b: number; amount: number } | undefined;
  /** A paper doll's layers as drawn (tests: which look an NPC or monster really has). */
  look?: Look;
}

export interface LiveWorldDeps {
  stage: Stage;
  input: Input;
  audio: AudioOut;
  tileset: Tileset;
  tiles: THREE.Texture;
  /** The art's parts, for the sprite definition the server publishes. */
  library(preset: SpritePreset): PaperdollLibrary;
  /** Stand-in looks for characters the server sends none for (paperdoll is off). */
  looks: DemoLooks;
  /** The map drawn behind the menus when the game has no title map to show. */
  backdrop: THREE.Object3D;
  /** What maps need, kept on the device (B3.10b). */
  content: DeviceContent;
  /** This client's build number, sent in the handshake (design 2.26.4). */
  clientBuild: number;
  /** Kept across a reload of this tab only (sessionStorage): the token to come back with. */
  notes: Storage;
  /** Play ended: where the player goes, and what to tell them. */
  onEnded(end: WorldEnd): void;
  /** New content was published: strings and tips are fetched again. */
  onContent(): void;
}

/** Where the player goes when play ends, and why. */
export interface WorldEnd {
  to: 'characters' | 'login' | 'update';
  text: string;
}

/** Entering or coming back was refused (sessions), with its reason and string key. */
class Refused extends Error {
  constructor(
    readonly reason: string,
    readonly messageKey: string,
  ) {
    super(t(messageKey));
  }
}

/** Disconnect reasons that mean this client is too old for the server. */
const UPDATE_REASONS = new Set(['client_outdated', 'protocol_mismatch']);

/** Refusals of a resume that pass: the device or the character is busy for a moment. */
const BUSY = new Set(['device_busy', 'already_online']);

type Entered = {
  characterId: number;
  entity: number;
  mapId: number;
  x: number;
  y: number;
  mapHash: string;
  resumeToken: string;
  resumeMs: number;
};

/** A later map change: where the player arrived, and the hash of what draws it. */
type Arrived = { mapId: number; x: number; y: number; mapHash: string };

/** One connection and the module clients that listen on it; a rejoin makes a new one. */
interface Link {
  client: GameClient;
  looks: LookClient | undefined;
  audio: AudioClient;
  movement: MovementClient | undefined;
  /** The player's target (B5.5); undefined when the server runs without targeting. */
  targets: TargetClient | undefined;
  /** The bag and worn gear (B6.2); undefined when the server runs without inventory. */
  inventory: InventoryClient | undefined;
  /** The shop window (B6.7); undefined when the server runs without shops. */
  shops: ShopClient | undefined;
  /** The crafting window, nodes and gathering (B6.10); undefined without crafting. */
  crafting: CraftClient | undefined;
  /** The mailbox window and the new-mail notice (B6.4); undefined without mail. */
  mail: MailClient | undefined;
  /** The scroll window (B6.5); undefined without enhancement. */
  scrolls: EnhancementClient | undefined;
  /** The quest log, offers and arrow (B7.1); undefined without quests. */
  quests: QuestClient | undefined;
  /** Items on the ground (B5.7); undefined when the server runs without loot. */
  loot: LootClient | undefined;
  /** Which entities are NPCs, and their talks (B6.6); undefined when the server runs without npcs. */
  npcs: NpcClient | undefined;
  /** Which entities are map events, as this player sees them (B6.8); undefined without events. */
  events: EventClient | undefined;
  /** Chat lines and channels (B7.3); undefined when the server runs without chat. */
  chat: ChatClient | undefined;
  /** The player's party (B7.5); undefined when the server runs without parties. */
  party: PartyClient | undefined;
  /** Who is on the map, for name tags and the player menu (B7.6b); undefined without players. */
  players: PlayersClient | undefined;
  /** The player's friends (B7.4); undefined when the server runs without friends. */
  friends: FriendClient | undefined;
  /** The PvP window (B8.2, B8.1b); undefined when the server runs without pvp. */
  pvp: PvpClient | undefined;
  /** The player's guild (B7.7); undefined when the server runs without guilds. */
  guild: GuildClient | undefined;
  /** Face-to-face trade (B7.6); undefined when the server runs without trade. */
  trade: TradeClient | undefined;
  /** The auction house (B7.10); undefined when the server runs without it. */
  auction: AuctionClient | undefined;
  /** The cash shop (B7.11); undefined when the server runs without it. */
  cash: CashClient | undefined;
  /** The wanted board (B8.2c); undefined without it. */
  wanted: WantedClient | undefined;
  /** Hot time (owner, 18 November); undefined without it. */
  hotTime: HotTimeClient | undefined;
  /** Titles (C5); undefined without them. */
  titles: TitlesClient | undefined;
  /** The seasonal pass (owner, 18 November); undefined without it. */
  seasonPass: SeasonPassClient | undefined;
  /** Pets (B7.9); undefined without them. */
  pets: PetsClient | undefined;
  /** The sides and each body's side (B8.1); undefined when the server runs without factions. */
  factions: FactionClient | undefined;
  /** `sessions.entered`, or the refusal, or the connection closing first. */
  entered: Promise<Entered>;
  /** Why it closed, once it has: it can close while its map loads, before it is in use. */
  closed?: string;
  /** A map change that came before the link was in use, done once it is. */
  arrived?: Arrived;
}

/** Kept in sessionStorage so that a tab the phone reloaded comes back in place. */
export interface ResumeNote {
  token: string;
  characterId: number;
  name: string;
  resumeMs: number;
  /** When the connection dropped; null while it is up. */
  droppedAt: number | null;
}

const NOTE = 'resume';

const DIRECTIONS: Direction[] = ['up', 'left', 'down', 'right'];

/** How long a character waits for its look before it is drawn with a stand-in. */
const LOOK_WAIT_MS = 1000;

/** No movement (while the map changes, or while the connection is away). */
const STILL = { x: 0, y: 0 };

function bytes(base64: string): Uint8Array {
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** A map loaded and ready to show: its grid, what draws it, and its textures. */
interface LoadedMap {
  mapId: number;
  hash: string;
  grid: MapGrid;
  payload: MapPayload;
  tileset: Tileset;
  tiles: THREE.Texture;
  /** Each object set's texture, by key. */
  sets: Map<string, THREE.Texture>;
  /** Textures this map owns, disposed when it is replaced. */
  textures: THREE.Texture[];
}

function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} took too long. Try again.`)), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e: unknown) => (clearTimeout(timer), reject(e as Error)),
    );
  });
}

const game = () => useGame.getState();

/**
 * The world as one character sees it (M3): connects with a ticket, enters with the chosen
 * character, draws the server's map, predicts the player's own moves and draws everyone
 * else where movement's snapshots put them. Music and sounds come through audio.
 *
 * B3.10b: maps load behind a loading screen, from the device when kept there; a dropped
 * connection (a lost signal, the app in the background on a phone) comes back in place
 * with the resume token and a new ticket, with no new login, while the scene stays on
 * screen.
 */
/** The connection in use, for the frame overlay's ping. */
let liveClient: GameClient | undefined;
let pingAskedAt = 0;

/**
 * The time a message takes to the server and back, in ms (the frame overlay shows it, so the
 * owner can tell a slow connection from a slow phone). Asks again every two seconds while read.
 */
export function pingMs(): number | undefined {
  const c = liveClient;
  if (!c) return undefined;
  if (Date.now() - pingAskedAt > 2000) {
    pingAskedAt = Date.now();
    c.ping();
  }
  return c.rttMs;
}

export class LiveWorld implements WorldRunner {
  private link: Link | undefined;
  private map: MapView | undefined;
  /** The map on screen: its id, its hash and its grid. */
  private current: { mapId: number; hash: string; grid: MapGrid } | undefined;
  /**
   * The level the game runs on: the side view's footholds. Maps carry their own once the map
   * editor paints them; until then every map runs on the starter level.
   */
  private sideLevel: PlatformerMap = starterPlatformerMap();
  /** The map behind the menus (core-world's title map), while it is the one on screen. */
  private titleScene: { mapId: number; width: number; height: number } | undefined;
  private title: Screens['title'] = null;
  /** The title map loading, so two asks at once load it once. */
  private titleLoad: { title: Screens['title']; done: Promise<void> } | undefined;
  /** The map's object sets, one layer each, and the textures they own. */
  private objects: ObjectLayer[] = [];
  private textures: THREE.Texture[] = [];
  private portalLayer: PortalLayer | undefined;
  /** The gathering nodes of the map drawn on the ground (B6.10), and the list they follow. */
  private nodeLayer: NodeLayer | undefined;
  private nodeList: readonly MapNode[] = [];
  private stopNodes: (() => void) | undefined;
  private portals: PortalInfo[] = [];
  /** The portal the player stands by, offered on the HUD; and the last one used. */
  private nearPortal: PortalInfo | null = null;
  private usedPortal: PortalInfo | null = null;
  /** A map change is loading: input waits for it. */
  private switching = false;
  /** Stops the `interact` key (E by default) using the portal stood by. */
  private stopInteract: (() => void) | undefined;
  /** A jump was pressed since the last frame (the action starts once per press). */
  private stopJump: (() => void) | undefined;
  private jumpQueued = false;
  /** Objects drawn on the current map, for tests and debugging. */
  objectCount = 0;
  private characters: CharacterLayer | undefined;
  private library: PaperdollLibrary | undefined;
  /** What draws the characters; after a rejoin the old one, until the new one hears. */
  private movement: MovementClient | undefined;
  private nextMovement: MovementClient | undefined;
  /** Looks paperdoll syncs; undefined when the server runs without it. */
  private looks: LookClient | undefined;
  /** When each character not yet drawn was first seen, while it waits for its look. */
  private readonly waiting = new Map<number, number>();
  private clock = 0;
  /**
   * Entity id to its character in the layer, and where it was last frame. `sheet`: drawn
   * whole from a monster sheet (the sheet layer's id), not as a paper doll (B5.9b).
   */
  private readonly drawn = new Map<
    number,
    { id: number; x: number; y: number; z: number; sheet: boolean; look?: Look }
  >();
  /** Monsters drawn whole from LPC sheets (B5.9b). */
  private sheets: SheetLayer | undefined;
  /** The fight on screen: monsters, attacks, effects, statuses, HP bars (B5.9b). */
  readonly fight: Fight;
  private facing = 2;
  /** Reused every frame: entities seen, and one character's move. */
  private readonly seen = new Set<number>();
  /** Monsters seen this frame, kept apart from `seen`: they are not players nearby (B5.9b). */
  private readonly seenMonsters = new Set<number>();
  private readonly step: {
    x: number;
    y: number;
    z: number;
    direction: Direction;
    animation: string;
    opacity: number;
    tint: SpriteTint;
    restart: boolean;
  } = {
    x: 0,
    y: 0,
    z: 0,
    direction: 'down',
    animation: 'idle',
    opacity: 1,
    tint: { r: 1, g: 1, b: 1, amount: 0 },
    restart: false,
  };
  /** Till the fight's next sweep of what left the screen (B5.9b). */
  private sweepIn = 0;
  /** Whether the paper dolls have an animation (made once: asked every frame). */
  private readonly hasAnimation = (name: string): boolean => !!this.preset?.animations[name];
  /** Where an entity is drawn (made once: the bubbles ask it every frame). */
  private readonly whereDrawn = (entity: number) => this.drawn.get(entity);
  /** Whether an entity was in this frame's snapshot (made once: called by the sweep). */
  private readonly onScreen = (entity: number): boolean =>
    this.seen.has(entity) || this.seenMonsters.has(entity);
  private sinceFlush = 0;
  private tickMs = 50;
  private leaving = false;
  private entering = false;
  /** The server blocks cliffs when p2d is enabled; prediction must do the same. */
  private cliffs = false;
  /** The server runs targeting (B5.5): taps pick targets and the oval is drawn. */
  private targetingOn = false;
  /** The server runs inventory (B6.2): the bag and equipment windows. */
  private inventoryOn = false;
  /** The server runs shops (B6.7): the shop window. */
  private shopsOn = false;
  /** The server runs crafting (B6.10): the crafting window and gathering nodes. */
  private craftingOn = false;
  /** The server runs mail (B6.4): the mailbox window. */
  private mailOn = false;
  /** The server runs enhancement (B6.5): the scroll window. */
  private scrollsOn = false;
  /** The server runs quests (B7.1): the quest log, the tracker and the arrow. */
  private questsOn = false;
  /** Taps, the target keys and the selection oval (B5.5). */
  private readonly targeting: Targeting;
  /** The numbers over every hit and heal (B5.9). */
  readonly numbers: DamageNumbers;
  /** The HUD's bars, the death box and the skill bar's keys (B5.9). */
  readonly hud: Hud;
  private stopTargetPanel: (() => void) | undefined;
  /** Stops telling the player why a use was refused (B6.3). */
  private stopUseNotes: (() => void) | undefined;
  /** The server runs loot (B5.7): items on the ground and the pick-up key. */
  private lootOn = false;
  /** The server runs hints (B9.0): first-time hints at the top of the screen. */
  private hintsOn = false;
  private themesOn = false;
  /** Items and gold on the ground, and the pick-up key (B5.7). */
  readonly ground: GroundLoot;
  /** The server runs npcs (B6.6): NPCs, their tags and markers, and talking to them. */
  private npcsOn = false;
  /** The NPCs on screen and the dialogue box's conversations (B6.6). */
  readonly npcs: Npcs;
  /** The server runs events (B6.8): map events drawn with their page's look, and used. */
  private eventsOn = false;
  /** The map events on screen (B6.8). */
  readonly events: Events;
  /** An event's talk in the dialogue box (B6.9). */
  readonly eventDialogue: EventDialogue;
  /** What blocks the player beyond walls: the events solid for them (B6.8). */
  private eventObstacles: readonly Obstacle[] = [];
  /** The server runs chat (B7.3): the chat box and the bubbles over speakers. */
  private chatOn = false;
  /** The chat box's lines and the speech bubbles (B7.3). */
  readonly chat: Chat;
  /** The arrow to the next quest target (B8.19). */
  readonly questArrow: QuestPointer;
  private stopQuestArrow: (() => void) | undefined;
  /** The server runs parties (B7.5): the party window, invites and members' name tags. */
  private partyOn = false;
  /** The server runs players (B7.6b): name tags under every player and the player menu. */
  private playersOn = false;
  /** The server runs friends (B7.4): the friends window. */
  private friendsOn = false;
  /** The server runs pvp: the PvP window and its notices. */
  private pvpOn = false;
  /** The server runs guilds: the guild window, its invites and Guild invite in the menu. */
  private guildsOn = false;
  /** The server runs trade (B7.6). */
  private tradeOn = false;
  /** The server runs the auction house (B7.10). */
  private auctionOn = false;
  /** The server runs the cash shop (B7.11). */
  private cashOn = false;
  /** The server runs the wanted board (B8.2c). */
  private wantedOn = false;
  /** The server runs hot time (owner, 18 November). */
  private hotTimeOn = false;
  /** The server runs titles (C5). */
  private titlesOn = false;
  /** The server runs the seasonal pass. */
  private seasonPassOn = false;
  /** The server runs pets (B7.9). */
  private petsOn = false;
  private mobsOn = false;
  private dungeonsOn = false;
  /** Stops the boss and dungeon listeners of the connection (B8.4, B7.2). */
  private stopBoss: (() => void) | undefined;
  /** The map's own atmosphere, which a fog change from a dungeon event changes on top of. */
  private mapAtmosphere: AtmosphereData | undefined;
  /** The server runs factions (B8.1): the side on the name tag. */
  private factionsOn = false;
  /** The party window's state and the members' tags (B7.5). */
  readonly party: Party;
  /** Name tags under the players' feet and the player menu (B7.6b). */
  readonly players: Players;
  /** The friends window's state (B7.4). */
  readonly friends: Friends;
  /** The PvP window's state and on-screen notices. */
  readonly pvp: Pvp;
  /** The guild window's state and Guild invite in the player menu (B7.7). */
  readonly guild: Guild;
  /** Trade in the player menu, the request prompt and the window (B7.6). */
  readonly trade: Trade;
  /** The auction house window, opened at an auctioneer (B7.10). */
  readonly auction: Auction;
  /** The cash shop window, prompts and prizes (B7.11). */
  readonly cash: CashShop;
  /** The wanted board window (B8.2c). */
  readonly wanted: Wanted;
  /** Hot time on the HUD (owner, 18 November). */
  readonly hotTime = new HotTime();
  /** Titles in the Character window (C5). */
  readonly titles = new Titles();
  /** The seasonal pass window. */
  readonly seasonPass = new SeasonPass();
  /** The pet window (B7.9). */
  readonly pets = new Pets();
  /** The side on the name tag (B8.1). */
  readonly factions: Factions;
  /** The published sprite definition, once in: the dialogue box's portraits use it. */
  private preset: SpritePreset | undefined;
  /** Coming back after a drop; undefined while connected. */
  private rejoin: Rejoin | undefined;
  /** The page is in the background on a phone: no tries until it is in front again. */
  private backgrounded = false;
  private token = '';
  private resumeMs = 30_000;
  private characterId = 0;
  private name = '';
  private contentVersion = 0;
  private audioDefs: Promise<ClientAudioDef[]> | undefined;

  constructor(private readonly deps: LiveWorldDeps) {
    this.fight = new Fight({
      stage: deps.stage,
      input: deps.input,
      where: (entity) => this.drawn.get(entity),
      groundZ: (x, y) => (this.current ? surfaceZ(this.current.grid, x, y) : 0),
      // With targeting, the own swing plays when the server swings, never at the key press:
      // the server refuses an attack with no enemy in the weapon's reach (B5.5b), and only
      // it knows that reach. Without targeting the key swings at once.
      hasTarget: () => !this.targetingOn,
    });
    // A monster's look came or changed: it is drawn again with it.
    this.fight.monsters.onLook = (entity) => this.redraw(entity);
    this.targeting = new Targeting(deps.stage, deps.input, (text) => this.notice(text));
    this.targeting.onFriendRefused = (entity, at) => this.players.tapped(entity, at);
    this.numbers = new DamageNumbers(deps.stage.view);
    // A critical's pop is a flash of motion: the reduce flashes setting leaves it out.
    this.numbers.popWhen = () => !useUi.getState().reduceFlashes;
    this.hud = new Hud(
      deps.input,
      this.numbers,
      () => ({ facing: this.facing, tick: this.movement?.tick ?? 0 }),
      (entity) => this.drawn.get(entity),
      (text) => this.notice(text),
    );
    this.ground = new GroundLoot(
      deps.stage,
      deps.input,
      () => this.current?.grid,
      (text) => this.notice(text),
    );
    this.npcs = new Npcs({
      view: deps.stage.view,
      sheets: () => this.fight.sheetDefs,
      where: (entity) => this.drawn.get(entity),
      dead: (entity) => this.fight.dead(entity),
      notice: (text) => this.notice(text),
    });
    // Guards and escorts show their HP once hurt (B7.1b).
    this.fight.onHp = (entity, hp, max) => this.npcs.setHp(entity, hp, max);
    this.fight.onRevive = (entity) => this.npcs.revived(entity);
    // An NPC's look came, or it is shown or hidden for this player: drawn again.
    this.npcs.onLook = (entity) => this.redraw(entity);
    this.events = new Events({
      scene: deps.stage.scene,
      pitch: () => deps.stage.view.settings.pitch,
      tileSize: () => this.current?.grid.size.tileSize ?? 32,
      sheets: () => this.fight.sheetDefs,
      where: (entity) => this.drawn.get(entity) ?? this.movement?.remote(entity),
      texture: (url) => deps.content.texture(url),
      setObstacles: (obstacles) => {
        this.eventObstacles = obstacles;
        this.movement?.setObstacles(obstacles);
        this.nextMovement?.setObstacles(obstacles);
      },
      notice: (text) => this.notice(text),
    });
    // An event's page changed its look: drawn again with it.
    this.events.onLook = (entity) => this.redraw(entity);
    this.chat = new Chat(deps.stage.view);
    // The speaker of an event's talk is an NPC (its own look) or the event itself.
    this.eventDialogue = new EventDialogue({
      speakerOf: (entity) => {
        const npc = this.npcs.get(entity);
        if (npc) return { name: npc.name || 'npcs.ui.stranger', look: npc.look, portrait: true };
        const event = this.events.get(entity);
        return (
          event && {
            name: event.name,
            look: event.look,
            portrait: event.look !== '' && !event.look.startsWith('object:'),
          }
        );
      },
    });
    this.questArrow = new QuestPointer(deps.stage.view);
    this.party = new Party(
      deps.stage.view,
      (entity) => this.drawn.get(entity),
      (text) => this.notice(text),
    );
    this.friends = new Friends((text) => this.notice(text));
    this.pvp = new Pvp((text) => this.notice(text));
    this.guild = new Guild((text) => this.notice(text));
    this.trade = new Trade((text) => this.notice(text));
    this.auction = new Auction((text) => this.notice(text));
    this.cash = new CashShop((text) => this.notice(text));
    this.wanted = new Wanted((text) => this.notice(text));
    this.factions = new Factions(deps.stage.view, (entity) => this.drawn.get(entity));
    this.players = new Players(
      deps.stage.view,
      (entity) => this.drawn.get(entity),
      () => this.movement?.self(),
    );
    setPortraitPainter((canvas, speaker) => this.paintPortrait(canvas, speaker));
    setSelfPainter((canvas) => this.paintSelf(canvas));
    setLookPainter((canvas, look) => this.paintLook(canvas, look));
    setTryOnPainter((canvas, patch) => {
      const you = this.movement?.you;
      const own = you === undefined ? undefined : this.looks?.look(you);
      if (!own) return false;
      const body = /^lpc\.([a-z_]+)\./.exec(own.body?.part ?? '')?.[1] ?? 'male';
      const look: LookData = { ...own };
      for (const l of patch) {
        const layers = look as Record<string, { part: string; palette?: string } | undefined>;
        if (l.part) {
          layers[l.layer] = {
            part: l.part.replaceAll('{body}', body),
            ...(l.palette && { palette: l.palette }),
          };
        } else if (l.palette && layers[l.layer]) {
          // A colour only (a hair colour, a skin tone): the same part, recoloured.
          layers[l.layer] = { ...layers[l.layer]!, palette: l.palette };
        } else {
          layers[l.layer] = undefined;
        }
      }
      // Parts not loaded yet (a hat no one nearby wears): load them, and paint once ready.
      const lib = this.library as
        | (PaperdollLibrary & {
            loadParts?(body: string, layers?: readonly string[]): Promise<void>;
            ready?(look: Look): boolean;
            prepare?(look: Look): Promise<void>;
          })
        | undefined;
      if (lib?.loadParts) {
        const layers = patch.map((l) => l.layer);
        void lib.loadParts(body, layers).catch(() => {});
      }
      const fitted = lib ? fitLook(look, lib) : null;
      if (fitted && lib?.ready && !lib.ready(fitted)) {
        void lib.prepare?.(fitted).catch(() => {});
        return false;
      }
      return this.paintLook(canvas, look);
    });
    setSelfHeadPainter((canvas) => this.paintSelfHead(canvas));
  }

  /** The death box's button (B5.9). */
  respawn(): void {
    this.hud.respawn();
  }

  swapSlots(a: number, b: number): void {
    this.hud.swap(a, b);
  }

  clearSlot(slot: number): void {
    this.hud.setSlot(slot, 'empty', 0);
  }

  putItem(slot: number, item: number): void {
    this.hud.setSlot(slot, 'item', item);
  }

  putSkill(slot: number, skill: number): void {
    this.hud.setSlot(slot, 'skill', skill);
  }

  /**
   * The player's target as the server said it, how many answers came, the entity the last
   * tap asked for, and the oval drawn for it with where it stands (tests, debugging).
   */
  get target():
    | (Readonly<TargetState> & {
        answers: number;
        tapped: number | undefined;
        ring: { visible: boolean; style: string; at: { x: number; y: number } };
      })
    | undefined {
    const current = this.targeting.current;
    if (!current) return undefined;
    const ring = this.targeting.ring;
    return {
      ...current,
      answers: this.targeting.answers,
      tapped: this.targeting.tapped,
      ring: { visible: ring.visible, style: ring.style, at: { x: ring.at.x, y: ring.at.y } },
    };
  }

  /** The controller's right stick (B5.9g): moves the target among those drawn nearby. */
  cursorTarget(x: number, y: number): void {
    this.targeting.cursor(x, y, this.drawn, this.movement?.you ?? 0, this.movement?.self());
  }

  /** A short message on the HUD for the page (a controller connected, B5.9g). */
  announce(text: string): void {
    this.notice(text);
  }

  /** The player's ring style (`comfort.target_rings`), applied at once. */
  setRingStyle(style: string): void {
    this.targeting.setStyle(style);
  }

  /** What the fight shows now and has shown (tests, debugging; B5.9b). */
  get fightStats(): Fight['stats'] {
    return this.fight.stats;
  }

  /** Characters drawn and looks baked, for the debug readout. */
  get stats(): { characters: number; bakes: number } {
    return { characters: this.characterCount, bakes: this.bakeCount };
  }

  /** The same, read every frame without making an object. */
  get characterCount(): number {
    return this.characters?.size ?? 0;
  }

  get bakeCount(): number {
    return this.characters?.baker.bakes ?? 0;
  }

  /** For tests and debugging: the map on screen. */
  get mapView(): MapView | undefined {
    return this.map;
  }

  /** For tests and debugging: the movement client of the session in progress. */
  get net(): MovementClient | undefined {
    return this.movement;
  }

  /** For tests and debugging: the connection in use. */
  get connection(): GameClient | undefined {
    return this.link?.client;
  }

  /** Coming back after a drop. */
  get rejoining(): boolean {
    return this.rejoin !== undefined;
  }

  /** The title map's size while it is behind the menus: the camera drifts over it. */
  get titleArea(): { width: number; height: number } | undefined {
    return this.titleScene;
  }

  /** A resume note fresh enough to come back with (a reload of this tab), or undefined. */
  note(now = Date.now()): ResumeNote | undefined {
    let note: ResumeNote | null = null;
    try {
      note = JSON.parse(this.deps.notes.get(NOTE) ?? 'null') as ResumeNote | null;
    } catch {
      note = null;
    }
    if (!note?.token) return undefined;
    // Never marked dropped (the tab closed while connected, or crashed): no window is known.
    if (note.droppedAt === null || now - note.droppedAt > note.resumeMs) {
      this.deps.notes.remove(NOTE);
      return undefined;
    }
    return note;
  }

  private saveNote(droppedAt: number | null): void {
    if (!this.token) return;
    const note: ResumeNote = {
      token: this.token,
      characterId: this.characterId,
      name: this.name,
      resumeMs: this.resumeMs,
      droppedAt,
    };
    this.deps.notes.set(NOTE, JSON.stringify(note));
  }

  /** The page is going away (a reload, a phone closing the tab): it may come back. */
  pageHidden(): void {
    if (this.link && !this.leaving && !this.rejoin) this.saveNote(Date.now());
  }

  private health(): Promise<{ modules: string[] }> {
    return fetch('/healthz')
      .then((r) => r.json() as Promise<{ modules: string[] }>)
      .catch(() => ({ modules: [] as string[] }));
  }

  private loadAudioDefs(): Promise<ClientAudioDef[]> {
    this.audioDefs ??= api<{ defs: ClientAudioDef[] }>('/audio/defs')
      .then((b) => b.defs)
      .catch(() => {
        this.audioDefs = undefined;
        return [];
      });
    return this.audioDefs;
  }

  /** A loading screen: the region being loaded (once known), its progress and a tip. */
  private loadingScreen(mapId: number | null, region: string | null): Progress {
    const tips = game().screens.tips;
    const forMap = mapId === null ? [] : tips.filter((tip) => tip.map === mapId);
    const pool = forMap.length > 0 ? forMap : tips.filter((tip) => tip.map === null);
    const tip = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)]! : undefined;
    game().set({ loading: { region, progress: 0, tip: tip ? t(tip.text) : null } });
    return new Progress(0, (progress) => {
      const loading = game().loading;
      if (loading && loading.progress !== progress) {
        game().set({ loading: { ...loading, progress } });
      }
    });
  }

  private setRegion(nameKey: string): void {
    const loading = game().loading;
    if (loading && nameKey) game().set({ loading: { ...loading, region: t(nameKey) } });
  }

  /** The player picked a character, or comes back with a token after a reload. */
  async enter(characterId: number, name: string, token?: string): Promise<void> {
    this.closeLink();
    this.leaving = false;
    this.entering = true;
    this.characterId = characterId;
    this.name = name;
    const progress = this.loadingScreen(null, null);
    // Connecting, entering and the characters; the map adds its own (its data, then what
    // it says it draws with).
    progress.add(3);
    try {
      const [{ ticket }, health] = await Promise.all([
        api<{ ticket: string }>('/accounts/ticket', {}),
        this.health(),
      ]);
      this.cliffs = health.modules.includes('p2d');
      this.targetingOn = health.modules.includes('targeting');
      this.inventoryOn = health.modules.includes('inventory');
      this.shopsOn = health.modules.includes('shops');
      this.craftingOn = health.modules.includes('crafting');
      this.mailOn = health.modules.includes('mail');
      this.scrollsOn = health.modules.includes('enhancement');
      this.questsOn = health.modules.includes('quests');
      this.lootOn = health.modules.includes('loot');
      this.hintsOn = health.modules.includes('hints');
      this.themesOn = health.modules.includes('themes');
      this.npcsOn = health.modules.includes('npcs');
      this.eventsOn = health.modules.includes('events');
      this.chatOn = health.modules.includes('chat');
      this.partyOn = health.modules.includes('parties');
      this.playersOn = health.modules.includes('players');
      this.friendsOn = health.modules.includes('friends');
      this.pvpOn = health.modules.includes('pvp');
      this.guildsOn = health.modules.includes('guilds');
      this.tradeOn = health.modules.includes('trade');
      this.auctionOn = health.modules.includes('auction');
      this.cashOn = health.modules.includes('cash-shop');
      this.wantedOn = health.modules.includes('wanted');
      this.hotTimeOn = health.modules.includes('hot-time');
      this.titlesOn = health.modules.includes('titles');
      this.seasonPassOn = health.modules.includes('season-pass');
      this.petsOn = health.modules.includes('pets');
      this.mobsOn = health.modules.includes('mobs');
      this.dungeonsOn = health.modules.includes('dungeons');
      this.factionsOn = health.modules.includes('factions');
      usePlayerWindows.getState().setModules({
        skills: health.modules.includes('skills'),
        classes: health.modules.includes('classes'),
      });
      const link = await this.open(ticket, health.modules.includes('paperdoll'));
      progress.step();
      if (token) link.client.send(resumeWorld, { token });
      else link.client.send(enterWorld, { characterId });
      link.client.flush();
      let e: Entered;
      let scene: LoadedMap;
      let preset: SpritePreset;
      try {
        e = await within(link.entered, 10_000, 'Entering the world');
        progress.step();
        scene = await this.loadMap(e.mapId, e.mapHash, progress);
        preset = await loadPreset();
        // A test play runs on the drafts, so it draws the drafts' saved looks.
        await loadSavedLooks(game().testPlay !== null);
        progress.step();
      } catch (err) {
        link.client.close();
        throw err;
      }
      if (this.leaving) {
        link.client.close();
        this.disposeTextures(scene);
        return;
      }
      this.showMap(scene, true);
      this.deps.backdrop.visible = false;
      this.makeCharacters(preset);
      this.bind(link, e);
      this.snapCamera(e);
      // The rebindable `interact` action (B2.19b); keys typed in a text box do nothing.
      this.stopInteract?.();
      // The context key speaks to the nearest NPC when it is nearer than the portal (B6.6).
      this.stopInteract = this.deps.input.onPress('interact', () => this.interact());
      // The jump (side view): an edge, not a hold, or landing would bounce the body again.
      this.stopJump?.();
      this.stopJump = this.deps.input.onPress('jump', () => {
        this.jumpQueued = true;
      });
      // The attack and skill bar keys (B5.9).
      this.hud.bind();
      // The pick-up key (B5.7).
      this.ground.bind();
      // Taps and clicks pick targets among what is drawn, on the player's ground (B5.5); a
      // tap on an NPC speaks to it instead (B6.6), and one on a map event uses it (B6.8).
      this.targeting.onPick =
        this.npcsOn || this.eventsOn || this.playersOn
          ? (entity, at) => {
              // Another player of one's own side opens the player menu and picks no target
              // (B7.6b); one of the other side is targeted instead (owner, 8 November).
              // A friend is selected by a tap, as a monster is; a tap on the one already
              // selected opens the menu (B5.5b). Without targeting, the tap opens it.
              if (
                this.playersOn &&
                !this.factions.rivals(entity, this.movement?.you ?? 0) &&
                this.players.playerOf(entity) &&
                this.players.playerOf(entity)?.entity !== this.movement?.you
              ) {
                const sel = this.targetingOn ? this.targeting.current : undefined;
                const pending = this.targeting.friendTap?.entity === entity;
                if (this.targetingOn && sel?.target !== entity && !pending) {
                  this.targeting.friendTap = { entity, at };
                  this.targeting.select(entity);
                  return true;
                }
                this.targeting.friendTap = undefined;
                if (this.players.tapped(entity, at)) return true;
              }
              if (this.npcs.isNpc(entity)) {
                // An animal (`talk: false`) takes the tap and does nothing with it.
                if (this.npcs.canTalk(entity)) this.npcs.talkTo(entity);
                return true;
              }
              if (this.events.isEvent(entity)) {
                this.events.act(entity);
                return true;
              }
              return false;
            }
          : undefined;
      // A long press or a right click on a friendly player opens the menu, leaving the
      // target as it is (B5.5b).
      this.targeting.onMenu = this.playersOn
        ? (entity, at) =>
            !this.factions.rivals(entity, this.movement?.you ?? 0) &&
            this.players.tapped(entity, at)
        : undefined;
      // Events drawn as objects are not in the character layers: picked by their square.
      this.targeting.pickExtra = this.eventsOn ? (point) => this.events.pickAt(point) : undefined;
      if (this.targetingOn || this.npcsOn || this.eventsOn || this.playersOn) {
        this.targeting.bind(this.drawn, () => this.movement?.self()?.z ?? 0);
      }
      const world: WorldSummary = {
        characterId,
        name,
        mapId: e.mapId,
        others: 0,
        portal: null,
        notice: null,
        link: null,
      };
      game().set({ world, loading: null });
      this.caughtUp(link);
    } catch (err) {
      game().set({ loading: null });
      if (token) this.deps.notes.remove(NOTE);
      if (err instanceof ConnectionClosedError) {
        if (UPDATE_REASONS.has(err.reason)) throw new UpdateNeededError(t(err.messageKey));
        throw new Error(t(err.messageKey));
      }
      throw err;
    } finally {
      this.entering = false;
    }
  }

  /**
   * Opens a connection with a ticket, with the module clients that listen on it. Everything
   * it may hear is listened for from the start: it can close, or the player change maps,
   * while its map is still loading, before the link is in use (`caughtUp`).
   */
  private async open(ticket: string, paperdoll: boolean): Promise<Link> {
    const client = new GameClient();
    liveClient = client;
    // Looks can arrive with the first snapshot, so listen before entering.
    const looks = paperdoll ? new LookClient(client) : undefined;
    // Music can arrive before the definitions; the audio client holds it until they do.
    const audio = new AudioClient(client, this.deps.audio);
    // Monsters and the fight come with the first snapshots too (B5.9b).
    this.fight.attach(client);
    // The target can come right after entering (a resume keeps it).
    const targets = this.targetingOn ? new TargetClient(client) : undefined;
    // The bag comes as the character enters.
    const inventory = this.inventoryOn ? new InventoryClient(client) : undefined;
    // A shop opens when the player chooses a shopkeeper's Shop button (B6.7).
    const shops = this.shopsOn ? new ShopClient(client) : undefined;
    // The crafting window opens at a crafter; the nodes of the map come as the character enters (B6.10).
    const crafting = this.craftingOn ? new CraftClient(client) : undefined;
    // The unread count comes as the character enters; the mailbox opens on request (B6.4).
    const mail = this.mailOn ? new MailClient(client) : undefined;
    // What scrolls did to the gear comes as the character enters; the window asks for odds (B6.5).
    const scrolls = this.scrollsOn ? new EnhancementClient(client) : undefined;
    // The log comes as the character enters; an NPC's Quests button opens its offer (B7.1).
    const quests = this.questsOn ? new QuestClient(client) : undefined;
    // The HUD's HP, MP, EXP and skill bar come right after entering too (B5.9).
    this.hud.attach(client);
    // What lies on the map comes as the character enters (B5.7).
    const loot = this.lootOn ? new LootClient(client) : undefined;
    // First-time hints can come as the character enters (B9.0).
    if (this.hintsOn) client.on(hintsMessage, (m) => useHints.getState().add(m.hints));
    // A boss's HP bar and shouts, a dungeon's clock and chest and its fog changes (B8.4, B7.2).
    this.stopBoss?.();
    const stops = [
      this.mobsOn ? attachBoss(client) : undefined,
      this.dungeonsOn ? attachDungeon(client, (fog) => this.setFog(fog)) : undefined,
      // The character's theme choice follows it to every device (B4.10).
      this.themesOn ? attachThemes(client) : undefined,
    ];
    this.stopBoss = () => stops.forEach((stop) => stop?.());
    // NPCs come with the first snapshots too (B6.6).
    const npcs = this.npcsOn ? new NpcClient(client) : undefined;
    // Map events come with the first snapshots too (B6.8).
    const events = this.eventsOn ? new EventClient(client) : undefined;
    // Channels and recent lines come as the character enters (B7.3).
    const chat = this.chatOn ? new ChatClient(client) : undefined;
    // The party state comes as the character enters (B7.5).
    const party = this.partyOn ? new PartyClient(client) : undefined;
    // The players on the map come as the character enters (B7.6b).
    const players = this.playersOn ? new PlayersClient(client) : undefined;
    // The friends window comes as the character enters (B7.4).
    const friends = this.friendsOn ? new FriendClient(client) : undefined;
    const pvp = this.pvpOn ? new PvpClient(client) : undefined;
    // The guild state comes as the character enters (B7.7).
    const guild = this.guildsOn ? new GuildClient(client) : undefined;
    const trade = this.tradeOn ? new TradeClient(client) : undefined;
    const auction = this.auctionOn ? new AuctionClient(client) : undefined;
    const cash = this.cashOn ? new CashClient(client) : undefined;
    const wanted = this.wantedOn ? new WantedClient(client) : undefined;
    const hotTime = this.hotTimeOn ? new HotTimeClient(client) : undefined;
    const titles = this.titlesOn ? new TitlesClient(client) : undefined;
    const seasonPass = this.seasonPassOn ? new SeasonPassClient(client) : undefined;
    const pets = this.petsOn ? new PetsClient(client) : undefined;
    // The sides come as the character enters, and each body's side with the first snapshots (B8.1).
    const factions = this.factionsOn ? new FactionClient(client) : undefined;
    const entered = new Promise<Entered>((resolve, reject) => {
      client.on(enteredWorld, resolve);
      client.on(enterRefused, (m) => reject(new Refused(m.reason, m.messageKey)));
      client.onClose(() => reject(new Error('The connection to the server was lost.')));
    });
    // Whoever enters waits on it; a connection that closes unasked is no error here.
    entered.catch(() => {});
    const link: Link = {
      client,
      looks,
      audio,
      movement: undefined,
      targets,
      inventory,
      shops,
      crafting,
      mail,
      scrolls,
      quests,
      loot,
      npcs,
      events,
      chat,
      party,
      players,
      friends,
      pvp,
      guild,
      trade,
      auction,
      cash,
      wanted,
      hotTime,
      titles,
      seasonPass,
      pets,
      factions,
      entered,
    };
    client.onClose((reason) => {
      link.closed = reason;
      this.lost(link, reason);
    });
    client.on(mapEntered, (m) => {
      if (this.link === link) void this.changeMap(link, m);
      else link.arrived = m;
    });
    client.on(portalRefused, (m) => {
      if (this.link === link) this.notice(t(m.messageKey));
    });
    looks?.onChange((entity, look) => {
      if (this.link !== link || !this.library) return;
      const drawn = this.drawn.get(entity);
      const fitted = fitLook(look, this.library);
      if (drawn && fitted) this.characters?.set(drawn.id, { look: fitted });
    });
    client.onUpdate((u) => this.updated(u));
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    await client.connect({
      url: `${scheme}://${location.host}/ws`,
      clientBuild: this.deps.clientBuild,
      token: ticket,
      contentVersion: this.contentVersion,
      // Pings keep the server hearing from it; a server silent for 8 s is a lost signal.
      keepAliveMs: 3000,
      silenceMs: 8000,
    });
    this.tickMs = 1000 / Math.max(1, client.welcome!.tickRate);
    // Published while this client had no connection (in the menus, during a drop): what
    // changed applies now, as it would have on `core.updated`.
    this.adopt(client.welcome!.contentVersion);
    void this.loadAudioDefs().then((defs) => audio.setDefs(defs));
    return link;
  }

  /** The connection is in the world: movement, and the token to come back with. */
  private bind(link: Link, e: Entered): void {
    const movement = new MovementClient(link.client, {
      grid: this.current!.grid,
      cliffs: this.cliffs,
      tickMs: this.tickMs,
    });
    link.movement = movement;
    // Events solid for this player block the prediction as the server blocks them (B6.8).
    movement.setObstacles(this.eventObstacles);
    // After a rejoin the old client draws until the new one has its first snapshot.
    if (this.movement) this.nextMovement = movement;
    else this.movement = movement;
    this.looks = link.looks;
    this.link = link;
    this.fight.setYou(e.entity);
    this.targeting.use(link.targets);
    useInventory.getState().use(link.inventory);
    useShops.getState().use(link.shops);
    useCrafting.getState().use(link.crafting);
    this.stopNodes?.();
    this.stopNodes = link.crafting?.onChange((state) => {
      if (state.nodes === this.nodeList) return;
      this.nodeList = state.nodes;
      this.drawNodes();
    });
    useMail.getState().use(link.mail);
    useScrolls.getState().use(link.scrolls);
    useQuests.getState().use(link.quests);
    this.stopQuestArrow?.();
    this.stopQuestArrow = link.quests?.onChange((q) => this.questArrow.point(q.pointer));
    this.questArrow.point(link.quests?.current.pointer ?? null);
    // Items on the skill bar and the touch quick slots are used through inventory (B6.3):
    // a potion works at once (owner, combat-potions). A refused use says why on screen.
    const inventory = link.inventory;
    this.hud.setItemUse(inventory ? (item) => inventory.useItem(item) : undefined);
    this.stopUseNotes?.();
    let noted = inventory?.current.refused?.at ?? 0;
    this.stopUseNotes = inventory?.onChange((s) => {
      if (!s.refused?.use || s.refused.at === noted) return;
      noted = s.refused.at;
      this.notice(t(s.refused.messageKey, s.refused.params));
    });
    this.hud.setYou(e.entity);
    // The target panel follows the server's target (B5.5, B5.9).
    this.stopTargetPanel?.();
    this.stopTargetPanel = link.targets?.onChange((s) => this.hud.setTarget(s));
    this.hud.setTarget(link.targets?.current ?? null);
    this.ground.use(link.loot);
    this.npcs.use(link.npcs);
    this.events.use(link.events);
    this.chat.use(link.chat);
    this.eventDialogue.use(link.events);
    this.party.setYou(e.characterId);
    this.party.use(link.party);
    this.players.setYou(e.characterId);
    this.players.use(link.players);
    this.friends.use(link.friends);
    this.pvp.use(link.pvp);
    this.guild.setYou(e.characterId);
    this.guild.use(link.guild);
    this.trade.use(link.trade);
    this.auction.use(link.auction);
    this.cash.use(link.cash);
    this.wanted.use(link.wanted);
    this.hotTime.use(link.hotTime);
    this.titles.use(link.titles);
    this.seasonPass.use(link.seasonPass);
    this.pets.use(link.pets);
    this.factions.use(link.factions);
    this.token = e.resumeToken;
    this.resumeMs = e.resumeMs;
    this.characterId = e.characterId;
    this.saveNote(null);
  }

  private makeCharacters(preset: SpritePreset): void {
    if (this.characters) return;
    // Characters draw with the published sprite definition (B4.6) and their synced looks.
    this.preset = preset;
    const library = this.deps.library(preset);
    this.library = library;
    this.characters = new CharacterLayer(preset, library, {
      pitch: this.deps.stage.view.settings.pitch,
    });
    this.deps.stage.scene.add(this.characters.group);
    this.sheets = new SheetLayer(this.deps.stage.view.settings.pitch);
    this.deps.stage.scene.add(this.sheets.group);
    this.fight.setAnimations(Object.keys(preset.animations));
  }

  /**
   * The link is in use now: what it heard while its map loaded is done. A map change goes
   * ahead; a close starts coming back (or ends play), as it would have then.
   */
  private caughtUp(link: Link): void {
    const arrived = link.arrived;
    link.arrived = undefined;
    if (arrived && arrived.mapHash !== this.current?.hash) void this.changeMap(link, arrived);
    if (link.closed !== undefined) this.lost(link, link.closed);
  }

  /** Content or the oldest client build changed (design 2.26.4). */
  private updated(u: UpdatedPayload): void {
    if (u.minClientBuild > this.deps.clientBuild) game().set({ updateAvailable: true });
    if (!this.adopt(u.contentVersion)) return;
    const link = this.link;
    void this.loadAudioDefs().then((defs) => link?.audio.setDefs(defs));
  }

  /**
   * The server is on content version `version`: when that is new to this client, strings
   * and tips are fetched again at once (unless they came on it), and audio definitions on
   * next use. Maps go by their hash at the next map change. True when it was new.
   */
  private adopt(version: number): boolean {
    if (version === this.contentVersion) return false;
    // Saved looks come on entering; after that, a new version brings them again.
    const entered = this.contentVersion !== 0;
    this.contentVersion = version;
    if (entered) void this.refreshSavedLooks();
    if (version !== stringsVersion()) this.deps.onContent();
    this.audioDefs = undefined;
    return true;
  }

  /**
   * The saved looks are fetched again (the server is on new content): NPCs, events and
   * monsters that name a saved look are drawn again with what it is now, so a look published
   * while a player is signed in shows without signing in again.
   */
  private async refreshSavedLooks(): Promise<void> {
    if (!(await loadSavedLooks(game().testPlay !== null))) return;
    const again = new Set<number>(this.fight.monsters.rereadSavedLooks());
    for (const entity of this.drawn.keys()) {
      const text = this.npcs.get(entity)?.look ?? this.events.get(entity)?.look;
      if (text !== undefined && namesSavedLook(text)) again.add(entity);
    }
    for (const entity of again) this.redraw(entity);
  }

  /** The connection closed: come back when that makes sense, else end play with the reason. */
  private lost(link: Link, reason: string): void {
    if (link !== this.link || this.leaving || this.rejoin) return;
    if (this.token && rejoinable(reason)) {
      this.startRejoin(reason);
      return;
    }
    const end = this.endOf(link, reason);
    this.end(end.to, end.text);
  }

  /** Where a close that is not come back from sends the player, and what it tells them. */
  private endOf(link: Link, reason: string): WorldEnd {
    const key = link.client.disconnectReason?.messageKey;
    return {
      to: UPDATE_REASONS.has(reason) ? 'update' : 'characters',
      text: key ? t(key) : 'The connection to the server was lost.',
    };
  }

  private setLink(link: WorldSummary['link']): void {
    const world = game().world;
    if (world) game().set({ world: { ...world, link } });
  }

  /**
   * The connection dropped (design 2.26.2; owner, phone-interruptions): the scene stays on
   * screen, the character stands still, and the client comes back with the token and a new
   * ticket, in place, while the server keeps the place (`resumeMs` from the drop).
   */
  private startRejoin(reason: string): void {
    this.saveNote(Date.now());
    const said = ['shutdown', 'maintenance', 'server_busy', 'logins_closed'].includes(reason);
    const text = t(said ? `core.disconnect.${reason}` : 'sessions.rejoining');
    const rejoin: Rejoin = new Rejoin({
      windowMs: this.resumeMs,
      attempt: () => this.tryRejoin(rejoin),
      // Too late to come back in place: the player goes through character select.
      onGiveUp: () => this.end('characters', t('sessions.bad_token')),
      onTry: (tries) => this.setLink({ state: 'rejoining', text, tries }),
    });
    this.rejoin = rejoin;
    if (this.backgrounded || navigator.onLine === false) {
      rejoin.pause();
      this.setLink({ state: 'waiting', text: t('sessions.waiting'), tries: 0 });
    } else {
      this.setLink({ state: 'rejoining', text, tries: 0 });
      rejoin.now();
    }
  }

  /** One try at coming back: a new ticket on the same login, a connection, the token. */
  private async tryRejoin(rejoin: Rejoin): Promise<RejoinStep> {
    let ticket: string;
    try {
      ticket = (await api<{ ticket: string }>('/accounts/ticket', {})).ticket;
    } catch (err) {
      if (!(err instanceof ApiError)) return 'retry';
      // No network, the server restarting, too many tries: again later.
      if (err.status === 0 || err.status >= 500 || err.status === 429) return 'retry';
      // The login itself is gone (expired, or signed out elsewhere): log in again.
      if (err.status === 401) return this.stop('login', t('accounts.error.invalid_ticket'));
      // The second password or new terms: the character screen asks for them.
      return this.stop('characters', err.message);
    }
    if (this.rejoin !== rejoin) return 'stop';
    let link: Link;
    try {
      link = await this.open(ticket, this.looks !== undefined);
    } catch (err) {
      if (!(err instanceof ConnectionClosedError) || rejoinable(err.reason)) return 'retry';
      const to = UPDATE_REASONS.has(err.reason) ? 'update' : 'characters';
      return this.stop(to, t(err.messageKey));
    }
    if (this.rejoin !== rejoin) {
      link.client.close();
      return 'stop';
    }
    link.client.send(resumeWorld, { token: this.token });
    link.client.flush();
    let e: Entered;
    try {
      e = await within(link.entered, 10_000, 'Coming back');
    } catch (err) {
      link.client.close();
      if (err instanceof Refused && !BUSY.has(err.reason)) {
        return this.stop('characters', t(err.messageKey));
      }
      return 'retry';
    }
    if (this.rejoin !== rejoin) {
      link.client.close();
      return 'stop';
    }
    // The server is using the token up: the new one is the one to come back with, should
    // this link fail too (the old one stays good until then, for a reply that never came).
    this.token = e.resumeToken;
    this.resumeMs = e.resumeMs;
    this.saveNote(rejoin.startedAt);
    // Back on another map (the server moved the character): it loads behind a loading screen.
    let scene: LoadedMap | undefined;
    if (e.mapHash !== this.current?.hash) {
      const progress = this.loadingScreen(e.mapId, null);
      try {
        scene = await this.loadMap(e.mapId, e.mapHash, progress);
      } catch {
        link.client.close();
        game().set({ loading: null });
        return 'retry';
      }
      if (this.rejoin !== rejoin) {
        link.client.close();
        this.disposeTextures(scene);
        return 'stop';
      }
    }
    // It dropped too while the map loaded: try again, still within the same window.
    if (link.closed !== undefined) {
      if (scene) this.disposeTextures(scene);
      game().set({ loading: null });
      if (rejoinable(link.closed)) return 'retry';
      const end = this.endOf(link, link.closed);
      return this.stop(end.to, end.text);
    }
    if (scene) {
      this.showMap(scene, true);
      // What was drawn stood on the old map.
      this.dropCharacters();
      this.movement = undefined;
    }
    this.rejoin = undefined;
    this.bind(link, e);
    this.deps.stage.view.snap({ x: e.x, y: e.y });
    const world = game().world;
    if (world) game().set({ world: { ...world, mapId: e.mapId, link: null }, loading: null });
    this.caughtUp(link);
    return 'joined';
  }

  private stop(to: WorldEnd['to'], text: string): RejoinStep {
    this.end(to, text);
    return 'stop';
  }

  /** Ends play and sends the player where `to` says. */
  private end(to: WorldEnd['to'], text: string): void {
    this.leave();
    this.deps.onEnded({ to, text });
  }

  /**
   * The page went to the background on a phone (design 2.26.2: "Mobile backgrounding counts
   * as a disconnect and resumes by token"): the connection closes now, so a character in a
   * fight stands still for the combat logout time, and it comes back when in front again.
   */
  background(): void {
    this.backgrounded = true;
    if (!this.link || this.leaving || this.entering) return;
    if (this.rejoin) {
      this.rejoin.pause();
      return;
    }
    const link = this.link;
    this.startRejoin('closed');
    link.client.close();
  }

  /** In front again: come back now (or, past the window, go to character select). */
  foreground(): void {
    this.backgrounded = false;
    if (this.rejoin && navigator.onLine !== false) this.rejoin.now();
  }

  /** The network went away, and the connection with it: tries wait for it to return. */
  offline(): void {
    if (!this.link || this.leaving || this.entering) return;
    if (this.rejoin) {
      this.rejoin.pause();
      this.setLink({ state: 'waiting', text: t('sessions.waiting'), tries: 0 });
      return;
    }
    const link = this.link;
    this.startRejoin('closed');
    link.client.close();
  }

  online(): void {
    if (this.rejoin && !this.backgrounded) this.rejoin.now();
  }

  /** The map behind the login and character screens (owner, title-loading-logo). */
  showTitle(title: Screens['title']): Promise<void> {
    this.title = title;
    if (this.titleLoad?.title === title) return this.titleLoad.done;
    const done = this.loadTitle(title).finally(() => {
      if (this.titleLoad?.done === done) this.titleLoad = undefined;
    });
    this.titleLoad = { title, done };
    return done;
  }

  private async loadTitle(title: Screens['title']): Promise<void> {
    if (!title || this.link || this.entering) return;
    if (this.titleScene?.mapId === title.map && this.current?.hash === title.hash) return;
    let scene: LoadedMap;
    try {
      scene = await this.loadMap(title.map, title.hash);
    } catch {
      return; // The starter field stays behind the menus.
    }
    if (this.link || this.entering || this.title !== title) {
      this.disposeTextures(scene);
      return;
    }
    this.showMap(scene, false);
    this.deps.backdrop.visible = false;
    this.titleScene = {
      mapId: title.map,
      width: scene.grid.pixelWidth,
      height: scene.grid.pixelHeight,
    };
  }

  /** Fetches a map with what draws it: from the device when kept, else downloaded. */
  private async loadMap(mapId: number, hash: string, progress?: Progress): Promise<LoadedMap> {
    const { content } = this.deps;
    // Its data, and one step held for what it draws with until the data says how much that
    // is, so the bar is not full once the data is in.
    progress?.add(2);
    const payload = await content.map(mapId, hash, progress);
    progress?.step();
    const listed = payloadTilesets(payload);
    const images = listed.filter(Boolean).length + payload.objectSets.length;
    if (images === 0) progress?.step();
    else progress?.add(images - 1);
    this.setRegion(payload.map.name);
    const grid = decodeChunks(
      { width: payload.map.width, height: payload.map.height, tileSize: payload.map.tile_size },
      payload.chunks.map((c) => ({
        layer: c.layer as LayerName,
        cx: c.cx,
        cy: c.cy,
        data: bytes(c.data),
      })),
    );
    const textures: THREE.Texture[] = [];
    let tileset = this.deps.tileset;
    let tiles = this.deps.tiles;
    try {
      // A map draws with the tilesets it lists (B4.5): a tile says which by its id. One
      // starter tileset is the game's own art; anything else is put in one atlas.
      if (listed.length > 1 || listed[0]) {
        const loaded: { set: Tileset; texture: THREE.Texture }[] = [];
        for (const t of listed) {
          if (!t) {
            loaded.push({ set: this.deps.tileset, texture: this.deps.tiles });
            continue;
          }
          const texture = await content.texture(t.url, progress);
          texture.magFilter = THREE.NearestFilter;
          textures.push(texture);
          loaded.push({ set: tilesetFromData(t), texture });
          progress?.step();
        }
        if (loaded.length === 1) {
          tileset = loaded[0]!.set;
          tiles = loaded[0]!.texture;
        } else {
          const atlas = composeAtlas(
            loaded.map((l) => l.set),
            loaded.map((l) => {
              const image = l.texture.image as CanvasImageSource & {
                width: number;
                height: number;
              };
              return { image, width: image.width, height: image.height };
            }),
          );
          tileset = atlas.tileset;
          tiles = new THREE.CanvasTexture(atlas.canvas);
          textures.push(tiles);
        }
      }
      const sets = new Map<string, THREE.Texture>();
      for (const set of payload.objectSets) {
        // A set whose image does not load is left out; the map still draws.
        const texture = await content.texture(set.url, progress).catch(() => undefined);
        progress?.step();
        if (!texture) continue;
        textures.push(texture);
        sets.set(set.key, texture);
      }
      return { mapId, hash: payload.hash, grid, payload, tileset, tiles, sets, textures };
    } catch (err) {
      for (const tex of textures) tex.dispose();
      throw err;
    }
  }

  /** The lane's ground at x: the highest foothold there (0 when there is none). */
  private laneZ(x: number): number {
    let z = 0;
    for (const f of this.sideLevel.footholds) {
      const surface = surfaceAt(f, x);
      if (surface !== null && surface > z) z = surface;
    }
    return z;
  }

  /** Puts the camera on a body at once (a map change, a teleport). */
  private snapCamera(at: { x: number; y: number }): void {
    this.deps.stage.view.snap({ x: at.x, y: at.y }, this.laneZ(at.x) + PLATFORMER_CAMERA.lookUp);
  }

  private disposeTextures(scene: LoadedMap): void {
    for (const tex of scene.textures) tex.dispose();
  }

  /** Puts a loaded map on screen in place of the current one: ground, objects and portals. */
  private showMap(scene: LoadedMap, withPortals: boolean): void {
    this.clearMap();
    const { stage } = this.deps;
    this.textures.push(...scene.textures);
    this.map = new MapView(scene.grid, scene.tileset, scene.tiles);
    stage.scene.add(this.map.group);
    // The side view of the lane, drawn in front of the map's tiles: what a body walks in
    // front of, seen by the low-offset platformer camera.
    stage.setSideView(this.sideLevel);
    this.placeObjects(scene);
    this.portals = withPortals ? (scene.payload.portals ?? []) : [];
    this.portalLayer = new PortalLayer(
      this.portals.map((p) => ({ ...p, z: surfaceZ(scene.grid, p.x, p.y) })),
    );
    stage.scene.add(this.portalLayer.group);
    this.current = { mapId: scene.mapId, hash: scene.hash, grid: scene.grid };
    // The camera stops at the map's edges (no grey past them).
    stage.view.bounds = { width: scene.grid.pixelWidth, height: scene.grid.pixelHeight };
    this.drawNodes();
    // The map's own look: its atmosphere and tilt-shift, the same on every device.
    const { map } = scene.payload;
    this.mapAtmosphere = map.atmosphere;
    stage.setAtmosphere(atmosphereFromData(map.atmosphere), this.map);
    setWeather((map.atmosphere as { weather?: Partial<WeatherData> } | undefined)?.weather);
    stage.setTiltShift(map.tilt_shift ? {} : null);
  }

  /** Draws the node rings of the map, or only turns the full and empty ones over. */
  private drawNodes(): void {
    const { stage } = this.deps;
    const grid = this.current?.grid;
    const nodes = this.craftingOn && grid ? this.nodeList : [];
    const layer = this.nodeLayer;
    if (layer && layer.size === nodes.length && layer.ids().every((id, i) => id === nodes[i]?.id)) {
      for (const n of nodes) layer.setReady(n.id, n.ready);
      return;
    }
    if (layer) {
      stage.scene.remove(layer.group);
      layer.dispose();
      this.nodeLayer = undefined;
    }
    if (!grid || nodes.length === 0) return;
    this.nodeLayer = new NodeLayer(
      nodes.map((n) => ({
        id: n.id,
        x: n.x,
        y: n.y,
        z: surfaceZ(grid, n.x, n.y),
        radius: n.radius,
        ready: n.ready,
      })),
    );
    stage.scene.add(this.nodeLayer.group);
  }

  /**
   * A dungeon event changed the fog of the copy (opening gap 3: Old Grin turns the lights
   * out), or put the map's own back (null). The rest of the map's look stays.
   */
  private setFog(fog: { color: string; density: number; ground: number } | null): void {
    const { stage } = this.deps;
    if (!this.map) return;
    const base = this.mapAtmosphere ?? {};
    const next = fog ? { ...base, fog: { ...base.fog, ...fog } } : base;
    stage.setAtmosphere(atmosphereFromData(next), this.map);
  }

  private clearMap(): void {
    const { stage } = this.deps;
    // What played on the old map's ground goes with it (B5.9b), and the talk (B6.6).
    this.fight.clear();
    useBoss.getState().clear();
    this.npcs.clear();
    this.events.clear();
    this.chat.bubbles.clear();
    this.eventDialogue.clear();
    for (const layer of this.objects) {
      stage.scene.remove(layer.group);
      layer.dispose();
    }
    this.objects = [];
    for (const tex of this.textures) tex.dispose();
    this.textures = [];
    this.objectCount = 0;
    if (this.map) {
      stage.scene.remove(this.map.group);
      this.map.dispose();
      this.map = undefined;
    }
    if (this.portalLayer) {
      stage.scene.remove(this.portalLayer.group);
      this.portalLayer.dispose();
      this.portalLayer = undefined;
    }
    this.portals = [];
    this.current = undefined;
    this.drawNodes();
    this.titleScene = undefined;
    this.setNearPortal(null);
    // The menus' backdrop draws without the last map's atmosphere or weather.
    stage.setAtmosphere(null);
    setWeather(null);
    setSceneWeather(null);
    stage.setTiltShift(null);
  }

  /** The player arrived on another map: load it behind a loading screen, then show it. */
  private async changeMap(
    link: Link,
    m: { mapId: number; x: number; y: number; mapHash: string },
  ): Promise<void> {
    if (this.link !== link) return;
    this.switching = true;
    // Through a portal, the loading screen names where it leads before the map is in.
    const portal = this.usedPortal?.target_map === m.mapId ? this.usedPortal : null;
    const region = portal?.target_name ? t(portal.target_name) : null;
    const progress = this.loadingScreen(m.mapId, region);
    try {
      const load = this.loadMap(m.mapId, m.mapHash, progress);
      const scene = await within(load, 30_000, 'Loading the map');
      // Left the world, or the connection changed, meanwhile.
      if (this.link !== link) {
        this.disposeTextures(scene);
        return;
      }
      this.showMap(scene, true);
      this.numbers.clear();
      link.movement?.setGrid(scene.grid);
      this.deps.stage.view.snap({ x: m.x, y: m.y });
      const world = game().world;
      if (world) game().set({ world: { ...world, mapId: m.mapId } });
    } catch (err) {
      this.notice((err as Error).message);
    } finally {
      this.switching = false;
      if (this.link === link) game().set({ loading: null });
    }
  }

  /** Uses the portal the player stands by (the HUD button or E). */
  usePortal(): void {
    const portal = this.nearPortal;
    if (!portal || !this.link || this.rejoin || this.switching) return;
    this.usedPortal = portal;
    this.link.client.send(usePortal, { portal: portal.id });
    this.link.client.flush();
  }

  private setNearPortal(portal: PortalInfo | null): void {
    if (portal?.id === this.nearPortal?.id) return;
    this.nearPortal = portal;
    const world = game().world;
    if (!world) return;
    game().set({
      world: {
        ...world,
        portal: portal && { id: portal.id, label: portal.label ? t(portal.label) : '' },
      },
    });
  }

  /** A short message on the HUD, such as a portal that refused the player. */
  private notice(text: string): void {
    const world = game().world;
    if (!world) return;
    game().set({ world: { ...world, notice: text } });
    setTimeout(() => {
      const now = game().world;
      if (now?.notice === text) game().set({ world: { ...now, notice: null } });
    }, 4000);
  }

  /**
   * The look to draw an entity with: its synced look, or a stand-in when the server sends
   * none, or (while paperdoll may still send it) undefined, so it is not drawn yet.
   */
  private lookFor(entity: number): Look | undefined {
    const synced = this.looks?.look(entity);
    const fitted = synced && this.library ? fitLook(synced, this.library) : null;
    if (fitted) return fitted;
    if (this.looks && !synced) {
      const since = this.waiting.get(entity) ?? this.clock;
      this.waiting.set(entity, since);
      if (this.clock - since < LOOK_WAIT_MS) return undefined;
    }
    return this.deps.looks.look(entity % 24);
  }

  /** Each drawn character's look as the server sent it, weapons included (tests, B6.2). */
  syncedLooks(): Record<number, Look | undefined> {
    const out: Record<number, Look | undefined> = {};
    for (const entity of this.drawn.keys()) out[entity] = this.looks?.look(entity);
    return out;
  }

  /**
   * What draws an entity (B5.9b): a monster by what mobs says it is (a paper doll, a whole
   * sheet, or a stand-in when its art is missing), waiting while its sheets load; anyone
   * else by its look (`lookFor`).
   */
  private bodyFor(entity: number): { look: Look } | { sheet: SheetDef } | undefined {
    // A map event (B6.8): drawn as a monster is when its page has a sprite; an object or
    // nothing is not drawn here (the events' own object layers draw objects).
    const event = this.events.body(entity, this.library);
    if (event !== null) {
      if (!event) return undefined;
      return 'standIn' in event ? { look: this.deps.looks.look(entity % 24) } : event;
    }
    // An NPC (B6.6): drawn as a monster is, and not at all while this player does not see it.
    const npc = this.npcs.body(entity, this.library);
    if (npc !== null) {
      if (!npc) return undefined;
      return 'standIn' in npc ? { look: this.deps.looks.look(entity % 24) } : npc;
    }
    const monster = this.fight.monsterBody(entity, this.library);
    if (monster)
      return 'standIn' in monster ? { look: this.deps.looks.look(entity % 24) } : monster;
    if (this.fight.isMonster(entity)) return undefined;
    const look = this.lookFor(entity);
    return look && { look };
  }

  /** An entity is drawn again from scratch on the next frame (its look changed kind). */
  private redraw(entity: number): void {
    const d = this.drawn.get(entity);
    if (!d) return;
    if (d.sheet) this.sheets?.remove(d.id);
    else this.characters?.remove(d.id);
    this.drawn.delete(entity);
  }

  /** The player's own character, facing down, on the equipment window's canvas. */
  /** Draws a look from a profile (B7.6b): standing, facing the viewer. */
  private paintLook(canvas: HTMLCanvasElement, look: LookData): boolean {
    const ctx = canvas.getContext('2d');
    if (!ctx || !this.library || !this.preset) return false;
    const fitted = fitLook(look, this.library);
    if (!fitted) return false;
    const raster = composeFrame(fitted, this.library, this.preset, 'idle', 'down', 0);
    canvas.width = raster.width;
    canvas.height = raster.height;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.pixels), raster.width), 0, 0);
    return true;
  }

  private paintSelf(canvas: HTMLCanvasElement): boolean {
    const you = this.movement?.you;
    const ctx = canvas.getContext('2d');
    if (!you || !ctx || !this.library || !this.preset) return false;
    const look = this.lookFor(you);
    if (!look) return false;
    const raster = composeFrame(look, this.library, this.preset, 'idle', 'down', 0);
    canvas.width = raster.width;
    canvas.height = raster.height;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.pixels), raster.width), 0, 0);
    return true;
  }

  /**
   * The player's own face, facing down: the head cropped from the same drawing as the
   * equipment window's (hat and hair included), a square of the frame's top middle.
   */
  private paintSelfHead(canvas: HTMLCanvasElement): boolean {
    const you = this.movement?.you;
    const ctx = canvas.getContext('2d');
    if (!you || !ctx || !this.library || !this.preset) return false;
    const look = this.lookFor(you);
    if (!look) return false;
    const raster = composeFrame(look, this.library, this.preset, 'idle', 'down', 0);
    const whole = document.createElement('canvas');
    whole.width = raster.width;
    whole.height = raster.pixels.length / 4 / raster.width;
    const wholeCtx = whole.getContext('2d');
    if (!wholeCtx) return false;
    wholeCtx.putImageData(new ImageData(new Uint8ClampedArray(raster.pixels), raster.width), 0, 0);
    // A 64 px frame holds the head in its top middle: about 28 px square from y = 8.
    const size = Math.round(raster.width * 0.44);
    canvas.width = size;
    canvas.height = size;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(
      whole,
      Math.round((raster.width - size) / 2),
      Math.round(raster.width * 0.1),
      size,
      size,
      0,
      0,
      size,
      size,
    );
    return true;
  }

  /**
   * Draws a speaker's own sprite on the dialogue box's canvas (owner, dialogue-portraits): the
   * first frame of its idle facing the player, from the LPC art (a whole sheet, or its paper
   * doll composed with the published sprite definition), at its own size; the box shows it
   * larger. False while the art is not in.
   */
  private paintPortrait(canvas: HTMLCanvasElement, speaker: DialogueSpeaker): boolean {
    const body = this.npcs.bodyOfText(speaker.look, this.library);
    const ctx = canvas.getContext('2d');
    if (!body || !ctx) return false;
    if ('sheet' in body) {
      const s = body.sheet;
      const idle = s.animations['idle'] ?? Object.values(s.animations)[0];
      const image = s.texture.image as CanvasImageSource | undefined;
      if (!idle || !image) return false;
      canvas.width = s.frame;
      canvas.height = s.frame;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, s.frame, s.frame);
      ctx.drawImage(
        image,
        idle.start * s.frame,
        s.rows.down * s.frame,
        s.frame,
        s.frame,
        0,
        0,
        s.frame,
        s.frame,
      );
      return true;
    }
    if (!this.library || !this.preset) return false;
    const look = 'look' in body ? body.look : this.deps.looks.look(speaker.entity % 24);
    const raster = composeFrame(look, this.library, this.preset, 'idle', 'down', 0);
    canvas.width = raster.width;
    canvas.height = raster.height;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.pixels), raster.width), 0, 0);
    return true;
  }

  /**
   * The context key (`interact`, E by default): the nearest of the NPC in talk range, the
   * map event the action key reaches (B6.8) and the portal the player stands by is used.
   * While a dialogue shows, it turns the page.
   */
  private interact(): void {
    // While the dialogue box shows, the key reads on (Next), as MapleStory's does.
    if (dialogue.current()) {
      dialogue.next();
      return;
    }
    const pick = this.pickContext();
    if (pick.kind === 'node') useCrafting.getState().gather();
    else if (pick.kind === 'npc') this.npcs.talkTo(pick.entity);
    else if (pick.kind === 'event') this.events.act(pick.entity);
    else if (pick.kind === 'portal') this.usePortal();
  }

  /**
   * What the context key would use now (B5.9h): the nearest of the gathering node, the NPC,
   * the map event and the portal. The key and the phone's round button both ask here.
   */
  private pickContext(): ContextPick {
    const self = this.movement?.self();
    const npc = self && !this.switching ? this.npcs.nearest(self.x, self.y) : undefined;
    const event = self && !this.switching ? this.events.nearest(self.x, self.y) : undefined;
    const portal = this.nearPortal;
    const toPortal = portal && self ? Math.hypot(self.x - portal.x, self.y - portal.y) : Infinity;
    // A gathering node in reach (B6.10) goes before a portal that is farther.
    const node = this.craftingOn && !this.switching ? useCrafting.getState().near : null;
    if (
      node &&
      node.ready &&
      node.distance < toPortal &&
      node.distance < (event?.distance ?? Infinity) &&
      (!npc || node.distance < npc.distance)
    ) {
      return { kind: 'node' };
    }
    if (npc && npc.distance <= (event?.distance ?? Infinity) && npc.distance < toPortal) {
      return { kind: 'npc', entity: npc.entity };
    }
    if (event && event.distance < toPortal) return { kind: 'event', entity: event.entity };
    if (portal) return { kind: 'portal' };
    return { kind: 'none' };
  }

  /** Tells the HUD what the context key would use (changes only). */
  private publishContext(): void {
    const pick = this.pickContext();
    const was = useContextPick.getState().pick;
    const entity = 'entity' in pick ? pick.entity : 0;
    const wasEntity = 'entity' in was ? was.entity : 0;
    if (pick.kind !== was.kind || entity !== wasEntity) useContextPick.setState({ pick });
  }

  /** For tests and debugging: the look each drawn entity is drawn with. */
  drawnLooks(): Record<number, Look | undefined> {
    const out: Record<number, Look | undefined> = {};
    for (const [entity, d] of this.drawn) {
      out[entity] = d.sheet ? undefined : this.characters?.shownLook(d.id);
    }
    return out;
  }

  /**
   * For tests and debugging: how each drawn entity is drawn (`doll` or `sheet`), the
   * animation it plays, and its opacity and colour as the layer draws them (B5.9b).
   */
  drawnBodies(): Record<number, DrawnBody> {
    const out: Record<number, DrawnBody> = {};
    for (const [entity, d] of this.drawn) {
      const c = d.sheet ? this.sheets?.get(d.id) : this.characters?.get(d.id);
      out[entity] = {
        kind: d.sheet ? 'sheet' : 'doll',
        // A sheet's death plays apart from its animations.
        animation: c && 'dying' in c && c.dying ? 'die' : c?.animation,
        opacity: c?.opacity ?? 1,
        sunk: c && 'sunk' in c ? c.sunk : 0,
        fade: c && 'fade' in c ? c.fade : 1,
        tint: c?.tint ? { ...c.tint } : undefined,
        ...(d.look && { look: d.look }),
      };
    }
    return out;
  }

  /** A character no longer in the snapshot leaves the screen. */
  private readonly dropUnseen = (d: { id: number; sheet: boolean }, entity: number): void => {
    if (this.seen.has(entity) || this.seenMonsters.has(entity)) return;
    if (d.sheet) this.sheets?.remove(d.id);
    else this.characters?.remove(d.id);
    this.drawn.delete(entity);
    this.looks?.forget(entity);
    this.fight.forget(entity);
  };

  /** A character that left before its look came stops waiting for it. */
  private readonly forgetUnseen = (_since: number, entity: number): void => {
    if (!this.seen.has(entity) && !this.seenMonsters.has(entity)) this.waiting.delete(entity);
  };

  private dropCharacters(): void {
    // What the fight knows stays: a rejoin's new connection may have told it already, and
    // the sweep forgets the rest.
    for (const d of this.drawn.values()) {
      if (d.sheet) this.sheets?.remove(d.id);
      else this.characters?.remove(d.id);
    }
    this.drawn.clear();
    this.waiting.clear();
  }

  /** The portal the player stands in, if any (a loop: called every frame). */
  private portalAt(x: number, y: number): PortalInfo | null {
    for (const p of this.portals) if (Math.hypot(x - p.x, y - p.y) <= p.radius) return p;
    return null;
  }

  /** One frame: input in, positions out. */
  update(dtMs: number): void {
    // A new connection's movement client takes over once it has heard from the server.
    if (this.nextMovement?.you !== undefined) {
      this.movement = this.nextMovement;
      this.nextMovement = undefined;
    }
    const { movement, characters } = this;
    if (!movement || !characters) return;
    this.clock += dtMs;
    // While away the character stands still, as the server keeps it (phone-interruptions).
    const live = this.rejoin === undefined && movement === this.link?.movement;
    // The dead lie still until they wake up (B5.9); the server holds them too.
    const still = this.switching || !live || useHud.getState().dead;
    const move = still ? STILL : this.deps.input.move();
    // Side view: x walks, up/down take hold of a rope and drop through a plate, and the
    // jump is a press, spent on the frame it arrives.
    const jump = !still && this.jumpQueued;
    this.jumpQueued = false;
    const up = !still && move.y < -0.5;
    const down = !still && move.y > 0.5;
    // Facing is left or right only in the side view; standing still keeps the last one.
    if (move.x !== 0) this.facing = move.x > 0 ? 3 : 1;
    if (move.x !== 0 || jump || up || down) {
      movement.input(move.x, this.facing, dtMs, { jump, up, down });
    }
    this.sinceFlush += dtMs;
    if (this.sinceFlush >= this.tickMs) {
      this.sinceFlush = 0;
      if (live) movement.flush();
    }

    const seen = this.seen;
    seen.clear();
    this.seenMonsters.clear();
    // Drawn characters still in the snapshot.
    let kept = 0;
    for (const entity of movement.entities()) {
      const own = entity === movement.you;
      const at = own ? movement.self() : movement.remote(entity);
      if (!at) continue;
      // Monsters, NPCs and events are kept apart: they are not players nearby (B5.9b, B6.6,
      // B6.8).
      (this.fight.isMonster(entity) || this.npcs.isNpc(entity) || this.events.isEvent(entity)
        ? this.seenMonsters
        : seen
      ).add(entity);
      const facing = own ? this.facing : ((at as { facing?: number }).facing ?? 2);
      const direction = DIRECTIONS[facing] ?? 'down';
      const was = this.drawn.get(entity);
      if (!was) {
        const body = this.bodyFor(entity);
        if (!body) continue;
        this.waiting.delete(entity);
        const placed = { x: at.x, y: at.y, z: at.z, direction, animation: 'idle' };
        // The sheet layer is made with the characters' (makeCharacters).
        const sheet = 'sheet' in body;
        const id =
          'sheet' in body
            ? this.sheets!.add({ sheet: body.sheet, ...placed })
            : characters.add({ look: body.look, ...placed });
        this.drawn.set(entity, {
          id,
          x: at.x,
          y: at.y,
          z: at.z,
          sheet,
          ...('look' in body && { look: body.look }),
        });
        kept++;
        continue;
      }
      kept++;
      const walking = Math.hypot(at.x - was.x, at.y - was.y) > 0.05;
      const step = this.step;
      step.x = at.x;
      step.y = at.y;
      step.z = at.z;
      step.direction = direction;
      // Attacks, casts, flinches, deaths, blinks and status colours (B5.9b).
      this.fight.pose(entity, walking, was.sheet, step);
      // An NPC that stands plays the idle animation of its placement.
      if (!walking && step.animation === 'idle') {
        const idle = this.npcs.idleOf(entity, this.hasAnimation);
        if (idle) step.animation = idle;
      }
      if (was.sheet) this.sheets!.set(was.id, step);
      else characters.set(was.id, step);
      was.x = at.x;
      was.y = at.y;
      was.z = at.z;
      if (own) {
        // The camera looks up from the feet, so the lane sits low in the frame.
        this.deps.stage.view.follow(at, this.laneZ(at.x) + PLATFORMER_CAMERA.lookUp);
        // A building between the camera and the player is cut away (B2.18); a flat
        // overhead roof over the player fades (design 3.2).
        this.map?.updateCutaway(at, at.z, this.deps.stage.view.settings.pitch, dtMs / 1000);
        this.map?.updateOverheadFade(at, dtMs / 1000);
        this.link?.audio.setListener(at.x, at.y);
        this.setNearPortal(this.switching || !live ? null : this.portalAt(at.x, at.y));
        if (this.switching || !live) clearCoords();
        else setCoords(at.x, at.y, this.current?.grid.size.tileSize ?? 32);
        // The gathering node in reach offers the context button too (B6.10).
        if (this.craftingOn)
          useCrafting.getState().track(this.switching || !live ? -1e9 : at.x, at.y);
      }
    }
    // Walked with callbacks made once, and only when someone left: no iterators per frame.
    if (this.drawn.size > kept) this.drawn.forEach(this.dropUnseen);
    if (this.waiting.size > 0) this.waiting.forEach(this.forgetUnseen);
    // The fight on screen (B5.9b): effects, shake, name tags and HP bars.
    this.fight.target = this.targeting.current?.target ?? 0;
    this.fight.update(dtMs, window.innerWidth, window.innerHeight);
    // NPCs' name tags and markers, and the one the context key would speak to (B6.6).
    this.npcs.update(
      window.innerWidth,
      window.innerHeight,
      live && !this.switching ? movement.self() : undefined,
    );
    // Map events' objects, the prediction's obstacles and the one the key would use (B6.8).
    this.events.update(live && !this.switching ? movement.self() : undefined);
    // What the context key would use, for the phone's round button (B5.9h).
    this.publishContext();
    // Speech bubbles over whoever spoke on the map (B7.3).
    this.chat.update(window.innerWidth, window.innerHeight, this.whereDrawn);
    // The arrow to the next quest target (B8.19).
    this.questArrow.update(
      window.innerWidth,
      window.innerHeight,
      live && !this.switching ? movement.self() : undefined,
      this.current?.mapId ?? 0,
    );
    // Party members' names and HP bars over their heads (B7.5).
    this.party.update(window.innerWidth, window.innerHeight);
    // Every player's name under their feet, and the player menu's upkeep (B7.6b).
    this.players.update(window.innerWidth, window.innerHeight);
    // The side's name over every body that has one (B8.1).
    this.factions.update(window.innerWidth, window.innerHeight);
    this.sweepIn -= dtMs;
    if (this.sweepIn <= 0) {
      this.sweepIn = 1000;
      this.fight.sweep(this.onScreen);
      this.npcs.sweep(this.onScreen);
      this.events.sweep(this.onScreen);
    }
    this.sheets?.update(dtMs);
    characters.update(dtMs);
    if (this.portalLayer) {
      // As the sparks are sized (fight.ts): the window's height in drawing pixels. The
      // renderer is not always there yet (a page still starting), so the pixel ratio falls
      // back to the screen's.
      const ratio = this.deps.stage.renderer?.getPixelRatio() ?? window.devicePixelRatio ?? 1;
      this.portalLayer.setScale(window.innerHeight * ratio, this.deps.stage.view.settings.fov);
      this.portalLayer.update(dtMs);
    }
    this.nodeLayer?.update(dtMs);
    this.targeting.update(dtMs, this.drawn);
    if (live) this.hud.update();
    this.numbers.update(dtMs, window.innerWidth, window.innerHeight);
    this.ground.update(dtMs, live && !this.switching ? movement.self() : undefined);
    const others = Math.max(0, seen.size - 1);
    const world = game().world;
    if (world && world.others !== others) game().set({ world: { ...world, others } });
  }

  /** The map's trees, rocks and props from its object sets (B4.5b), standing on the ground. */
  private placeObjects(scene: LoadedMap): void {
    const pitch = this.deps.stage.view.settings.pitch;
    const { grid, payload } = scene;
    for (const set of payload.objectSets) {
      const texture = scene.sets.get(set.key);
      if (!texture) continue;
      const atlas = objectAtlasFromData(set);
      const layer = new ObjectLayer(atlas, texture, pitch, grid.size.tileSize);
      for (const o of payload.objects) {
        if (o.set !== set.key || !atlas.objects[o.object]) continue;
        layer.add(o.object, o.x, o.y, surfaceZ(grid, o.x, o.y));
        this.objectCount++;
      }
      this.deps.stage.scene.add(layer.group);
      this.objects.push(layer);
    }
  }

  /** Closes the connection in use without touching the scene. */
  private closeLink(): void {
    const link = this.link;
    this.link = undefined;
    link?.client.close();
  }

  /** Ends play: the connection closes, the map and characters go, the menus' scene returns. */
  leave(): void {
    this.leaving = true;
    this.rejoin?.cancel();
    this.rejoin = undefined;
    this.token = '';
    this.deps.notes.remove(NOTE);
    this.stopInteract?.();
    this.stopInteract = undefined;
    this.stopJump?.();
    this.stopJump = undefined;
    this.targeting.unbind();
    this.targeting.use(undefined);
    useInventory.getState().use(undefined);
    useShops.getState().use(undefined);
    useCrafting.getState().use(undefined);
    this.stopNodes?.();
    this.stopNodes = undefined;
    this.nodeList = [];
    this.drawNodes();
    useMail.getState().use(undefined);
    useScrolls.getState().use(undefined);
    useQuests.getState().use(undefined);
    this.stopQuestArrow?.();
    this.stopQuestArrow = undefined;
    this.questArrow.point(null);
    this.stopTargetPanel?.();
    this.stopTargetPanel = undefined;
    this.stopUseNotes?.();
    this.stopUseNotes = undefined;
    this.hud.setItemUse(undefined);
    this.hud.reset();
    this.ground.reset();
    useHints.getState().clear();
    this.stopBoss?.();
    this.stopBoss = undefined;
    useBoss.getState().clear();
    useDungeon.getState().clear();
    this.npcs.reset();
    this.events.reset();
    this.chat.reset();
    this.eventDialogue.use(undefined);
    this.party.reset();
    this.players.reset();
    this.friends.reset();
    this.pvp.reset();
    this.guild.reset();
    this.trade.reset();
    this.auction.reset();
    this.cash.reset();
    this.wanted.reset();
    this.hotTime.reset();
    this.titles.reset();
    this.seasonPass.reset();
    this.pets.reset();
    this.factions.reset();
    resetPlayerWindows();
    this.targeting.onPick = undefined;
    this.targeting.onMenu = undefined;
    this.targeting.pickExtra = undefined;
    this.closeLink();
    this.clearMap();
    this.movement = undefined;
    this.nextMovement = undefined;
    this.looks = undefined;
    this.library = undefined;
    this.switching = false;
    this.usedPortal = null;
    this.drawn.clear();
    this.waiting.clear();
    // The fight forgets everything (B5.9b).
    this.fight.reset();
    const { stage } = this.deps;
    if (this.characters) {
      stage.scene.remove(this.characters.group);
      this.characters.dispose();
      this.characters = undefined;
    }
    if (this.sheets) {
      stage.scene.remove(this.sheets.group);
      this.sheets.dispose();
      this.sheets = undefined;
    }
    game().set({ loading: null });
    this.deps.backdrop.visible = true;
    this.deps.audio.music([], { crossfadeMs: 1000, shuffle: false });
    // The title map again, from the device.
    void this.showTitle(this.title);
  }
}

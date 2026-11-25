import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

const fact = c.object({ key: c.string, value: c.string });

/**
 * One player on the map as the name tags and the player menu need them. `facts` are small
 * labelled values other modules add (`party`: the party's id, `guild`: the guild's name);
 * the menu reads them to see which actions apply.
 */
const entry = c.object({
  character: c.u32,
  entity: c.u32,
  name: c.string,
  level: c.u16,
  facts: c.array(fact),
  /**
   * How the tag looks for this player: only colours, picture keys and badge ids, never who
   * the player is. `text` and `box` are a staff role's colours ('' for a plain player);
   * `frame` and `frameColor` are a worn label ring's picture and colour ('' for none);
   * `badges` are ids modules gave (honor rank, ...), read by the client's badge registry.
   */
  text: c.string,
  box: c.string,
  frame: c.string,
  frameColor: c.string,
  badges: c.array(c.string),
});

export type RosterEntry = CodecType<typeof entry>;

/**
 * The players on the viewer's map (the viewer too): `full` replaces the whole list (sent on
 * arriving on a map), otherwise `set` adds or changes entries and `gone` lists characters
 * that left the map or the world.
 */
export const rosterMessage = defineMessage(
  'players.roster',
  c.object({
    full: c.bool,
    set: c.array(entry),
    gone: c.array(c.u32),
  }),
  { direction: 'server' },
);

/** What name tags look like in this game (the editor's settings), sent as the player enters. */
export interface StyleView {
  colors: { self: string; other: string; party: string; friend: string; guild: string };
  textSize: number;
  boxColor: string;
  boxOpacity: number;
  showLevel: boolean;
  showGuild: boolean;
  /** What each kind shows until the player says otherwise (the settings window). */
  defaults: { mine: boolean; others: boolean; monsters: boolean; badges: boolean };
  /** Badges on for the whole game. */
  badgesOn: boolean;
  /** How the game wants a badge drawn (editor), by id. */
  badges: { id: string; label: string; text: string; icon: string; color: string }[];
}

/** The tag look as JSON in one string (it is small, and it changes rarely). */
export const styleMessage = defineMessage('players.style', c.object({ json: c.string }), {
  direction: 'server',
});

/** Ask for a player's profile. The server answers with `players.profile`. */
export const askProfile = defineMessage('players.profile-ask', c.object({ character: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

/** The player lets others see their worn gear, or not (on by default). */
export const shareGear = defineMessage('players.share-gear', c.object({ on: c.bool }), {
  direction: 'client',
  rateLimit: { perSecond: 1, burst: 3 },
});

/** One worn item: the item's own name and picture, so the viewer needs no item list. */
const gear = c.object({
  slot: c.string,
  item: c.u32,
  name: c.string,
  icon: c.string,
  part: c.string,
  grade: c.string,
  upgrades: c.u16,
});

/**
 * A profile, or why there is none (`ok` false and a string key). It never holds private
 * data: no account, email, gold or bag. `look` is paperdoll's wire form; `gear` is empty
 * and `gearShared` false when the player keeps their gear to themselves.
 */
export const profileMessage = defineMessage(
  'players.profile',
  c.object({
    character: c.u32,
    ok: c.bool,
    messageKey: c.string,
    name: c.string,
    level: c.u16,
    job: c.string,
    facts: c.array(fact),
    look: c.array(c.object({ layer: c.u8, part: c.string, palette: c.string })),
    gearShared: c.bool,
    gear: c.array(gear),
  }),
  { direction: 'server' },
);

export type ProfileView = CodecType<typeof profileMessage.codec>;

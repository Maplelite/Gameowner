import { create } from 'zustand';
import {
  NO_GUILD,
  type GuildCenterView,
  type GuildClient,
  type GuildNotice,
  type GuildStateView,
  type HeldGuildInvite,
} from '@mmorpg/module-guilds/client';
import { t } from './api.js';
import { playerActions } from './player-menu.js';

interface GuildUi {
  /** The connection's guild client; undefined without the guilds module. */
  client: GuildClient | undefined;
  state: GuildStateView;
  invites: HeldGuildInvite[];
  /** The guild window is open (G on a computer, the Guild entry in the menu). */
  open: boolean;
  toggle(open?: boolean): void;
  /** The symbol editor is open (b77i). */
  symbolOpen: boolean;
  drawSymbol(open: boolean): void;
  /** The Guild Center's window (owner, 18 November). */
  center: GuildCenterView;
}

/** The guild window's state (B7.7, b77b), apart from the other screens' stores. */
export const useGuild = create<GuildUi>((set, get) => ({
  client: undefined,
  state: NO_GUILD,
  invites: [],
  open: false,
  symbolOpen: false,
  center: { open: false, guilds: [] },
  drawSymbol: (open) => set({ symbolOpen: open && !!get().client && get().state.symbols }),
  // Nothing opens while guilds are missing or off.
  toggle: (open) => {
    const next = open ?? !get().open;
    set({ open: next && !!get().client && get().state.on });
  },
}));

/** A notice's text: its string key with the parameters. */
export function guildNoticeText(n: GuildNotice): string {
  return t(n.messageKey, n.params);
}

/**
 * The player's guild on screen (B7.7, b77b): the window's state (`useGuild`), the notices
 * as HUD lines (the server sends one only for a refusal or when chat is off, so nothing
 * shows twice) and Guild invite in the player menu. The server decides everything.
 */
export class Guild {
  private client: GuildClient | undefined;
  private readonly stops: (() => void)[] = [];
  private you = 0;
  /** Notices shown (tests, debugging). */
  readonly counts = { notices: 0 };

  constructor(private readonly notice: (text: string) => void) {
    playerActions.add({
      id: 'guilds.invite',
      label: 'guilds.menu.invite',
      order: 45,
      applies: (p) =>
        !!this.client && this.client.mayInvite(this.you) && p.facts.guild === undefined,
      run: (p) => this.client?.invite(p.name),
    });
  }

  /** The player's own character id. */
  setYou(characterId: number): void {
    this.you = characterId;
  }

  /** The connection's guild client (a rejoin brings a new one); undefined: no guilds. */
  use(client: GuildClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    this.client = client;
    useGuild.setState({ client, state: client?.state ?? NO_GUILD, invites: client?.live() ?? [] });
    if (!client) return;
    this.stops.push(
      client.onState((state) =>
        useGuild.setState((g) => ({
          state,
          open: g.open && state.on,
          // The editor stands alone (a phone shows one window at a time).
          symbolOpen: g.symbolOpen && state.on && state.symbols && state.id !== 0,
        })),
      ),
      client.onInvites((invites) => useGuild.setState({ invites })),
      client.onCenter((center) => useGuild.setState({ center })),
      client.onNotice((n) => {
        this.counts.notices++;
        this.notice(guildNoticeText(n));
      }),
    );
  }

  /** Play ended: the window empties. */
  reset(): void {
    this.use(undefined);
    useGuild.setState({
      open: false,
      state: NO_GUILD,
      invites: [],
      center: { open: false, guilds: [] },
    });
  }
}

/** Symbols as picture URLs by hash (16x16 RGBA drawn by players, upscaled only by CSS). */
const symbolUrls = new Map<string, string>();

/** A guild symbol's picture URL by hash; '' until the pixels arrive (asked once). */
export function symbolUrl(hash: string | undefined): string {
  if (!hash) return '';
  const have = symbolUrls.get(hash);
  if (have !== undefined) return have;
  const client = useGuild.getState().client;
  const b64 = client?.symbolOf(hash) ?? '';
  if (!b64) return '';
  const url = pixelsUrl(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
  symbolUrls.set(hash, url);
  return url;
}

/** 16x16 RGBA pixels as a PNG data URL. */
export function pixelsUrl(px: Uint8Array): string {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const g = canvas.getContext('2d');
  if (!g) return '';
  g.putImageData(new ImageData(new Uint8ClampedArray(px), 16, 16), 0, 0);
  return canvas.toDataURL('image/png');
}

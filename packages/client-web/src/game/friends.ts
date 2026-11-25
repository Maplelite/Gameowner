import { create } from 'zustand';
import type { FriendClient, FriendNotice, FriendsStateView } from '@mmorpg/module-friends/client';
import { t } from './api.js';
import { playerActions, playerTones } from './player-menu.js';

interface FriendsUi {
  /** The connection's friends client; undefined without the friends module. */
  client: FriendClient | undefined;
  state: FriendsStateView;
  /** The friends window is open (B on a computer, the menu on a phone). */
  open: boolean;
  toggle(open?: boolean): void;
}

const NONE: FriendsStateView = {
  capacity: 0,
  groupNameLength: 20,
  noteLength: 60,
  friends: [],
  asked: [],
  sent: [],
  blocked: [],
};

/** The friends window's state (B7.4), apart from the other screens' stores. */
export const useFriends = create<FriendsUi>((set, get) => ({
  client: undefined,
  state: NONE,
  open: false,
  toggle: (open) => set({ open: open ?? !get().open }),
}));

/** A notice's text: its string key with the parameters. */
export function noticeText(n: FriendNotice): string {
  return t(n.messageKey, n.params);
}

/**
 * The player's friends on screen (B7.4): the window's state (`useFriends`) and the notices as
 * HUD lines. The server decides everything and tells a friend's state to friends only.
 */
export class Friends {
  private client: FriendClient | undefined;
  private readonly stops: (() => void)[] = [];
  /** Notices shown (tests, debugging). */
  readonly counts = { notices: 0 };

  constructor(private readonly notice: (text: string) => void) {
    // The player menu's friend entries and the friends' name colour (B7.6b): this module adds
    // its own; the menu names none. They apply from what the friend list says; the server
    // checks every action again.
    const known = (id: number) => {
      const s = useFriends.getState().state;
      return {
        friend: s.friends.some((f) => f.id === id),
        sent: s.sent.some((p) => p.id === id),
        blocked: s.blocked.some((p) => p.id === id),
      };
    };
    const on = () => this.client !== undefined;
    playerActions.add({
      id: 'friends.add',
      label: 'friends.menu.add',
      order: 30,
      applies: (p) => on() && !Object.values(known(p.character)).some(Boolean),
      run: (p) => this.client?.request(p.name),
    });
    playerActions.add({
      id: 'friends.remove',
      label: 'friends.menu.remove',
      order: 31,
      applies: (p) => on() && known(p.character).friend,
      run: (p) => this.client?.remove(p.character),
    });
    playerActions.add({
      id: 'friends.block',
      label: 'friends.menu.block',
      order: 90,
      applies: (p) => on() && !known(p.character).blocked,
      run: (p) => this.client?.block(p.name),
    });
    playerActions.add({
      id: 'friends.unblock',
      label: 'friends.menu.unblock',
      order: 91,
      applies: (p) => on() && known(p.character).blocked,
      run: (p) => this.client?.unblock(p.character),
    });
    playerTones.add({
      id: 'friends',
      order: 20,
      colorOf: (p) => (on() && known(p.character).friend ? 'friend' : undefined),
    });
  }

  /** The connection's friends client (a rejoin brings a new one); undefined: no friends. */
  use(client: FriendClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    this.client = client;
    useFriends.setState({ client, state: client?.state ?? NONE });
    if (!client) return;
    this.stops.push(
      client.onState((state) => useFriends.setState({ state })),
      client.onNotice((n) => {
        this.counts.notices++;
        this.notice(noticeText(n));
      }),
    );
  }

  /** Play ended: the window empties. */
  reset(): void {
    this.use(undefined);
    useFriends.setState({ open: false, state: NONE });
  }
}

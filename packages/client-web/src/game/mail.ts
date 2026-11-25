import { create } from 'zustand';
import type { MailClient, MailState } from '@mmorpg/module-mail/client';

/** The mailbox window's tabs. */
export type MailTab = 'inbox' | 'write';

/** One bag stack picked to go in a mail. */
export interface Pick {
  tab: string;
  slot: number;
  quantity: number;
}

/** A mail being written. */
export interface Draft {
  to: string;
  subject: string;
  body: string;
  gold: string;
  attach: Pick[];
}

export const EMPTY_DRAFT: Draft = { to: '', subject: '', body: '', gold: '', attach: [] };

interface MailUi {
  /** The connection's mail client; undefined out of the world or without mail. */
  client: MailClient | undefined;
  /** What the server last said the mailbox holds. */
  state: MailState | undefined;
  tab: MailTab;
  /** The mail open for reading. */
  selected: number | null;
  draft: Draft;
  use(client: MailClient | undefined): void;
  setTab(tab: MailTab): void;
  select(id: number | null): void;
  edit(draft: Partial<Draft>): void;
}

let stop: (() => void) | undefined;

/** The mailbox window's state (B6.4), apart from the other screens' stores. */
export const useMail = create<MailUi>((set, get) => ({
  client: undefined,
  state: undefined,
  tab: 'inbox',
  selected: null,
  draft: EMPTY_DRAFT,
  use(client) {
    if (get().client === client) return;
    stop?.();
    stop = client?.onChange((state) => {
      const was = get().state;
      // A mailbox that opens starts on its inbox; one that sent a mail clears the form.
      if (state.open && !was?.open) set({ tab: 'inbox', selected: null });
      if (state.done?.kind === 'sent' && state.done.at !== was?.done?.at) {
        set({ draft: EMPTY_DRAFT, tab: 'inbox' });
      }
      set({ state });
    });
    set({ client, state: client?.current, tab: 'inbox', selected: null, draft: EMPTY_DRAFT });
  },
  setTab(tab) {
    set({ tab });
  },
  select(selected) {
    set({ selected });
  },
  edit(draft) {
    set({ draft: { ...get().draft, ...draft } });
  },
}));

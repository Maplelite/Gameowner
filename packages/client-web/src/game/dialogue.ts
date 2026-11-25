import { create } from 'zustand';

/** One answer the player can pick on a page (a role button, or an event's choice). */
export interface DialogueChoice {
  id: string;
  label: string;
}

/** One page of the dialogue box: its text, and the choices under it (none: Next or Close). */
export interface DialoguePage {
  text: string;
  choices: DialogueChoice[];
  /** A scene's words: large, over the whole screen, with no box (events' narration). */
  narration?: boolean;
  /** A number to enter on this page (an event's Input Number); `submit` hears it. */
  input?: { min: number; max: number; initial: number };
}

/**
 * Who speaks: the entity whose own sprite is drawn larger beside the text (owner,
 * dialogue-portraits: MapleStory style, no extra art), its name, and its look (`sprite`
 * text: `sheet:<name>`, paper-doll layers, or empty for a stand-in).
 */
export interface DialogueSpeaker {
  entity: number;
  name: string;
  look: string;
}

/** What the box shows now. `id` grows with each new dialogue, so a late answer is told apart. */
export interface DialogueView {
  id: number;
  speaker: DialogueSpeaker | null;
  pages: DialoguePage[];
  page: number;
  /** The opener wants to hear Next on the last page (`done`): the box offers it. */
  canContinue: boolean;
}

/** Why the box closed: the player closed it (Close, Escape), or the game did. */
export type CloseReason = 'player' | 'game';

/** What the opener hears back. */
export interface DialogueHandlers {
  /** A choice of the page was picked; the box stays as it is unless the handler moves it. */
  choose?(id: string, page: number): void;
  /** Next on the last page (one with no choices). The box closes unless this is set. */
  done?(): void;
  /** A number was entered on a page with an input. */
  submit?(value: number, page: number): void;
  /** The box closed (once), for any reason. */
  closed?(by: CloseReason): void;
}

interface DialogueState {
  view: DialogueView | null;
}

/** The dialogue box's state (B6.6): only the box redraws on it. */
export const useDialogue = create<DialogueState>(() => ({ view: null }));

let handlers: DialogueHandlers = {};
let lastId = 0;

/** A text split into pages at blank lines (a greeting's "Next"). Blank text is one empty page. */
export function pagesOf(text: string): string[] {
  const pages = text
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  return pages.length > 0 ? pages : [''];
}

/**
 * The dialogue box (B6.6), the base the event blocks build on (B6.8, B6.9): pages of text,
 * choices on a page, Next, Close. One dialogue shows at a time; a new one replaces the old,
 * whose `closed` hears `game`. The server decides what is said; this only shows it and
 * reports the player's picks to the opener.
 */
export const dialogue = {
  /** Shows a dialogue from its first page; gives its id. */
  show(speaker: DialogueSpeaker | null, pages: DialoguePage[], on: DialogueHandlers = {}): number {
    if (useDialogue.getState().view) dialogue.close('game');
    handlers = on;
    const id = ++lastId;
    const shown = pages.length > 0 ? pages : [{ text: '', choices: [] }];
    useDialogue.setState({
      view: { id, speaker, pages: shown, page: 0, canContinue: on.done !== undefined },
    });
    return id;
  },

  /** More pages for the dialogue `id` (an event's next message): shown after the ones it has. */
  add(id: number, pages: DialoguePage[]): void {
    const view = useDialogue.getState().view;
    if (!view || view.id !== id || pages.length === 0) return;
    useDialogue.setState({ view: { ...view, pages: [...view.pages, ...pages] } });
  },

  /** Goes to page `index` of the dialogue `id` (an event moving the talk on). */
  goTo(id: number, index: number): void {
    const view = useDialogue.getState().view;
    if (!view || view.id !== id || index < 0 || index >= view.pages.length) return;
    useDialogue.setState({ view: { ...view, page: index } });
  },

  /** Next: the next page, or after the last one `done` (the box closes without a handler). */
  next(): void {
    const view = useDialogue.getState().view;
    if (!view) return;
    const page = view.pages[view.page];
    if (page && page.choices.length > 0) return;
    if (view.page < view.pages.length - 1) {
      useDialogue.setState({ view: { ...view, page: view.page + 1 } });
      return;
    }
    if (handlers.done) handlers.done();
    else dialogue.close('player');
  },

  /** Back a page (none before the first). */
  back(): void {
    const view = useDialogue.getState().view;
    if (view && view.page > 0) useDialogue.setState({ view: { ...view, page: view.page - 1 } });
  },

  /** The player picked a choice of the page shown. */
  choose(id: string): void {
    const view = useDialogue.getState().view;
    const page = view?.pages[view.page];
    if (!view || !page?.choices.some((c) => c.id === id)) return;
    handlers.choose?.(id, view.page);
  },

  /** The player entered a number on the page shown (clamped to the page's range). */
  submit(value: number): void {
    const view = useDialogue.getState().view;
    const input = view?.pages[view.page]?.input;
    if (!view || !input || !Number.isFinite(value)) return;
    const n = Math.min(input.max, Math.max(input.min, Math.trunc(value)));
    handlers.submit?.(n, view.page);
  },

  /** Closes the box; its opener hears why, once. */
  close(by: CloseReason = 'player'): void {
    if (!useDialogue.getState().view) return;
    const on = handlers;
    handlers = {};
    useDialogue.setState({ view: null });
    on.closed?.(by);
  },

  /** The dialogue showing now, or null. */
  current(): DialogueView | null {
    return useDialogue.getState().view;
  },
};

/**
 * Draws a speaker's own sprite on the box's canvas (LiveWorld sets it once the art is in):
 * true when it drew. Until then the box shows the text alone.
 */
let painter: ((canvas: HTMLCanvasElement, speaker: DialogueSpeaker) => boolean) | undefined;

export function setPortraitPainter(fn: typeof painter): void {
  painter = fn;
}

export function paintPortrait(canvas: HTMLCanvasElement, speaker: DialogueSpeaker): boolean {
  return painter?.(canvas, speaker) ?? false;
}

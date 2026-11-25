import { endScene, showScreenEffect } from '../ui/ScreenEffect.js';
import type { EventClient, EventDialog } from '@mmorpg/module-events/client';
import { t } from './api.js';
import { dialogue, type DialoguePage, type DialogueSpeaker } from './dialogue.js';

/** What the world can tell of an entity that speaks: its own name and sprite. */
export interface EventDialogueDeps {
  /**
   * The speaker's name (a string key or text) and look, or undefined for an unknown entity.
   * `portrait` is false for an event with no sprite (a chest, a sign): it has no face to draw.
   */
  speakerOf(entity: number): { name: string; look: string; portrait: boolean } | undefined;
}

/** The message `kind` numbers (events' `DIALOG_KINDS`). */
const TEXT = 0;
const NUMBER = 2;
const NARRATION = 3;

/** The dialogue a run has open now. */
interface Open {
  run: number;
  id: number;
  /** Who speaks in it: another speaker opens a new box. */
  who: string;
  latest: EventDialog;
  /** The player has answered the latest message; more answers wait for the next one. */
  answered: boolean;
}

/**
 * An event's talk in the dialogue box (B6.9, on B6.6's API): the server's `events.dialog`
 * messages become pages in one box for the whole run (`show` for the first, `add` and `goTo`
 * for the next), with the speaker's own sprite beside the text. Next on the last page, a
 * choice picked or a number entered answers the run (`events.answer`); closing the box
 * answers -1. The server closes the box when the run ends. It decides everything.
 */
export class EventDialogue {
  private client: EventClient | undefined;
  private readonly stops: (() => void)[] = [];
  private open: Open | null = null;
  /** What was shown (tests, debugging). */
  readonly counts = { messages: 0 };

  constructor(private readonly deps: EventDialogueDeps) {}

  /** The connection's event client (a rejoin brings a new one); undefined: no events. */
  use(client: EventClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    // A talk on the old connection ends with it.
    this.clear();
    this.client = client;
    if (!client) return;
    this.stops.push(
      client.onDialog((m) => this.show(m)),
      // An event's screen effect: a fade, a flash, a tint or a shake (events.screen).
      client.onScreen((m) => showScreenEffect(m)),
      client.onDialogClose((run) => {
        if (this.open?.run === run) dialogue.close('game');
        // A scene's cover and weather end with it, even one the player closed early.
        endScene();
      }),
    );
  }

  /** A map change or leaving: the talk ends. */
  clear(): void {
    if (this.open) dialogue.close('game');
    this.open = null;
  }

  private fill(text: string, values: EventDialog['values']): string {
    const params: Record<string, string> = {};
    for (const v of values) params[v.name] = v.value;
    return text === '' ? '' : t(text, params);
  }

  private speaker(m: EventDialog): DialogueSpeaker | null {
    const known = m.entity === 0 ? undefined : this.deps.speakerOf(m.entity);
    const name = this.fill(m.name || known?.name || '', m.values);
    // A speaker with a face has its own sprite drawn; one without has only its name (entity
    // 0), and the box shows no portrait.
    if (known?.portrait) return { entity: m.entity, name, look: known.look };
    return name === '' ? null : { entity: 0, name, look: '' };
  }

  private pagesOf(m: EventDialog): DialoguePage[] {
    const text = (p: string) => this.fill(p, m.values);
    if (m.kind === TEXT) return m.pages.map((p) => ({ text: text(p), choices: [] }));
    if (m.kind === NARRATION) {
      return m.pages.map((p) => ({ text: text(p), choices: [], narration: true }));
    }
    if (m.kind === NUMBER) {
      return [
        {
          text: m.pages[0] ? text(m.pages[0]) : '',
          choices: [],
          input: { min: 0, max: 10 ** m.digits - 1, initial: m.initial },
        },
      ];
    }
    return [
      {
        text: m.pages[0] ? text(m.pages[0]) : '',
        choices: m.choices.map((c, i) => ({ id: String(i), label: text(c) })),
      },
    ];
  }

  private show(m: EventDialog): void {
    const client = this.client;
    if (!client) return;
    this.counts.messages++;
    const pages = this.pagesOf(m);
    const speaker = this.speaker(m);
    const who = `${speaker?.entity ?? 0}:${speaker?.name ?? ''}`;
    const open = this.open;
    const view = dialogue.current();
    if (open && open.run === m.run && open.who === who && view?.id === open.id) {
      // The next message of the same talk: more pages in the same box.
      open.latest = m;
      open.answered = false;
      const first = view.pages.length;
      dialogue.add(open.id, pages);
      dialogue.goTo(open.id, first);
      return;
    }
    const answer = (value: number) => {
      const o = this.open;
      if (!o || o.run !== m.run || o.answered) return;
      o.answered = true;
      client.answer(m.run, value);
    };
    // The handlers read the talk's latest message, not the one that opened the box.
    const id = dialogue.show(speaker, pages, {
      done: () => {
        const kind = this.open?.latest.kind;
        if (kind === TEXT || kind === NARRATION) answer(0);
      },
      choose: (choice) => answer(Number(choice)),
      submit: (value) => answer(value),
      closed: (by) => {
        const o = this.open;
        if (!o || o.id !== id) return;
        this.open = null;
        if (by === 'player') {
          client.answer(m.run, -1);
          // Closed early: the run ends, and its scene with it.
          endScene();
        }
      },
    });
    this.open = { run: m.run, id, who, latest: m, answered: false };
  }

  /** The run whose dialogue shows now, or 0 (tests, debugging). */
  get run(): number {
    return this.open?.run ?? 0;
  }
}

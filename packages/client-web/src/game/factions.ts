import type { P2DCamera } from '@mmorpg/render-core';
import type { FactionClient } from '@mmorpg/module-factions/client';
import { t } from './api.js';
import { Overheads } from './overhead.js';

/** How high over the feet a side's tag reaches, in map pixels: over a party member's name. */
const HEIGHT = 72;

/**
 * The side on the name tag (B8.1): the side's name in its colour over every body in view
 * that belongs to one, the player's own included. The server decides who has which side and
 * sends the sides and each body's side; this only draws them. Plain text in the game's font.
 */
export class Factions {
  readonly tags: Overheads;
  private client: FactionClient | undefined;

  constructor(
    view: P2DCamera,
    private readonly where: (entity: number) => { x: number; y: number; z: number } | undefined,
  ) {
    this.tags = new Overheads(view, document.body, 'faction-tags');
  }

  /** The connection's faction client (a rejoin brings a new one); undefined: no factions. */
  use(client: FactionClient | undefined): void {
    this.client = client;
    this.tags.clear();
  }

  private readonly tag = {
    x: 0,
    y: 0,
    z: 0,
    text: '',
    hp: 1,
    bar: false,
    height: HEIGHT,
    boss: false,
    dead: false,
    color: '#ffffff',
  };

  /** One frame: each body in view with a side gets its side's name. */
  update(width: number, height: number): void {
    const client = this.client;
    if (!client && this.tags.count === 0) return;
    this.tags.begin();
    if (client) {
      for (const entity of client.entities()) {
        const side = client.sideOf(entity);
        const at = side && this.where(entity);
        if (!side || !at) continue;
        const tag = this.tag;
        tag.x = at.x;
        tag.y = at.y;
        tag.z = at.z;
        tag.text = side.name ? t(side.name) : '';
        tag.color = side.color;
        this.tags.show(entity, tag, width, height);
      }
    }
    this.tags.end();
  }

  /**
   * Whether two bodies are on different sides (owner, 8 November: a click or tap on another
   * player opens the player menu only on one's own side and targets one of the other side).
   * A body with no side yet, or a game without factions, is on no one's other side.
   */
  rivals(a: number, b: number): boolean {
    return rivalSides(this.client?.sideOf(a)?.id, this.client?.sideOf(b)?.id);
  }

  /** The tag over a body (tests, debugging). */
  tagOf(entity: number) {
    return this.tags.tag(entity);
  }

  /** Play ended: the tags go. */
  reset(): void {
    this.client?.dispose();
    this.client = undefined;
    this.tags.clear();
  }
}

/** Two sides are rivals when both are set and differ (`rivals`). */
export const rivalSides = (a: number | undefined, b: number | undefined): boolean =>
  a !== undefined && b !== undefined && a !== b;

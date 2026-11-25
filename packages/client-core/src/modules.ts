import type { GameClient } from './client.js';
import type { Audio, Clock, Input, Renderer, Storage } from './platform.js';

export interface ClientPlatform {
  clock: Clock;
  storage: Storage;
  input: Input;
  renderer: Renderer;
  audio: Audio;
}

export interface ClientContext {
  readonly client: GameClient;
  readonly platform: ClientPlatform;
}

/** The client half of a module package (design 2.2): messages, state, view-models. */
export interface ClientModule {
  id: string;
  register(ctx: ClientContext): void;
  /** Called once per client frame or bot step. */
  update?(ctx: ClientContext, dtMs: number): void;
}

export class ClientModuleRegistry {
  private readonly modules: ClientModule[] = [];

  constructor(private readonly ctx: ClientContext) {}

  add(module: ClientModule): this {
    if (this.modules.some((m) => m.id === module.id))
      throw new Error(`client module ${module.id} added twice`);
    module.register(this.ctx);
    this.modules.push(module);
    return this;
  }

  update(dtMs: number): void {
    for (const m of this.modules) m.update?.(this.ctx, dtMs);
    this.ctx.client.flush();
  }
}

import type { ContentSnapshot, ModuleContext } from '@mmorpg/sdk';
import type { WorldApi } from '@mmorpg/module-core-world';
import { mapEvents, switchDefs, variableDefs } from './content.js';
import { CommandFailure, type Run } from './interpreter.js';
import type { Pages, Viewer } from './pages.js';
import { selfKey, switchKey, variableKey, type EventState, type Owner } from './state.js';

/**
 * The values a run reads and writes (design 2.11.2): switches, variables and self switches in
 * the scope their definition says, in the run's realm (a test play's whole-server values stay
 * in its copy). Used by the state and flow commands and the script command. A name that does
 * not exist, or a player's value in a run that has no player, fails the run.
 */
export class RunValues {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly state: EventState,
    private readonly pages: Pages,
    private readonly world: () => WorldApi,
  ) {}

  /** The content the run's map space runs on (a test play's drafts). */
  snapshot(run: Readonly<Run>): ContentSnapshot {
    return this.world().instance(run.spaceId)?.snapshot ?? this.ctx.content.snapshot();
  }

  viewer(run: Readonly<Run>): Viewer {
    return {
      characterId: run.characterId,
      entity: run.entity,
      spaceId: run.spaceId,
      realm: run.realm,
    };
  }

  private owner(run: Readonly<Run>, scope: 'player' | 'global', what: string): Owner {
    if (scope === 'global') return { characterId: null, realm: run.realm };
    if (run.characterId === null) {
      throw new CommandFailure(`${what} belongs to each player, and this event has none`);
    }
    return { characterId: run.characterId, realm: run.realm };
  }

  switchOn(run: Readonly<Run>, id: number): boolean {
    const snapshot = this.snapshot(run);
    if (!snapshot.get(switchDefs, id)) throw new CommandFailure(`switch ${id} does not exist`);
    return this.pages.switchOn(snapshot, id, this.viewer(run));
  }

  async setSwitch(run: Readonly<Run>, id: number, on: boolean): Promise<void> {
    const def = this.snapshot(run).get(switchDefs, id);
    if (!def) throw new CommandFailure(`switch ${id} does not exist`);
    const owner = this.owner(run, def.scope, `switch ${id}`);
    await this.state.write(switchKey(id), on ? 1 : 0, owner);
  }

  variable(run: Readonly<Run>, id: number): number {
    const snapshot = this.snapshot(run);
    if (!snapshot.get(variableDefs, id)) throw new CommandFailure(`variable ${id} does not exist`);
    return this.pages.variable(snapshot, id, this.viewer(run));
  }

  async setVariable(run: Readonly<Run>, id: number, value: number): Promise<void> {
    const def = this.snapshot(run).get(variableDefs, id);
    if (!def) throw new CommandFailure(`variable ${id} does not exist`);
    if (!Number.isSafeInteger(value)) throw new CommandFailure('a variable holds whole numbers');
    await this.state.write(variableKey(id), value, this.owner(run, def.scope, `variable ${id}`));
  }

  /** The event a self switch belongs to: the one named, else the run's own. */
  private event(run: Readonly<Run>, eventId: number | null) {
    const id = eventId ?? run.eventId;
    if (id === null) throw new CommandFailure('a common event has no self switches');
    const row = this.snapshot(run).get(mapEvents, id);
    if (!row) throw new CommandFailure(`event ${id} does not exist`);
    return row;
  }

  selfOn(run: Readonly<Run>, letter: string, eventId: number | null = null): boolean {
    const row = this.event(run, eventId);
    const owner = this.owner(run, row.self_scope, `event ${row.id}'s self switches`);
    return (this.state.read(selfKey(row.id, letter), owner) ?? 0) !== 0;
  }

  async setSelf(
    run: Readonly<Run>,
    letter: string,
    on: boolean,
    eventId: number | null = null,
  ): Promise<void> {
    const row = this.event(run, eventId);
    const owner = this.owner(run, row.self_scope, `event ${row.id}'s self switches`);
    await this.state.write(selfKey(row.id, letter), on ? 1 : 0, owner);
  }
}

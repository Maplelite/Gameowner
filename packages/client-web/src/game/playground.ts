import { CharacterLayer, PIXEL_HEROES_PRESET, PLATFORMER_CAMERA } from '@mmorpg/render-core';
import {
  newBody,
  PLATFORMER_DEFAULTS,
  STARTER_LEVEL_SPAWN,
  starterPlatformerMap,
  stepPlatformer,
  type PlatformerBody,
  type PlatformerMap,
} from '@mmorpg/shared';
import type { KeyboardInput } from '../platform/browser.js';
import type { Stage } from '../render/stage.js';
import type { DemoLooks } from '../demo/crowd.js';
import { useUi } from '../store.js';

/** The depth a body walks at: the middle of the 64 px lane. */
const LANE_MID = 32;

/** What the playground needs of the loaded art. */
export interface PlaygroundArt {
  library: ConstructorParameters<typeof CharacterLayer>[1];
  looks: DemoLooks;
  /** Map pixels per frame pixel the art is drawn at. */
  spriteScale: number;
}

export interface Playground {
  level: PlatformerMap;
  /** The body as the physics has it now (a copy: the simulation owns its own). */
  body(): PlatformerBody;
  character: number;
  stop(): void;
}

/**
 * The playground (`?play`): the game's own physics and side view, with no server. The body is
 * stepped with the very `stepPlatformer` the server runs, so a jump here is the real jump —
 * same gravity, same collision, same footholds — and it can be tested on a static page.
 */
export function runPlayground(stage: Stage, art: PlaygroundArt, input: KeyboardInput): Playground {
  const level = starterPlatformerMap();
  const lane = stage.setSideView(level)!;
  const characters = new CharacterLayer(PIXEL_HEROES_PRESET, art.library, {
    pitch: stage.view.settings.pitch,
    scale: art.spriteScale,
  });
  stage.scene.add(characters.group);

  let body = newBody(STARTER_LEVEL_SPAWN.x, STARTER_LEVEL_SPAWN.z);
  let facing: 'left' | 'right' = 'right';
  const character = characters.add({
    look: art.looks.look(5),
    x: body.x,
    y: LANE_MID,
    z: body.z,
    direction: facing,
    animation: 'idle',
  });
  stage.view.snap({ x: body.x, y: LANE_MID }, body.z + PLATFORMER_CAMERA.lookUp);

  // A jump is an edge, spent on the frame it arrives, or landing would bounce the body again.
  let jump = false;
  const stopJump = input.onPress('jump', () => {
    jump = true;
  });

  const help = document.createElement('div');
  help.textContent = 'Playground — A/D or ←/→ to walk, Space or C to jump, W/S to climb';
  help.setAttribute('role', 'status');
  help.style.cssText =
    'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);padding:6px 12px;' +
    'font:13px/1.4 system-ui,sans-serif;color:#e8ecf3;background:#0009;border-radius:8px;' +
    'pointer-events:none;z-index:5';
  document.body.append(help);

  stage.each((dt) => {
    const move = input.move();
    body = stepPlatformer(
      level,
      body,
      { moveX: move.x, up: move.y < 0, down: move.y > 0, jump },
      dt,
      PLATFORMER_DEFAULTS,
    );
    jump = false;
    if (move.x !== 0) facing = move.x > 0 ? 'right' : 'left';
    characters.set(character, {
      x: body.x,
      y: LANE_MID,
      z: body.z,
      direction: facing,
      animation: body.grounded && move.x === 0 ? 'idle' : 'walk',
    });
    characters.update(dt);
    // The camera looks up from the feet, so the lane sits low in the frame.
    stage.view.follow({ x: body.x, y: LANE_MID }, body.z + PLATFORMER_CAMERA.lookUp);
    lane.update(stage.view.focus.x, stage.view.focus.z);
    useUi.getState().setScene(characters.size, characters.baker.bakes);
  });

  return {
    level,
    character,
    body: () => ({ ...body }),
    stop: () => {
      stopJump();
      help.remove();
    },
  };
}

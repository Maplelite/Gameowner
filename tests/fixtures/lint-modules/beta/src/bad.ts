// Every line here breaks a module rule; the lint test expects each one reported.
import type { Things } from '@mmorpg/module-alpha';
import { internal } from '@mmorpg/module-alpha/src/util';
import { Server } from '@mmorpg/core';
import { newToken } from '@mmorpg/auth-kit';
import { Context } from '@mmorpg/sdk/src/module';
import { chunk } from 'lodash';
import { thing } from '../../alpha/src/util.js';
import type { G } from '@mmorpg/module-gamma';

export const q = 'SELECT * FROM alpha_things';
export const s = 'DELETE FROM character_sessions';
export const u = `UPDATE alpha_things SET n = 1`;

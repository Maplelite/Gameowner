import { defineModule } from '@mmorpg/sdk';
import { TABLE } from './util.js';

export default defineModule({
  manifest: { id: 'alpha', version: '1.0.0', layer: 'foundation', tables: [TABLE] },
  register: (ctx) => {
    void ctx.db.query(`SELECT count(*) FROM ${TABLE}`);
  },
});

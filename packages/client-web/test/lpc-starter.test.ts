import { describe, expect, it } from 'vitest';
import { readLpcManifest } from '../../../tests/support/lpc.js';
import starter from '../src/demo/lpc-starter.json' with { type: 'json' };

/**
 * The demo crowd and the stand-in looks wear a fixed list of parts (B2.16b), so they look the
 * same however many parts the library holds. Each must still be in the library, with the
 * material and the attack the list says.
 */
describe('the parts the demo crowd wears', () => {
  const lpc = readLpcManifest(['male', 'female']);
  const lists = starter as unknown as Record<string, Record<string, [string, string | null][]>> & {
    attacks: Record<string, string>;
  };

  it('are all in the library, on the layer and body type listed, in the material listed', () => {
    let count = 0;
    for (const body of ['male', 'female']) {
      for (const [slot, parts] of Object.entries(lists[body]!)) {
        expect(parts.length, `${body} ${slot}`).toBeGreaterThan(0);
        for (const [id, material] of parts) {
          const part = lpc.parts[id];
          expect(part, id).toBeDefined();
          expect([part!.bodyType, part!.slot, part!.material ?? null], id).toEqual([
            body,
            slot,
            material,
          ]);
          count++;
        }
      }
    }
    expect(count).toBeGreaterThan(60);
  });

  it('swing each weapon with an attack it has art for', () => {
    for (const [id, attack] of Object.entries(lists.attacks)) {
      const part = lpc.parts[id] ?? readLpcManifest(['muscular']).parts[id];
      expect(part?.animations, id).toContain(attack);
    }
  });
});

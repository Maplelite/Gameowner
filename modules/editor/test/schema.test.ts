import { describe, expect, it } from 'vitest';
import { z } from '@mmorpg/sdk';
import { mapChunks, maps } from '@mmorpg/module-core-world';
import { describeSchema } from '../src/schema.js';

describe('describeSchema (B4.2)', () => {
  it('describes primitives with their limits, defaults and wrappers', () => {
    const spec = describeSchema(
      z.object({
        name: z
          .string()
          .min(2)
          .max(12)
          .regex(/^[a-z]+$/),
        level: z.number().int().min(1).max(200).default(1),
        rate: z.number().multipleOf(0.5),
        on: z.boolean().default(false),
        kind: z.enum(['a', 'b']),
        parent: z.number().int().nullable().default(null),
        note: z.string().optional().describe('Shown to designers'),
        exact: z.literal('x'),
      }),
    );
    expect(spec).toEqual({
      kind: 'object',
      fields: {
        name: { kind: 'string', min: 2, max: 12, pattern: '^[a-z]+$' },
        level: { kind: 'number', int: true, min: 1, max: 200, default: 1 },
        rate: { kind: 'number', int: false, step: 0.5 },
        on: { kind: 'boolean', default: false },
        kind: { kind: 'enum', values: ['a', 'b'] },
        parent: { kind: 'number', int: true, nullable: true, default: null },
        note: { kind: 'string', optional: true, description: 'Shown to designers' },
        exact: { kind: 'literal', value: 'x' },
      },
    });
  });

  it('describes arrays, nested objects and records', () => {
    expect(
      describeSchema(
        z.object({
          items: z.array(z.object({ item: z.string(), quantity: z.number().int() })).default([]),
          data: z.record(z.string(), z.union([z.string(), z.number()])),
        }),
      ),
    ).toEqual({
      kind: 'object',
      fields: {
        items: {
          kind: 'array',
          default: [],
          item: {
            kind: 'object',
            fields: { item: { kind: 'string' }, quantity: { kind: 'number', int: true } },
          },
        },
        data: { kind: 'record', value: { kind: 'json' } },
      },
    });
  });

  it('describes real content types: map layers as bytes, conditions as JSON', () => {
    const chunk = describeSchema(mapChunks.schema);
    expect(chunk).toMatchObject({ kind: 'object', fields: { data: { kind: 'bytes' } } });
    const map = describeSchema(maps.schema);
    expect(map).toMatchObject({
      fields: {
        kind: { kind: 'enum', values: ['field', 'instance'], default: 'field' },
        tile_size: { kind: 'number', int: true, min: 16, step: 16, default: 32 },
        return_map: { kind: 'number', nullable: true, default: null },
      },
    });
    expect(
      describeSchema(
        z.object({
          requirement: z
            .lazy(() => z.string())
            .nullable()
            .default(null),
        }),
      ),
    ).toEqual({
      kind: 'object',
      fields: { requirement: { kind: 'json', nullable: true, default: null } },
    });
  });
});

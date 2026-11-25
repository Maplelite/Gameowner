import {
  isTextKey,
  refsOf,
  refTargets,
  type ContentTypeInfo,
  type ModuleContext,
  type z,
} from '@mmorpg/sdk';
import { formulaContextsIn, formulasOf } from './formulas.js';
import type { EditorService } from './service.js';
import { zodDef } from '@mmorpg/sdk';

type Row = Record<string, unknown>;

/** A row that names another: its type and key, the field that names it, and a label. */
export interface Use {
  type: string;
  key: string;
  path: string;
  label: string;
}

/** A type whose rows can name rows of the type asked about, and how. */
interface Referring {
  info: ContentTypeInfo;
  /** Its `ref()` fields can name that type. */
  refs: boolean;
  /** Per formula context: the functions whose keys name rows of that type (`stat`). */
  functions: Map<string, string[]>;
}

/** Work shared by one request: the default-language text and compiled formulas. */
interface Pass {
  texts: () => Record<string, string>;
  keys: Map<string, Readonly<Record<string, readonly string[]>> | null>;
}

/**
 * "Where is this used" (B4.2b, design 2.11.7): every row that names a given row, found
 * through the `ref()` marks on content fields and the key functions of formula fields
 * (`stat(str)`), so it needs no code per type (review D3). For a map that is its layers,
 * regions, objects and portals, the portals that lead to it, the maps that return to it,
 * its playlists and loading tips. It reads the drafts, which the next publish holds, and
 * lists apart the live rows that still name it. Types that cannot name the row are not read.
 */
export class Usage {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly editor: EditorService,
  ) {}

  /** The types whose rows can name rows of `typeId`. */
  private referring(typeId: string): Referring[] {
    const out: Referring[] = [];
    for (const info of this.ctx.content.types()) {
      const refs = refTargets(info.def.schema).has(typeId);
      const functions = new Map<string, string[]>();
      for (const context of formulaContextsIn(info.def.schema)) {
        const names = (this.ctx.expressions.describe(context)?.functions ?? [])
          .filter((f) => f.keyType === typeId)
          .map((f) => f.name);
        if (names.length > 0) functions.set(context, names);
      }
      if (refs || functions.size > 0) out.push({ info, refs, functions });
    }
    return out;
  }

  private pass(): Pass {
    let texts: Record<string, string> | undefined;
    return {
      texts: () => (texts ??= this.ctx.strings.translations(this.ctx.strings.defaultLocale)),
      keys: new Map(),
    };
  }

  /** The rows of `typeId` a row names: each key, with the field that names it. */
  private namesIn(
    r: Referring,
    typeId: string,
    row: unknown,
    pass: Pass,
  ): { key: string; path: string }[] {
    const out: { key: string; path: string }[] = [];
    if (r.refs) {
      for (const ref of refsOf(r.info.def.schema, row)) {
        if (ref.contentType === typeId) out.push({ key: ref.key, path: ref.path });
      }
    }
    if (r.functions.size === 0) return out;
    for (const f of formulasOf(r.info.def.schema, row)) {
      const names = r.functions.get(f.context);
      if (!names) continue;
      const id = `${f.context}\n${f.source}`;
      if (!pass.keys.has(id)) {
        let keys: Readonly<Record<string, readonly string[]>> | null = null;
        try {
          keys = this.ctx.expressions.compile(f.source, f.context).keys;
        } catch {
          // A formula that does not compile names nothing; publish reports it.
        }
        pass.keys.set(id, keys);
      }
      const keys = pass.keys.get(id);
      if (!keys) continue;
      for (const fn of names) {
        for (const key of new Set(keys[fn] ?? [])) {
          out.push({ key, path: `${f.path}: ${fn}(${key})` });
        }
      }
    }
    return out;
  }

  /** A short label: the row's name or title, in the default language when it is a string key. */
  private labelOf(info: ContentTypeInfo, row: Row, pass: Pass): string {
    for (const f of ['name', 'title', 'label']) {
      const v = row[f];
      if (typeof v !== 'string' || v === '') continue;
      const field = info.def.schema.shape[f];
      const keyed = field !== undefined && isTextKey(innermost(field as z.ZodTypeAny));
      return keyed ? (pass.texts()[v] ?? v) : v;
    }
    return '';
  }

  /** Every row naming `type`/`key`: in the drafts, and in the live version only. */
  async of(typeId: string, key: string): Promise<{ uses: Use[]; live: Use[] }> {
    this.editor.type(typeId);
    const uses: Use[] = [];
    const live: Use[] = [];
    const snapshot = this.ctx.content.snapshot();
    const pass = this.pass();
    for (const r of this.referring(typeId)) {
      const seen = new Set<string>();
      for (const { row } of await this.ctx.content.drafts(r.info.def)) {
        const rowKey = String((row as Row)[r.info.key]);
        for (const n of this.namesIn(r, typeId, row, pass)) {
          if (n.key !== key) continue;
          seen.add(`${rowKey}|${n.path}`);
          uses.push({
            type: r.info.id,
            key: rowKey,
            path: n.path,
            label: this.labelOf(r.info, row as Row, pass),
          });
        }
      }
      for (const [rowKey, row] of snapshot.all(r.info.def)) {
        for (const n of this.namesIn(r, typeId, row, pass)) {
          if (n.key !== key || seen.has(`${rowKey}|${n.path}`)) continue;
          live.push({
            type: r.info.id,
            key: rowKey,
            path: n.path,
            label: this.labelOf(r.info, row as Row, pass),
          });
        }
      }
    }
    return { uses, live };
  }

  /** How many draft rows name each row of a type, for the grid's "used by" column. */
  async counts(typeId: string): Promise<Record<string, number>> {
    this.editor.type(typeId);
    const counts: Record<string, number> = {};
    const pass = this.pass();
    for (const r of this.referring(typeId)) {
      for (const { row } of await this.ctx.content.drafts(r.info.def)) {
        // A row naming another twice counts once.
        const named = new Set(this.namesIn(r, typeId, row, pass).map((n) => n.key));
        for (const k of named) counts[k] = (counts[k] ?? 0) + 1;
      }
    }
    return counts;
  }
}

type Def = { typeName?: string; innerType?: z.ZodTypeAny; schema?: z.ZodTypeAny };

/** A field without its default, optional and nullable wrappers. */
function innermost(schema: z.ZodTypeAny): z.ZodTypeAny {
  let at = schema;
  for (;;) {
    const def = zodDef(at) as Def;
    if (
      def.typeName === 'ZodOptional' ||
      def.typeName === 'ZodNullable' ||
      def.typeName === 'ZodDefault'
    ) {
      at = def.innerType!;
    } else if (def.typeName === 'ZodEffects') at = def.schema!;
    else return at;
  }
}

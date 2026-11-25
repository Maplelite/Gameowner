import { createReadStream, createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip, createGunzip } from 'node:zlib';
import { PassThrough, type Readable } from 'node:stream';
import pg from 'pg';
import { from as copyFrom, to as copyTo } from 'pg-copy-streams';

/**
 * Saving and restoring the database with no installs (H1/H2).
 *
 * Postgres's own pg_dump and pg_restore are not in the npm packages that carry Postgres for
 * Windows and Linux (embedded-postgres ships only initdb, pg_ctl and postgres), so the
 * manager does the same job itself, over a normal connection: one snapshot of the whole
 * database (a repeatable-read transaction, as pg_dump uses), its tables, sequences, constraints
 * and indexes written as SQL, and each table's rows as Postgres's own COPY text, in one gzip
 * file. Restoring drops the public schema, rebuilds it from the file and loads the rows, all
 * in one transaction: a file that fails half way leaves the database as it was.
 *
 * The game's database holds tables, serial sequences, constraints and indexes only. A
 * database with anything else (views, functions, triggers, types, other schemas, extensions)
 * is refused, loudly, instead of saving a copy that silently lacks it.
 */

/** Bumped when the file layout changes. */
export const DUMP_FORMAT = 1;

type Frame = 'M' | 'P' | 'T' | 'D' | 'E' | 'S' | 'Z';

export interface DumpMeta {
  format: number;
  createdAt: string;
  serverVersion: string;
  tables: number;
}

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

function frame(type: Frame, payload: Buffer | string = ''): Buffer {
  const body = typeof payload === 'string' ? Buffer.from(payload) : payload;
  const head = Buffer.alloc(5);
  head.write(type, 0, 'latin1');
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
}

interface Column {
  name: string;
  type: string;
  notNull: boolean;
  generated: boolean;
  identity: string;
  default: string | null;
  collation: string | null;
}

interface Table {
  name: string;
  oid: number;
  unlogged: boolean;
  columns: Column[];
}

/** Anything in the database this dump cannot carry; empty when it can carry all of it. */
export async function unsupportedObjects(client: pg.ClientBase): Promise<string[]> {
  const found: string[] = [];
  const count = async (label: string, text: string) => {
    const { rows } = await client.query<{ n: string }>(text);
    if (Number(rows[0]!.n) > 0) found.push(`${rows[0]!.n} ${label}`);
  };
  await count(
    'views',
    `SELECT count(*) n FROM pg_class WHERE relkind IN ('v','m','f','p','c') AND relnamespace = 'public'::regnamespace`,
  );
  await count(
    'functions',
    `SELECT count(*) n FROM pg_proc p WHERE pronamespace = 'public'::regnamespace
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`,
  );
  await count('triggers', `SELECT count(*) n FROM pg_trigger WHERE NOT tgisinternal`);
  await count(
    'types',
    `SELECT count(*) n FROM pg_type t WHERE typnamespace = 'public'::regnamespace
       AND typtype IN ('e','d','r','m') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e')`,
  );
  await count('extensions', `SELECT count(*) n FROM pg_extension WHERE extname <> 'plpgsql'`);
  await count(
    'other schemas with tables',
    `SELECT count(DISTINCT relnamespace) n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r','S') AND n.nspname NOT IN ('public','information_schema') AND n.nspname NOT LIKE 'pg\\_%'`,
  );
  await count('policies', `SELECT count(*) n FROM pg_policy`);
  await count(
    'rules',
    `SELECT count(*) n FROM pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class
      WHERE c.relnamespace = 'public'::regnamespace AND r.rulename <> '_RETURN'`,
  );
  return found;
}

async function readTables(client: pg.ClientBase): Promise<Table[]> {
  const { rows } = await client.query<{
    oid: number;
    relname: string;
    relpersistence: string;
  }>(
    `SELECT c.oid::int AS oid, c.relname, c.relpersistence FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' ORDER BY c.relname`,
  );
  const tables: Table[] = [];
  for (const t of rows) {
    const cols = await client.query<{
      attname: string;
      type: string;
      attnotnull: boolean;
      attgenerated: string;
      attidentity: string;
      def: string | null;
      coll: string | null;
    }>(
      `SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull,
              a.attgenerated, a.attidentity, pg_get_expr(d.adbin, d.adrelid) AS def,
              CASE WHEN a.attcollation <> ty.typcollation AND a.attcollation <> 0 THEN
                (SELECT quote_ident(n.nspname) || '.' || quote_ident(co.collname)
                   FROM pg_collation co JOIN pg_namespace n ON n.oid = co.collnamespace
                  WHERE co.oid = a.attcollation) END AS coll
         FROM pg_attribute a
         JOIN pg_type ty ON ty.oid = a.atttypid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum`,
      [t.oid],
    );
    tables.push({
      name: t.relname,
      oid: t.oid,
      unlogged: t.relpersistence === 'u',
      columns: cols.rows.map((c) => ({
        name: c.attname,
        type: c.type,
        notNull: c.attnotnull,
        generated: c.attgenerated !== '',
        identity: c.attidentity,
        default: c.def,
        collation: c.coll,
      })),
    });
  }
  return tables;
}

/**
 * An identity column's sequence gets its name from the table when the table is made, so a
 * renamed table would not find it again: the name goes inside the column (as pg_dump does).
 */
function identityOptions(t: Table, c: Column, sequences: Sequence[]): string {
  const s = sequences.find(
    (x) => x.identity && x.ownedBy?.table === t.name && x.ownedBy.column === c.name,
  );
  // (The type is the column's own; AS in here would conflict with it.)
  return s ? ` (SEQUENCE NAME public.${q(s.name)} ${s.options.replace(/^AS \S+ /, '')})` : '';
}

function createTable(t: Table, sequences: Sequence[]): string {
  const cols = t.columns.map((c) => {
    let text = `${q(c.name)} ${c.type}`;
    if (c.collation) text += ` COLLATE ${c.collation}`;
    if (c.identity === 'a') {
      text += ` GENERATED ALWAYS AS IDENTITY${identityOptions(t, c, sequences)}`;
    } else if (c.identity === 'd') {
      text += ` GENERATED BY DEFAULT AS IDENTITY${identityOptions(t, c, sequences)}`;
    } else if (c.generated) text += ` GENERATED ALWAYS AS (${c.default}) STORED`;
    else if (c.default !== null) text += ` DEFAULT ${c.default}`;
    if (c.notNull) text += ' NOT NULL';
    return text;
  });
  return `CREATE ${t.unlogged ? 'UNLOGGED ' : ''}TABLE public.${q(t.name)} (\n  ${cols.join(',\n  ')}\n);`;
}

interface Sequence {
  name: string;
  options: string;
  /** Set for a sequence that belongs to a serial column: table.column. */
  ownedBy: { table: string; column: string } | null;
  identity: boolean;
  /** Where it stands: the last value handed out, and whether one was (is_called). */
  last: string;
  called: boolean;
}

async function readSequences(client: pg.ClientBase): Promise<Sequence[]> {
  const { rows } = await client.query<{
    sequencename: string;
    data_type: string;
    start_value: string;
    min_value: string;
    max_value: string;
    increment_by: string;
    cycle: boolean;
    cache_size: string;
    owner_table: string | null;
    owner_column: string | null;
    deptype: string | null;
  }>(
    `SELECT s.sequencename, s.data_type::text, s.start_value::text, s.min_value::text,
            s.max_value::text, s.increment_by::text, s.cycle, s.cache_size::text,
            rt.relname AS owner_table, a.attname AS owner_column, d.deptype
       FROM pg_sequences s
       JOIN pg_class c ON c.relname = s.sequencename AND c.relnamespace = 'public'::regnamespace
       LEFT JOIN pg_depend d ON d.objid = c.oid AND d.classid = 'pg_class'::regclass
            AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a','i')
       LEFT JOIN pg_class rt ON rt.oid = d.refobjid
       LEFT JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
      WHERE s.schemaname = 'public' ORDER BY s.sequencename`,
  );
  const out: Sequence[] = [];
  for (const r of rows) {
    // pg_sequences.last_value is NULL while is_called is false: read the sequence itself.
    const state = await client.query<{ last_value: string; is_called: boolean }>(
      `SELECT last_value::text, is_called FROM public.${q(r.sequencename)}`,
    );
    out.push({
      name: r.sequencename,
      identity: r.deptype === 'i',
      ownedBy:
        r.owner_table && r.owner_column ? { table: r.owner_table, column: r.owner_column } : null,
      last: state.rows[0]!.last_value,
      called: state.rows[0]!.is_called,
      options:
        `AS ${r.data_type} INCREMENT BY ${r.increment_by} MINVALUE ${r.min_value} MAXVALUE ${r.max_value} ` +
        `START WITH ${r.start_value} CACHE ${r.cache_size} ${r.cycle ? '' : 'NO '}CYCLE`,
    });
  }
  return out;
}

const noop = () => undefined;

/** Writes the whole database to `file` (gzip). Returns what was written. */
export async function dumpDatabase(databaseUrl: string, file: string): Promise<DumpMeta> {
  const client = new pg.Client({ connectionString: databaseUrl });
  // A lost connection reaches the caller through the pending query; without a listener the
  // client's own 'error' event would end the whole app.
  client.on('error', noop);
  await client.connect();
  const partial = `${file}.partial`;
  let out: PassThrough | undefined;
  let written: Promise<void> | undefined;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const unsupported = await unsupportedObjects(client);
    if (unsupported.length > 0) {
      throw new Error(
        `this database has things a backup cannot carry yet (${unsupported.join(', ')})`,
      );
    }
    const version = (await client.query<{ v: string }>('SHOW server_version')).rows[0]!.v;
    const tables = await readTables(client);
    const sequences = await readSequences(client);
    const meta: DumpMeta = {
      format: DUMP_FORMAT,
      createdAt: new Date().toISOString(),
      serverVersion: version,
      tables: tables.length,
    };

    // Backups hold password hashes and authenticator secrets: the owner's account only.
    const pass = (out = new PassThrough());
    written = pipeline(pass, createGzip({ level: 6 }), createWriteStream(partial, { mode: 0o600 }));
    // A failed write (full disk, removed drive) must not wait for a 'drain' that never comes,
    // and must not be an unhandled rejection while the rows are still being sent.
    const failed = written;
    failed.catch(noop);
    const send = async (buf: Buffer) => {
      if (!pass.write(buf)) await Promise.race([once(pass, 'drain'), failed]);
    };

    await send(frame('M', JSON.stringify(meta)));

    // Before the rows: the sequences that are not an identity, the tables.
    const pre: string[] = [];
    for (const s of sequences.filter((s) => !s.identity)) {
      pre.push(`CREATE SEQUENCE public.${q(s.name)} ${s.options};`);
    }
    for (const t of tables) pre.push(createTable(t, sequences));
    await send(frame('P', pre.join('\n')));

    for (const t of tables) {
      const copyColumns = t.columns.filter((c) => !c.generated).map((c) => q(c.name));
      const sqlText = `COPY public.${q(t.name)} (${copyColumns.join(', ')}) FROM STDIN`;
      await send(frame('T', JSON.stringify({ name: t.name, copy: sqlText })));
      const source = client.query(
        copyTo(`COPY public.${q(t.name)} (${copyColumns.join(', ')}) TO STDOUT`),
      ) as unknown as Readable;
      for await (const chunk of source) await send(frame('D', chunk as Buffer));
      await send(frame('E'));
    }

    // After the rows, in pg_dump's order: where the sequences stand, the constraints that are
    // not foreign keys, the indexes (a foreign key may rest on a unique index), then the
    // foreign keys.
    const post: string[] = [];
    for (const s of sequences) {
      // An identity sequence was made complete with its column.
      if (!s.identity) {
        post.push(`ALTER SEQUENCE public.${q(s.name)} ${s.options};`);
        if (s.ownedBy) {
          post.push(
            `ALTER SEQUENCE public.${q(s.name)} OWNED BY public.${q(s.ownedBy.table)}.${q(s.ownedBy.column)};`,
          );
        }
      }
      const literal = `public.${q(s.name)}`.replace(/'/g, "''");
      post.push(`SELECT pg_catalog.setval('${literal}', ${s.last}, ${s.called});`);
    }
    const constraints = await client.query<{
      table: string;
      name: string;
      type: string;
      def: string;
    }>(
      `SELECT c.conrelid::regclass::text AS "table", c.conname AS name, c.contype AS type,
              pg_get_constraintdef(c.oid) AS def
         FROM pg_constraint c WHERE c.connamespace = 'public'::regnamespace
          AND c.contype IN ('p','u','c','x','f') AND c.conrelid <> 0
        ORDER BY c.conrelid::regclass::text, c.conname`,
    );
    const addConstraint = (c: { table: string; name: string; def: string }) =>
      `ALTER TABLE ${c.table} ADD CONSTRAINT ${q(c.name)} ${c.def};`;
    for (const c of constraints.rows.filter((c) => c.type !== 'f')) post.push(addConstraint(c));
    const indexes = await client.query<{ def: string }>(
      `SELECT pg_get_indexdef(i.indexrelid) AS def FROM pg_index i
         JOIN pg_class c ON c.oid = i.indexrelid
        WHERE c.relnamespace = 'public'::regnamespace
          AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid
                           AND k.contype IN ('p','u','x') AND k.conrelid = i.indrelid)
        ORDER BY c.relname`,
    );
    for (const i of indexes.rows) post.push(`${i.def};`);
    for (const c of constraints.rows.filter((c) => c.type === 'f')) post.push(addConstraint(c));
    await send(frame('S', post.join('\n')));
    await send(frame('Z'));
    pass.end();
    await written;
    // On the disk, not only in the system's cache, before it gets a name the panel lists.
    const handle = await open(partial, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await client.query('COMMIT');
    await rename(partial, file);
    await syncFolder(dirname(file));
    return meta;
  } catch (err) {
    // The transaction only reads, and ends with the connection (below): a ROLLBACK would wait
    // behind a COPY that is still open.
    out?.destroy();
    await written?.catch(noop);
    await rm(partial, { force: true });
    throw err;
  } finally {
    await client.end().catch(noop);
  }
}

/** Makes a rename durable (Linux; Windows cannot open a folder, and does not need it). */
async function syncFolder(folder: string): Promise<void> {
  try {
    const handle = await open(folder, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Not everywhere possible.
  }
}

/** Reads the frames of a dump file one at a time. */
async function* frames(file: string): AsyncGenerator<{ type: Frame; body: Buffer }> {
  let pending: Buffer = Buffer.alloc(0);
  // .pipe() does not pass an error on: a missing or unreadable file must reach the caller.
  const read = createReadStream(file);
  const source = createGunzip();
  read.once('error', (err) => source.destroy(err));
  read.pipe(source);
  let ended = false;
  try {
    for await (const chunk of source) {
      pending = pending.length ? Buffer.concat([pending, chunk as Buffer]) : (chunk as Buffer);
      for (;;) {
        if (pending.length < 5) break;
        const len = pending.readUInt32BE(1);
        if (pending.length < 5 + len) break;
        const type = pending.toString('latin1', 0, 1) as Frame;
        const body = pending.subarray(5, 5 + len);
        pending = pending.subarray(5 + len);
        yield { type, body };
        if (type === 'Z') ended = true;
      }
    }
  } finally {
    read.destroy();
    source.destroy();
  }
  if (!ended) throw new Error('the backup file is cut short');
}

/** Reads only the first frame: when and from which Postgres the file was made. */
export async function readDumpMeta(file: string): Promise<DumpMeta> {
  for await (const f of frames(file)) {
    if (f.type !== 'M') break;
    return JSON.parse(f.body.toString()) as DumpMeta;
  }
  throw new Error('not a backup file');
}

/**
 * Replaces the database's content with the file's. Nothing may be using the database (the
 * manager has stopped the game). All in one transaction.
 */
export async function restoreDatabase(databaseUrl: string, file: string): Promise<DumpMeta> {
  const client = new pg.Client({ connectionString: databaseUrl });
  client.on('error', noop);
  await client.connect();
  let meta: DumpMeta | undefined;
  let copy: ReturnType<typeof copyFrom> | undefined;
  let copyDone: Promise<void> | undefined;
  try {
    await client.query('BEGIN');
    let sawEnd = false;
    for await (const f of frames(file)) {
      switch (f.type) {
        case 'M':
          meta = JSON.parse(f.body.toString()) as DumpMeta;
          if (meta.format !== DUMP_FORMAT) {
            throw new Error(
              `this backup is from a newer version of the app (format ${meta.format})`,
            );
          }
          break;
        case 'P':
          await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
          if (f.body.length > 0) await client.query(f.body.toString());
          break;
        case 'T': {
          const t = JSON.parse(f.body.toString()) as { copy: string };
          copy = client.query(copyFrom(t.copy));
          copyDone = new Promise<void>((ok, fail) => {
            copy!.once('finish', ok);
            copy!.once('error', fail);
          });
          copyDone.catch(noop);
          break;
        }
        case 'D':
          if (!copy!.write(f.body)) {
            await Promise.race([new Promise((r) => copy!.once('drain', r)), copyDone]);
          }
          break;
        case 'E':
          copy!.end();
          await copyDone;
          copy = undefined;
          break;
        case 'S':
          if (f.body.length > 0) await client.query(f.body.toString());
          break;
        case 'Z':
          sawEnd = true;
          break;
      }
    }
    if (!sawEnd || !meta) throw new Error('the backup file is cut short');
    await client.query('COMMIT');
    return meta;
  } catch (err) {
    // A COPY that is still open would keep the ROLLBACK waiting behind it for ever: cancel the
    // COPY first (the stream sends CopyFail).
    if (copy) {
      copy.on('error', noop);
      copy.destroy(err as Error);
      await copyDone?.catch(noop);
    }
    await client.query('ROLLBACK').catch(noop);
    throw err;
  } finally {
    await client.end().catch(noop);
  }
}

import { useEffect, useMemo, useState } from 'react';
import { editorApi, errorText, updateNotice, updateRows } from '../api.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { humanName } from '../TypeList.js';

/**
 * The warnings panel (owner, 7 November, E8): everything that would break the game or
 * looks unfinished, in one list, each with a button to open it. Errors and warnings come
 * from the publish check (what publishing would refuse or warn about); the design checks
 * are the editor's own: items with no icon, monsters that drop nothing, quests nobody hands
 * in, NPCs placed on no map, maps no portal leads to.
 */

interface Issue {
  severity: 'error' | 'warning' | 'check';
  contentType?: string;
  key?: string;
  /** The row's name (a string key), for the design checks. */
  name?: string;
  message: string;
}
type Row = Record<string, unknown>;
interface Stored {
  key: string;
  row: Row;
}

const LEVELS: { id: Issue['severity']; label: string; about: string }[] = [
  { id: 'error', label: 'Errors', about: 'Publishing refuses these until they are fixed.' },
  { id: 'warning', label: 'Warnings', about: 'Publishing allows these, but check them.' },
  { id: 'check', label: 'Design checks', about: 'Not wrong, but likely unfinished.' },
];

export function WarningsTab({ onOpen }: { onOpen(type: string, key: string): void }) {
  return (
    <StringsProvider>
      <Warnings onOpen={onOpen} />
    </StringsProvider>
  );
}

async function rowsOf(type: string): Promise<Stored[]> {
  try {
    return (await editorApi.get<{ rows: Stored[] }>(`/content/${encodeURIComponent(type)}`)).rows;
  } catch {
    // A module this game does not run: nothing to check.
    return [];
  }
}

/** The editor's own checks over the drafts. */
async function designChecks(): Promise<Issue[]> {
  const [items, mobs, quests, npcs, placements, maps, portals, kits] = await Promise.all([
    rowsOf('items.item'),
    rowsOf('mobs.mob'),
    rowsOf('quests.quest'),
    rowsOf('npcs.npc'),
    rowsOf('npcs.placement'),
    rowsOf('core-world.map'),
    rowsOf('core-world.portal'),
    rowsOf('characters.starting-kit'),
  ]);
  const out: Issue[] = [];
  const add = (contentType: string, key: string, message: string, row?: Row) =>
    out.push({
      severity: 'check',
      contentType,
      key,
      message,
      ...(typeof row?.name === 'string' && row.name && { name: row.name }),
    });
  for (const { key, row } of items) {
    const look = row.look as unknown[] | undefined;
    if (!row.icon && !(look && look.length > 0)) add('items.item', key, 'has no icon', row);
    if (!row.name) add('items.item', key, 'has no name');
  }
  for (const { key, row } of mobs) {
    if (!row.loot_table) add('mobs.mob', key, 'drops nothing (no loot table)', row);
  }
  for (const { key, row } of quests) {
    if (row.turn_in === null && row.giver === null) {
      add('quests.quest', key, 'has no giver and no turn-in NPC (only events can start it)', row);
    } else if (row.turn_in === null) {
      add('quests.quest', key, 'has no turn-in NPC (it completes by itself)', row);
    }
  }
  const placed = new Set(placements.map((p) => Number(p.row.npc)));
  for (const { key, row } of npcs) {
    if (!placed.has(Number(row.id))) add('npcs.npc', key, 'is not placed on any map', row);
  }
  const reached = new Set([
    ...portals.map((p) => Number(p.row.target_map)),
    ...kits.map((k) => Number(k.row.map_id)),
  ]);
  for (const { key, row } of maps) {
    if (!reached.has(Number(row.id))) {
      add('core-world.map', key, 'no portal leads here and no character starts here', row);
    }
  }
  return out;
}

function Warnings({ onOpen }: { onOpen(type: string, key: string): void }) {
  const strings = useStrings();
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Record<Issue['severity'], boolean>>({
    error: true,
    warning: true,
    check: true,
  });
  const [filter, setFilter] = useState('');
  const [update, setUpdate] = useState<number | undefined>();

  // The version players have, when an update made it: say what it published.
  useEffect(() => {
    editorApi
      .get<{ versions: { id: number; author: string; note: string }[]; active?: number }>(
        '/versions',
      )
      .then((v) => {
        const live = v.versions.find((x) => x.id === v.active);
        setUpdate(live && updateRows(live));
      })
      .catch(() => undefined);
  }, []);

  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      const [server, design] = await Promise.all([
        editorApi.post<{ ok: boolean; issues: Issue[] }>('/validate'),
        designChecks(),
      ]);
      setIssues([...server.issues, ...design]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void check();
  }, []);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (issues ?? []).filter(
      (i) =>
        show[i.severity] &&
        (!q || `${i.contentType ?? ''} ${i.key ?? ''} ${i.message}`.toLowerCase().includes(q)),
    );
  }, [issues, show, filter]);
  const count = (s: Issue['severity']) => (issues ?? []).filter((i) => i.severity === s).length;
  const typeName = (type: string) => humanName(type.split('.').slice(1).join('.') || type);

  return (
    <section className="warnings-tab" aria-label="Warnings">
      <div className="warnings-tools">
        {LEVELS.map((l) => (
          <label key={l.id} className={`warn-chip ${l.id}`} title={l.about}>
            <input
              type="checkbox"
              checked={show[l.id]}
              onChange={(e) => setShow({ ...show, [l.id]: e.target.checked })}
            />
            {l.label} <b data-count={l.id}>{issues ? count(l.id) : '…'}</b>
          </label>
        ))}
        <input
          type="search"
          aria-label="Filter warnings"
          placeholder="Filter by type, id or text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button type="button" className="primary" disabled={busy} onClick={() => void check()}>
          {busy ? 'Checking…' : 'Check again'}
        </button>
      </div>
      {update !== undefined && (
        <p className="muted" role="status" data-update-notice>
          {updateNotice(update)}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {issues === null ? (
        <p className="muted">Checking the game…</p>
      ) : issues.length === 0 ? (
        <p className="ok">Nothing to fix: no errors, warnings or design checks.</p>
      ) : (
        <ul className="warnings-list">
          {shown.map((i, n) => {
            const name = i.name ? (strings.textOf(i.name) ?? '') : '';
            return (
              <li key={n} className={i.severity} data-severity={i.severity}>
                <span className={`warn-badge ${i.severity}`}>
                  {LEVELS.find((l) => l.id === i.severity)!.label.replace(/s$/, '')}
                </span>
                <span className="warn-what">
                  {i.contentType && <b>{typeName(i.contentType)}</b>}
                  {i.key && <span className="muted"> #{i.key}</span>}
                  {name && <span> {name}</span>}
                  <span className="warn-message">{i.message}</span>
                </span>
                {i.contentType && i.key && (
                  <button
                    type="button"
                    className="small"
                    onClick={() => onOpen(i.contentType!, i.key!)}
                  >
                    Open
                  </button>
                )}
              </li>
            );
          })}
          {shown.length === 0 && <li className="muted">Nothing matches the filter.</li>}
        </ul>
      )}
    </section>
  );
}

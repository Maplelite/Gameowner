import { useEffect, useState } from 'react';
import { editorApi, errorText } from '../api.js';

/**
 * The PvP tab (B8.1b): the honor ranks in plain words. Each rank has a name, the side it is
 * for (or every side) and the honor needed; a player holds the highest its honor reaches and
 * loses it when honor falls. Each rank's badge beside the name is `honor.<number>`, whose look
 * is set in Settings, players, Badges. The PvP numbers (honor per kill, EXP lost to a player)
 * are in Settings, pvp; each map's PvP rule is in Map properties.
 */

const TYPE = 'pvp.honor_rank';

interface Rank {
  id: number;
  faction: number | null;
  name: string;
  honor: number;
}
interface Stored {
  row: Rank;
  revision: number;
}
/** A rank as edited: its row, the revision it was read at (0: new) and whether it changed. */
interface Edited {
  row: Rank;
  revision: number;
  dirty: boolean;
}

export function PvpTab({ canEdit }: { canEdit: boolean }) {
  const [ranks, setRanks] = useState<Edited[] | null>(null);
  const [sides, setSides] = useState<{ id: number; name: string }[]>([]);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [r, f] = await Promise.all([
      editorApi.get<{ rows: Stored[] }>(`/content/${TYPE}`),
      editorApi
        .get<{ rows: { row: { id: number; name: string } }[] }>('/content/factions.faction')
        .catch(() => ({ rows: [] })),
    ]);
    setRanks(
      r.rows
        .map((s) => ({ row: s.row, revision: s.revision, dirty: false }))
        .sort((a, b) => a.row.honor - b.row.honor || a.row.id - b.row.id),
    );
    setSides(f.rows.map((s) => s.row));
  };
  useEffect(() => {
    load().catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, []);

  if (!ranks) {
    return <p className="muted">{message?.text ?? 'Loading the honor ranks…'}</p>;
  }
  const change = (i: number, patch: Partial<Rank>) =>
    setRanks(
      ranks.map((r, j) => (j === i ? { ...r, row: { ...r.row, ...patch }, dirty: true } : r)),
    );
  const add = () => {
    const id = Math.max(0, ...ranks.map((r) => r.row.id)) + 1;
    const top = Math.max(0, ...ranks.map((r) => r.row.honor));
    setRanks([
      ...ranks,
      { row: { id, faction: null, name: '', honor: top + 100 }, revision: 0, dirty: true },
    ]);
  };
  const remove = async (i: number) => {
    const r = ranks[i]!;
    setBusy(true);
    try {
      if (r.revision > 0)
        await editorApi.del(`/content/${TYPE}/${r.row.id}?revision=${r.revision}`);
      setRanks(ranks.filter((_, j) => j !== i));
      setMessage({
        kind: 'ok',
        text: `Rank ${r.row.name || r.row.id} removed (a draft until you publish).`,
      });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
    setBusy(false);
  };
  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const out: Edited[] = [];
      for (const r of ranks) {
        if (!r.dirty) {
          out.push(r);
          continue;
        }
        const put = await editorApi.put<{ revision: number }>(`/content/${TYPE}/${r.row.id}`, {
          row: r.row,
          revision: r.revision,
        });
        out.push({ row: r.row, revision: put.revision, dirty: false });
      }
      setRanks(out);
      setMessage({ kind: 'ok', text: 'Saved as a draft; publish to give the ranks to the game.' });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
    setBusy(false);
  };
  const dirty = ranks.some((r) => r.dirty);

  return (
    <section id="pvp-tab" className="pvp-tab" aria-label="PvP">
      <h3>Honor ranks</h3>
      <p className="hint">
        Players earn honor by defeating players of the other side and lose it when defeated. A
        player holds the highest rank its honor reaches, and loses it when its honor falls below. A
        rank shows as a badge beside the name: set how each badge looks in Settings, players,
        Badges, under the badge id shown here. Honor per kill and what a death costs are in
        Settings, pvp; each map&apos;s PvP rule is in Map properties.
      </p>
      {ranks.length === 0 && <p className="muted">No ranks yet: nobody has a badge.</p>}
      {ranks.length > 0 && (
        <div className="pvp-ranks" style={{ display: 'grid', gap: 8 }}>
          {ranks.map((r, i) => (
            <div
              key={r.row.id}
              data-rank={r.row.id}
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                gap: 6,
                alignItems: 'end',
                padding: 8,
                border: '1px solid var(--line, #3334)',
                borderRadius: 4,
              }}
            >
              <label style={{ display: 'grid', gap: 2, minWidth: 0 }}>
                Rank name
                <input
                  aria-label={`Name of rank ${r.row.id}`}
                  value={r.row.name}
                  maxLength={60}
                  disabled={!canEdit}
                  placeholder="Sentinel"
                  style={{ minWidth: 0 }}
                  onChange={(e) => change(i, { name: e.target.value })}
                />
              </label>
              <label style={{ display: 'grid', gap: 2, minWidth: 0 }}>
                For side
                <select
                  aria-label={`Side of rank ${r.row.id}`}
                  value={r.row.faction ?? ''}
                  disabled={!canEdit}
                  style={{ minWidth: 0 }}
                  onChange={(e) =>
                    change(i, { faction: e.target.value === '' ? null : Number(e.target.value) })
                  }
                >
                  <option value="">Every side</option>
                  {sides.map((s) => (
                    <option key={s.id} value={s.id}>
                      {`Side ${s.id}${s.name ? ` (${s.name})` : ''}`}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'grid', gap: 2, minWidth: 0 }}>
                Honor needed
                <input
                  type="number"
                  min={0}
                  aria-label={`Honor needed for rank ${r.row.id}`}
                  value={r.row.honor}
                  disabled={!canEdit}
                  style={{ minWidth: 0 }}
                  onChange={(e) =>
                    change(i, { honor: Math.max(0, Math.floor(Number(e.target.value) || 0)) })
                  }
                />
              </label>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span>
                  Badge id <code>honor.{r.row.id}</code>
                </span>
                {canEdit && (
                  <button type="button" disabled={busy} onClick={() => void remove(i)}>
                    Remove
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {canEdit && (
        <div className="actions">
          <button type="button" disabled={busy} onClick={add}>
            New rank
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !dirty}
            onClick={() => void save()}
          >
            Save ranks
          </button>
        </div>
      )}
      {message && (
        <p role="status" className={message.kind === 'ok' ? 'ok' : 'error'}>
          {message.text}
        </p>
      )}
    </section>
  );
}

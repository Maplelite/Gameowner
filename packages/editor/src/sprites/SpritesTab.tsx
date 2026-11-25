import { useEffect, useMemo, useState } from 'react';
import { presetFromData } from '@mmorpg/render-core';
import {
  DEFAULT_SPRITE_DEF,
  PAPERDOLL_LAYERS,
  type AnimationData,
  type LayerOrderRule,
  type SpriteDefData,
} from '@mmorpg/shared';
import { ApiError, editorApi, errorText } from '../api.js';
import { Previewer } from './Previewer.js';
import { Split } from '../ui/Split.js';
import { EDITOR_SIZE } from '../ui/sizes.js';

const DIRECTION_CHOICES = ['*', 'up', 'left', 'down', 'right'] as const;

const blankAnimation = (n: number): AnimationData => ({
  name: `anim_${n}`,
  row: 0,
  frames: 1,
  frame_ms: 100,
  loop: true,
  directions: 4,
  first_frame: null,
  cycle: null,
  fallback: null,
  armed: false,
});

/** Comma-separated numbers, or null when empty. */
const numbers = (v: string): number[] | null => {
  const list = v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0);
  return list.length ? list : null;
};

/**
 * The sprite and paper-doll editor (design 4, 21): a sprite definition's frame size,
 * animations and layer-order tables, saved as paperdoll.sprite-def, next to the previewer
 * drawing with it as it is edited.
 */
export function SpritesTab() {
  const [rows, setRows] = useState<{ key: string; row: SpriteDefData; revision: number }[] | null>(
    null,
  );
  const [key, setKey] = useState<string | null>(null);
  const [row, setRow] = useState<SpriteDefData | null>(null);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = async (pick?: string) => {
    const r = await editorApi.get<{
      rows: { key: string; row: SpriteDefData; revision: number }[];
    }>('/content/paperdoll.sprite-def');
    setRows(r.rows);
    const chosen = r.rows.find((x) => x.key === (pick ?? key)) ?? r.rows[0];
    if (chosen) {
      setKey(chosen.key);
      setRow(chosen.row);
      setRevision(chosen.revision);
    }
  };

  useEffect(() => {
    load().catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, []);

  const preset = useMemo(() => (row ? presetFromData(row) : null), [row]);

  const save = async (data: SpriteDefData, rev: number) => {
    setMessage(null);
    try {
      const saved = await editorApi.put<{ revision: number }>(
        `/content/paperdoll.sprite-def/${encodeURIComponent(data.key)}`,
        { row: data, revision: rev },
      );
      setRevision(saved.revision);
      setMessage({ kind: 'ok', text: `Saved ${data.key} (revision ${saved.revision}).` });
      await load(data.key);
    } catch (err) {
      const issues =
        err instanceof ApiError
          ? (err.body.issues as { path: string; message: string }[] | undefined)
          : undefined;
      setMessage({
        kind: 'error',
        text: issues?.length
          ? issues.map((i) => `${i.path}: ${i.message}`).join('; ')
          : errorText(err),
      });
    }
  };

  if (rows === null) return <p className="muted center">{message?.text ?? 'Loading…'}</p>;
  if (!row || !preset) {
    return (
      <div className="sprites-tab">
        <p>No sprite definitions yet.</p>
        <button type="button" className="primary" onClick={() => void save(DEFAULT_SPRITE_DEF, 0)}>
          Create the default (LPC Universal)
        </button>
        {message && <p className={message.kind}>{message.text}</p>}
      </div>
    );
  }

  const setAnim = (i: number, change: Partial<AnimationData>) =>
    setRow({
      ...row,
      animations: row.animations.map((a, j) => (j === i ? { ...a, ...change } : a)),
    });
  const setRule = (i: number, change: Partial<LayerOrderRule>) =>
    setRow({
      ...row,
      layer_order: row.layer_order.map((r, j) => (j === i ? { ...r, ...change } : r)),
    });
  const moveLayer = (i: number, from: number, to: number) => {
    const layers = [...row.layer_order[i]!.layers];
    if (to < 0 || to >= layers.length) return;
    const [l] = layers.splice(from, 1);
    layers.splice(to, 0, l!);
    setRule(i, { layers });
  };
  const num = (v: string) => Math.max(0, Math.round(Number(v) || 0));

  return (
    <Split
      id="sprites.preview"
      label="preview"
      side="end"
      className="sprites-tab"
      size={EDITOR_SIZE}
    >
      <section className="sprite-def" aria-label="Sprite definition">
        <header className="rows-head">
          <h2>Sprite definition</h2>
          <div className="actions">
            {rows.length > 1 && (
              <select
                aria-label="Definition"
                value={key ?? ''}
                onChange={(e) => void load(e.target.value)}
              >
                {rows.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.key}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="primary" onClick={() => void save(row, revision)}>
              Save definition
            </button>
          </div>
        </header>
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
            {message.text}
          </p>
        )}
        <div className="frame-fields">
          {(
            [
              ['frame_width', 'Frame width'],
              ['frame_height', 'Frame height'],
              ['columns', 'Sheet columns'],
              ['rows', 'Sheet rows'],
              ['oversize_frame', 'Oversize frame'],
            ] as const
          ).map(([field, label]) => (
            <label key={field}>
              {label}
              <input
                type="number"
                min={1}
                value={row[field]}
                onChange={(e) => setRow({ ...row, [field]: num(e.target.value) })}
              />
            </label>
          ))}
        </div>
        {row.key === 'default' && (
          <label className="creation-flag">
            <input
              type="checkbox"
              checked={row.creation_monster_parts ?? false}
              onChange={(e) => setRow({ ...row, creation_monster_parts: e.target.checked })}
            />
            Player creation may offer monster parts (non-human heads, skeleton and zombie bodies,
            tails, wings, horns, fins, ears)
          </label>
        )}

        <h3>Animations</h3>
        <table className="animations">
          <thead>
            <tr>
              <th>Name</th>
              <th>Row</th>
              <th>Frames</th>
              <th>ms</th>
              <th>Loop</th>
              <th>Dirs</th>
              <th>Cycle</th>
              <th>Fallback</th>
              <th>Attack</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {row.animations.map((a, i) => (
              <tr key={i} data-animation={a.name}>
                <td>
                  <input
                    aria-label={`Name of animation ${i + 1}`}
                    value={a.name}
                    onChange={(e) => setAnim(i, { name: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    aria-label={`Row of ${a.name}`}
                    min={0}
                    value={a.row}
                    onChange={(e) => setAnim(i, { row: num(e.target.value) })}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    aria-label={`Frames of ${a.name}`}
                    min={1}
                    value={a.frames}
                    onChange={(e) => setAnim(i, { frames: Math.max(1, num(e.target.value)) })}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    aria-label={`Frame time of ${a.name}`}
                    min={16}
                    value={a.frame_ms}
                    onChange={(e) => setAnim(i, { frame_ms: Math.max(16, num(e.target.value)) })}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${a.name} loops`}
                    checked={a.loop}
                    onChange={(e) => setAnim(i, { loop: e.target.checked })}
                  />
                </td>
                <td>
                  <select
                    aria-label={`Directions of ${a.name}`}
                    value={a.directions}
                    onChange={(e) => setAnim(i, { directions: Number(e.target.value) as 1 | 4 })}
                  >
                    <option value={4}>4</option>
                    <option value={1}>1</option>
                  </select>
                </td>
                <td>
                  <input
                    aria-label={`Cycle of ${a.name}`}
                    placeholder="—"
                    value={a.cycle?.join(',') ?? ''}
                    onChange={(e) => setAnim(i, { cycle: numbers(e.target.value) })}
                  />
                </td>
                <td>
                  <select
                    aria-label={`Fallback of ${a.name}`}
                    value={a.fallback ?? ''}
                    onChange={(e) => setAnim(i, { fallback: e.target.value || null })}
                  >
                    <option value="">none</option>
                    {row.animations
                      .filter((b) => b.name !== a.name)
                      .map((b) => (
                        <option key={b.name} value={b.name}>
                          {b.name}
                        </option>
                      ))}
                  </select>
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${a.name} is an attack`}
                    checked={a.armed}
                    onChange={(e) => setAnim(i, { armed: e.target.checked })}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="small"
                    onClick={() =>
                      setRow({ ...row, animations: row.animations.filter((_, j) => j !== i) })
                    }
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button
          type="button"
          className="small"
          onClick={() =>
            setRow({
              ...row,
              animations: [...row.animations, blankAnimation(row.animations.length + 1)],
            })
          }
        >
          Add animation
        </button>

        <h3>Layer order</h3>
        <p className="hint">
          Back to front. The most specific rule wins: animation and direction, then animation, then
          direction, then * and *.
        </p>
        <div className="rules">
          {row.layer_order.map((r, i) => (
            <div className="rule" key={i} data-rule={i}>
              <div className="rule-head">
                <select
                  aria-label={`Rule ${i + 1} animation`}
                  value={r.animation}
                  onChange={(e) => setRule(i, { animation: e.target.value })}
                >
                  <option value="*">every animation</option>
                  {row.animations.map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`Rule ${i + 1} direction`}
                  value={r.direction}
                  onChange={(e) =>
                    setRule(i, { direction: e.target.value as LayerOrderRule['direction'] })
                  }
                >
                  {DIRECTION_CHOICES.map((d) => (
                    <option key={d} value={d}>
                      {d === '*' ? 'every direction' : d}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="small"
                  onClick={() =>
                    setRow({ ...row, layer_order: row.layer_order.filter((_, j) => j !== i) })
                  }
                >
                  Remove rule
                </button>
              </div>
              <ol className="layer-list" aria-label={`Rule ${i + 1} layers`}>
                {r.layers.map((l, k) => (
                  <li key={l}>
                    <span>{l}</span>
                    <button
                      type="button"
                      className="small"
                      aria-label={`Move ${l} back`}
                      onClick={() => moveLayer(i, k, k - 1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="small"
                      aria-label={`Move ${l} forward`}
                      onClick={() => moveLayer(i, k, k + 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="small"
                      aria-label={`Drop ${l}`}
                      onClick={() => setRule(i, { layers: r.layers.filter((x) => x !== l) })}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ol>
              <select
                aria-label={`Add a layer to rule ${i + 1}`}
                value=""
                onChange={(e) =>
                  e.target.value && setRule(i, { layers: [...r.layers, e.target.value] })
                }
              >
                <option value="">Add a layer…</option>
                {PAPERDOLL_LAYERS.filter((l) => !r.layers.includes(l)).map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="small"
          onClick={() =>
            setRow({
              ...row,
              layer_order: [
                ...row.layer_order,
                { animation: '*', direction: '*', layers: [...PAPERDOLL_LAYERS] },
              ],
            })
          }
        >
          Add rule
        </button>
      </section>

      <Previewer key={row.key} preset={preset} />
    </Split>
  );
}

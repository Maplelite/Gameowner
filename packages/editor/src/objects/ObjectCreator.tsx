import { useEffect, useMemo, useState } from 'react';
import { editorApi, errorText } from '../api.js';
import { usePainterSaved } from '../painter.js';
import { base64Of } from '../assets/AssetsPanel.js';
import { ObjectThumb, type ObjectSetRow } from '../assets/ObjectSets.js';
import { usageOf } from '../UsedBy.js';
import {
  BLOCK,
  MAX_BLOCKS,
  blockCount,
  commit,
  emptyComposition,
  erase,
  fromSaved,
  move,
  place,
  redo,
  resize,
  sourcesOf,
  startHistory,
  toSaved,
  undo,
  type Block,
  type History,
} from './composition.js';

interface LibraryImage {
  hash: string;
  name: string;
  url: string;
  width: number | null;
  height: number | null;
}

type MadeSet = ObjectSetRow & { composition?: ReturnType<typeof toSaved> | null };
interface Stored {
  key: string;
  row: MadeSet;
  revision: number;
}

const KINDS = ['prop', 'tree', 'rock', 'building part', 'decoration', 'plant', 'furniture'];
/** The object grid is shown at twice its size. */
const SCALE = 2;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  return img.decode().then(() => img);
}

/**
 * The object creator: choose a size in 32 px blocks, pick blocks from tilesets and sprite
 * sheets in the library, place them in the grid, and save the result as one object.
 */
export function ObjectCreator() {
  const [library, setLibrary] = useState<LibraryImage[]>([]);
  const [sets, setSets] = useState<Stored[]>([]);
  const [search, setSearch] = useState('');
  const [source, setSource] = useState<string | null>(null);
  const [selected, setSelected] = useState<Block | null>(null);
  const [tool, setTool] = useState<'place' | 'erase'>('place');
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [history, setHistory] = useState<History>(() => startHistory(emptyComposition(2, 2)));
  const [editing, setEditing] = useState<Stored | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('prop');
  const [solid, setSolid] = useState(false);
  const [flat, setFlat] = useState(false);
  const [foot, setFoot] = useState<{ x: number; y: number } | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const comp = history.present;
  const width = comp.cols * BLOCK;
  const height = comp.rows * BLOCK;
  const bottomCentre = { x: width / 2, y: height };
  const footAt = foot ?? bottomCentre;
  const byHash = useMemo(() => new Map(library.map((a) => [a.hash, a])), [library]);

  const loadSets = () =>
    editorApi
      .get<{ rows: Stored[] }>('/content/core-world.object-set')
      .then((r) => setSets(r.rows))
      .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  const loadLibrary = () =>
    editorApi
      .get<{ assets: LibraryImage[] }>('/assets?kind=image')
      .then((r) => setLibrary(r.assets))
      .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));

  useEffect(() => {
    void loadSets();
    void loadLibrary();
  }, []);
  // Every Painter save puts its picture in the library first (p34).
  usePainterSaved('*', () => void loadLibrary());

  useEffect(() => {
    const stop = () => setDrag(null);
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
  }, []);

  const change = (next: typeof comp) => setHistory((h) => commit(h, next));

  const setSize = (cols: number, rows: number) => {
    const c = Math.max(1, Math.min(MAX_BLOCKS, Math.round(cols) || 1));
    const r = Math.max(1, Math.min(MAX_BLOCKS, Math.round(rows) || 1));
    if (c !== comp.cols || r !== comp.rows) change(resize(comp, c, r));
  };

  const clickCell = (x: number, y: number) => {
    if (tool === 'erase') change(erase(comp, x, y));
    else if (selected) change(place(comp, x, y, selected));
  };

  const reset = () => {
    setHistory(startHistory(emptyComposition(2, 2)));
    setEditing(null);
    setName('');
    setKind('prop');
    setSolid(false);
    setFlat(false);
    setFoot(null);
    setSelected(null);
  };

  const edit = (s: Stored) => {
    const c = s.row.composition;
    const o = s.row.objects[0];
    if (!c || !o) return;
    setHistory(startHistory(fromSaved(c)));
    setEditing(s);
    setName(o.label || s.row.name);
    setKind(o.kind);
    setSolid(o.solid);
    setFlat(o.flat);
    const centre = { x: s.row.width / 2, y: s.row.height };
    setFoot(o.foot.x === centre.x && o.foot.y === centre.y ? null : o.foot);
    setMessage(null);
  };

  const remove = async (s: Stored) => {
    setMessage(null);
    try {
      const use = await usageOf('core-world.object-set', s.key);
      if (use.uses.length > 0 || use.live.length > 0) {
        const where = [...use.uses, ...use.live].map((u) => `${u.type} ${u.key}`);
        setMessage({
          kind: 'error',
          text: `Can not delete ${s.row.name || s.key}: it is used by ${[...new Set(where)].slice(0, 5).join(', ')}.`,
        });
        return;
      }
      await editorApi.del(
        `/content/core-world.object-set/${encodeURIComponent(s.key)}?revision=${s.revision}`,
      );
      if (editing?.key === s.key) reset();
      setMessage({ kind: 'ok', text: `Deleted ${s.row.name || s.key}.` });
      await loadSets();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const save = async () => {
    setMessage(null);
    if (!name.trim()) return setMessage({ kind: 'error', text: 'Give the object a name.' });
    if (blockCount(comp) === 0)
      return setMessage({ kind: 'error', text: 'Place at least one block.' });
    setBusy(true);
    try {
      const hashes = sourcesOf(comp);
      const images = new Map<string, HTMLImageElement>();
      for (const h of hashes) {
        const a = byHash.get(h);
        if (!a) throw new Error('A source image is no longer in the library.');
        images.set(h, await loadImage(a.url));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      comp.cells.forEach((b, i) => {
        if (!b) return;
        const dx = (i % comp.cols) * BLOCK;
        const dy = Math.floor(i / comp.cols) * BLOCK;
        ctx.drawImage(
          images.get(b.source)!,
          b.bx * BLOCK,
          b.by * BLOCK,
          BLOCK,
          BLOCK,
          dx,
          dy,
          BLOCK,
          BLOCK,
        );
      });
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('could not make the picture'))),
          'image/png',
        ),
      );
      const base = slug(name) || 'object';
      let key = editing?.key ?? `made-${base}`;
      if (!editing) {
        const taken = new Set(sets.map((s) => s.key));
        for (let n = 2; taken.has(key); n++) key = `made-${base}-${n}`;
      }
      const up = await editorApi.post<{ asset: { hash: string } }>('/assets', {
        name: key,
        tags: ['objects', 'made'],
        data: await base64Of(new File([blob], `${key}.png`)),
      });
      // The credits of the sources, once each.
      const credits = [
        ...new Set(
          sets
            .filter((s) => hashes.includes(s.row.image) && s.row.credits)
            .flatMap((s) => s.row.credits.split('\n')),
        ),
      ].join('\n');
      const row = {
        key,
        name: name.trim(),
        image: up.asset.hash,
        image_mime: 'image/png',
        width,
        height,
        credits,
        composition: toSaved(comp),
        objects: [
          {
            id: key,
            label: name.trim(),
            kind,
            sprite: { x: 0, y: 0, w: width, h: height },
            foot: footAt,
            shadow: null,
            flat,
            solid,
          },
        ],
      };
      await editorApi.put(`/content/core-world.object-set/${encodeURIComponent(key)}`, {
        row,
        revision: editing?.revision ?? 0,
      });
      setMessage({ kind: 'ok', text: `Saved ${name.trim()}.` });
      reset();
      await Promise.all([loadSets(), loadLibrary()]);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const shown = library.filter(
    (a) => !search || a.name.toLowerCase().includes(search.toLowerCase()),
  );
  const src = source ? byHash.get(source) : undefined;
  const made = sets.filter((s) => s.row.composition);

  return (
    <div
      className="assets-tab object-creator"
      data-unsaved={history.past.length > 0 || name.trim() !== ''}
    >
      <section>
        <h2>Created objects</h2>
        {made.length === 0 ? (
          <p className="muted">None yet: make one below.</p>
        ) : (
          <ul className="object-list">
            {made.map((s) => (
              <li key={s.key} data-made={s.key}>
                {s.row.objects[0] && <ObjectThumb set={s.row} object={s.row.objects[0]} />}
                <span>{s.row.name || s.key}</span>
                <span className="muted">
                  {s.row.width / BLOCK} by {s.row.height / BLOCK} blocks
                </span>
                <button type="button" onClick={() => edit(s)}>
                  Edit
                </button>
                <button type="button" onClick={() => void remove(s)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>{editing ? `Edit ${editing.row.name || editing.key}` : 'Object creator'}</h2>
        <div className="creator-fields">
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Width (blocks)
            <input
              type="number"
              min={1}
              max={MAX_BLOCKS}
              value={comp.cols}
              onChange={(e) => setSize(Number(e.target.value), comp.rows)}
            />
          </label>
          <label>
            Height (blocks)
            <input
              type="number"
              min={1}
              max={MAX_BLOCKS}
              value={comp.rows}
              onChange={(e) => setSize(comp.cols, Number(e.target.value))}
            />
          </label>
          <label>
            Kind
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {[...new Set([...KINDS, kind])].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label className="inline">
            <input type="checkbox" checked={solid} onChange={(e) => setSolid(e.target.checked)} />
            Solid (blocks walking)
          </label>
          <label className="inline">
            <input type="checkbox" checked={flat} onChange={(e) => setFlat(e.target.checked)} />
            Flat (lies on the ground)
          </label>
          <label>
            Foot x (pixels)
            <input
              type="number"
              min={0}
              max={width}
              value={footAt.x}
              onChange={(e) => setFoot({ ...footAt, x: Number(e.target.value) })}
            />
          </label>
          <label>
            Foot y (pixels)
            <input
              type="number"
              min={0}
              max={height}
              value={footAt.y}
              onChange={(e) => setFoot({ ...footAt, y: Number(e.target.value) })}
            />
          </label>
          <button type="button" onClick={() => setFoot(null)} disabled={foot === null}>
            Foot at bottom centre
          </button>
        </div>

        <div className="creator-toolbar">
          <button
            type="button"
            aria-pressed={tool === 'erase'}
            onClick={() => setTool(tool === 'erase' ? 'place' : 'erase')}
          >
            Eraser
          </button>
          <button
            type="button"
            onClick={() => setHistory(undo)}
            disabled={history.past.length === 0}
          >
            Undo
          </button>
          <button
            type="button"
            onClick={() => setHistory(redo)}
            disabled={history.future.length === 0}
          >
            Redo
          </button>
          <span className="muted">
            {selected
              ? `Block ${selected.bx},${selected.by} chosen: click a cell to place it.`
              : 'Choose a block from an image first.'}
          </span>
        </div>

        <div
          className="creator-grid"
          data-testid="object-grid"
          style={{
            width: width * SCALE,
            height: height * SCALE,
            gridTemplateColumns: `repeat(${comp.cols}, ${BLOCK * SCALE}px)`,
          }}
        >
          {comp.cells.map((b, i) => {
            const x = i % comp.cols;
            const y = Math.floor(i / comp.cols);
            const a = b ? byHash.get(b.source) : undefined;
            return (
              <div
                key={i}
                className="creator-cell"
                data-cell={`${x},${y}`}
                data-filled={b ? 'true' : 'false'}
                style={
                  b && a && a.width && a.height
                    ? {
                        backgroundImage: `url(${a.url})`,
                        backgroundSize: `${a.width * SCALE}px ${a.height * SCALE}px`,
                        backgroundPosition: `${-b.bx * BLOCK * SCALE}px ${-b.by * BLOCK * SCALE}px`,
                      }
                    : undefined
                }
                onMouseDown={() => setDrag(b ? { x, y } : null)}
                onMouseUp={() => {
                  if (drag && (drag.x !== x || drag.y !== y)) change(move(comp, drag, { x, y }));
                  else clickCell(x, y);
                  setDrag(null);
                }}
              />
            );
          })}
          <span
            className="creator-foot"
            title="Foot"
            style={{ left: footAt.x * SCALE, top: footAt.y * SCALE }}
          />
        </div>

        <p>
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            Save object
          </button>{' '}
          {editing && (
            <button type="button" onClick={reset}>
              Cancel editing
            </button>
          )}
        </p>
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
            {message.text}
          </p>
        )}
      </section>

      <section>
        <h2>Source images</h2>
        <label>
          Search by name
          <input value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <ul className="map-list creator-sources" aria-label="Source images">
          {shown.slice(0, 40).map((a) => (
            <li key={a.hash} data-source-name={a.name}>
              <button
                type="button"
                className="link"
                aria-current={source === a.hash}
                onClick={() => setSource(a.hash)}
              >
                {a.name}
              </button>{' '}
              <span className="muted">
                {a.width}x{a.height}
              </span>
            </li>
          ))}
        </ul>
        {src && src.width && src.height && (
          <div className="creator-source">
            <div
              data-testid="source-image"
              style={{
                width: src.width,
                height: src.height,
                backgroundImage: `url(${src.url})`,
              }}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                const bx = Math.floor(((e.clientX - r.left) / r.width) * (src.width! / BLOCK));
                const by = Math.floor(((e.clientY - r.top) / r.height) * (src.height! / BLOCK));
                if (bx >= 0 && by >= 0 && bx * BLOCK < src.width! && by * BLOCK < src.height!) {
                  setSelected({ source: src.hash, bx, by });
                  setTool('place');
                }
              }}
            >
              {selected && selected.source === src.hash && (
                <span
                  className="creator-picked"
                  style={{ left: selected.bx * BLOCK, top: selected.by * BLOCK }}
                />
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

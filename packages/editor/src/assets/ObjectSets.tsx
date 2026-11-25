import { useEffect, useRef, useState } from 'react';
import { editorApi, errorText } from '../api.js';
import { openInPainter, usePainterSaved } from '../painter.js';
import { EditInPainter } from './TilesetEditor.js';
import { packShelves } from './pack.js';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ObjectEntry {
  id: string;
  label: string;
  kind: string;
  sprite: Rect;
  foot: { x: number; y: number };
  shadow: Rect | null;
  flat: boolean;
  solid: boolean;
  /** What glows and what light it gives (B2.17); missing in sets saved before. */
  glow?: (Rect & { strength: number }) | null;
  light?: { radius: number; color: string; intensity: number } | null;
  shaft?: { length: number; width: number; intensity: number } | null;
}

export interface ObjectSetRow {
  key: string;
  name: string;
  image: string;
  image_mime: 'image/png' | 'image/webp';
  width: number;
  height: number;
  credits: string;
  objects: ObjectEntry[];
}

export interface PickedImage {
  hash: string;
  name: string;
  url: string;
  width: number | null;
  height: number | null;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'object';

export const setImageUrl = (s: Pick<ObjectSetRow, 'image' | 'image_mime'>) =>
  `/assets/${s.image}.${s.image_mime === 'image/webp' ? 'webp' : 'png'}`;

/** Trees and rocks block movement by default; the designer can change it per object. */
const solidKind = (kind: string) => kind === 'tree' || kind === 'rock';

function readFile(file: File, as: 'text' | 'base64'): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () =>
      resolve(as === 'text' ? String(r.result) : String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error ?? new Error('could not read the file'));
    if (as === 'text') r.readAsText(file);
    else r.readAsDataURL(file);
  });
}

async function saveSet(row: ObjectSetRow, revision: number): Promise<number> {
  const saved = await editorApi.put<{ revision: number }>(
    `/content/core-world.object-set/${encodeURIComponent(row.key)}`,
    { row, revision },
  );
  return saved.revision;
}

/** One object's picture, cut from its set's atlas. */
export function ObjectThumb({
  set,
  object,
  size = 48,
}: {
  set: ObjectSetRow;
  object: ObjectEntry;
  size?: number;
}) {
  const s = object.sprite;
  const scale = Math.min(1, size / Math.max(s.w, s.h));
  return (
    <span
      className="object-thumb"
      style={{
        width: size,
        height: size,
        backgroundImage: `url(${setImageUrl(set)})`,
        backgroundPosition: `${-s.x * scale + (size - s.w * scale) / 2}px ${-s.y * scale + (size - s.h * scale) / 2}px`,
        backgroundSize: `${set.width * scale}px ${set.height * scale}px`,
      }}
    />
  );
}

/**
 * Object sets (design 21: atlas packing): import an atlas made elsewhere (PNG and its JSON,
 * as `pnpm lpc:objects` writes), or pack images from the library into one, then set each
 * object's label, kind and whether it blocks movement.
 */
export function ObjectSets({
  picked,
  onPacked,
  painter = false,
}: {
  picked: PickedImage[];
  onPacked(): void;
  /** Painter is served to this account: each set has Edit in Painter (p34). */
  painter?: boolean;
}) {
  const [sets, setSets] = useState<{ key: string; row: ObjectSetRow; revision: number }[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const png = useRef<HTMLInputElement>(null);
  const json = useRef<HTMLInputElement>(null);

  const load = () =>
    editorApi
      .get<{ rows: typeof sets }>('/content/core-world.object-set')
      .then((r) => setSets(r.rows))
      .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));

  useEffect(() => {
    void load();
  }, []);
  // An object set Painter saved shows at once (p34); a set open below keeps what was typed.
  usePainterSaved(['core-world.object-set'], () => void load());

  const importAtlas = async () => {
    setMessage(null);
    const image = png.current?.files?.[0];
    const meta = json.current?.files?.[0];
    if (!image || !meta) {
      setMessage({ kind: 'error', text: 'Choose the atlas PNG and its JSON.' });
      return;
    }
    try {
      // The JSON is data from a file: read the fields we use, check them, keep nothing else.
      const atlas = JSON.parse(await readFile(meta, 'text')) as {
        name?: unknown;
        width?: unknown;
        height?: unknown;
        objects?: Record<string, Record<string, unknown>>;
      };
      if (typeof atlas.width !== 'number' || typeof atlas.height !== 'number' || !atlas.objects) {
        throw new Error('That JSON is not an object atlas (it needs width, height and objects).');
      }
      const up = await editorApi.post<{ asset: { hash: string; mime: string } }>('/assets', {
        name: image.name.replace(/\.[^.]+$/, ''),
        tags: ['objects'],
        data: await readFile(image, 'base64'),
      });
      const name = typeof atlas.name === 'string' ? atlas.name : meta.name.replace(/\.[^.]+$/, '');
      const objects: ObjectEntry[] = Object.entries(atlas.objects).map(([id, o]) => {
        const kind = typeof o.kind === 'string' ? o.kind : 'prop';
        return {
          id: slug(id),
          label: typeof o.label === 'string' ? o.label : id,
          kind,
          sprite: o.sprite as Rect,
          foot: o.foot as { x: number; y: number },
          shadow: (o.shadow as Rect | undefined) ?? null,
          flat: o.flat === true,
          solid: solidKind(kind),
          // Glow, light and beam as the atlas gives them; the server checks their shapes.
          glow: (o.glow as ObjectEntry['glow']) ?? null,
          light: (o.light as ObjectEntry['light']) ?? null,
          shaft: (o.shaft as ObjectEntry['shaft']) ?? null,
        };
      });
      const row: ObjectSetRow = {
        key: slug(name),
        name,
        image: up.asset.hash,
        image_mime: up.asset.mime === 'image/webp' ? 'image/webp' : 'image/png',
        width: atlas.width,
        height: atlas.height,
        credits: '',
        objects,
      };
      const existing = sets.find((s) => s.key === row.key);
      await saveSet(row, existing?.revision ?? 0);
      setMessage({ kind: 'ok', text: `Imported ${objects.length} objects as ${row.key}.` });
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const pack = async () => {
    setMessage(null);
    try {
      const imgs = await Promise.all(
        picked.map(async (p) => {
          const img = new Image();
          img.src = p.url;
          await img.decode();
          return img;
        }),
      );
      const { placed, width, height } = packShelves(
        imgs.map((i) => ({ w: i.naturalWidth, h: i.naturalHeight })),
      );
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      placed.forEach((p, i) => ctx.drawImage(imgs[i]!, p.x, p.y));
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('could not encode the atlas'))),
          'image/png',
        ),
      );
      const data = await readFile(new File([blob], 'atlas.png'), 'base64');
      const key = `objects-${Date.now().toString(36)}`;
      const up = await editorApi.post<{ asset: { hash: string } }>('/assets', {
        name: key,
        tags: ['objects', 'atlas'],
        data,
      });
      const row: ObjectSetRow = {
        key,
        name: key,
        image: up.asset.hash,
        image_mime: 'image/png',
        width,
        height,
        credits: '',
        // Each image stands on the middle of its bottom edge until the designer moves it.
        objects: placed.map((p, i) => ({
          id: slug(picked[i]!.name),
          label: picked[i]!.name,
          kind: 'prop',
          sprite: { x: p.x, y: p.y, w: p.w, h: p.h },
          foot: { x: p.w / 2, y: p.h },
          shadow: null,
          flat: false,
          solid: false,
        })),
      };
      await saveSet(row, 0);
      setMessage({ kind: 'ok', text: `Packed ${placed.length} images into ${key}.` });
      onPacked();
      await load();
      setOpen(key);
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const current = sets.find((s) => s.key === open);
  return (
    <section className="object-sets">
      <h2>Object sets</h2>
      <div className="import-atlas">
        <label>
          Atlas image
          <input ref={png} type="file" accept="image/png,image/webp" aria-label="Atlas image" />
        </label>
        <label>
          Atlas JSON
          <input ref={json} type="file" accept="application/json,.json" aria-label="Atlas JSON" />
        </label>
        <button type="button" onClick={() => void importAtlas()}>
          Import atlas
        </button>
        <button type="button" disabled={picked.length === 0} onClick={() => void pack()}>
          Pack {picked.length || ''} chosen images
        </button>
      </div>
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
          {message.text}
        </p>
      )}
      <ul className="map-list">
        {sets.map((s) => (
          <li key={s.key} data-object-set={s.key}>
            <button
              type="button"
              className="link"
              onClick={() => setOpen(open === s.key ? null : s.key)}
            >
              {s.row.name || s.key}
            </button>{' '}
            <span className="muted">{s.row.objects.length} objects</span>
            {painter && (
              <>
                {' '}
                <EditInPainter
                  name={s.key}
                  onClick={() => openInPainter('core-world.object-set', s.key)}
                />
              </>
            )}
          </li>
        ))}
      </ul>
      {current && (
        <SetEditor
          key={current.key}
          set={current.row}
          revision={current.revision}
          onSaved={() => void load()}
        />
      )}
    </section>
  );
}

function SetEditor({
  set,
  revision,
  onSaved,
}: {
  set: ObjectSetRow;
  revision: number;
  onSaved(): void;
}) {
  const [row, setRow] = useState(set);
  /**
   * The revision it was opened with, then each of its own saves' (p34): never the list's, which
   * reloads when Painter saves, so a save after Painter's is refused, not an overwrite.
   */
  const [rev, setRev] = useState(revision);
  const [message, setMessage] = useState<string | null>(null);
  const change = (i: number, c: Partial<ObjectEntry>) =>
    setRow({ ...row, objects: row.objects.map((o, j) => (j === i ? { ...o, ...c } : o)) });
  return (
    <div className="set-editor">
      <ul className="object-list">
        {row.objects.map((o, i) => (
          <li key={o.id}>
            <ObjectThumb set={row} object={o} />
            <input
              aria-label={`Label of ${o.id}`}
              value={o.label}
              onChange={(e) => change(i, { label: e.target.value })}
            />
            <input
              aria-label={`Kind of ${o.id}`}
              value={o.kind}
              onChange={(e) => change(i, { kind: e.target.value })}
            />
            <label className="inline">
              <input
                type="checkbox"
                checked={o.solid}
                onChange={(e) => change(i, { solid: e.target.checked })}
              />
              solid
            </label>
            <label className="inline">
              <input
                type="checkbox"
                checked={o.flat}
                onChange={(e) => change(i, { flat: e.target.checked })}
              />
              flat
            </label>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="primary"
        onClick={() =>
          void saveSet(row, rev)
            .then((next) => {
              setRev(next);
              setMessage('Saved.');
              onSaved();
            })
            .catch((err: unknown) => setMessage(errorText(err)))
        }
      >
        Save object set
      </button>
      {message && <span className="muted"> {message}</span>}
    </div>
  );
}

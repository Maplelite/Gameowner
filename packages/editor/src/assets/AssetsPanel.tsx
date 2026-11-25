import { useEffect, useState } from 'react';
import type { LibraryAsset } from '@mmorpg/module-editor';
import { editorApi, errorText } from '../api.js';
import { usePainterSaved } from '../painter.js';

type Asset = Omit<LibraryAsset, 'uploadedAt'> & { uploadedAt: string };

/** Reads a file as base64 for the upload body. */
export function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('could not read the file'));
    reader.readAsDataURL(file);
  });
}

const size = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;

/**
 * The asset manager (design 21): upload images and sounds, tag and preview them, and turn
 * an image into a tileset.
 */
export function AssetsPanel({
  onMakeTileset,
  picked,
  onPick,
  reload,
}: {
  onMakeTileset(asset: Asset): void;
  /** Images chosen for packing into an object set. */
  picked: ReadonlySet<string>;
  onPick(asset: Asset, on: boolean): void;
  /** Changes when the library should be read again. */
  reload: number;
}) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [filter, setFilter] = useState({ q: '', tag: '', kind: '' });
  const [tags, setTags] = useState('');
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const q = new URLSearchParams(Object.entries(filter).filter(([, v]) => v));
    const r = await editorApi.get<{ assets: Asset[] }>(`/assets?${q}`);
    setAssets(r.assets);
  };

  useEffect(() => {
    load().catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
    // Reload when the filter changes, or after an atlas upload.
  }, [filter, reload]);
  // Every Painter save puts its picture in the library first (p34).
  usePainterSaved('*', () => {
    load().catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  });

  const upload = async (files: FileList) => {
    setBusy(true);
    setMessage(null);
    const tagList = tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    let done = 0;
    try {
      for (const file of [...files]) {
        await editorApi.post('/assets', {
          name: file.name.replace(/\.[^.]+$/, ''),
          tags: tagList,
          data: await base64Of(file),
        });
        done++;
      }
      setMessage({ kind: 'ok', text: `Uploaded ${done} file${done === 1 ? '' : 's'}.` });
    } catch (err) {
      setMessage({ kind: 'error', text: `${done} uploaded; then: ${errorText(err)}` });
    } finally {
      setBusy(false);
      await load();
    }
  };

  return (
    <div className="assets-panel">
      <section className="upload">
        <h2>Upload</h2>
        <label>
          Files (PNG, WebP or JPEG images; OGG, MP3 or WAV sounds)
          <input
            type="file"
            multiple
            accept="image/png,image/webp,image/jpeg,audio/ogg,audio/mpeg,audio/wav"
            disabled={busy}
            onChange={(e) => e.target.files && void upload(e.target.files)}
          />
        </label>
        <label>
          Tags for these files (comma separated)
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="tiles, forest"
          />
        </label>
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
            {message.text}
          </p>
        )}
      </section>

      <section>
        <header className="rows-head">
          <h2>Library</h2>
          <div className="filters">
            <input
              type="search"
              aria-label="Search assets"
              placeholder="Name"
              value={filter.q}
              onChange={(e) => setFilter({ ...filter, q: e.target.value })}
            />
            <input
              aria-label="Tag"
              placeholder="Tag"
              value={filter.tag}
              onChange={(e) => setFilter({ ...filter, tag: e.target.value })}
            />
            <select
              aria-label="Kind"
              value={filter.kind}
              onChange={(e) => setFilter({ ...filter, kind: e.target.value })}
            >
              <option value="">All</option>
              <option value="image">Images</option>
              <option value="audio">Sounds</option>
            </select>
          </div>
        </header>
        {assets.length === 0 && <p className="muted">No assets yet.</p>}
        <ul className="asset-grid">
          {assets.map((a) => (
            <AssetCard
              key={a.hash}
              asset={a}
              picked={picked.has(a.hash)}
              onPick={(on) => onPick(a, on)}
              onChanged={() => void load()}
              onMakeTileset={onMakeTileset}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

function AssetCard({
  asset,
  picked,
  onPick,
  onChanged,
  onMakeTileset,
}: {
  asset: Asset;
  picked: boolean;
  onPick(on: boolean): void;
  onChanged(): void;
  onMakeTileset(asset: Asset): void;
}) {
  const [tags, setTags] = useState(asset.tags.join(', '));
  const [error, setError] = useState<string | null>(null);
  // Art the game's seed brought in (E15): listed, but not the library's to change or remove.
  const seeded = asset.seeded;
  const saveTags = async () => {
    const list = tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (list.join(',') === asset.tags.join(',')) return;
    try {
      await editorApi.put(`/assets/${asset.hash}`, { tags: list });
      onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <li className="asset-card" data-asset={asset.name}>
      <div className="asset-preview">
        {asset.kind === 'image' ? (
          <img src={asset.url} alt={asset.name} loading="lazy" />
        ) : (
          <audio src={asset.url} controls preload="none" />
        )}
      </div>
      <b>{asset.name}</b>
      <span className="muted">
        {asset.width ? `${asset.width}×${asset.height} · ` : ''}
        {size(asset.size)} · {asset.uploadedBy}
      </span>
      <input
        aria-label={`Tags of ${asset.name}`}
        value={tags}
        onChange={(e) => setTags(e.target.value)}
        onBlur={() => void saveTags()}
        placeholder="tags"
        disabled={seeded}
      />
      {error && <span className="error">{error}</span>}
      <div className="actions">
        {asset.kind === 'image' && (
          <>
            <button type="button" className="small" onClick={() => onMakeTileset(asset)}>
              Make tileset
            </button>
            <label className="inline small-label">
              <input type="checkbox" checked={picked} onChange={(e) => onPick(e.target.checked)} />
              for an object set
            </label>
          </>
        )}
        {!seeded && (
          <button
            type="button"
            className="small"
            onClick={() =>
              void editorApi
                .del(`/assets/${asset.hash}`)
                .then(onChanged)
                .catch((err: unknown) => setError(errorText(err)))
            }
          >
            Remove
          </button>
        )}
      </div>
    </li>
  );
}

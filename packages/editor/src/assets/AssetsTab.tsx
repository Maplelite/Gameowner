import { useEffect, useState } from 'react';
import { editorApi, errorText } from '../api.js';
import { openInPainter, usePainterSaved } from '../painter.js';
import { AssetsPanel } from './AssetsPanel.js';
import { ObjectSets, type PickedImage } from './ObjectSets.js';
import { EditInPainter, TilesetEditor, type ImageAsset } from './TilesetEditor.js';
import { Split } from '../ui/Split.js';
import { SIDE_SIZE } from '../ui/sizes.js';

/**
 * Assets and tilesets: the library, and the tileset importer for an image or a tileset. With
 * `painter` (the server serves Painter to this account), a tileset or an object set has an
 * Edit in Painter button (p34).
 */
export function AssetsTab({ painter = false }: { painter?: boolean }) {
  const [open, setOpen] = useState<{ key?: string; image?: ImageAsset } | null>(null);
  const [tilesets, setTilesets] = useState<
    { key: string; row: { name: string; columns: number; rows: number } }[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedImage[]>([]);
  const [reload, setReload] = useState(0);

  const loadTilesets = () => {
    editorApi
      .get<{ rows: typeof tilesets }>('/content/core-world.tileset')
      .then((r) => setTilesets(r.rows))
      .catch((err: unknown) => setError(errorText(err)));
  };
  useEffect(() => {
    if (!open) loadTilesets();
  }, [open]);
  // A tileset Painter saved shows in the list at once (p34).
  usePainterSaved(['core-world.tileset'], () => {
    if (!open) loadTilesets();
  });

  if (open) {
    return (
      <div className="assets-tab">
        <TilesetEditor
          tilesetKey={open.key}
          fromImage={open.image}
          onClose={() => setOpen(null)}
          painter={painter}
        />
      </div>
    );
  }
  return (
    <Split id="assets.library" label="tileset list" className="assets-split" size={SIDE_SIZE}>
      <div className="assets-tab">
        <section>
          <h2>Tilesets</h2>
          {error && <p className="error">{error}</p>}
          {tilesets.length === 0 ? (
            <p className="muted">None yet: upload an image below and choose Make tileset.</p>
          ) : (
            <ul className="map-list">
              {tilesets.map((t) => (
                <li key={t.key} data-tileset={t.key}>
                  <button type="button" className="link" onClick={() => setOpen({ key: t.key })}>
                    {t.row.name || t.key}
                  </button>{' '}
                  <span className="muted">
                    {t.key} · {t.row.columns * t.row.rows} tiles
                  </span>
                  {painter && (
                    <>
                      {' '}
                      <EditInPainter
                        onClick={() => openInPainter('core-world.tileset', t.key)}
                        name={t.key}
                      />
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        <ObjectSets
          painter={painter}
          picked={picked}
          onPacked={() => {
            setPicked([]);
            setReload((n) => n + 1);
          }}
        />
      </div>
      <div className="assets-tab">
        <AssetsPanel
          onMakeTileset={(a) => setOpen({ image: a })}
          picked={new Set(picked.map((p) => p.hash))}
          onPick={(a, on) =>
            setPicked(on ? [...picked, a] : picked.filter((p) => p.hash !== a.hash))
          }
          reload={reload}
        />
      </div>
    </Split>
  );
}

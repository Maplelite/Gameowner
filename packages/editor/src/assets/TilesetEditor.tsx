import { useEffect, useState } from 'react';
import {
  CORNER_BL,
  CORNER_BR,
  CORNER_TL,
  CORNER_TR,
  cornersText,
  missingCorners,
  readTiledTerrains,
  terrainFromBlock,
  type Terrain,
} from '@mmorpg/shared';
import { ApiError, editorApi, errorText } from '../api.js';
import { openInPainter } from '../painter.js';
import { Palette } from 'lucide-react';

export interface TileRow {
  id: number;
  name: string;
  solid: boolean;
  height: number | null;
  ramp: boolean;
  wall: number | null;
  frames: number;
  frame_ms: number;
  autotile_border: number | null;
  autotile_over: number[];
  /** How strongly its bright pixels glow on maps with bloom (B2.17); 0 for none. */
  emissive: number;
  /** The tile above it on a wall face (B2.18): a door's or a window's upper half. */
  above: number | null;
}

export interface TilesetRow {
  key: string;
  name: string;
  image: string;
  image_mime: 'image/png' | 'image/webp';
  columns: number;
  rows: number;
  cell_px: number;
  wall_tile: number;
  tiles: TileRow[];
  /** The terrain brush's terrains (E14); missing in tilesets saved before. */
  terrains?: Terrain[];
}

export interface ImageAsset {
  hash: string;
  name: string;
  mime: string;
  width: number | null;
  height: number | null;
  url: string;
}

const blankTile = (id: number): TileRow => ({
  id,
  name: '',
  solid: false,
  height: null,
  ramp: false,
  wall: null,
  frames: 1,
  frame_ms: 250,
  autotile_border: null,
  autotile_over: [],
  emissive: 0,
  above: null,
});

/** Whether a tile carries anything worth storing. */
const isPlain = (t: TileRow) =>
  !t.name &&
  !t.solid &&
  t.height === null &&
  !t.ramp &&
  t.wall === null &&
  t.frames === 1 &&
  t.autotile_border === null &&
  t.autotile_over.length === 0 &&
  !t.emissive &&
  t.above === null;

/** A box showing one tile of the sheet as a background picture, `px` pixels wide. */
function tileLook(
  row: TilesetRow,
  id: number,
  px: number,
  natural: { width: number; height: number } | null,
): React.CSSProperties {
  const scale = px / row.cell_px;
  const w = (natural?.width ?? row.columns * row.cell_px) * scale;
  const h = (natural?.height ?? row.rows * row.cell_px) * scale;
  return {
    width: px,
    height: px,
    backgroundImage: `url(${imageUrl(row)})`,
    backgroundSize: `${w}px ${h}px`,
    backgroundPosition: `-${((id - 1) % row.columns) * px}px -${Math.floor((id - 1) / row.columns) * px}px`,
    imageRendering: 'pixelated',
  };
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'tileset';

const imageUrl = (row: TilesetRow) =>
  `/assets/${row.image}.${row.image_mime === 'image/webp' ? 'webp' : 'png'}`;

/**
 * The tileset importer (design 21): an image sliced into cells, with collision, height,
 * ramp, wall, animation and autotile flags per tile, saved as a core-world.tileset row.
 */
export function TilesetEditor({
  tilesetKey,
  fromImage,
  onClose,
  painter = false,
}: {
  /** An existing tileset to open, or none for a new one from `fromImage`. */
  tilesetKey?: string;
  fromImage?: ImageAsset;
  onClose(): void;
  /** Painter is served to this account: a saved tileset has Edit in Painter (p34). */
  painter?: boolean;
}) {
  const [row, setRow] = useState<TilesetRow | null>(() =>
    fromImage
      ? {
          key: slug(fromImage.name),
          name: fromImage.name,
          image: fromImage.hash,
          image_mime: fromImage.mime === 'image/webp' ? 'image/webp' : 'image/png',
          columns: Math.max(1, Math.floor((fromImage.width ?? 32) / 32)),
          rows: Math.max(1, Math.floor((fromImage.height ?? 32) / 32)),
          cell_px: 32,
          wall_tile: 0,
          tiles: [],
        }
      : null,
  );
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState(1);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(
    fromImage?.width ? { width: fromImage.width, height: fromImage.height ?? 0 } : null,
  );
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  /** The terrain whose tiles and corners the sheet shows. */
  const [terrainSel, setTerrainSel] = useState<number | null>(null);
  const [blockName, setBlockName] = useState('');

  useEffect(() => {
    if (!tilesetKey) return;
    editorApi
      .get<{ row: TilesetRow | null; revision: number }>(
        `/content/core-world.tileset/${encodeURIComponent(tilesetKey)}`,
      )
      .then((r) => {
        setRow(r.row);
        setRevision(r.revision);
      })
      .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, [tilesetKey]);

  if (!row) return <p className="muted">{message?.text ?? 'Loading…'}</p>;

  const count = row.columns * row.rows;
  const found = row.tiles.find((t) => t.id === selected);
  // Tiles saved before B2.17 have no emissive flag, before B2.18 no tile above.
  const tile = found ? { ...blankTile(selected), ...found } : blankTile(selected);
  const setTile = (change: Partial<TileRow>) => {
    const next = { ...tile, ...change };
    const others = row.tiles.filter((t) => t.id !== selected);
    setRow({
      ...row,
      tiles: isPlain(next) ? others : [...others, next].sort((a, b) => a.id - b.id),
    });
  };
  const setCell = (cell: number) => {
    // Terrain tiles are cell numbers: another cell size would point every one at another cell.
    if ((row.terrains ?? []).length > 0) {
      setMessage({
        kind: 'error',
        text: 'Delete the terrains before changing the cell size, then import them again.',
      });
      return;
    }
    const w = natural?.width ?? row.columns * row.cell_px;
    const h = natural?.height ?? row.rows * row.cell_px;
    setRow({
      ...row,
      cell_px: cell,
      columns: Math.max(1, Math.floor(w / cell)),
      rows: Math.max(1, Math.floor(h / cell)),
    });
  };
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const terrains = row.terrains ?? [];
  const setTerrains = (next: Terrain[]) => setRow({ ...row, terrains: next });
  const shown = terrainSel === null ? undefined : terrains[terrainSel];
  /** Each tile of the shown terrain with its corners, by tile id. */
  const shownTiles = new Map<number, number>();
  for (const id of shown?.fill ?? []) shownTiles.set(id, 15);
  for (const t of shown?.tiles ?? []) shownTiles.set(t.id, t.corners);

  /** Adds terrains; one with a name already listed takes its place. */
  const addTerrains = (list: Terrain[]) => {
    const next = [...terrains];
    for (const t of list) {
      const at = next.findIndex((x) => x.name === t.name);
      if (at >= 0) next[at] = t;
      else next.push(t);
    }
    setTerrains(next);
    setTerrainSel(next.findIndex((x) => x.name === list[0]?.name));
  };

  const importFile = async (file: File) => {
    setMessage(null);
    try {
      const found = readTiledTerrains(await file.text());
      if (found.terrains.length === 0)
        throw new Error('The file has no terrains: no terrain list and no corner wangsets.');
      if (found.columns !== row.columns)
        throw new Error(
          `The file's sheet is ${found.columns} cells wide and this tileset is ${row.columns}: use the same image and cell size.`,
        );
      const usable = found.terrains.filter((t) => t.fill.length > 0);
      const count = row.columns * row.rows;
      const inside = usable.filter((t) =>
        [...t.fill, ...t.tiles.map((v) => v.id)].every((id) => id <= count),
      );
      addTerrains(inside);
      const dropped = found.terrains.length - inside.length;
      setMessage({
        kind: 'ok',
        text: `Imported ${inside.length} terrains from ${file.name}${
          found.skipped > 0 ? `; ${found.skipped} tiles draw two terrains and were left out` : ''
        }${dropped > 0 ? `; ${dropped} terrains had no fill or reached outside the image and were left out` : ''}.`,
      });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const addBlock = () => {
    const name = blockName.trim();
    if (!name) {
      setMessage({ kind: 'error', text: 'Give the terrain a name.' });
      return;
    }
    const t = terrainFromBlock(
      name,
      row,
      (selected - 1) % row.columns,
      Math.floor((selected - 1) / row.columns),
    );
    if (!t) {
      setMessage({
        kind: 'error',
        text: `A block is 3 cells wide and 6 tall: it does not fit with its top left at tile ${selected}.`,
      });
      return;
    }
    addTerrains([t]);
    setBlockName('');
    setMessage({ kind: 'ok', text: `Added terrain ${name} from the block at tile ${selected}.` });
  };

  const save = async () => {
    setMessage(null);
    try {
      const saved = await editorApi.put<{ revision: number }>(
        `/content/core-world.tileset/${encodeURIComponent(row.key)}`,
        { row, revision },
      );
      setRevision(saved.revision);
      setMessage({ kind: 'ok', text: `Saved tileset ${row.key} (revision ${saved.revision}).` });
    } catch (err) {
      const issues =
        err instanceof ApiError
          ? (err.body.issues as { path: string; message: string }[] | undefined)
          : undefined;
      setMessage({
        kind: 'error',
        text: issues?.length
          ? `${err instanceof Error ? err.message : ''} ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`
          : errorText(err),
      });
    }
  };

  const scale = Math.max(1, Math.min(3, Math.floor(512 / Math.max(row.columns * row.cell_px, 1))));
  const flagOf = (id: number) => row.tiles.find((t) => t.id === id);
  return (
    <div className="tileset-editor" data-tileset={row.key}>
      <header className="rows-head">
        <h2>Tileset {row.key}</h2>
        <div className="actions">
          <button type="button" onClick={onClose}>
            Back
          </button>
          {/* A tileset not saved yet has no row for Painter to open. */}
          {painter && revision > 0 && (
            <EditInPainter
              name={row.key}
              onClick={() => openInPainter('core-world.tileset', row.key)}
            />
          )}
          <button type="button" className="primary" onClick={() => void save()}>
            Save tileset
          </button>
        </div>
      </header>
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
          {message.text}
        </p>
      )}
      <div className="tileset-body">
        <div className="tileset-settings">
          <label>
            Key
            <input
              value={row.key}
              readOnly={revision > 0}
              onChange={(e) => setRow({ ...row, key: e.target.value })}
            />
          </label>
          <label>
            Name
            <input value={row.name} onChange={(e) => setRow({ ...row, name: e.target.value })} />
          </label>
          <label>
            Cell size
            <select value={row.cell_px} onChange={(e) => setCell(Number(e.target.value))}>
              {[16, 24, 32, 48, 64, 96, 128].map((n) => (
                <option key={n} value={n}>
                  {n} px
                </option>
              ))}
            </select>
          </label>
          <p className="muted">
            {row.columns} × {row.rows} = {count} tiles
          </p>
          <label>
            Wall face under raised ground (tile id, 0 for the first tile)
            <input
              type="number"
              min={0}
              max={count}
              value={row.wall_tile}
              onChange={(e) => setRow({ ...row, wall_tile: Number(e.target.value) })}
            />
          </label>

          <h3>Tile {selected}</h3>
          <label>
            Name
            <input
              aria-label="Tile name"
              value={tile.name}
              onChange={(e) => setTile({ name: e.target.value })}
            />
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={tile.solid}
              onChange={(e) => setTile({ solid: e.target.checked })}
            />
            Solid (blocks movement)
          </label>
          <label>
            Height painted with it (empty leaves the ground)
            <input
              aria-label="Tile height"
              type="number"
              min={0}
              max={255}
              value={tile.height ?? ''}
              onChange={(e) => setTile({ height: num(e.target.value) })}
            />
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={tile.ramp}
              onChange={(e) => setTile({ ramp: e.target.checked })}
            />
            Ramp (a slope between heights)
          </label>
          <label>
            Wall face under it (tile id)
            <input
              aria-label="Tile wall"
              type="number"
              min={1}
              max={count}
              value={tile.wall ?? ''}
              onChange={(e) => setTile({ wall: num(e.target.value) })}
            />
          </label>
          <label>
            Tile above it on a wall (a door or window&apos;s upper half; tile id)
            <input
              aria-label="Tile above"
              type="number"
              min={1}
              max={count}
              value={tile.above ?? ''}
              onChange={(e) => setTile({ above: num(e.target.value) })}
            />
          </label>
          <label>
            Animation frames (this tile and the next ones)
            <input
              aria-label="Tile frames"
              type="number"
              min={1}
              max={16}
              value={tile.frames}
              onChange={(e) => setTile({ frames: Math.max(1, Number(e.target.value)) })}
            />
          </label>
          {tile.frames > 1 && (
            <label>
              Milliseconds per frame
              <input
                type="number"
                min={16}
                value={tile.frame_ms}
                onChange={(e) => setTile({ frame_ms: Number(e.target.value) })}
              />
            </label>
          )}
          <label>
            Glow (bright pixels light up on maps with bloom; 0 for none)
            <input
              aria-label="Tile glow"
              type="number"
              min={0}
              max={4}
              step={0.1}
              value={tile.emissive}
              onChange={(e) => setTile({ emissive: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label>
            Autotile: border tile put around it
            <input
              aria-label="Autotile border"
              type="number"
              min={1}
              max={count}
              value={tile.autotile_border ?? ''}
              onChange={(e) => setTile({ autotile_border: num(e.target.value) })}
            />
          </label>
          <label>
            Autotile: over these tiles (ids, comma separated)
            <input
              aria-label="Autotile over"
              value={tile.autotile_over.join(', ')}
              onChange={(e) =>
                setTile({
                  autotile_over: e.target.value
                    .split(',')
                    .map((v) => Number(v.trim()))
                    .filter((v) => Number.isInteger(v) && v > 0),
                })
              }
            />
          </label>

          <h3>Terrains</h3>
          <p className="muted">
            For the map editor&apos;s Terrain brush: each terrain&apos;s fill, edge and corner
            tiles, with which corners of a tile are the terrain.
          </p>
          <label>
            Import from a Tiled file (.tsx) of this image
            <input
              type="file"
              accept=".tsx,.xml,.tmx,text/xml"
              aria-label="Import terrains from a Tiled file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importFile(file);
              }}
            />
          </label>
          <div className="terrain-block">
            <label>
              Name
              <input
                aria-label="New terrain name"
                value={blockName}
                onChange={(e) => setBlockName(e.target.value)}
              />
            </label>
            <button type="button" onClick={addBlock}>
              Add the 3 × 6 block at tile {selected}
            </button>
          </div>
          <ul className="terrain-list" aria-label="Terrains">
            {terrains.map((t, i) => {
              const gaps = missingCorners(t).filter((m) => m !== 9 && m !== 6);
              return (
                <li key={i} data-selected={terrainSel === i}>
                  <button
                    type="button"
                    className="terrain-pick"
                    aria-pressed={terrainSel === i}
                    aria-label={`Show terrain ${t.name} on the sheet`}
                    onClick={() => setTerrainSel(terrainSel === i ? null : i)}
                  >
                    <span
                      className="terrain-swatch"
                      style={tileLook(row, t.fill[0] ?? 1, 32, natural)}
                    />
                  </button>
                  <input
                    aria-label={`Terrain ${i + 1} name`}
                    value={t.name}
                    onChange={(e) =>
                      setTerrains(
                        terrains.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                      )
                    }
                  />
                  <span className="muted" title={gaps.map(cornersText).join(', ')}>
                    {t.fill.length} fill · {t.tiles.length} edges{gaps.length > 0 ? ' · gaps' : ''}
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete terrain ${t.name}`}
                    onClick={() => {
                      setTerrains(terrains.filter((_, j) => j !== i));
                      setTerrainSel(null);
                    }}
                  >
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="tileset-sheet" role="grid" aria-label="Tiles">
          <div
            className="sheet"
            style={{
              width: row.columns * row.cell_px * scale,
              height: row.rows * row.cell_px * scale,
            }}
          >
            <img
              src={imageUrl(row)}
              alt=""
              style={{
                width: (natural?.width ?? row.columns * row.cell_px) * scale,
                height: (natural?.height ?? row.rows * row.cell_px) * scale,
              }}
              onLoad={(e) =>
                setNatural({
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight,
                })
              }
            />
            {Array.from({ length: count }, (_, i) => {
              const id = i + 1;
              const f = flagOf(id);
              return (
                <button
                  key={id}
                  type="button"
                  role="gridcell"
                  aria-label={`Tile ${id}`}
                  aria-selected={selected === id}
                  className="cell"
                  style={{
                    left: (i % row.columns) * row.cell_px * scale,
                    top: Math.floor(i / row.columns) * row.cell_px * scale,
                    width: row.cell_px * scale,
                    height: row.cell_px * scale,
                  }}
                  onClick={() => setSelected(id)}
                >
                  {shownTiles.has(id) && (
                    <span className="corners" data-tile-corners={shownTiles.get(id)}>
                      {(
                        [
                          [CORNER_TL, 'tl'],
                          [CORNER_TR, 'tr'],
                          [CORNER_BL, 'bl'],
                          [CORNER_BR, 'br'],
                        ] as const
                      ).map(([bit, at]) => (
                        <i
                          key={at}
                          className={`corner ${at}`}
                          data-on={(shownTiles.get(id)! & bit) !== 0}
                        />
                      ))}
                    </span>
                  )}
                  {f && (
                    <span className="flags">
                      {f.solid ? 'S' : ''}
                      {f.height !== null ? `H${f.height}` : ''}
                      {f.ramp ? 'R' : ''}
                      {f.frames > 1 ? `×${f.frames}` : ''}
                      {f.autotile_border !== null ? 'A' : ''}
                      {f.emissive ? 'G' : ''}
                      {(f.above ?? null) !== null ? '↑' : ''}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="hint">
            Terrain corners: a lit dot is a corner of the tile that is the terrain.
          </p>
          <p className="hint">
            S solid · H height · R ramp · ×n animated · A autotile · G glow · ↑ stacks a tile above
            it on walls
          </p>
        </div>
      </div>
    </div>
  );
}

/** Edit in Painter (p34): opens the row in Painter, in a new tab. */
export function EditInPainter({ name, onClick }: { name: string; onClick(): void }) {
  return (
    <button
      type="button"
      className="small"
      title={`Open ${name} in Painter in a new tab`}
      onClick={onClick}
    >
      <Palette aria-hidden="true" size={14} /> Edit in Painter
    </button>
  );
}

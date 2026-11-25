import { useEffect, useState } from 'react';
import { editorApi, errorText } from '../api.js';
import { KEY, useStrings } from '../events/DialogText.js';
import { childrenOf, descendantsOf, withLeases, type MapSummary } from './mapTree.js';

/** One layer of a map's sky: a colour behind the lane, scrolling slower than the level. */
interface SkyLayer {
  color: string;
  parallax: number;
  distance: number;
}

interface MapRow {
  id: number;
  name: string;
  width: number;
  height: number;
  tile_size: number;
  bgm: string;
  kind: 'field' | 'instance';
  pitch: number;
  tilt_shift: boolean;
  spawn_x: number;
  spawn_y: number;
  return_map: number | null;
  background?: SkyLayer[];
  parent: number | null;
  sort: number;
  [k: string]: unknown;
}

interface ZoneRow {
  map: number;
  rule: 'safe' | 'home' | 'normal' | 'contested' | 'lawless';
  side: number | null;
}

/** The PvP rules in plain words (the owner's rules of 16 November). */
const ZONE_TEXT: Record<ZoneRow['rule'], string> = {
  safe: 'Safe (nobody fights)',
  home: "Home (a side's own ground: its players may attack intruders)",
  normal: 'Normal (the other side; attackers turn pink, killers red)',
  contested: 'Contested (held by the side that earns the most EXP here)',
  lawless: 'Lawless (the other side; no pink or red)',
};

export function mapLabel(m: MapSummary, textOf: (key: string) => string | undefined): string {
  return m.row.name ? (textOf(m.row.name) ?? m.row.name) : `Map ${m.row.id}`;
}

/**
 * Map properties (like Punkland's): the settings of one map in plain words. Saves the map
 * row under the map's edit lock. The size is shown but not changed: the map's layers are
 * stored in 16 by 16 tile chunks, and cutting or growing them could lose painted tiles.
 */
export function MapProperties({
  mapId,
  maps,
  openMap,
  unsaved,
  onClose,
  onSaved,
}: {
  mapId: number;
  maps: MapSummary[];
  /** The map open in the map editor, whose edit lock that editor keeps. */
  openMap: number | null;
  /** The open map has changes the map editor has not saved yet. */
  unsaved: boolean;
  onClose(): void;
  onSaved(): void;
}) {
  const strings = useStrings();
  const [row, setRow] = useState<MapRow | null>(null);
  const [revision, setRevision] = useState(0);
  const [sounds, setSounds] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [parent, setParent] = useState<number | null>(null);
  const [bgm, setBgm] = useState('');
  const [kind, setKind] = useState<MapRow['kind']>('field');
  const [town, setTown] = useState<number | null>(null);
  const [sx, setSx] = useState('0');
  const [sy, setSy] = useState('0');
  const [pitch, setPitch] = useState('50');
  const [tilt, setTilt] = useState(false);
  /** The map's sky, furthest layer first. */
  const [sky, setSky] = useState<SkyLayer[]>([]);
  /** The map's PvP rule (pvp.zone); null when the game has no pvp module. */
  const [zone, setZone] = useState<ZoneRow | null>(null);
  const [zoneRev, setZoneRev] = useState(0);
  const [zoneRule, setZoneRule] = useState<ZoneRow['rule']>('safe');
  const [zoneSide, setZoneSide] = useState<number | null>(null);
  const [sides, setSides] = useState<{ id: number; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [r, audio] = await Promise.all([
          editorApi.get<{ row: MapRow; revision: number }>(`/content/core-world.map/${mapId}`),
          editorApi
            .get<{ rows: { key: string; row: { id: string; kind: string } }[] }>(
              '/content/audio.def',
            )
            .catch(() => ({ rows: [] })),
        ]);
        const [zones, factions] = await Promise.all([
          editorApi
            .get<{ rows: { key: string; row: ZoneRow; revision: number }[] }>('/content/pvp.zone')
            .catch(() => null),
          editorApi
            .get<{ rows: { row: { id: number; name: string } }[] }>('/content/factions.faction')
            .catch(() => ({ rows: [] })),
        ]);
        if (!live) return;
        if (zones) {
          const z = zones.rows.find((x) => x.row.map === mapId);
          setZone(z?.row ?? { map: mapId, rule: 'safe', side: null });
          setZoneRev(z?.revision ?? 0);
          setZoneRule(z?.row.rule ?? 'safe');
          setZoneSide(z?.row.side ?? null);
          setSides(factions.rows.map((f) => f.row));
        }
        const m = r.row;
        setRow(m);
        setRevision(r.revision);
        setSounds(audio.rows.filter((s) => s.row.kind === 'bgm').map((s) => s.row.id));
        setName(m.name ? (strings.textOf(m.name) ?? m.name) : '');
        setParent(m.parent ?? null);
        setBgm(m.bgm ?? '');
        setKind(m.kind ?? 'field');
        setTown(m.return_map ?? null);
        setSx(String(Math.floor(m.spawn_x / m.tile_size)));
        setSy(String(Math.floor(m.spawn_y / m.tile_size)));
        setPitch(String(m.pitch ?? 50));
        setTilt(Boolean(m.tilt_shift));
        setSky((m.background ?? []).map((l) => ({ ...l })));
      } catch (err) {
        if (live) setError(errorText(err));
      }
    })();
    return () => {
      live = false;
    };
    // The strings may arrive after the row; the name is read once, when the row loads.
  }, [mapId]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  const nameOf = (m: MapSummary) => mapLabel(m, strings.textOf);
  const inside = new Set([mapId, ...descendantsOf(maps, mapId)]);

  const save = async () => {
    if (!row) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const sxN = Number(sx);
      const syN = Number(sy);
      if (!Number.isInteger(sxN) || !Number.isInteger(syN) || sxN < 0 || syN < 0) {
        throw new Error('The start point must be whole tiles, 0 or more.');
      }
      if (sxN >= row.width || syN >= row.height) {
        throw new Error(
          `The start point must be inside the map: x 0 to ${row.width - 1}, y 0 to ${row.height - 1}.`,
        );
      }
      const tilt20 = Number(pitch);
      if (!(tilt20 >= 20 && tilt20 <= 80)) throw new Error('Camera tilt is 20 to 80 degrees.');
      // A map's name is a string key; its text lives in the Text table.
      let key = row.name;
      const typed = name.trim();
      const was = row.name ? (strings.textOf(row.name) ?? row.name) : '';
      if (typed !== was) {
        if (typed && KEY.test(typed)) key = typed;
        else if (!typed) key = '';
        else {
          key = row.name && KEY.test(row.name) ? row.name : `maps.map.${mapId}.name`;
          await strings.put(key, typed);
        }
      }
      const last = childrenOf(maps, parent).reduce((n, m) => Math.max(n, (m.row.sort ?? 0) + 1), 0);
      const next: MapRow = {
        ...row,
        name: key,
        parent,
        sort: parent === (row.parent ?? null) ? row.sort : last,
        bgm,
        kind,
        return_map: town,
        spawn_x: sxN * row.tile_size,
        spawn_y: syN * row.tile_size,
        pitch: tilt20,
        tilt_shift: tilt,
        background: sky,
      };
      if (zone && zoneRule === 'home' && zoneSide === null) {
        throw new Error('A home zone needs the side whose home it is.');
      }
      const z: ZoneRow = { map: mapId, rule: zoneRule, side: zoneSide };
      const zoneChanged = zone && (z.rule !== zone.rule || z.side !== zone.side);
      // The PvP rule is keyed by the map, so it is saved under the same edit lock.
      const out = await withLeases([mapId], openMap, async () => {
        const saved = await editorApi.put<{ revision: number }>(
          `/content/core-world.map/${mapId}`,
          { row: next, revision },
        );
        if (zoneChanged) {
          const put = await editorApi.put<{ revision: number }>(`/content/pvp.zone/${mapId}`, {
            row: z,
            revision: zoneRev,
          });
          setZone(z);
          setZoneRev(put.revision);
        }
        return saved;
      });
      setRow(next);
      setRevision(out.revision);
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  };

  const others = [...maps].sort((a, b) => a.row.id - b.row.id);
  const blocked = unsaved && openMap === mapId;
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog map-properties"
        noValidate
        role="dialog"
        aria-label="Map properties"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2>Map properties</h2>
        {!row ? (
          error ? null : (
            <p className="muted">Loading…</p>
          )
        ) : (
          <>
            {blocked && (
              <p className="notice" role="alert">
                This map has changes the map editor has not saved yet. Close this window, save the
                map, and open Map properties again.
              </p>
            )}
            <label>
              Name
              <input
                autoFocus
                value={name}
                placeholder="Harbour Town"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Inside
              <select
                value={parent ?? ''}
                onChange={(e) => setParent(e.target.value === '' ? null : Number(e.target.value))}
              >
                <option value="">Top level</option>
                {others
                  .filter((m) => !inside.has(m.row.id))
                  .map((m) => (
                    <option key={m.row.id} value={m.row.id}>
                      {nameOf(m)} (#{m.row.id})
                    </option>
                  ))}
              </select>
            </label>
            <p className="hint">
              Size: {row.width} × {row.height} tiles (one tile is {row.tile_size} pixels). The size
              is set when the map is made; to get another size, make a new map and copy what you
              want into it.
            </p>
            <label>
              Music
              <select value={bgm} onChange={(e) => setBgm(e.target.value)}>
                <option value="">No music</option>
                {(sounds.includes(bgm) || !bgm ? sounds : [...sounds, bgm]).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Map type
              <select value={kind} onChange={(e) => setKind(e.target.value as MapRow['kind'])}>
                <option value="field">Field (everyone shares it)</option>
                <option value="instance">
                  Instance (each group gets its own copy, e.g. dungeons)
                </option>
              </select>
            </label>
            <label>
              Return town
              <select
                value={town ?? ''}
                onChange={(e) => setTown(e.target.value === '' ? null : Number(e.target.value))}
              >
                <option value="">None</option>
                {others
                  .filter((m) => m.row.id !== mapId)
                  .map((m) => (
                    <option key={m.row.id} value={m.row.id}>
                      {nameOf(m)} (#{m.row.id})
                    </option>
                  ))}
              </select>
            </label>
            <div className="item-row">
              <label>
                Start point x (tiles)
                <input
                  type="number"
                  min={0}
                  max={row.width - 1}
                  value={sx}
                  onChange={(e) => setSx(e.target.value)}
                />
              </label>
              <label>
                Start point y (tiles)
                <input
                  type="number"
                  min={0}
                  max={row.height - 1}
                  value={sy}
                  onChange={(e) => setSy(e.target.value)}
                />
              </label>
              <label>
                Camera tilt (degrees)
                <input
                  type="number"
                  min={20}
                  max={80}
                  value={pitch}
                  onChange={(e) => setPitch(e.target.value)}
                />
              </label>
            </div>
            <label className="check">
              <input type="checkbox" checked={tilt} onChange={(e) => setTilt(e.target.checked)} />
              Tilt-shift blur (blurs the top and bottom of the view, like a miniature)
            </label>
            <h3>Sky</h3>
            <p className="hint">
              The layers drawn behind the lane, furthest first. Parallax 0 nails a layer to the
              screen, 1 moves it with the level; a far hill is about 0.2. Distance sets how far
              behind the lane it sits.
            </p>
            <ul className="map-list background-layers" aria-label="Sky layers">
              {sky.map((layer, i) => (
                <li key={i} className="item-row">
                  <input
                    type="color"
                    aria-label={`Sky layer ${i + 1} colour`}
                    value={layer.color}
                    onChange={(e) =>
                      setSky(sky.map((l, n) => (n === i ? { ...l, color: e.target.value } : l)))
                    }
                  />
                  <label>
                    Parallax
                    <input
                      type="number"
                      aria-label={`Sky layer ${i + 1} parallax`}
                      min={0}
                      max={1}
                      step={0.01}
                      value={layer.parallax}
                      onChange={(e) =>
                        setSky(
                          sky.map((l, n) =>
                            n === i
                              ? {
                                  ...l,
                                  parallax: Math.min(1, Math.max(0, Number(e.target.value) || 0)),
                                }
                              : l,
                          ),
                        )
                      }
                    />
                  </label>
                  <label>
                    Distance
                    <input
                      type="number"
                      aria-label={`Sky layer ${i + 1} distance`}
                      min={0}
                      max={1024}
                      value={layer.distance}
                      onChange={(e) =>
                        setSky(
                          sky.map((l, n) =>
                            n === i
                              ? {
                                  ...l,
                                  distance: Math.min(
                                    1024,
                                    Math.max(0, Number(e.target.value) || 0),
                                  ),
                                }
                              : l,
                          ),
                        )
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="danger"
                    aria-label={`Remove sky layer ${i + 1}`}
                    onClick={() => setSky(sky.filter((_, n) => n !== i))}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={sky.length >= 8}
              onClick={() =>
                setSky([
                  ...sky,
                  { color: '#7fa2b8', parallax: 0.3, distance: 100 + sky.length * 80 },
                ])
              }
            >
              Add a layer
            </button>
            {zone && (
              <div className="item-row">
                <label>
                  PvP zone
                  <select
                    value={zoneRule}
                    onChange={(e) => setZoneRule(e.target.value as ZoneRow['rule'])}
                  >
                    {Object.entries(ZONE_TEXT).map(([v, t]) => (
                      <option key={v} value={v}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Side
                  <select
                    value={zoneSide ?? ''}
                    onChange={(e) =>
                      setZoneSide(e.target.value === '' ? null : Number(e.target.value))
                    }
                  >
                    <option value="">None</option>
                    {sides.map((f) => (
                      <option key={f.id} value={f.id}>
                        {strings.textOf(f.name) ?? f.name} (#{f.id})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <p role="status" className="ok">
          {saved ? 'Saved' : ''}
        </p>
        <div className="actions">
          <button type="submit" className="primary" disabled={busy || !row || blocked}>
            Save
          </button>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </form>
    </div>
  );
}

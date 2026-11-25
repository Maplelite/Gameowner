import { useEffect, useState } from 'react';
import { editorApi } from '../api.js';
import { useStrings } from '../events/DialogText.js';

/** One way an aggro area can be set: the value stored, and the words the designer reads. */
export interface AreaKind {
  value: string;
  label: string;
}

interface RegionRow {
  id: number;
  map: number;
  name?: string;
}

/** The map regions a fixed aggro area can be (core-world regions), with the map each is on. */
export function useRegions(): { id: number; label: string }[] {
  const strings = useStrings();
  const [rows, setRows] = useState<RegionRow[]>([]);
  useEffect(() => {
    editorApi
      .get<{ rows: { row: RegionRow }[] }>('/content/core-world.region')
      .then((r) => setRows(r.rows.map((s) => s.row)))
      .catch(() => {});
  }, []);
  return rows
    .sort((a, b) => a.map - b.map || a.id - b.id)
    .map((r) => ({
      id: r.id,
      label: `Map ${r.map}: ${(r.name && strings.textOf(r.name)) || `region ${r.id}`} (#${r.id})`,
    }));
}

/**
 * Where an aggro area is, in plain words (owner, 7 November): a choice of kinds, and with a
 * map region the region to use. The same control serves guards, monsters, spawners and map
 * rules, with their own words for "keep what the monster has" and the like.
 */
export function AggroAreaChoice({
  name,
  kinds,
  area,
  region,
  disabled,
  onArea,
  onRegion,
}: {
  /** The start of the controls' labels: "Fight" gives "Fight aggro area". */
  name: string;
  kinds: AreaKind[];
  area: string;
  region: number;
  disabled: boolean;
  onArea(area: string): void;
  onRegion(region: number): void;
}) {
  const regions = useRegions();
  return (
    <>
      <label>
        Aggro area
        <select
          aria-label={`${name} aggro area`}
          value={area}
          disabled={disabled}
          onChange={(e) => onArea(e.target.value)}
        >
          {kinds.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      {area === 'region' && (
        <label>
          Region
          <select
            aria-label={`${name} aggro region`}
            value={region}
            disabled={disabled}
            onChange={(e) => onRegion(Number(e.target.value))}
          >
            <option value={0}>choose a region</option>
            {region > 0 && !regions.some((r) => r.id === region) && (
              <option value={region}>region #{region}</option>
            )}
            {regions.map((r) => (
              <option key={`${r.label}`} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

import { useMemo, useState } from 'react';
import { Star } from 'lucide-react';
import { ObjectThumb, type ObjectSetRow } from '../assets/ObjectSets.js';
import { readPref, writePref } from './viewPrefs.js';

/**
 * Picking what to place on a map (owner, 19 November: "better object/npc organization"): one
 * search across every object set, quick filters (Recent, Favourites, each kind of object, each
 * set), and big tiles named under the picture, each with a star to keep it in Favourites. The
 * NPC picker works the same way. Recent and Favourites are kept in this browser.
 */

type Filter = 'all' | 'recent' | 'favourites' | `kind:${string}` | `set:${string}`;

function readList(key: string): string[] {
  try {
    const v = JSON.parse(readPref(key) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Recent picks (newest first, at most 12) and favourites, remembered under `name`. */
function useLists(name: string) {
  const [recent, setRecent] = useState(() => readList(`${name}.recent`));
  const [favourites, setFavourites] = useState(() => readList(`${name}.favourites`));
  return {
    recent,
    favourites,
    used(id: string) {
      const next = [id, ...recent.filter((x) => x !== id)].slice(0, 12);
      setRecent(next);
      writePref(`${name}.recent`, JSON.stringify(next));
    },
    star(id: string) {
      const next = favourites.includes(id)
        ? favourites.filter((x) => x !== id)
        : [...favourites, id];
      setFavourites(next);
      writePref(`${name}.favourites`, JSON.stringify(next));
    },
  };
}

function Chips(props: {
  label: string;
  chips: { id: Filter; label: string }[];
  value: Filter;
  onPick(f: Filter): void;
}) {
  return (
    <div className="pick-chips" role="radiogroup" aria-label={props.label}>
      {props.chips.map((c) => (
        <button
          key={c.id}
          type="button"
          role="radio"
          aria-checked={props.value === c.id}
          onClick={() => props.onPick(c.id)}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

export function ObjectPicker(props: {
  sets: ObjectSetRow[];
  choice: { set: string; object: string } | null;
  onPick(choice: { set: string; object: string }): void;
  /** Scatter: the objects ticked (`set/object`); a tap ticks or unticks instead of picking. */
  ticked?: readonly string[];
  onTick?(id: string): void;
}) {
  const lists = useLists('placeObjects');
  const [find, setFind] = useState('');
  const [filter, setFilter] = useState<Filter>(() =>
    readList('placeObjects.recent').length > 0 ? 'recent' : 'all',
  );
  const all = useMemo(
    () =>
      props.sets.flatMap((set) =>
        set.objects.map((o) => ({ set, o, id: `${set.key}/${o.id}`, name: o.label || o.id })),
      ),
    [props.sets],
  );
  const kinds = [...new Set(all.map((x) => x.o.kind).filter(Boolean))].sort();
  const words = find.trim().toLowerCase();
  const shown = all.filter((x) => {
    if (words)
      return `${x.name} ${x.o.kind} ${x.set.name || x.set.key}`.toLowerCase().includes(words);
    if (filter === 'recent') return lists.recent.includes(x.id);
    if (filter === 'favourites') return lists.favourites.includes(x.id);
    if (filter.startsWith('kind:')) return x.o.kind === filter.slice(5);
    if (filter.startsWith('set:')) return x.set.key === filter.slice(4);
    return true;
  });
  if (filter === 'recent' && !words)
    shown.sort((a, b) => lists.recent.indexOf(a.id) - lists.recent.indexOf(b.id));
  if (props.sets.length === 0)
    return <p className="hint">No object sets yet: import or pack one in Assets.</p>;
  return (
    <div className="place-picker">
      <input
        type="search"
        aria-label="Find an object"
        placeholder="Find an object by name or kind"
        value={find}
        onChange={(e) => setFind(e.target.value)}
      />
      {!words && (
        <Chips
          label="Show objects"
          value={filter}
          onPick={setFilter}
          chips={[
            { id: 'recent', label: 'Recent' },
            { id: 'favourites', label: 'Favourites' },
            { id: 'all', label: 'All' },
            ...kinds.map((k) => ({ id: `kind:${k}` as Filter, label: k })),
            ...(props.sets.length > 1
              ? props.sets.map((s) => ({ id: `set:${s.key}` as Filter, label: s.name || s.key }))
              : []),
          ]}
        />
      )}
      <div
        className="pick-grid"
        role="listbox"
        aria-label="Objects"
        aria-multiselectable={props.ticked ? true : undefined}
      >
        {shown.map(({ set, o, id, name }) => (
          <div key={id} className="pick-tile">
            <button
              type="button"
              role="option"
              aria-selected={
                props.ticked
                  ? props.ticked.includes(id)
                  : props.choice?.set === set.key && props.choice.object === o.id
              }
              aria-label={name}
              title={`${name} (${o.kind})${o.solid ? ' · solid' : ''} · ${set.name || set.key}`}
              onClick={() => {
                lists.used(id);
                if (props.onTick) props.onTick(id);
                else props.onPick({ set: set.key, object: o.id });
              }}
            >
              <ObjectThumb set={set} object={o} size={56} />
              <span>{name}</span>
            </button>
            <button
              type="button"
              className="pick-star"
              aria-pressed={lists.favourites.includes(id)}
              aria-label={`Favourite ${name}`}
              onClick={() => lists.star(id)}
            >
              <Star size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      {shown.length === 0 && (
        <p className="hint">
          {words
            ? 'Nothing matches.'
            : filter === 'recent'
              ? 'Objects you place show here.'
              : filter === 'favourites'
                ? 'Tap the star on an object to keep it here.'
                : 'No objects here.'}
        </p>
      )}
    </div>
  );
}

export function NpcPicker(props: {
  npcs: { id: number; name: string }[];
  choice: number | null;
  onPick(id: number): void;
}) {
  const lists = useLists('placeNpcs');
  const [find, setFind] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const words = find.trim().toLowerCase();
  const shown = props.npcs.filter((n) => {
    const id = String(n.id);
    if (words) return `${n.name} ${n.id}`.toLowerCase().includes(words);
    if (filter === 'recent') return lists.recent.includes(id);
    if (filter === 'favourites') return lists.favourites.includes(id);
    return true;
  });
  return (
    <div className="place-picker">
      <input
        type="search"
        aria-label="Find an NPC"
        placeholder="Find an NPC by name or number"
        value={find}
        onChange={(e) => setFind(e.target.value)}
      />
      {!words && (
        <Chips
          label="Show NPCs"
          value={filter}
          onPick={setFilter}
          chips={[
            { id: 'all', label: 'All' },
            { id: 'recent', label: 'Recent' },
            { id: 'favourites', label: 'Favourites' },
          ]}
        />
      )}
      <div className="pick-list" role="listbox" aria-label="NPCs">
        {shown.map((n) => (
          <div key={n.id} className="pick-tile wide">
            <button
              type="button"
              role="option"
              aria-selected={props.choice === n.id}
              aria-label={n.name}
              onClick={() => {
                lists.used(String(n.id));
                props.onPick(n.id);
              }}
            >
              <span>{n.name}</span>
              <span className="muted">#{n.id}</span>
            </button>
            <button
              type="button"
              className="pick-star"
              aria-pressed={lists.favourites.includes(String(n.id))}
              aria-label={`Favourite ${n.name}`}
              onClick={() => lists.star(String(n.id))}
            >
              <Star size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      {shown.length === 0 && (
        <p className="hint">
          {props.npcs.length === 0 ? 'No NPCs yet: make one below.' : 'Nothing matches.'}
        </p>
      )}
    </div>
  );
}

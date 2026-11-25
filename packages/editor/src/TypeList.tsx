import { useEffect, useMemo, useState } from 'react';
import { editorApi, errorText } from './api.js';

export interface TypeInfo {
  id: string;
  module: string;
  key: string;
  schemaVersion: number;
  leased: boolean;
}

/** An id as words: `creation-option` reads "Creation option", `ap-gain` "Ap gain". */
export function humanName(id: string): string {
  const words = id.replace(/[-_.]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : id;
}

/** Every registered content type, by module, with a filter (the content browser and sheets). */
export function TypeList({
  selected,
  onPick,
  onError,
}: {
  selected: string | null;
  onPick(id: string): void;
  onError(text: string): void;
}) {
  const [types, setTypes] = useState<TypeInfo[]>([]);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    editorApi
      .get<{ types: TypeInfo[] }>('/types')
      .then((r) => setTypes(r.types))
      .catch((err: unknown) => onError(errorText(err)));
  }, []);

  const groups = useMemo(() => {
    const out = new Map<string, TypeInfo[]>();
    for (const t of types) {
      if (filter && !t.id.includes(filter.toLowerCase())) continue;
      out.set(t.module, [...(out.get(t.module) ?? []), t]);
    }
    return [...out.entries()];
  }, [types, filter]);

  return (
    <nav className="types" aria-label="Content types">
      <input
        type="search"
        placeholder="Filter types"
        aria-label="Filter types"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      {groups.map(([module, list]) => (
        <section key={module}>
          <h3>{humanName(module)}</h3>
          <ul>
            {list.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className={t.id === selected ? 'type selected' : 'type'}
                  aria-current={t.id === selected}
                  // The id stays the button's name (what search, sheets and tests use).
                  aria-label={`${t.id.slice(module.length + 1)}${t.leased ? ' lock' : ''}`}
                  title={t.id}
                  onClick={() => onPick(t.id)}
                >
                  {humanName(t.id.slice(module.length + 1))}
                  {t.leased && (
                    <span className="badge" title="Edited under an edit lock">
                      lock
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

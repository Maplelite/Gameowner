import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FilePlus2, Map as MapIcon, MoreHorizontal } from 'lucide-react';
import { editorApi, errorText } from '../api.js';
import { KEY, StringsProvider, useStrings } from '../events/DialogText.js';
import { MapEditor } from './MapEditor.js';
import { MapProperties, mapLabel } from './MapProperties.js';
import type { PlayAccess } from './MapsPanel.js';
import {
  childrenOf,
  deleteMap,
  descendantsOf,
  fetchMaps,
  moveInside,
  moveStep,
  parentOf,
  visibleRows,
  type MapSummary,
} from './mapTree.js';
import { Split } from '../ui/Split.js';
import { NAV_SIZE } from '../ui/sizes.js';
import { useTouch } from '../touch.js';

const COLLAPSED = 'mmorpg.editor.mapTree.collapsed';

function readCollapsed(): Set<number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(COLLAPSED) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((n): n is number => typeof n === 'number') : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(set: Set<number>) {
  try {
    localStorage.setItem(COLLAPSED, JSON.stringify([...set]));
  } catch {
    // Not remembered in a private window; the tree still works.
  }
}

/**
 * The main window (owner, 7 November: like RPG Maker and Punkland): the maps listed on the
 * left as a tree (maps inside maps), always there, and the open map in the map editor beside
 * them. A click on a map opens it; New map makes one (its id comes by itself) and opens it;
 * a right click (or the ... button) gives the map's menu.
 */
export function Studio(props: { access: PlayAccess; onPublish?: () => void }) {
  return (
    <StringsProvider>
      <StudioInner {...props} />
    </StringsProvider>
  );
}

interface Menu {
  id: number;
  x: number;
  y: number;
}

function StudioInner({ access, onPublish }: { access: PlayAccess; onPublish?: () => void }) {
  const strings = useStrings();
  const [maps, setMaps] = useState<MapSummary[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  /** Bumped when the open map's row changed from outside, so its editor loads it again. */
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState('');
  const [making, setMaking] = useState<{ parent: number | null } | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [props, setProps] = useState<{ id: number; unsaved: boolean } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [dragging, setDragging] = useState<number | null>(null);
  const [dropOn, setDropOn] = useState<number | 'top' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchMaps()
        .then(setMaps)
        .catch((err: unknown) => setError(errorText(err))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = useCallback((m: MapSummary) => mapLabel(m, strings.textOf), [strings]);
  const rows = useMemo(
    () => visibleRows(maps ?? [], collapsed, filter, nameOf),
    [maps, collapsed, filter, nameOf],
  );
  const nextId = Math.max(0, ...(maps ?? []).map((m) => m.row.id)) + 1;
  const byId = new Map((maps ?? []).map((m) => [m.row.id, m]));

  const toggle = (id: number, show?: boolean) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (show ?? next.has(id)) next.delete(id);
      else next.add(id);
      writeCollapsed(next);
      return next;
    });

  /** Runs a change to the tree, then lists the maps again; a refusal shows in plain words. */
  const change = async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    }
    await load();
  };

  const openUnsaved = () => document.querySelector('.map-editor[data-unsaved="true"]') !== null;
  const showProps = (id: number) => setProps({ id, unsaved: open === id && openUnsaved() });

  const menuMap = menu ? byId.get(menu.id) : undefined;

  return (
    <>
      <Split
        id="studio.maps"
        label="map list"
        className={open !== null ? 'studio studio-open' : 'studio'}
        size={NAV_SIZE}
      >
        <aside className="map-tree" aria-label="Map list">
          <div className="map-tree-head">
            <h3>Maps</h3>
            <button
              type="button"
              className="small"
              title="Make a new map"
              onClick={() => setMaking({ parent: null })}
            >
              <FilePlus2 aria-hidden="true" size={14} /> New map
            </button>
          </div>
          <input
            type="search"
            aria-label="Find a map"
            placeholder="Find a map"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {maps === null ? (
            <p className="muted">Loading…</p>
          ) : maps.length === 0 ? (
            <p className="muted">No maps yet: New map makes the first.</p>
          ) : (
            <ul
              role="tree"
              aria-label="Maps"
              className={dropOn === 'top' ? 'drop-top' : undefined}
              onDragOver={(e) => {
                if (dragging === null) return;
                e.preventDefault();
                setDropOn('top');
              }}
              onDrop={(e) => {
                e.preventDefault();
                const id = dragging;
                setDragging(null);
                setDropOn(null);
                if (id !== null) void change(() => moveInside(id, null, open));
              }}
            >
              {rows.map(({ map: m, level, hasChildren, expanded, at, of }) => (
                <li
                  key={m.key}
                  role="treeitem"
                  aria-level={level}
                  aria-posinset={at}
                  aria-setsize={of}
                  aria-expanded={hasChildren ? expanded : undefined}
                  aria-selected={open === m.row.id}
                >
                  <div
                    className={`map-row${dropOn === m.row.id ? ' drop' : ''}`}
                    style={{ paddingLeft: 4 + (level - 1) * 14 }}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(m.row.id));
                      setDragging(m.row.id);
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setDropOn(null);
                    }}
                    onDragOver={(e) => {
                      if (dragging === null || dragging === m.row.id) return;
                      if (descendantsOf(maps, dragging).has(m.row.id)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setDropOn(m.row.id);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const id = dragging;
                      setDragging(null);
                      setDropOn(null);
                      if (id === null || id === m.row.id) return;
                      toggle(m.row.id, true);
                      void change(() => moveInside(id, m.row.id, open));
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenu({ id: m.row.id, x: e.clientX, y: e.clientY });
                    }}
                  >
                    {hasChildren ? (
                      <button
                        type="button"
                        className="map-arrow"
                        aria-label={`${expanded ? 'Collapse' : 'Expand'} ${nameOf(m)}`}
                        onClick={() => toggle(m.row.id)}
                      >
                        {expanded ? (
                          <ChevronDown aria-hidden="true" size={14} />
                        ) : (
                          <ChevronRight aria-hidden="true" size={14} />
                        )}
                      </button>
                    ) : (
                      <span className="map-arrow" aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      className="map-open"
                      data-map-row={m.row.id}
                      aria-current={open === m.row.id}
                      title={`${nameOf(m)}: ${m.row.width}×${m.row.height} tiles`}
                      onClick={() => setOpen(m.row.id)}
                    >
                      <MapIcon aria-hidden="true" size={14} />
                      <span className="map-tree-name">{nameOf(m)}</span>
                      <span className="muted">#{m.row.id}</span>
                    </button>
                    <button
                      type="button"
                      className="map-more"
                      aria-label={`Map ${m.row.id} actions`}
                      aria-haspopup="menu"
                      title="Open, new map inside, properties, move, delete"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setMenu({ id: m.row.id, x: r.left, y: r.bottom });
                      }}
                    >
                      <MoreHorizontal aria-hidden="true" size={14} />
                    </button>
                  </div>
                </li>
              ))}
              {rows.length === 0 && (
                <li role="none" className="muted">
                  No map matches.
                </li>
              )}
            </ul>
          )}
        </aside>
        <div className="studio-main">
          {open !== null ? <MapFocus /> : null}
          {open !== null ? (
            <MapEditor
              key={`${open}.${reload}`}
              mapId={open}
              access={access}
              onPublish={onPublish}
              onProperties={() => showProps(open)}
              onClose={() => {
                setOpen(null);
                void load();
              }}
            />
          ) : (
            <div className="studio-welcome">
              <MapIcon aria-hidden="true" size={40} strokeWidth={1.4} />
              <h2>Pick a map on the left to edit it</h2>
              <p className="muted">
                Or make a new one. Help, Getting started has the few steps that make a game.
              </p>
              <button type="button" className="primary" onClick={() => setMaking({ parent: null })}>
                New map
              </button>
            </div>
          )}
        </div>
      </Split>
      {menu && menuMap && maps && (
        <MapMenu
          at={menu}
          title={nameOf(menuMap)}
          canUp={childrenOf(maps, parentOf(menuMap))[0]?.row.id !== menuMap.row.id}
          canDown={childrenOf(maps, parentOf(menuMap)).at(-1)?.row.id !== menuMap.row.id}
          onClose={() => setMenu(null)}
          onPick={(what) => {
            const id = menuMap.row.id;
            setMenu(null);
            if (what === 'open') setOpen(id);
            else if (what === 'inside') setMaking({ parent: id });
            else if (what === 'properties') showProps(id);
            else if (what === 'up') void change(() => moveStep(id, -1, open));
            else if (what === 'down') void change(() => moveStep(id, 1, open));
            else setDeleting(id);
          }}
        />
      )}
      {making && (
        <NewMap
          nextId={nextId}
          maps={maps ?? []}
          parent={making.parent}
          onClose={() => setMaking(null)}
          onMade={(id, parent) => {
            setMaking(null);
            if (parent !== null) toggle(parent, true);
            void load();
            setOpen(id);
          }}
        />
      )}
      {props && maps && (
        <MapProperties
          mapId={props.id}
          maps={maps}
          openMap={open}
          unsaved={props.unsaved}
          onClose={() => setProps(null)}
          onSaved={() => {
            void load();
            if (open === props.id) setReload((n) => n + 1);
          }}
        />
      )}
      {deleting !== null && byId.get(deleting) && maps && (
        <ConfirmDelete
          map={byId.get(deleting)!}
          name={nameOf(byId.get(deleting)!)}
          children={childrenOf(maps, deleting).length}
          onClose={() => setDeleting(null)}
          onDelete={async () => {
            const id = deleting;
            await deleteMap(id, open);
            setDeleting(null);
            if (open !== null && open === id) setOpen(null);
            await load();
          }}
        />
      )}
    </>
  );
}

/** The map's context menu: opens at the pointer, closes on Escape or a click elsewhere. */
function MapMenu({
  at,
  title,
  canUp,
  canDown,
  onClose,
  onPick,
}: {
  at: Menu;
  title: string;
  canUp: boolean;
  canDown: boolean;
  onClose(): void;
  onPick(what: 'open' | 'inside' | 'properties' | 'up' | 'down' | 'delete'): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  const items: [Parameters<typeof onPick>[0], string, boolean][] = [
    ['open', 'Open', true],
    ['inside', 'New map inside this one', true],
    ['properties', 'Properties…', true],
    ['up', 'Move up', canUp],
    ['down', 'Move down', canDown],
    ['delete', 'Delete map…', true],
  ];
  return (
    <div
      ref={ref}
      className="map-menu"
      role="menu"
      aria-label={`${title} actions`}
      style={{
        left: Math.min(at.x, window.innerWidth - 240),
        top: Math.min(at.y, window.innerHeight - 220),
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const all = [
          ...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []),
        ];
        const now = all.indexOf(document.activeElement as HTMLElement);
        all[(now + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
      }}
    >
      {items.map(([what, label, enabled]) => (
        <button
          key={what}
          type="button"
          role="menuitem"
          disabled={!enabled}
          className={what === 'delete' ? 'danger' : undefined}
          onClick={() => onPick(what)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Asks before a map is deleted, in the page. */
function ConfirmDelete({
  map,
  name,
  children,
  onClose,
  onDelete,
}: {
  map: MapSummary;
  name: string;
  children: number;
  onClose(): void;
  onDelete(): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog"
        role="alertdialog"
        aria-label="Delete map"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>Delete map “{name}”?</h2>
        <p>
          This removes map {map.row.id} with everything painted and placed on it: its layers,
          regions, portals and objects.{' '}
          {children > 0
            ? `Its ${children === 1 ? 'child map moves' : `${children} child maps move`} up one level, to where this map is listed.`
            : ''}
        </p>
        <p className="hint">
          NPCs, events and monsters placed on it are not removed; Publish lists whatever still
          points at a map that is gone. Drafts only: players keep the published game until you
          publish.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="danger"
            autoFocus
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              onDelete().catch((err: unknown) => {
                setError(errorText(err));
                setBusy(false);
              });
            }}
          >
            Delete map
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/** The New map dialog: a name and a size; the id is the next free one unless changed. */
function NewMap({
  nextId,
  maps,
  parent: start,
  onClose,
  onMade,
}: {
  nextId: number;
  maps: MapSummary[];
  parent: number | null;
  onClose(): void;
  onMade(id: number, parent: number | null): void;
}) {
  const strings = useStrings();
  const [id, setId] = useState(String(nextId));
  const [name, setName] = useState('');
  const [width, setWidth] = useState('32');
  const [height, setHeight] = useState('32');
  const [parent, setParent] = useState<number | null>(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    setBusy(true);
    setError(null);
    const mapId = Number(id);
    try {
      // A map's name is a string key, its text in the Text table (translated there); a
      // key typed in is kept as it is.
      let key = name.trim();
      if (key && !KEY.test(key)) {
        key = `maps.map.${mapId}.name`;
        await strings.put(key, name.trim());
      }
      await editorApi.post('/leases', { resource: `map:${mapId}` });
      await editorApi.put(`/content/core-world.map/${mapId}`, {
        row: {
          id: mapId,
          name: key,
          width: Number(width),
          height: Number(height),
          spawn_x: 32,
          spawn_y: 32,
          parent,
          sort: childrenOf(maps, parent).reduce((n, m) => Math.max(n, (m.row.sort ?? 0) + 1), 0),
        },
        revision: 0,
      });
      onMade(mapId, parent);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-label="New map"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <h2>New map</h2>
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
            {[...maps]
              .sort((a, b) => a.row.id - b.row.id)
              .map((m) => (
                <option key={m.row.id} value={m.row.id}>
                  {mapLabel(m, strings.textOf)} (#{m.row.id})
                </option>
              ))}
          </select>
        </label>
        <div className="item-row">
          <label>
            Width (tiles)
            <input
              type="number"
              min={1}
              max={256}
              required
              value={width}
              onChange={(e) => setWidth(e.target.value)}
            />
          </label>
          <label>
            Height (tiles)
            <input
              type="number"
              min={1}
              max={256}
              required
              value={height}
              onChange={(e) => setHeight(e.target.value)}
            />
          </label>
          <label>
            Id
            <input
              type="number"
              min={1}
              required
              value={id}
              onChange={(e) => setId(e.target.value)}
            />
          </label>
        </div>
        <p className="hint">One tile is 32 pixels. The id is the next free one.</p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" className="primary" disabled={busy}>
            Create and open
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * While a map is open on a touch screen, the editor's menu bar, sections bar and map list step
 * aside so the map has the whole screen (owner, 19 November); Back to maps brings them back.
 */
function MapFocus() {
  const touch = useTouch();
  useEffect(() => {
    if (!touch) return;
    document.body.dataset.mapFocus = 'true';
    return () => {
      delete document.body.dataset.mapFocus;
    };
  }, [touch]);
  return null;
}

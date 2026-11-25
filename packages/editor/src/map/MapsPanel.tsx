import { useEffect, useState } from 'react';
import { editorApi, errorText } from '../api.js';
import { StringsProvider } from '../events/DialogText.js';
import { MapEditor } from './MapEditor.js';

interface MapSummary {
  key: string;
  row: { id: number; name: string; width: number; height: number };
  status: string;
}

/** Play from here (B4.8b): whether the person may, and where the game client is. */
export interface PlayAccess {
  play: boolean;
  playUrl: string;
}

/** The maps in the drafts, a form for a new one, and the map editor for the open one. */
export function MapsPanel({ access, onPublish }: { access: PlayAccess; onPublish?: () => void }) {
  const [maps, setMaps] = useState<MapSummary[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [form, setForm] = useState({ id: '', name: '', width: '32', height: '32' });
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    editorApi
      .get<{ rows: MapSummary[] }>('/content/core-world.map')
      .then((r) => setMaps(r.rows))
      .catch((err: unknown) => setError(errorText(err)));

  useEffect(() => {
    void load();
  }, []);

  if (open !== null) {
    return (
      <StringsProvider>
        <MapEditor
          mapId={open}
          access={access}
          onPublish={onPublish}
          onClose={() => {
            setOpen(null);
            void load();
          }}
        />
      </StringsProvider>
    );
  }

  const create = async () => {
    setError(null);
    const id = Number(form.id);
    try {
      // A new map's rows are saved under its edit lock, like every map edit.
      await editorApi.post('/leases', { resource: `map:${id}` });
      await editorApi.put(`/content/core-world.map/${id}`, {
        row: {
          id,
          name: form.name,
          width: Number(form.width),
          height: Number(form.height),
          spawn_x: 32,
          spawn_y: 32,
        },
        revision: 0,
      });
      setOpen(id);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const nextId = Math.max(0, ...(maps ?? []).map((m) => m.row.id)) + 1;
  return (
    <div className="maps-panel">
      <section>
        <h2>Maps</h2>
        {maps === null ? (
          <p className="muted">Loading…</p>
        ) : maps.length === 0 ? (
          <p className="muted">No maps yet. Create one below.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Id</th>
                <th>Name</th>
                <th>Size</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {maps.map((m) => (
                <tr key={m.key} data-map={m.row.id}>
                  <td>{m.row.id}</td>
                  <td>{m.row.name}</td>
                  <td>
                    {m.row.width}×{m.row.height}
                  </td>
                  <td>
                    <button type="button" onClick={() => setOpen(m.row.id)}>
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <form
        className="new-map"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <h2>New map</h2>
        <label>
          Id
          <input
            type="number"
            min={1}
            required
            placeholder={String(nextId)}
            value={form.id}
            onChange={(e) => setForm({ ...form, id: e.target.value })}
          />
        </label>
        <label>
          Name
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label>
          Width (tiles)
          <input
            type="number"
            min={1}
            max={256}
            required
            value={form.width}
            onChange={(e) => setForm({ ...form, width: e.target.value })}
          />
        </label>
        <label>
          Height (tiles)
          <input
            type="number"
            min={1}
            max={256}
            required
            value={form.height}
            onChange={(e) => setForm({ ...form, height: e.target.value })}
          />
        </label>
        <button type="submit" className="primary">
          Create and open
        </button>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}

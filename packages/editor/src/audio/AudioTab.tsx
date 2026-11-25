import { useEffect, useRef, useState } from 'react';
import { Split } from '../ui/Split.js';
import { EDITOR_SIZE } from '../ui/sizes.js';
import type { LibraryAsset } from '@mmorpg/module-editor';
import { editorApi, errorText } from '../api.js';
import { base64Of } from '../assets/AssetsPanel.js';
import { RowEditor, type TypeSchema } from '../RowEditor.js';

interface Sound {
  id: string;
  asset: string;
  kind: 'bgm' | 'sfx' | 'ambient' | 'voice';
  loop: boolean;
  volume: number;
  pitch_min: number;
  pitch_max: number;
  tags: string[];
}

interface Playlist {
  key: string;
  name: string;
  map: number | null;
  region: number | null;
  priority: number;
  tracks: string[];
  shuffle: boolean;
  crossfade_ms: number;
}

type Draft<T> = { key: string; row: T; revision: number };

const KINDS = ['bgm', 'sfx', 'ambient', 'voice'] as const;

/** Fades an element's volume to a target over ms, then calls done. */
function fade(el: HTMLAudioElement, to: number, ms: number, done?: () => void): void {
  const from = el.volume;
  const start = performance.now();
  const step = () => {
    const t = ms <= 0 ? 1 : Math.min(1, (performance.now() - start) / ms);
    el.volume = from + (to - from) * t;
    if (t < 1) requestAnimationFrame(step);
    else done?.();
  };
  step();
}

/**
 * Plays sounds as the game would (design 2.25): a sound at its volume with a pitch picked
 * in its range, and a playlist track after track with its crossfade, shuffled if it says so.
 */
function usePlayer(sounds: Map<string, Sound>) {
  const current = useRef<HTMLAudioElement | null>(null);
  const queue = useRef<{ list: Playlist; order: string[]; index: number } | null>(null);
  const [playing, setPlaying] = useState<{ what: string; track: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = (sound: Sound, what: string, fadeMs = 0): HTMLAudioElement => {
    const el = new Audio(sound.asset);
    const pitch = sound.pitch_min + Math.random() * (sound.pitch_max - sound.pitch_min);
    el.playbackRate = pitch;
    el.preservesPitch = false;
    el.volume = fadeMs > 0 ? 0 : sound.volume;
    el.loop = sound.loop && !queue.current;
    el.addEventListener('ended', () => {
      if (current.current !== el) return;
      if (queue.current) next();
      else stop();
    });
    el.play().then(
      () => {
        setPlaying({ what, track: sound.id });
        setError(null);
        if (fadeMs > 0) fade(el, sound.volume, fadeMs);
      },
      (err: unknown) => setError(`${sound.id} did not play: ${errorText(err)}`),
    );
    return el;
  };

  const swap = (el: HTMLAudioElement, fadeMs: number) => {
    const old = current.current;
    current.current = el;
    if (old) fade(old, 0, fadeMs, () => old.pause());
  };

  function next(): void {
    const q = queue.current;
    if (!q || q.order.length === 0) return;
    q.index = (q.index + 1) % q.order.length;
    const sound = sounds.get(q.order[q.index]!);
    if (sound) swap(start(sound, q.list.key, q.list.crossfade_ms), q.list.crossfade_ms);
  }

  function stop(): void {
    queue.current = null;
    current.current?.pause();
    current.current = null;
    setPlaying(null);
  }

  useEffect(() => stop, []);

  return {
    playing,
    error,
    stop,
    next,
    sound(sound: Sound) {
      queue.current = null;
      swap(start(sound, sound.id), 0);
    },
    playlist(list: Playlist) {
      const order = list.tracks.filter((t) => sounds.has(t));
      if (order.length === 0) {
        setError(`${list.key} has no tracks in the library.`);
        return;
      }
      if (list.shuffle) order.sort(() => Math.random() - 0.5);
      queue.current = { list, order, index: 0 };
      swap(start(sounds.get(order[0]!)!, list.key, list.crossfade_ms), list.crossfade_ms);
    },
  };
}

/**
 * The audio panel (design 2.25): the sound library with upload and playback, and music
 * playlists edited in the generated form and played as the game plays them.
 */
export function AudioTab() {
  const [schemas, setSchemas] = useState<{ sound: TypeSchema; playlist: TypeSchema } | null>(null);
  const [sounds, setSounds] = useState<Draft<Sound>[]>([]);
  const [lists, setLists] = useState<Draft<Playlist>[]>([]);
  const [open, setOpen] = useState<{ type: 'sound' | 'playlist'; key: string | null } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [id, setId] = useState('');
  const [kind, setKind] = useState<Sound['kind']>('bgm');
  const [kindFilter, setKindFilter] = useState('');
  /** Changes after each upload, so the file field starts empty again. */
  const [uploads, setUploads] = useState(0);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const byId = new Map(sounds.map((s) => [s.row.id, s.row]));
  const player = usePlayer(byId);

  const load = async () => {
    const [s, p] = await Promise.all([
      editorApi.get<{ rows: Draft<Sound>[] }>('/content/audio.def'),
      editorApi.get<{ rows: Draft<Playlist>[] }>('/content/audio.playlist'),
    ]);
    setSounds(s.rows);
    setLists(p.rows);
  };

  useEffect(() => {
    Promise.all([
      editorApi.get<TypeSchema>('/types/audio.def/schema'),
      editorApi.get<TypeSchema>('/types/audio.playlist/schema'),
      load(),
    ])
      .then(([sound, playlist]) => setSchemas({ sound, playlist }))
      .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, []);

  const addSound = async () => {
    if (!file) return;
    // Refused before the upload, so a taken id puts nothing in the asset library.
    if (byId.has(id)) {
      setMessage({
        kind: 'error',
        text: `A sound called ${id} is there already: pick another id, or edit it in the list.`,
      });
      return;
    }
    setMessage(null);
    try {
      const { asset } = await editorApi.post<{ asset: LibraryAsset }>('/assets', {
        name: file.name,
        tags: ['audio'],
        data: await base64Of(file),
      });
      if (asset.kind !== 'audio') throw new Error('That file is not a sound (OGG, MP3 or WAV).');
      await editorApi.put(`/content/audio.def/${encodeURIComponent(id)}`, {
        row: { id, asset: asset.url, kind, memory: kind === 'bgm' ? 'stream' : 'preload' },
        revision: 0,
      });
      setMessage({ kind: 'ok', text: `Added ${id}.` });
      setFile(null);
      setId('');
      setUploads((n) => n + 1);
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  if (!schemas) return <p className="muted center">{message?.text ?? 'Loading…'}</p>;
  const shown = sounds.filter((s) => !kindFilter || s.row.kind === kindFilter);

  return (
    <Split id="db.audio" label="sound library" size={EDITOR_SIZE} className="audio-tab">
      <section className="sound-library" aria-label="Sounds">
        <header className="rows-head">
          <h2>Sounds</h2>
          <select
            aria-label="Kind filter"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
          >
            <option value="">every kind</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </header>
        <form
          className="add-sound"
          onSubmit={(e) => {
            e.preventDefault();
            void addSound();
          }}
        >
          <input
            key={uploads}
            type="file"
            aria-label="Sound file"
            accept="audio/ogg,audio/mpeg,audio/wav,.ogg,.mp3,.wav"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !id)
                setId(
                  f.name
                    .replace(/\.[^.]+$/, '')
                    .toLowerCase()
                    .replace(/[^a-z0-9._-]/g, '-'),
                );
            }}
          />
          <input
            aria-label="Sound id"
            placeholder="bgm.town"
            pattern="[a-z0-9][a-z0-9._-]*"
            value={id}
            onChange={(e) => setId(e.target.value)}
          />
          <select
            aria-label="Kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as Sound['kind'])}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <button type="submit" className="primary" disabled={!file || !id}>
            Add sound
          </button>
        </form>
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
            {message.text}
          </p>
        )}
        <table className="sound-table">
          <tbody>
            {shown.map(({ row }) => (
              <tr
                key={row.id}
                data-sound={row.id}
                className={player.playing?.track === row.id ? 'playing' : undefined}
              >
                <td>
                  <button
                    type="button"
                    className="small"
                    aria-label={`Play ${row.id}`}
                    onClick={() => player.sound(row)}
                  >
                    ▶
                  </button>
                </td>
                <td className="mono">{row.id}</td>
                <td className="muted">{row.kind}</td>
                <td className="muted">{Math.round(row.volume * 100)}%</td>
                <td>
                  <button
                    type="button"
                    className="small"
                    onClick={() => setOpen({ type: 'sound', key: row.id })}
                  >
                    Edit {row.id}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="muted">No sounds yet. Add an OGG, MP3 or WAV file.</p>}
      </section>

      <section className="playlists" aria-label="Playlists">
        <header className="rows-head">
          <h2>Playlists</h2>
          <button
            type="button"
            className="primary"
            onClick={() => setOpen({ type: 'playlist', key: null })}
          >
            New playlist
          </button>
        </header>
        <div
          className="now-playing"
          role="status"
          aria-label="Now playing"
          data-playing={player.playing?.what ?? ''}
          data-track={player.playing?.track ?? ''}
        >
          {player.playing ? (
            <>
              Playing <b>{player.playing.track}</b>
              {player.playing.what !== player.playing.track && <> from {player.playing.what}</>}
              <button type="button" className="small" onClick={player.next}>
                Next track
              </button>
              <button type="button" className="small" onClick={player.stop}>
                Stop
              </button>
            </>
          ) : (
            <span className="muted">Nothing playing</span>
          )}
        </div>
        {player.error && (
          <p className="error" role="alert">
            {player.error}
          </p>
        )}
        <ul className="playlist-list">
          {lists.map(({ row }) => (
            <li key={row.key} data-playlist={row.key}>
              <button
                type="button"
                className="small"
                aria-label={`Play playlist ${row.key}`}
                onClick={() => player.playlist(row)}
              >
                ▶
              </button>{' '}
              <b>{row.name || row.key}</b>{' '}
              <span className="muted">
                {row.map === null ? 'every map' : `map ${row.map}`}
                {row.region !== null && `, region ${row.region}`} · priority {row.priority} ·{' '}
                {row.tracks.length} tracks{row.shuffle ? ', shuffled' : ''}
              </span>{' '}
              <button
                type="button"
                className="small"
                onClick={() => setOpen({ type: 'playlist', key: row.key })}
              >
                Edit {row.key}
              </button>
            </li>
          ))}
        </ul>
        {open && (
          <RowEditor
            key={`${open.type}:${open.key ?? ''}`}
            type={open.type === 'sound' ? schemas.sound : schemas.playlist}
            rowKey={open.key}
            onChanged={(key) => {
              void load();
              setOpen(key === null ? null : { ...open, key });
            }}
          />
        )}
      </section>
    </Split>
  );
}

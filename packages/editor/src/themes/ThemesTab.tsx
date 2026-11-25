import { useEffect, useMemo, useState } from 'react';
import { Split } from '../ui/Split.js';
import { NAV_SIZE } from '../ui/sizes.js';
import { useUnsaved } from '../ui/unsaved.js';
import {
  COLOUR_GROUPS,
  COLOUR_LABELS,
  DEFAULT_THEME,
  FONTS,
  HEX,
  PREMADE,
  type ColourKey,
  type ColourMode,
  type Colours,
  type ThemeView,
} from '@mmorpg/module-themes/client';
import { ApiError, editorApi, errorText } from '../api.js';
import { StringsProvider, useStrings } from '../events/DialogText.js';
import { declareFonts } from './fonts.js';
import { ThemePreview } from './ThemePreview.js';

/**
 * The UI theme tab (owner, 7 November: "UI editor in the game editor: change fonts, colors,
 * menu colors and etc. Allow custom and have 10 premade theme colors in light/dark"). Pick
 * one of the ten premade themes or copy one and change its fonts and colours (each in a
 * light and a dark version), see the game's main windows with it, and say which theme the
 * game uses. Saving makes a draft like every other tab; Publish puts it in the game.
 */

const THEME = 'themes.theme';
const CHOICE = 'themes.choice';

interface Own {
  id: string;
  name: string;
  based_on: string;
  title_font: string;
  read_font: string;
  light: Colours;
  dark: Colours;
}
interface Stored {
  key: string;
  row: Own;
  revision: number;
}
interface ChoiceRow {
  key: string;
  row: { key: string; theme: string; available: string[] };
  revision: number;
}
export function ThemesTab({ canEdit }: { canEdit: boolean }) {
  return (
    <StringsProvider>
      <Themes canEdit={canEdit} />
    </StringsProvider>
  );
}

type Message = { kind: 'ok' | 'error'; text: string } | null;

const view = (r: Own, name: string): ThemeView => ({ ...r, name, premade: false });

function Themes({ canEdit }: { canEdit: boolean }) {
  const strings = useStrings();
  const [own, setOwn] = useState<Stored[] | null>(null);
  /** Which theme the game uses, which ones players may pick, and the row's revision. */
  const [choice, setChoice] = useState<{ theme: string; available: string[]; revision: number }>({
    theme: DEFAULT_THEME,
    available: [],
    revision: 0,
  });
  const [picked, setPicked] = useState<string>(DEFAULT_THEME);
  /** The copy being edited (saved or not), with the revision it was loaded at. */
  const [draft, setDraft] = useState<{ row: Own; revision: number; typedName: string } | null>(
    null,
  );
  const [mode, setMode] = useState<ColourMode>('dark');
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    declareFonts();
    void load();
  }, []);

  const load = async () => {
    try {
      const [themes, choices] = await Promise.all([
        editorApi.get<{ rows: Stored[] }>(`/content/${THEME}`),
        editorApi.get<{ rows: ChoiceRow[] }>(`/content/${CHOICE}`),
      ]);
      setOwn(themes.rows);
      const c = choices.rows[0];
      if (c) {
        setChoice({ theme: c.row.theme, available: c.row.available ?? [], revision: c.revision });
        setPicked((p) => (p === DEFAULT_THEME ? c.row.theme : p));
      }
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const nameOf = (r: Own) => strings.textOf(r.name) ?? r.id;
  const premade = PREMADE.find((p) => p.id === picked);
  const stored = own?.find((s) => s.row.id === picked);
  const editing = !premade && draft?.row.id === picked ? draft : null;

  // Picking an own theme opens it for editing.
  const pick = (id: string) => {
    setMessage(null);
    setPicked(id);
    const s = own?.find((o) => o.row.id === id);
    setDraft(
      s
        ? {
            row: structuredClone(s.row),
            revision: s.revision,
            typedName: strings.textOf(s.row.name) ?? s.row.id,
          }
        : null,
    );
  };

  /** The theme shown in the preview: the copy being edited, or the premade one. */
  const shown: ThemeView | null = useMemo(() => {
    if (editing) return view(editing.row, editing.typedName);
    if (premade) {
      return {
        ...premade,
        name: premade.name,
        premade: true,
        title_font: 'pixelify-sans',
        read_font: 'system',
      };
    }
    return null;
  }, [editing, premade]);

  const copy = () => {
    const base = premade ?? PREMADE.find((p) => p.id === editing?.row.based_on) ?? PREMADE[0]!;
    const used = new Set([...PREMADE.map((p) => p.id), ...(own ?? []).map((o) => o.row.id)]);
    let n = 1;
    while (used.has(`mine-${n}`)) n++;
    const id = `mine-${n}`;
    const row: Own = {
      id,
      name: `themes.theme.${id}.name`,
      based_on: base.id,
      title_font: premade ? 'pixelify-sans' : (editing?.row.title_font ?? 'pixelify-sans'),
      read_font: premade ? 'system' : (editing?.row.read_font ?? 'system'),
      light: { ...(editing?.row.light ?? base.light) },
      dark: { ...(editing?.row.dark ?? base.dark) },
    };
    setPicked(id);
    setDraft({ row, revision: 0, typedName: `My ${base.name}` });
    setMessage({ kind: 'ok', text: 'A copy to change. Save it to keep it.' });
  };

  const change = (patch: Partial<Own>) =>
    setDraft((d) => (d ? { ...d, row: { ...d.row, ...patch } } : d));
  const setColour = (key: ColourKey, value: string) =>
    setDraft((d) =>
      d ? { ...d, row: { ...d.row, [mode]: { ...d.row[mode], [key]: value } } } : d,
    );

  const dirty =
    editing !== null &&
    (!stored ||
      JSON.stringify(stored.row) !== JSON.stringify(editing.row) ||
      editing.typedName !== (strings.textOf(stored.row.name) ?? stored.row.id));
  useUnsaved(dirty);

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setMessage(null);
    try {
      const row = { ...editing.row };
      const name = editing.typedName.trim() || row.id;
      if (strings.textOf(row.name) !== name) await strings.put(row.name, name);
      const saved = await editorApi.put<{ row: Own; revision: number }>(
        `/content/${THEME}/${row.id}`,
        { row, revision: editing.revision },
      );
      setDraft({ row: saved.row, revision: saved.revision, typedName: name });
      setOwn(await editorApi.get<{ rows: Stored[] }>(`/content/${THEME}`).then((r) => r.rows));
      setMessage({ kind: 'ok', text: 'Saved. Publish to put it in the game.' });
    } catch (err) {
      setMessage({
        kind: 'error',
        text:
          err instanceof ApiError && err.code === 'conflict'
            ? 'Someone else saved this theme since you opened it. Open it again to see theirs.'
            : errorText(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!editing || !stored) return;
    if (choice.theme === stored.row.id) {
      setMessage({ kind: 'error', text: 'The game uses this theme. Use another theme first.' });
      return;
    }
    setBusy(true);
    try {
      await editorApi.del(`/content/${THEME}/${stored.row.id}?revision=${stored.revision}`);
      // A deleted theme cannot stay on offer: publish would refuse the list.
      if (choice.available.includes(stored.row.id)) {
        const kept = choice.available.filter((id) => id !== stored.row.id);
        const r = await editorApi.put<{ revision: number }>(`/content/${CHOICE}/game`, {
          row: { key: 'game', theme: choice.theme, available: kept },
          revision: choice.revision,
        });
        setChoice({ theme: choice.theme, available: kept, revision: r.revision });
      }
      setDraft(null);
      setPicked(choice.theme);
      await load();
      setMessage({ kind: 'ok', text: 'Deleted. Publish to remove it from the game.' });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  /** Saves the choice row: which theme the game uses and which players may pick. */
  const saveChoice = async (next: { theme: string; available: string[] }) => {
    setBusy(true);
    setMessage(null);
    try {
      const saved = await editorApi.put<{ revision: number }>(`/content/${CHOICE}/game`, {
        row: { key: 'game', ...next },
        revision: choice.revision,
      });
      setChoice({ ...next, revision: saved.revision });
      setMessage({ kind: 'ok', text: 'Saved. Publish to put it in the game.' });
      return true;
    } catch (err) {
      setMessage({
        kind: 'error',
        text:
          err instanceof ApiError && err.code === 'conflict'
            ? 'Someone else changed the game’s themes since you opened this. Reload the tab to see theirs.'
            : errorText(err),
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const useInGame = () => saveChoice({ theme: picked, available: choice.available });

  const setAvailable = (on: boolean) =>
    saveChoice({
      theme: choice.theme,
      available: on
        ? [...new Set([...choice.available, picked])]
        : choice.available.filter((id) => id !== picked),
    });

  const gameTheme = choice.theme;
  const isGameTheme = picked === gameTheme;
  const offered = (id: string) => id === gameTheme || choice.available.includes(id);
  const swatch = (c: Colours) => (
    <span className="theme-swatch" aria-hidden="true">
      {[c.panel, c.accent, c.button, c.bar_hp, c.bar_mp].map((x, i) => (
        <i key={i} style={{ background: x }} />
      ))}
    </span>
  );

  return (
    <Split id="db.themes" label="theme list" size={NAV_SIZE} className="themes-tab">
      <nav className="themes-list" aria-label="Themes">
        <h3>Premade themes</h3>
        {PREMADE.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`theme-item${picked === p.id ? ' selected' : ''}`}
            data-theme-id={p.id}
            title={p.name}
            aria-pressed={picked === p.id}
            onClick={() => pick(p.id)}
          >
            {swatch(mode === 'dark' ? p.dark : p.light)}
            <span>{p.name}</span>
            {gameTheme === p.id ? (
              <em className="theme-tag">In the game</em>
            ) : (
              offered(p.id) && <em className="theme-tag">Players can pick</em>
            )}
          </button>
        ))}
        <h3>Your themes</h3>
        {(own ?? []).length === 0 && <p className="muted">None yet. Copy a premade theme.</p>}
        {(own ?? []).map((s) => (
          <button
            key={s.row.id}
            type="button"
            className={`theme-item${picked === s.row.id ? ' selected' : ''}`}
            data-theme-id={s.row.id}
            title={nameOf(s.row)}
            aria-pressed={picked === s.row.id}
            onClick={() => pick(s.row.id)}
          >
            {swatch(s.row[mode])}
            <span>{nameOf(s.row)}</span>
            {gameTheme === s.row.id ? (
              <em className="theme-tag">In the game</em>
            ) : (
              offered(s.row.id) && <em className="theme-tag">Players can pick</em>
            )}
          </button>
        ))}
        {draft && !stored && (
          <button
            type="button"
            className="theme-item selected"
            data-theme-id={draft.row.id}
            title={draft.typedName}
          >
            {swatch(draft.row[mode])}
            <span>{draft.typedName}</span>
            <em className="theme-tag">Not saved</em>
          </button>
        )}
      </nav>

      <section className="themes-main" aria-label="UI theme">
        <header className="themes-head">
          <div>
            <h2>{shown ? (editing ? editing.typedName : shown.name) : 'UI theme'}</h2>
            <span className="muted">
              {premade
                ? 'A premade theme: use it as it is, or copy it to change it.'
                : 'Your theme: change fonts and colours below.'}
            </span>
          </div>
          <div role="radiogroup" aria-label="Preview mode" className="themes-mode">
            {(['light', 'dark'] as const).map((m) => (
              <label key={m}>
                <input
                  type="radio"
                  name="theme-mode"
                  checked={mode === m}
                  onChange={() => setMode(m)}
                />
                {m === 'light' ? 'Light' : 'Dark'}
              </label>
            ))}
          </div>
        </header>

        <div className="themes-actions">
          <button
            type="button"
            disabled={!canEdit || busy || !shown || isGameTheme || dirty || (!premade && !stored)}
            onClick={() => void useInGame()}
          >
            {isGameTheme ? 'The game uses this theme' : 'Use in the game'}
          </button>
          <button type="button" disabled={!canEdit || busy || !shown} onClick={copy}>
            Copy to make my own
          </button>
          {editing && (
            <>
              <button
                type="button"
                className="primary"
                disabled={!canEdit || busy || !dirty}
                onClick={() => void save()}
              >
                Save theme
              </button>
              <button
                type="button"
                className="danger"
                disabled={!canEdit || busy || !stored}
                onClick={() => void remove()}
              >
                Delete theme
              </button>
            </>
          )}
          {dirty && !isGameTheme && (
            <span className="muted">Save the theme before you use it.</span>
          )}
          {message && (
            <span className={message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>
              {message.text}
            </span>
          )}
        </div>

        {shown && (
          <label className="themes-picks">
            <input
              type="checkbox"
              aria-label="Available to players"
              checked={offered(picked)}
              disabled={!canEdit || busy || isGameTheme || (!premade && !stored)}
              onChange={(e) => void setAvailable(e.target.checked)}
            />
            Available to players in the settings window
            {isGameTheme && <span className="muted"> (the game’s theme is always on offer)</span>}
          </label>
        )}

        {editing && (
          <div className="themes-form">
            <div className="item-row">
              <label>
                Name
                <input
                  aria-label="Theme name"
                  value={editing.typedName}
                  disabled={!canEdit}
                  onChange={(e) => setDraft({ ...editing, typedName: e.target.value })}
                />
              </label>
              <label>
                Title font
                <select
                  aria-label="Title font"
                  value={editing.row.title_font}
                  disabled={!canEdit}
                  onChange={(e) => change({ title_font: e.target.value })}
                >
                  {FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Reading font
                <select
                  aria-label="Reading font"
                  value={editing.row.read_font}
                  disabled={!canEdit}
                  onChange={(e) => change({ read_font: e.target.value })}
                >
                  {FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="muted">
              The colours below are for {mode === 'light' ? 'light' : 'dark'} windows. Switch the
              preview to change the other version.
            </p>
            {COLOUR_GROUPS.map((g) => (
              <fieldset key={g.id} className="item-section">
                <legend>{g.label}</legend>
                <div className="theme-colours">
                  {g.keys.map((k) => (
                    <ColourField
                      key={k}
                      label={COLOUR_LABELS[k]}
                      value={editing.row[mode][k]}
                      disabled={!canEdit}
                      onChange={(v) => setColour(k, v)}
                    />
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        )}

        {shown && (
          <div className="themes-preview">
            <ThemePreview theme={shown} mode={mode} />
          </div>
        )}
      </section>
    </Split>
  );
}

/** A colour: the browser's picker and its `#rrggbb` text, kept in step. */
function ColourField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange(v: string): void;
}) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  return (
    <label className="theme-colour">
      <span>{label}</span>
      <input
        type="color"
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <input
        type="text"
        aria-label={`${label} (hex)`}
        value={typed}
        disabled={disabled}
        spellCheck={false}
        maxLength={7}
        onChange={(e) => {
          setTyped(e.target.value);
          if (HEX.test(e.target.value)) onChange(e.target.value.toLowerCase());
        }}
      />
    </label>
  );
}

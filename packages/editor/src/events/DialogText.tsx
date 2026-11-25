import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { editorApi, errorText } from '../api.js';

/**
 * What a string key looks like (dialogue text, B6.9b): dotted, lowercase, no spaces. The
 * server's Text panel lists keys of this shape found in message commands; plain text, which
 * a designer may also write, never matches.
 */
export const KEY = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/;

interface StringRow {
  key: string;
  fallback: string | null;
  text: string | null;
}

interface Strings {
  locale: string;
  /** The default-locale text of a key, if it has any. */
  textOf(key: string): string | undefined;
  /** Saves a key's text in the default locale. */
  put(key: string, text: string): Promise<void>;
  /** A key no string uses yet, starting with `prefix`. */
  fresh(prefix: string): string;
}

const NONE: Strings = {
  locale: 'en',
  textOf: () => undefined,
  put: async () => {},
  fresh: (prefix) => `${prefix}.1`,
};

const StringsContext = createContext<Strings>(NONE);

/** Loads the string table once and offers its texts to the dialogue fields below. */
export function StringsProvider({ children }: { children: React.ReactNode }) {
  const [rows, setRows] = useState<Map<string, string>>(new Map());
  const [locale, setLocale] = useState('en');
  const made = useRef(new Set<string>());
  useEffect(() => {
    let live = true;
    editorApi
      .get<{ locale: string; defaultLocale: string; rows: StringRow[] }>('/strings')
      .then((r) => {
        if (!live) return;
        setLocale(r.locale);
        setRows(new Map(r.rows.map((s) => [s.key, s.text ?? s.fallback ?? ''])));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const put = useCallback(
    async (key: string, text: string) => {
      await editorApi.put(`/strings/${locale}/${encodeURIComponent(key)}`, { text });
      setRows((m) => new Map(m).set(key, text));
    },
    [locale],
  );
  const value = useMemo<Strings>(
    () => ({
      locale,
      textOf: (key) => rows.get(key),
      put,
      fresh: (prefix) => {
        for (let n = 1; ; n++) {
          const key = `${prefix}.${n}`;
          if (!rowsRef.current.has(key) && !made.current.has(key)) {
            made.current.add(key);
            return key;
          }
        }
      },
    }),
    [rows, locale, put],
  );
  return <StringsContext.Provider value={value}>{children}</StringsContext.Provider>;
}

export const useStrings = () => useContext(StringsContext);

/**
 * One piece of dialogue: a string key (its text is kept in the string table, where it is
 * translated; the key is shown) or plain text. "Use a string key" makes a key and moves the
 * text to the table, so the dialogue can be translated; "Use plain text" brings it back.
 */
export function DialogText({
  value,
  onChange,
  prefix,
  label,
  rows = 2,
}: {
  value: string;
  onChange(value: string): void;
  /** What new keys start with, e.g. `events.text.7`. */
  prefix: string;
  label: string;
  rows?: number;
}) {
  const strings = useStrings();
  const isKey = KEY.test(value);
  const stored = isKey ? strings.textOf(value) : undefined;
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = draft ?? (isKey ? (stored ?? '') : value);
  const saveText = async () => {
    if (draft === null) return;
    setError(null);
    try {
      await strings.put(value, draft);
      setDraft(null);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <div className={`dialog-text${isKey ? ' keyed' : ''}`}>
      <textarea
        aria-label={label}
        rows={rows}
        value={shown}
        onChange={(e) => {
          if (isKey) setDraft(e.target.value);
          else onChange(e.target.value);
        }}
        onBlur={() => void saveText()}
      />
      {isKey ? (
        <div className="dialog-key">
          <span>
            String key <code>{value}</code>
          </span>
          <button
            type="button"
            className="small"
            onClick={() => {
              onChange(stored ?? draft ?? '');
              setDraft(null);
            }}
          >
            Use plain text
          </button>
        </div>
      ) : (
        <div className="dialog-key">
          <button
            type="button"
            className="small"
            disabled={value.trim() === ''}
            onClick={() => {
              const key = strings.fresh(prefix);
              setError(null);
              strings
                .put(key, value)
                .then(() => onChange(key))
                .catch((err: unknown) => setError(errorText(err)));
            }}
          >
            Use a string key
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The words the server fills in, with the values the box would show a level 1 player. */
const PLACES: Record<string, string> = { player: 'Player', gold: '0', level: '1' };

export function withPlaces(text: string): string {
  return text.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in PLACES ? PLACES[name]! : /^v\d+$/.test(name) ? '0' : m,
  );
}

/**
 * How the dialogue box will look (B6.9's box): the speaker's picture beside the text and,
 * for a question, the choices under it. Text keys show their text.
 */
export function DialogPreview({
  speaker,
  portrait,
  pages,
  choices = [],
}: {
  speaker: string;
  /** The speaker's picture (an object thumb) or nothing for a plain frame. */
  portrait?: React.ReactNode;
  pages: string[];
  choices?: string[];
}) {
  const strings = useStrings();
  const read = (t: string) => withPlaces(KEY.test(t) ? (strings.textOf(t) ?? t) : t);
  return (
    <div className="dialog-preview" aria-label="Dialogue box preview">
      <div className="dialog-portrait">{portrait ?? <span className="portrait-frame" />}</div>
      <div className="dialog-body">
        {speaker && <b className="dialog-name">{read(speaker)}</b>}
        {pages.map((p, i) => (
          <p key={i}>{read(p)}</p>
        ))}
        {choices.length > 0 && (
          <ol className="dialog-choices">
            {choices.map((c, i) => (
              <li key={i}>{read(c)}</li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

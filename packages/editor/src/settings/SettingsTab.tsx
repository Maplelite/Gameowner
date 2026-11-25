import { useEffect, useMemo, useState } from 'react';
import { Split } from '../ui/Split.js';
import { NAV_SIZE } from '../ui/sizes.js';
import type { ConfigGroupView, FieldSpec } from '@mmorpg/module-editor';
import { ApiError, editorApi, errorText, when } from '../api.js';
import { Field, NoteSlot, SecretSlot } from '../SchemaForm.js';
import { humanName } from '../TypeList.js';
import { AppLook, APP_KEYS } from './AppLook.js';
import { QuestArrowPreview } from './QuestArrowPreview.js';
import { TwoStep } from './TwoStep.js';
import { useUnsaved } from '../ui/unsaved.js';
import { fieldMarks, forSaving, savedMessage, stable } from './values.js';

type Values = Record<string, unknown>;
type SecretView = ConfigGroupView['secrets'][number];

interface SettingsView {
  secretsAvailable: boolean;
  groups: ConfigGroupView[];
}

const short = (v: unknown) => {
  const text = v === undefined ? 'not set' : JSON.stringify(v);
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
};

const title = (id: string) => (id === 'server' ? 'Server' : id);

/** The box of one secret: whether it is set, a new value to enter, and clearing it. */
function SecretBox({
  id,
  group,
  secret,
  bound,
  available,
  onChange,
}: {
  id: string;
  group: string;
  secret: SecretView;
  /** Fields whose change clears it. */
  bound: string[];
  available: boolean;
  onChange(secret: SecretView): void;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const url = `/settings/${encodeURIComponent(group)}/secrets/${encodeURIComponent(secret.path)}`;
  const run = (p: Promise<{ action: string; secret: SecretView }>) => {
    setBusy(true);
    setMessage(null);
    p.then((r) => {
      setValue('');
      onChange(r.secret);
      setMessage({ kind: 'ok', text: r.action === 'cleared' ? 'Cleared.' : 'Saved.' });
    })
      .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }))
      .finally(() => setBusy(false));
  };
  return (
    <div className="secret-box" data-secret={secret.path} data-set={secret.set}>
      <span className={secret.set ? 'ok' : 'muted'}>
        {secret.set ? `Set ${when(secret.updatedAt)}` : 'Not set'}
      </span>
      {secret.set && !secret.readable && (
        <span className="error">Stored with another key: enter it again.</span>
      )}
      <input
        id={id}
        type="password"
        autoComplete="new-password"
        aria-label={`New value of ${secret.path}`}
        placeholder={secret.set ? 'A new value replaces it' : 'Enter the value'}
        value={value}
        disabled={!available || busy}
        onChange={(e) => setValue(e.target.value)}
      />
      <div className="actions">
        <button
          type="button"
          className="small"
          disabled={!available || busy || value === ''}
          onClick={() => run(editorApi.put(url, { value }))}
        >
          {secret.set ? 'Replace' : 'Save secret'}
        </button>
        {secret.set && (
          <button
            type="button"
            className="small danger"
            disabled={busy}
            onClick={() => run(editorApi.del(url))}
          >
            Clear
          </button>
        )}
      </div>
      {!available && (
        <span className="hint">
          The server has no SECRETS_KEY in its environment, so secrets cannot be stored.
        </span>
      )}
      {bound.length > 0 && (
        <span className="hint">
          Changing {bound.join(', ')} clears it: save those first, then enter it.
        </span>
      )}
      {message && (
        <span className={message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.text}
        </span>
      )}
    </div>
  );
}

/** A module's note under a field, with a button that copies its value (B3.1c). */
function Note({ path, note }: { path: string; note: ConfigGroupView['notes'][string] }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="note" data-note={path}>
      <span>{note.text}</span>
      {note.value !== undefined && (
        <>
          <code>{note.value}</code>
          <button
            type="button"
            className="small"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(note.value!)
                .then(() => setCopied(true))
                .catch(() => setCopied(false))
            }
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </>
      )}
    </div>
  );
}

/** One group's form: generated from its schema, with defaults, restart marks and secrets. */
function GroupForm({
  group,
  available,
  onSaved,
  onSecret,
}: {
  group: ConfigGroupView;
  available: boolean;
  onSaved(group: ConfigGroupView): void;
  onSecret(secret: SecretView): void;
}) {
  const [draft, setDraft] = useState<Values>(group.value);
  const [revision, setRevision] = useState(group.revision);
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<{ path: string; message: string }[]>([]);
  const [conflict, setConflict] = useState<ConfigGroupView | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  // Saved (here or by someone else, when their version is loaded): start from what the
  // server has. A secret saved in between changes no revision and keeps the form's edits.
  if (group.revision !== revision) {
    setRevision(group.revision);
    setDraft(group.value);
  }
  const fields = group.schema.kind === 'object' ? group.schema.fields : {};
  const dirty = stable(draft) !== stable(group.value);
  useUnsaved(dirty);
  const isServer = group.id === 'server';

  const save = () => {
    setBusy(true);
    setMessage(null);
    setIssues([]);
    setConflict(null);
    editorApi
      .put<{ group: ConfigGroupView; changed: string[]; clearedSecrets: string[] }>(
        `/settings/${encodeURIComponent(group.id)}`,
        { values: forSaving(draft), revision: group.revision },
      )
      .then((r) => {
        onSaved(r.group);
        setMessage({
          kind: 'ok',
          text: savedMessage(r.changed, r.group.restart, r.clearedSecrets),
        });
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === 'invalid') {
          setIssues((err.body.issues as { path: string; message: string }[]) ?? []);
        }
        if (err instanceof ApiError && err.code === 'conflict') {
          setConflict(err.body.theirs as ConfigGroupView);
        }
        setMessage({ kind: 'error', text: errorText(err) });
      })
      .finally(() => setBusy(false));
  };

  const note = (path: string) => {
    const n = group.notes[path];
    return n ? <Note path={path} note={n} /> : null;
  };
  const secrets = new Map(group.secrets.map((s) => [s.path, s]));
  const slot = (path: string, id: string) => {
    const secret = secrets.get(path);
    if (!secret) return null;
    return (
      <SecretBox
        id={id}
        group={group.id}
        secret={secret}
        bound={group.boundSecrets[path] ?? []}
        available={available}
        onChange={onSecret}
      />
    );
  };

  return (
    <section className="settings-form" aria-label={`${title(group.id)} settings`}>
      <header className="row-head">
        <h2>{humanName(group.id)}</h2>
        <span className="muted">
          {Object.keys(group.saved).length > 0 && group.updatedAt
            ? `Saved ${when(group.updatedAt)}`
            : 'Nothing saved: all defaults'}
        </span>
      </header>
      {isServer && (
        <p className="hint">
          Over the values from the server&apos;s environment. The database address, the secrets key,
          the ports, the ids and the roles stay in the environment.
        </p>
      )}
      {group.issues.length > 0 && (
        <div className="notice">
          The saved settings do not fit, so the defaults are used. Saving replaces them:
          <ul className="issues">
            {group.issues.map((i) => (
              <li key={`${i.path}:${i.message}`}>
                {i.path || 'settings'}: {i.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {group.id === 'quests' && <QuestArrowPreview draft={draft} />}
      {group.id === 'editor' && <AppLook draft={draft} onChange={setDraft} />}
      <SecretSlot.Provider value={slot}>
        <NoteSlot.Provider value={note}>
          {Object.entries(fields)
            .filter(([key]) => group.id !== 'editor' || !APP_KEYS.has(key))
            .map(([key, spec]) => (
              <Setting
                key={key}
                name={key}
                spec={spec}
                value={draft[key]}
                fallback={group.defaults[key]}
                isServer={isServer}
                marks={fieldMarks(key, group.restart, group.pending)}
                onChange={(v) => setDraft({ ...draft, [key]: v })}
              />
            ))}
        </NoteSlot.Provider>
      </SecretSlot.Provider>
      {issues.length > 0 && (
        <ul className="issues" aria-label="Problems">
          {issues.map((i) => (
            <li key={`${i.path}:${i.message}`}>
              {i.path || 'settings'}: {i.message}
            </li>
          ))}
        </ul>
      )}
      {conflict && (
        <div className="conflict">
          <p>Someone else saved these settings since you opened them.</p>
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                onSaved(conflict);
                setConflict(null);
                setMessage(null);
              }}
            >
              Load theirs (your changes go)
            </button>
          </div>
        </div>
      )}
      <div className="actions sticky">
        <button type="button" className="primary" disabled={!dirty || busy} onClick={save}>
          Save {title(group.id)}
        </button>
        <button type="button" disabled={!dirty || busy} onClick={() => setDraft(group.value)}>
          Undo changes
        </button>
        {message && (
          <span className={message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>
            {message.text}
          </span>
        )}
      </div>
    </section>
  );
}

/** One top-level field, with what it falls back to and whether it waits for a restart. */
function Setting({
  name,
  spec,
  value,
  fallback,
  isServer,
  marks,
  onChange,
}: {
  name: string;
  spec: FieldSpec;
  value: unknown;
  fallback: unknown;
  isServer: boolean;
  marks: ReturnType<typeof fieldMarks>;
  onChange(value: unknown): void;
}) {
  const secretOnly = spec.kind === 'string' && spec.secret;
  const differs = !secretOnly && stable(value) !== stable(fallback);
  return (
    <div className="setting" data-setting={name}>
      <Field name={name} path={name} spec={spec} value={value} onChange={onChange} />
      <div className="setting-meta">
        {marks.restart && <span className="badge">{marks.restart}</span>}
        {marks.pending && <span className="badge pending">{marks.pending}</span>}
        {differs && (
          <>
            <span className="muted">
              {isServer ? 'Environment' : 'Default'}: {short(fallback)}
            </span>
            <button
              type="button"
              className="link"
              onClick={() => onChange(structuredClone(fallback))}
            >
              {isServer ? 'Use the environment value' : 'Use the default'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The settings screen (B4.2c): every module's settings and the server's own config as
 * forms generated from their schemas, and the secrets, which are entered, replaced or
 * cleared but never shown. Staff with two-step sign-in only.
 */
export function SettingsTab({
  totp,
  onTwoStep,
  onLogOut,
}: {
  totp: boolean;
  /** Two-step sign-in was turned on: the app reloads who is signed in. */
  onTwoStep(): void;
  onLogOut(): void;
}) {
  const [view, setView] = useState<SettingsView | null>(null);
  const [selected, setSelected] = useState<string>('server');
  const [failure, setFailure] = useState<ApiError | Error | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    editorApi
      .get<SettingsView>('/settings')
      .then(setView)
      .catch((err: unknown) => setFailure(err instanceof Error ? err : new Error(String(err))));
  }, []);

  const groups = useMemo(
    () => (view?.groups ?? []).filter((g) => !filter || g.id.includes(filter.toLowerCase())),
    [view, filter],
  );

  if (failure instanceof ApiError && failure.code === 'mfa_required') {
    return (
      <div className="settings-tab single">
        <TwoStep enabled={totp} onEnabled={onTwoStep} onLogOut={onLogOut} />
      </div>
    );
  }
  if (failure) return <p className="error center">{errorText(failure)}</p>;
  if (!view) return <p className="muted center">Loading…</p>;
  const group = view.groups.find((g) => g.id === selected) ?? view.groups[0];

  return (
    <Split id="db.settings" label="settings group list" size={NAV_SIZE} className="settings-tab">
      <nav className="types" aria-label="Settings groups">
        <input
          type="search"
          placeholder="Filter"
          aria-label="Filter settings"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <ul>
          {groups.map((g) => (
            <li key={g.id}>
              <button
                type="button"
                className={g.id === group?.id ? 'type selected' : 'type'}
                aria-current={g.id === group?.id}
                // The module id stays the button's name; it reads as words.
                aria-label={`${title(g.id)}${g.pending.length > 0 ? ' restart' : ''}`}
                title={humanName(g.id)}
                onClick={() => setSelected(g.id)}
              >
                {humanName(g.id)}
                {g.pending.length > 0 && <span className="badge">restart</span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {group && (
        <GroupForm
          key={group.id}
          group={group}
          available={view.secretsAvailable}
          // Answers can come back in any order: each changes only its part of the latest view.
          onSaved={(next) =>
            setView(
              (v) => v && { ...v, groups: v.groups.map((g) => (g.id === next.id ? next : g)) },
            )
          }
          onSecret={(secret) =>
            setView(
              (v) =>
                v && {
                  ...v,
                  groups: v.groups.map((g) =>
                    g.id === group.id
                      ? {
                          ...g,
                          secrets: g.secrets.map((s) => (s.path === secret.path ? secret : s)),
                        }
                      : g,
                  ),
                },
            )
          }
        />
      )}
    </Split>
  );
}

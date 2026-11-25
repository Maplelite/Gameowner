import { useEffect, useState, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { FriendView, PersonView } from '@mmorpg/module-friends/client';
import { isTyping } from '../controls.js';
import { t, useStrings } from '../game/api.js';
import { useChat } from '../game/chat.js';
import { useFriends } from '../game/friends.js';
import { useParty } from '../game/party.js';
import { keyBindings } from '../store.js';
import { keyLabel, useKeys } from './keys.js';
import { theme } from './theme.js';
import { GameWindow } from './GameWindow.js';

// The key that opens the window (owner, pc-layout-and-keys: any key can hold anything);
// defined here so the settings window lists it, rebindable like every other.
if (!keyBindings.has('friends')) {
  keyBindings.define({
    id: 'friends',
    label: 'friends.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyB'],
  });
}

const small: CSSProperties = {
  padding: '3px 8px',
  font: `600 12px ${theme.readFont}`,
  color: theme.text,
  background: theme.field,
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const primary: CSSProperties = {
  ...small,
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
};

const field: CSSProperties = {
  flex: 1,
  minWidth: 0,
  boxSizing: 'border-box',
  padding: '4px 6px',
  font: `13px ${theme.readFont}`,
  color: theme.text,
  background: 'rgba(8, 10, 14, 0.85)',
  border: `1px solid ${theme.edge}`,
  borderRadius: 3,
};

const heading: CSSProperties = {
  margin: '6px 0 2px',
  font: `600 12px ${theme.readFont}`,
  color: theme.muted,
  textTransform: 'uppercase',
  letterSpacing: 0.5,
};

/**
 * The friends window (B7.4, design 2.14.3): on a computer a window B opens that stays beside
 * play, on a phone the menu opens it; friends by group with online state, level and map,
 * the requests waiting and sent, notes, the block list, and whisper and party invite
 * buttons. The server decides every action and tells a friend's state to friends only.
 */
export function FriendsWindow() {
  const { client, open } = useFriends(useShallow((s) => ({ client: s.client, open: s.open })));
  useStrings();
  useKeys();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'friends') useFriends.getState().toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!client || !open) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      <Window />
    </div>
  );
}

/** Friends of one group, in the order the server sent them (by name). */
function groups(friends: readonly FriendView[]): [string, FriendView[]][] {
  const by = new Map<string, FriendView[]>();
  for (const f of friends) by.set(f.group, [...(by.get(f.group) ?? []), f]);
  // The default group first, then the named ones in the order of their first friend.
  return [...by.entries()].sort(([a], [b]) => Number(a !== '') - Number(b !== ''));
}

function Window() {
  const state = useFriends((s) => s.state);
  return (
    <GameWindow
      id="friends-window"
      name="friends-window"
      title={`${t('friends.ui.title')} (${keyLabel(keyBindings.keys('friends')[0])})`}
      width={300}
      home={{ left: 12, top: 120 }}
      onClose={() => useFriends.getState().toggle(false)}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 6 }}>
        <Add />
        <div id="friends-count" style={{ color: theme.muted }}>
          {t('friends.ui.count', { count: state.friends.length, capacity: state.capacity })}
        </div>
        {state.friends.length === 0 && (
          <div id="friends-none" style={{ color: theme.muted }}>
            {t('friends.ui.none')}
          </div>
        )}
        {groups(state.friends).map(([group, list]) => (
          <div key={group} className="friend-group" data-group={group}>
            <h4 style={heading}>{group === '' ? t('friends.ui.no_group') : group}</h4>
            <div style={{ display: 'grid', gap: 6 }}>
              {list.map((f) => (
                <Friend key={f.id} f={f} />
              ))}
            </div>
          </div>
        ))}
        {(state.asked.length > 0 || state.sent.length > 0) && (
          <div id="friends-requests">
            <h4 style={heading}>{t('friends.ui.requests')}</h4>
            {state.asked.map((p) => (
              <Asked key={p.id} p={p} />
            ))}
            {state.sent.map((p) => (
              <Sent key={p.id} p={p} />
            ))}
          </div>
        )}
        <Blocks />
      </div>
    </GameWindow>
  );
}

/** The ask field: a player's name and a button. */
function Add() {
  const client = useFriends((s) => s.client)!;
  const [name, setName] = useState('');
  const send = () => {
    if (name.trim() === '') return;
    client.request(name);
    setName('');
  };
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <input
        id="friends-name"
        style={field}
        value={name}
        maxLength={24}
        placeholder={t('friends.ui.add_name')}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') send();
        }}
      />
      <button id="friends-add" type="button" style={primary} onClick={send}>
        {t('friends.ui.add')}
      </button>
    </div>
  );
}

/** One friend: name, level, online state and map, the note, and the buttons. */
function Friend({ f }: { f: FriendView }) {
  const client = useFriends((s) => s.client)!;
  const partyClient = useParty((s) => s.client);
  const [editing, setEditing] = useState(false);
  const [group, setGroup] = useState(f.group);
  const [note, setNote] = useState(f.note);
  const limits = useFriends((s) => s.state);
  const groupNames = [...new Set(limits.friends.map((x) => x.group).filter((g) => g !== ''))];
  // The fields start from what the server saved each time Edit opens, not from what was typed.
  const edit = () => {
    setGroup(f.group);
    setNote(f.note);
    setEditing(true);
  };
  const save = () => {
    if (group !== f.group) client.group(f.id, group);
    if (note !== f.note) client.note(f.id, note);
    setEditing(false);
  };
  const whisper = () => {
    useChat.getState().setOpen(true);
    useChat.getState().whisperTo(f.name);
  };
  return (
    <div
      className="friend-row"
      data-id={f.id}
      data-name={f.name}
      data-online={f.online}
      style={{ display: 'grid', gap: 3 }}
    >
      <div
        style={{ display: 'flex', alignItems: 'baseline', gap: 6, opacity: f.online ? 1 : 0.55 }}
      >
        <b className="friend-name">{f.name}</b>
        <span className="friend-level">{t('friends.ui.level', { level: f.level })}</span>
        <span className="friend-state" style={{ marginLeft: 'auto', color: theme.muted }}>
          {f.online ? t('friends.ui.online') : t('friends.ui.away')}
        </span>
      </div>
      {f.online && (
        <div className="friend-map" data-map={f.mapId} style={{ color: theme.muted }}>
          {f.mapName !== '' ? t(f.mapName) : `#${f.mapId}`}
        </div>
      )}
      {f.note !== '' && (
        <div className="friend-note" style={{ color: theme.notice }}>
          {f.note}
        </div>
      )}
      {editing ? (
        <div style={{ display: 'grid', gap: 4 }}>
          <input
            className="friend-group-input"
            style={field}
            value={group}
            maxLength={limits.groupNameLength}
            list={`friend-groups-${f.id}`}
            placeholder={t('friends.ui.group_name')}
            onChange={(e) => setGroup(e.target.value)}
          />
          <datalist id={`friend-groups-${f.id}`}>
            {groupNames.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
          <input
            className="friend-note-input"
            style={field}
            value={note}
            maxLength={limits.noteLength}
            placeholder={t('friends.ui.note_text')}
            onChange={(e) => setNote(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="friend-save" type="button" style={primary} onClick={save}>
              {t('friends.ui.save')}
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            className="friend-whisper"
            type="button"
            style={small}
            disabled={!f.online}
            onClick={whisper}
          >
            {t('friends.ui.whisper')}
          </button>
          {partyClient && (
            <button
              className="friend-invite"
              type="button"
              style={small}
              disabled={!f.online}
              onClick={() => partyClient.invite(f.name)}
            >
              {t('friends.ui.invite')}
            </button>
          )}
          <button className="friend-edit" type="button" style={small} onClick={edit}>
            {t('friends.ui.edit')}
          </button>
          <button
            className="friend-remove"
            type="button"
            style={small}
            onClick={() => client.remove(f.id)}
          >
            {t('friends.ui.remove')}
          </button>
        </div>
      )}
    </div>
  );
}

/** A request waiting for this player's answer. */
function Asked({ p }: { p: PersonView }) {
  const client = useFriends((s) => s.client)!;
  return (
    <div
      className="friend-asked"
      data-id={p.id}
      data-name={p.name}
      style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '2px 0' }}
    >
      <b>{p.name}</b>
      <span style={{ color: theme.muted }}>{t('friends.ui.asked')}</span>
      <button
        className="friend-accept"
        type="button"
        style={primary}
        onClick={() => client.accept(p.id)}
      >
        {t('friends.ui.accept')}
      </button>
      <button
        className="friend-refuse"
        type="button"
        style={small}
        onClick={() => client.refuse(p.id)}
      >
        {t('friends.ui.refuse')}
      </button>
    </div>
  );
}

/** A request this player sent, which it can take back. */
function Sent({ p }: { p: PersonView }) {
  const client = useFriends((s) => s.client)!;
  return (
    <div
      className="friend-sent"
      data-id={p.id}
      data-name={p.name}
      style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '2px 0' }}
    >
      <b>{p.name}</b>
      <span style={{ color: theme.muted }}>{t('friends.ui.sent')}</span>
      <button
        className="friend-cancel"
        type="button"
        style={small}
        onClick={() => client.cancel(p.id)}
      >
        {t('friends.ui.cancel')}
      </button>
    </div>
  );
}

/** The block list, and a field to block a player by name. */
function Blocks() {
  const client = useFriends((s) => s.client)!;
  const blocked = useFriends((s) => s.state.blocked);
  const [name, setName] = useState('');
  const send = () => {
    if (name.trim() === '') return;
    client.block(name);
    setName('');
  };
  return (
    <div id="friends-blocks">
      <h4 style={heading}>{t('friends.ui.blocked')}</h4>
      {blocked.length === 0 && (
        <div style={{ color: theme.muted }}>{t('friends.ui.blocked_none')}</div>
      )}
      {blocked.map((p) => (
        <div
          key={p.id}
          className="friend-blocked"
          data-id={p.id}
          data-name={p.name}
          style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 0' }}
        >
          <b>{p.name}</b>
          <button
            className="friend-unblock"
            type="button"
            style={{ ...small, marginLeft: 'auto' }}
            onClick={() => client.unblock(p.id)}
          >
            {t('friends.ui.unblock')}
          </button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
        <input
          id="friends-block-name"
          style={field}
          value={name}
          maxLength={24}
          placeholder={t('friends.ui.add_name')}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send();
          }}
        />
        <button id="friends-block" type="button" style={small} onClick={send}>
          {t('friends.ui.block')}
        </button>
      </div>
    </div>
  );
}

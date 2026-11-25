import { useEffect, useState, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { LOOT_RULES, type PartyMemberView } from '@mmorpg/module-parties/client';
import { isTyping } from '../controls.js';
import { t, useStrings } from '../game/api.js';
import { PARTY_COLOR, useParty } from '../game/party.js';
import { useGame } from '../game/state.js';
import { keyBindings } from '../store.js';
import { keyLabel, useKeys } from './keys.js';
import { mix, safe, theme } from './theme.js';
import { GameWindow } from './GameWindow.js';
import { useBelowTopRow } from './window-drag.js';

// The key that opens the window (owner, pc-layout-and-keys: any key can hold anything);
// defined here so the settings window lists it, rebindable like every other.
if (!keyBindings.has('party')) {
  keyBindings.define({
    id: 'party',
    label: 'parties.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyP'],
  });
}

const box: CSSProperties = {
  position: 'absolute',
  boxSizing: 'border-box',
  width: 270,
  font: `13px ${theme.readFont}`,
  color: theme.text,
  background: theme.panel,
  border: `1px solid ${theme.line}`,
  borderRadius: 8,
  userSelect: 'none',
  pointerEvents: 'auto',
};

const small: CSSProperties = {
  padding: '3px 8px',
  font: `600 12px ${theme.readFont}`,
  color: theme.buttonText,
  background: theme.button,
  border: `1px solid ${theme.buttonEdge}`,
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
  background: mix(theme.panel, 85),
  border: `1px solid ${theme.edge}`,
  borderRadius: 3,
};

/**
 * The party (B7.5, design 2.14.4): on a computer a window P opens that stays beside play,
 * on a phone one the Party button opens; the members with level, HP bar and map, buttons to
 * invite, leave, remove, hand over the lead and set the loot rule; and the invite prompt,
 * which shows wherever the player is. The server decides every action.
 */
export function PartyWindow() {
  const { client, open, invites } = useParty(
    useShallow((s) => ({ client: s.client, open: s.open, invites: s.invites })),
  );
  useStrings();
  useKeys();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'party') useParty.getState().toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // An invite that ended on the clock goes from the prompt.
  const [, tick] = useState(0);
  useEffect(() => {
    if (invites.length === 0) return;
    const id = setInterval(() => {
      client?.live();
      tick((n) => n + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [client, invites.length]);
  if (!client) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      {invites.length > 0 && <InvitePrompt />}
      {open && <Window />}
    </div>
  );
}

/** The newest invite, with accept and decline. */
function InvitePrompt() {
  const top = useBelowTopRow(`calc(${safe.top} + 8px)`);
  const client = useParty((s) => s.client)!;
  const invite = useParty((s) => s.invites.at(-1));
  if (!invite) return null;
  return (
    <div
      id="party-invite"
      role="alertdialog"
      style={{
        ...box,
        width: 'auto',
        maxWidth: `calc(100% - ${safe.left} - ${safe.right})`,
        left: '50%',
        top,
        transform: 'translateX(-50%)',
        padding: '8px 12px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        flexWrap: 'wrap',
        zIndex: 5,
      }}
    >
      <span id="party-invite-text">{t('parties.ui.invited', { name: invite.from })}</span>
      <button
        id="party-accept"
        type="button"
        style={primary}
        onClick={() => client.accept(invite.id)}
      >
        {t('parties.ui.accept')}
      </button>
      <button
        id="party-decline"
        type="button"
        style={small}
        onClick={() => client.decline(invite.id)}
      >
        {t('parties.ui.decline')}
      </button>
    </div>
  );
}

function Window() {
  const client = useParty((s) => s.client)!;
  const state = useParty((s) => s.state);
  const me = useGame((s) => s.world?.characterId ?? 0);
  const leader = state.members.some((m) => m.leader && m.id === me);
  return (
    <GameWindow
      id="party-window"
      name="party-window"
      title={`${t('parties.ui.title')} (${keyLabel(keyBindings.keys('party')[0])})`}
      width={270}
      // A phone gets a narrow window too, not the full width (owner, 8 November).
      phoneWidth={300}
      home={{ left: 12, top: 120 }}
      onClose={() => useParty.getState().toggle(false)}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 6 }}>
        {state.id === 0 ? (
          <div id="party-none" style={{ color: theme.muted }}>
            {t('parties.ui.none')}
          </div>
        ) : (
          state.members.map((m) => <Member key={m.id} m={m} me={me} leader={leader} />)
        )}
        <Invite />
        {state.id !== 0 && (
          <>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>{t('parties.ui.loot')}</span>
              <select
                id="party-loot"
                style={field}
                disabled={!leader}
                value={state.lootRule}
                onChange={(e) => client.lootRule(e.target.value)}
              >
                {LOOT_RULES.map((rule) => (
                  <option key={rule} value={rule}>
                    {t(`parties.loot.${rule}`)}
                  </option>
                ))}
              </select>
            </label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button id="party-leave" type="button" style={small} onClick={() => client.leave()}>
                {t('parties.ui.leave')}
              </button>
              {leader && (
                <button
                  id="party-disband"
                  type="button"
                  style={small}
                  onClick={() => client.disband()}
                >
                  {t('parties.ui.disband')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </GameWindow>
  );
}

/** One member: its name (in the party colour), level, HP bar and, for the leader, buttons. */
function Member({ m, me, leader }: { m: PartyMemberView; me: number; leader: boolean }) {
  const client = useParty((s) => s.client)!;
  return (
    <div
      className="party-member"
      data-id={m.id}
      data-name={m.name}
      data-online={m.online}
      data-leader={m.leader}
      style={{ display: 'grid', gap: 3, opacity: m.online ? 1 : 0.55 }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
        <b className="party-name" style={{ color: PARTY_COLOR }}>
          {m.name}
        </b>
        {m.leader && <span style={{ color: theme.notice }}>{t('parties.ui.leader')}</span>}
        <span className="party-level" style={{ marginLeft: 'auto' }}>
          {m.online ? t('parties.ui.level', { level: m.level }) : t('parties.ui.offline')}
        </span>
      </div>
      <div
        className="party-hp"
        data-hp={m.hp}
        style={{
          height: 8,
          background: '#1b1d24',
          border: '1px solid #0a0b0f',
          borderRadius: 2,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${m.hp}%`,
            height: '100%',
            background: 'linear-gradient(#ff6b5a, #d8352a)',
          }}
        />
      </div>
      {leader && m.id !== me && (
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className="party-lead"
            type="button"
            style={small}
            disabled={!m.online}
            onClick={() => client.lead(m.id)}
          >
            {t('parties.ui.lead')}
          </button>
          <button
            className="party-kick"
            type="button"
            style={small}
            onClick={() => client.kick(m.id)}
          >
            {t('parties.ui.kick')}
          </button>
        </div>
      )}
    </div>
  );
}

/** The invite field: a player's name and a button. */
function Invite() {
  const client = useParty((s) => s.client)!;
  const [name, setName] = useState('');
  const send = () => {
    if (name.trim() === '') return;
    client.invite(name);
    setName('');
  };
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <input
        id="party-invite-name"
        style={field}
        value={name}
        maxLength={24}
        placeholder={t('parties.ui.invite_name')}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') send();
        }}
      />
      <button id="party-invite-send" type="button" style={primary} onClick={send}>
        {t('parties.ui.invite')}
      </button>
    </div>
  );
}

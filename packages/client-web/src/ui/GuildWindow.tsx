import { useEffect, useState, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { RIGHTS, bit, type GuildMemberView } from '@mmorpg/module-guilds/client';
import { isTyping } from '../controls.js';
import { formatNumber, t, useStrings } from '../game/api.js';
import { symbolUrl, useGuild } from '../game/guild.js';
import { useParty } from '../game/party.js';
import { useGame } from '../game/state.js';
import { keyBindings } from '../store.js';
import { keyLabel, useKeys } from './keys.js';
import { mix, safe, theme } from './theme.js';
import { GameWindow } from './GameWindow.js';
import { SymbolEditor } from './SymbolEditor.js';
import { useBelowTopRow } from './window-drag.js';

// The key that opens the window, defined here so the settings window lists it.
if (!keyBindings.has('guild')) {
  keyBindings.define({
    id: 'guild',
    label: 'guilds.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyG'],
  });
}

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

const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' };

/**
 * The guild (B7.7, b77b; design 07 lines 114-119): a window G opens (or the menu's Guild
 * entry) with the founding form or the roster (rank, level, job, away), invite, remove,
 * leave and disband with their confirmations inside the window; and the invite prompt, shown
 * only while no party invite is (so the two never sit on each other). The server decides.
 */
export function GuildWindow() {
  const { client, open, invites, on, symbolOpen } = useGuild(
    useShallow((s) => ({
      client: s.client,
      open: s.open,
      invites: s.invites,
      on: s.state.on,
      symbolOpen: s.symbolOpen,
    })),
  );
  const partyWaiting = useParty((s) => s.invites.length) > 0;
  useStrings();
  useKeys();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'guild') useGuild.getState().toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [, tick] = useState(0);
  useEffect(() => {
    if (invites.length === 0) return;
    const id = setInterval(() => {
      client?.live();
      tick((n) => n + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [client, invites.length]);
  if (!client || !on) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      {invites.length > 0 && !partyWaiting && <InvitePrompt />}
      {open && <Window />}
      {symbolOpen && <SymbolEditor />}
    </div>
  );
}

function InvitePrompt() {
  const top = useBelowTopRow(`calc(${safe.top} + 8px)`);
  const client = useGuild((s) => s.client)!;
  const invite = useGuild((s) => s.invites.at(-1));
  if (!invite) return null;
  return (
    <div
      id="guild-invite"
      role="alertdialog"
      style={{
        position: 'absolute',
        boxSizing: 'border-box',
        font: `13px ${theme.readFont}`,
        color: theme.text,
        background: theme.panel,
        border: `1px solid ${theme.line}`,
        borderRadius: 8,
        userSelect: 'none',
        pointerEvents: 'auto',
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
      <span id="guild-invite-text">
        {t('guilds.ui.invited', { from: invite.from, guild: invite.guild })}
      </span>
      <button
        id="guild-accept"
        type="button"
        style={primary}
        onClick={() => client.accept(invite.id)}
      >
        {t('guilds.ui.accept')}
      </button>
      <button
        id="guild-decline"
        type="button"
        style={small}
        onClick={() => client.decline(invite.id)}
      >
        {t('guilds.ui.decline')}
      </button>
    </div>
  );
}

function Window() {
  const state = useGuild((s) => s.state);
  const key = keyLabel(keyBindings.keys('guild')[0]);
  const title = state.id === 0 ? t('guilds.ui.title') : state.name;
  return (
    <GameWindow
      id="guild-window"
      name="guild-window"
      title={`${title} (${key})`}
      width={300}
      phoneWidth={320}
      home={{ left: 12, top: 160 }}
      onClose={() => useGuild.getState().toggle(false)}
    >
      {state.id !== 0 ? (
        <Roster />
      ) : state.atCenter ? (
        <p id="guild-none" style={{ margin: 0, color: theme.muted }}>
          {t('guilds.ui.not_in_guild')}
        </p>
      ) : (
        <FoundForm />
      )}
    </GameWindow>
  );
}

function FoundForm() {
  const client = useGuild((s) => s.client)!;
  const state = useGuild((s) => s.state);
  const [name, setName] = useState('');
  const ok = name.trim().length >= state.nameMin;
  const send = () => {
    if (!ok) return;
    client.create(name);
  };
  return (
    <div id="guild-found-form" style={{ display: 'grid', gap: 6 }}>
      <b>{t('guilds.ui.found')}</b>
      <span id="guild-found-terms" style={{ color: theme.muted }}>
        {state.fee > 0
          ? t('guilds.ui.found_terms', { level: state.minLevel, fee: formatNumber(state.fee) })
          : t('guilds.ui.found_free', { level: state.minLevel })}
      </span>
      <div style={row}>
        <input
          id="guild-found-name"
          style={field}
          value={name}
          maxLength={state.nameMax || 16}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send();
          }}
        />
        <button id="guild-found" type="button" style={primary} disabled={!ok} onClick={send}>
          {t('guilds.ui.found_button')}
        </button>
      </div>
    </div>
  );
}

/** Rank order, then name. */
function byRank(a: GuildMemberView, b: GuildMemberView): number {
  return a.rank - b.rank || a.name.localeCompare(b.name);
}

function Roster() {
  const client = useGuild((s) => s.client)!;
  const state = useGuild((s) => s.state);
  const me = useGame((s) => s.world?.characterId ?? 0);
  const [confirm, setConfirm] = useState<'' | 'leave' | 'disband' | 'ranks' | 'buy'>('');
  const [kicking, setKicking] = useState(0);
  const [crowning, setCrowning] = useState(0);
  // A confirmation goes when the state changes under it (the rank editor stays open).
  useEffect(() => {
    setConfirm((c) => (c === 'ranks' ? c : ''));
    if (!state.members.some((m) => m.id === kicking)) setKicking(0);
    if (!state.members.some((m) => m.id === crowning)) setCrowning(0);
  }, [state]);
  const rank = client.rankOf(me);
  const master = rank === 1;
  const masterStays = master && state.members.length > 1;
  const members = [...state.members].sort(byRank);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 6 }}>
      <GuildSymbol me={me} />
      <Notice mayEdit={client.may(me, 'notice')} />
      <Applications />
      <span id="guild-count" style={{ color: theme.muted }}>
        {t('guilds.ui.members', { count: state.members.length, slots: state.slots })}
      </span>
      <div id="guild-roster" role="list" style={{ display: 'grid', gap: 4 }}>
        {members.map((m) => (
          <div
            key={m.id}
            role="listitem"
            data-member={m.id}
            data-name={m.name}
            data-rank={m.rank}
            data-online={m.online}
            style={row}
          >
            {crowning === m.id ? (
              <>
                <span>
                  {t('guilds.ui.master_confirm', {
                    guild: state.name,
                    name: m.name,
                    rank: rankText(2),
                  })}
                </span>
                <button
                  data-action="master-yes"
                  type="button"
                  style={primary}
                  onClick={() => {
                    client.handOver(m.id);
                    setCrowning(0);
                  }}
                >
                  {t('guilds.ui.yes')}
                </button>
                <button
                  data-action="master-no"
                  type="button"
                  style={small}
                  onClick={() => setCrowning(0)}
                >
                  {t('guilds.ui.no')}
                </button>
              </>
            ) : kicking === m.id ? (
              <>
                <span>{t('guilds.ui.kick_confirm', { name: m.name })}</span>
                <button
                  data-action="kick-yes"
                  type="button"
                  style={primary}
                  onClick={() => {
                    client.kick(m.id);
                    setKicking(0);
                  }}
                >
                  {t('guilds.ui.yes')}
                </button>
                <button
                  data-action="kick-no"
                  type="button"
                  style={small}
                  onClick={() => setKicking(0)}
                >
                  {t('guilds.ui.no')}
                </button>
              </>
            ) : (
              <>
                <span style={{ fontWeight: m.id === me ? 700 : 400 }}>{m.name}</span>
                <RankOf me={me} member={m} />
                <span>{t('guilds.ui.level', { level: m.level })}</span>
                {m.job !== '' && <span>{t(m.job)}</span>}
                {!m.online && <span style={{ color: theme.muted }}>{t('guilds.ui.away')}</span>}
                {master && m.id !== me && (
                  <button
                    data-action="master"
                    type="button"
                    style={{ ...small, marginLeft: 'auto' }}
                    onClick={() => setCrowning(m.id)}
                  >
                    {t('guilds.ui.master_to')}
                  </button>
                )}
                {client.mayKick(me, m.id) && (
                  <button
                    data-action="kick"
                    type="button"
                    style={{ ...small, marginLeft: master ? 0 : 'auto' }}
                    onClick={() => setKicking(m.id)}
                  >
                    {t('guilds.ui.kick')}
                  </button>
                )}
              </>
            )}
          </div>
        ))}
      </div>
      <Skills mayLearn={client.may(me, 'skills')} />
      {client.mayInvite(me) && <Invite />}
      {confirm === 'leave' ? (
        <div id="guild-leave-confirm" style={row}>
          <span>{t('guilds.ui.leave_confirm', { guild: state.name })}</span>
          <button id="guild-leave-yes" type="button" style={primary} onClick={() => client.leave()}>
            {t('guilds.ui.yes')}
          </button>
          <button id="guild-leave-no" type="button" style={small} onClick={() => setConfirm('')}>
            {t('guilds.ui.no')}
          </button>
        </div>
      ) : confirm === 'disband' ? (
        <Disband onNo={() => setConfirm('')} />
      ) : confirm === 'ranks' ? (
        <Ranks onDone={() => setConfirm('')} />
      ) : confirm === 'buy' ? (
        <div id="guild-buy-confirm" style={row}>
          <span>
            {t('guilds.ui.buy_confirm', {
              count: Math.min(state.slotStep, state.maxSlots - state.slots),
              fee: formatNumber(state.slotPrice),
            })}
          </span>
          <button
            id="guild-buy-yes"
            type="button"
            style={primary}
            onClick={() => {
              client.buySlots();
              setConfirm('');
            }}
          >
            {t('guilds.ui.yes')}
          </button>
          <button id="guild-buy-no" type="button" style={small} onClick={() => setConfirm('')}>
            {t('guilds.ui.no')}
          </button>
        </div>
      ) : (
        <div style={row}>
          {masterStays ? (
            <span id="guild-master-stays" style={{ color: theme.muted }}>
              {t('guilds.ui.master_stays')}
            </span>
          ) : (
            <button
              id="guild-leave"
              type="button"
              style={small}
              onClick={() => setConfirm('leave')}
            >
              {t('guilds.ui.leave')}
            </button>
          )}
          {master && (
            <button
              id="guild-ranks"
              type="button"
              style={small}
              onClick={() => setConfirm('ranks')}
            >
              {t('guilds.ui.ranks')}
            </button>
          )}
          {master &&
            (state.slots < state.maxSlots ? (
              <button id="guild-buy" type="button" style={small} onClick={() => setConfirm('buy')}>
                {t('guilds.ui.buy_slots', {
                  count: Math.min(state.slotStep, state.maxSlots - state.slots),
                  fee: formatNumber(state.slotPrice),
                })}
              </button>
            ) : (
              <span id="guild-slots-full" style={{ color: theme.muted }}>
                {t('guilds.ui.slots_full', { max: state.maxSlots })}
              </span>
            ))}
          {master && (
            <button
              id="guild-disband"
              type="button"
              style={small}
              onClick={() => setConfirm('disband')}
            >
              {t('guilds.ui.disband')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The guild's symbol, and Draw symbol for a rank with the right (b77h, b77i). */
function GuildSymbol({ me }: { me: number }) {
  const client = useGuild((s) => s.client)!;
  const state = useGuild((s) => s.state);
  const [, got] = useState(0);
  useEffect(() => client.onSymbol(() => got((n) => n + 1)), [client]);
  if (!state.symbols) return null;
  const url = symbolUrl(state.symbol);
  const may = client.may(me, 'symbol') && !state.symbolBlocked;
  if (!url && !may) return null;
  return (
    <div id="guild-symbol" style={row}>
      {url && (
        <img
          id="guild-symbol-shown"
          src={url}
          alt={t('guilds.ui.symbol')}
          style={{ width: 32, height: 32, imageRendering: 'pixelated' }}
        />
      )}
      {may && (
        <button
          id="guild-symbol-edit"
          type="button"
          style={small}
          onClick={() => useGuild.getState().drawSymbol(true)}
        >
          {t('guilds.ui.symbol_edit')}
        </button>
      )}
    </div>
  );
}

/** Guild points and the game's guild skills, Learn for a rank with the right (b77f, b77g). */
function Skills({ mayLearn }: { mayLearn: boolean }) {
  const client = useGuild((s) => s.client)!;
  const { points, skills } = useGuild(
    useShallow((s) => ({ points: s.state.points, skills: s.state.skills })),
  );
  if (skills.length === 0) return null;
  return (
    <div id="guild-skills" style={{ display: 'grid', gap: 4 }}>
      <div style={row}>
        <b>{t('guilds.ui.skills')}</b>
        <span id="guild-points" style={{ marginLeft: 'auto', color: theme.notice }}>
          {t('guilds.ui.points', { points: formatNumber(points) })}
        </span>
      </div>
      {skills.map((k) => (
        <div key={k.key} data-skill={k.key} data-level={k.level} style={row}>
          <span title={k.description ? t(k.description) : undefined}>{t(k.name || k.key)}</span>
          <span style={{ color: theme.muted }}>
            {t('guilds.ui.skill_level', { level: k.level, max: k.max })}
          </span>
          {k.level >= k.max ? (
            <span style={{ marginLeft: 'auto', color: theme.muted }}>
              {t('guilds.ui.skill_top')}
            </span>
          ) : (
            mayLearn && (
              <button
                type="button"
                data-action="learn"
                style={{ ...small, marginLeft: 'auto' }}
                disabled={points < k.cost}
                onClick={() => client.learnSkill(k.key)}
              >
                {t('guilds.ui.skill_learn', { points: formatNumber(k.cost) })}
              </button>
            )
          )}
        </div>
      ))}
    </div>
  );
}

/** A rank's name: the guild's own, else the game's. */
function rankText(rank: number): string {
  const name = useGuild.getState().client?.rankName(rank);
  if (!name) return t(`guilds.rank.${rank}`);
  return 'text' in name ? name.text : t(name.key);
}

/** A member's rank: a choice of the ranks below the player's own when the player may change it. */
function RankOf({ me, member }: { me: number; member: GuildMemberView }) {
  const client = useGuild((s) => s.client)!;
  useGuild((s) => s.state);
  const ranks = client.ranksFor(me, member.id);
  if (ranks.length === 0) {
    return <span style={{ color: theme.notice }}>{rankText(member.rank)}</span>;
  }
  return (
    <select
      data-action="rank"
      aria-label={t('guilds.ui.rank_of', { name: member.name })}
      value={member.rank}
      style={{ ...field, flex: 'none', padding: '2px 4px', font: `12px ${theme.readFont}` }}
      onChange={(e) => client.setRank(member.id, Number(e.target.value))}
    >
      {ranks.map((r) => (
        <option key={r} value={r}>
          {rankText(r)}
        </option>
      ))}
    </select>
  );
}

/** The guild notice, and its editor for a rank with the right. */
function Notice({ mayEdit }: { mayEdit: boolean }) {
  const client = useGuild((s) => s.client)!;
  const { notice, noticeMax } = useGuild(
    useShallow((s) => ({ notice: s.state.notice, noticeMax: s.state.noticeMax })),
  );
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(notice);
  if (noticeMax === 0 && notice === '') return null;
  if (editing) {
    return (
      <div id="guild-notice-form" style={{ display: 'grid', gap: 6 }}>
        <textarea
          id="guild-notice-text"
          style={{ ...field, resize: 'none', minHeight: 48 }}
          value={text}
          maxLength={noticeMax}
          aria-label={t('guilds.ui.notice')}
          onChange={(e) => setText(e.target.value)}
        />
        <div style={row}>
          <button
            id="guild-notice-save"
            type="button"
            style={primary}
            onClick={() => {
              client.setNotice(text);
              setEditing(false);
            }}
          >
            {t('guilds.ui.save')}
          </button>
          <button
            id="guild-notice-cancel"
            type="button"
            style={small}
            onClick={() => setEditing(false)}
          >
            {t('guilds.ui.cancel')}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div id="guild-notice" style={{ ...row, alignItems: 'flex-start' }}>
      <span
        id="guild-notice-shown"
        style={{
          flex: 1,
          minWidth: 0,
          overflowWrap: 'anywhere',
          color: notice ? theme.text : theme.muted,
        }}
      >
        {notice || t('guilds.ui.notice_empty')}
      </span>
      {mayEdit && noticeMax > 0 && (
        <button
          id="guild-notice-edit"
          type="button"
          style={small}
          onClick={() => {
            setText(notice);
            setEditing(true);
          }}
        >
          {t('guilds.ui.notice_edit')}
        </button>
      )}
    </div>
  );
}

/** The master names ranks 2 to 5 and ticks what each may do; rank 1 may do everything. */
function Ranks({ onDone }: { onDone: () => void }) {
  const client = useGuild((s) => s.client)!;
  const state = useGuild((s) => s.state);
  const [names, setNames] = useState(() => [0, 1, 2, 3, 4].map((i) => state.rankNames[i] ?? ''));
  const [rights, setRights] = useState(() => [0, 1, 2, 3, 4].map((i) => state.rights[i] ?? 0));
  return (
    <div id="guild-ranks-form" style={{ display: 'grid', gap: 6 }}>
      {[2, 3, 4, 5].map((rank) => (
        <div key={rank} data-rank={rank} style={{ display: 'grid', gap: 4 }}>
          <input
            data-field="name"
            style={field}
            value={names[rank - 1]}
            maxLength={16}
            placeholder={t(`guilds.rank.${rank}`)}
            onChange={(e) => {
              const next = [...names];
              next[rank - 1] = e.target.value;
              setNames(next);
            }}
          />
          <div style={row}>
            {RIGHTS.map((right) => (
              <label key={right} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                <input
                  type="checkbox"
                  data-right={right}
                  checked={((rights[rank - 1] ?? 0) & bit(right)) !== 0}
                  onChange={(e) => {
                    const next = [...rights];
                    next[rank - 1] = e.target.checked
                      ? (next[rank - 1] ?? 0) | bit(right)
                      : (next[rank - 1] ?? 0) & ~bit(right);
                    setRights(next);
                  }}
                />
                {t(`guilds.ui.right.${right}`)}
              </label>
            ))}
          </div>
        </div>
      ))}
      <div style={row}>
        <button
          id="guild-ranks-save"
          type="button"
          style={primary}
          onClick={() => {
            client.setRanks(names, rights);
            onDone();
          }}
        >
          {t('guilds.ui.save')}
        </button>
        <button id="guild-ranks-cancel" type="button" style={small} onClick={onDone}>
          {t('guilds.ui.cancel')}
        </button>
      </div>
    </div>
  );
}

function Disband({ onNo }: { onNo: () => void }) {
  const client = useGuild((s) => s.client)!;
  const guild = useGuild((s) => s.state.name);
  const [typed, setTyped] = useState('');
  const ok = typed.trim().toLowerCase() === guild.toLowerCase();
  return (
    <div id="guild-disband-confirm" style={{ display: 'grid', gap: 6 }}>
      <span>{t('guilds.ui.disband_confirm', { guild })}</span>
      <input
        id="guild-disband-name"
        style={field}
        value={typed}
        maxLength={32}
        onChange={(e) => setTyped(e.target.value)}
      />
      <div style={row}>
        <button
          id="guild-disband-yes"
          type="button"
          style={primary}
          disabled={!ok}
          onClick={() => client.disband(typed)}
        >
          {t('guilds.ui.yes')}
        </button>
        <button id="guild-disband-no" type="button" style={small} onClick={onNo}>
          {t('guilds.ui.no')}
        </button>
      </div>
    </div>
  );
}

function Invite() {
  const client = useGuild((s) => s.client)!;
  const [name, setName] = useState('');
  const send = () => {
    if (name.trim() === '') return;
    client.invite(name);
    setName('');
  };
  return (
    <div style={row}>
      <input
        id="guild-invite-name"
        style={field}
        value={name}
        maxLength={24}
        placeholder={t('guilds.ui.invite_placeholder')}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') send();
        }}
      />
      <button id="guild-invite-send" type="button" style={primary} onClick={send}>
        {t('guilds.ui.invite')}
      </button>
    </div>
  );
}

/** Applications from the Guild Center, for a member who may invite (owner, 18 November). */
function Applications() {
  const client = useGuild((s) => s.client)!;
  const apps = useGuild((s) => s.state.applications);
  if (apps.length === 0) return null;
  return (
    <div id="guild-applications" style={{ display: 'grid', gap: 4 }}>
      <b>{t('guilds.ui.applications')}</b>
      {apps.map((a) => (
        <div key={a.id} data-application={a.id} style={{ ...row, fontSize: 12 }}>
          <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
            {a.name} · {t('guilds.ui.level_n', { level: a.level })}
            {a.job ? ` · ${t(a.job)}` : ''}
            {a.note ? <span style={{ display: 'block', color: theme.muted }}>{a.note}</span> : null}
          </span>
          <button
            type="button"
            data-app-accept={a.id}
            style={primary}
            onClick={() => client.answer(a.id, true)}
          >
            {t('guilds.ui.app_accept')}
          </button>
          <button
            type="button"
            data-app-decline={a.id}
            style={small}
            onClick={() => client.answer(a.id, false)}
          >
            {t('guilds.ui.app_decline')}
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * The Guild Center (owner, 18 November): an NPC's window listing the guilds of the player's
 * side (symbol, name, members, points, master and notice) with Apply and a note, and the
 * founding form for a player in no guild.
 */
export function GuildCenterWindow() {
  const client = useGuild((s) => s.client);
  const center = useGuild((s) => s.center);
  const inGuild = useGuild((s) => s.state.id !== 0);
  const [note, setNote] = useState('');
  useStrings();
  if (!client || !center.open) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      <GameWindow
        id="guild-center"
        name="guild-center"
        title={t('guilds.ui.center_title')}
        width={420}
        home={{ left: 12, top: 140 }}
        onClose={() => client.closeCenter()}
      >
        <div style={{ display: 'grid', gap: 8 }}>
          {!inGuild && <FoundForm />}
          <b>{t('guilds.ui.center_list')}</b>
          {!inGuild && (
            <input
              id="guild-apply-note"
              style={field}
              maxLength={120}
              placeholder={t('guilds.ui.apply_note')}
              aria-label={t('guilds.ui.apply_note')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
          <div
            id="guild-center-list"
            style={{ display: 'grid', gap: 4, maxHeight: 260, overflowY: 'auto' }}
          >
            {center.guilds.length === 0 && (
              <span style={{ color: theme.muted }}>{t('guilds.ui.center_none')}</span>
            )}
            {center.guilds.map((g) => {
              const url = symbolUrl(g.symbol);
              return (
                <div
                  key={g.id}
                  data-center-guild={g.name}
                  style={{
                    display: 'flex',
                    gap: 8,
                    alignItems: 'center',
                    padding: 4,
                    border: `1px solid ${theme.edge}`,
                    borderRadius: 4,
                    fontSize: 12,
                  }}
                >
                  {url ? (
                    <img
                      src={url}
                      alt=""
                      width={24}
                      height={24}
                      style={{ imageRendering: 'pixelated' }}
                    />
                  ) : null}
                  <span style={{ flex: 1, minWidth: 0, display: 'grid' }}>
                    <b style={{ overflowWrap: 'anywhere' }}>{g.name}</b>
                    <span style={{ color: theme.muted }}>
                      {t('guilds.ui.members_of', { n: g.members, slots: g.slots })} ·{' '}
                      {t('guilds.ui.points_n', { points: formatNumber(g.points) })} ·{' '}
                      {t('guilds.ui.master_is', { name: g.master })}
                    </span>
                    {g.notice && <span style={{ overflowWrap: 'anywhere' }}>{g.notice}</span>}
                  </span>
                  {!inGuild && (
                    <button
                      type="button"
                      data-apply={g.id}
                      style={g.applied ? small : primary}
                      disabled={g.applied}
                      onClick={() => client.apply(g.id, note)}
                    >
                      {t(g.applied ? 'guilds.ui.applied' : 'guilds.ui.apply')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </GameWindow>
    </div>
  );
}

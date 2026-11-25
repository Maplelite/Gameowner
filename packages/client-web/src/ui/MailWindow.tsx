import { useEffect, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { MailState, MailView } from '@mmorpg/module-mail/client';
import { isTyping } from '../controls.js';
import { formatDate, formatNumber, t, useStrings } from '../game/api.js';
import { useInventory } from '../game/inventory.js';
import { useMail, type MailTab } from '../game/mail.js';
import { keyBindings } from '../store.js';
import { Icon, on, SLOT, small, TOP } from './InventoryWindows.js';
import { showItemCardFor } from './ItemInfo.js';
import { GameWindow } from './GameWindow.js';
import { keyLabel, useKeys } from './keys.js';
import { mix, safe, theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

// The key that opens the mailbox (owner, pc-layout-and-keys: any key can hold anything);
// defined here so the settings window lists it, rebindable like every other.
if (!keyBindings.has('mail')) {
  keyBindings.define({
    id: 'mail',
    label: 'mail.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyM'],
  });
}

/** A finger needs more room than a pointer (B5.9c): rows and buttons grow on a phone. */
const TAP: CSSProperties = { minHeight: 36, padding: '6px 12px' };

const row: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr',
  gap: 2,
  width: '100%',
  boxSizing: 'border-box',
  padding: 6,
  font: `13px ${theme.readFont}`,
  textAlign: 'left',
  color: theme.text,
  background: theme.field,
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const input: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '4px 6px',
  font: `13px ${theme.readFont}`,
  color: theme.text,
  background: mix(theme.panel, 85),
  border: `1px solid ${theme.edge}`,
  borderRadius: 3,
  userSelect: 'text',
};

const label: CSSProperties = { display: 'grid', gap: 2, color: theme.muted, fontSize: 12 };

/** An item's name: from the mailbox's own list, else the bag's. */
function nameOf(item: number, mail: MailState): string {
  const key =
    mail.defs.get(item)?.name ?? useInventory.getState().state?.defs.get(item)?.name ?? '';
  return (key && t(key)) || `#${item}`;
}

function iconOf(item: number, mail: MailState) {
  return mail.defs.get(item) ?? useInventory.getState().state?.defs.get(item);
}

/** Who a mail is from, as the player reads it. */
const senderOf = (m: MailView): string =>
  m.localized ? t(m.sender || 'mail.sender.system') : m.sender || t('mail.sender.system');

const paramsOf = (m: MailView) => Object.fromEntries(m.params.map((p) => [p.key, p.value]));

const subjectOf = (m: MailView): string => (m.localized ? t(m.subject, paramsOf(m)) : m.subject);

/** What the latest answer says, as a line of text. */
function noticeOf(mail: MailState): { text: string; refused: boolean } | null {
  if (mail.refused && (!mail.done || mail.refused.at >= mail.done.at)) {
    return { text: t(mail.refused.messageKey, mail.refused.params), refused: true };
  }
  const d = mail.done;
  if (!d || d.kind === 'repeated') return null;
  const key = {
    sent: 'mail.done.sent',
    claimed: 'mail.done.claimed',
    'claimed-all': 'mail.done.claimed_all',
    deleted: 'mail.done.deleted',
  }[d.kind];
  return {
    text: t(key, { gold: formatNumber(d.gold), count: formatNumber(d.count) }),
    refused: false,
  };
}

function Items({ m, mail }: { m: MailView; mail: MailState }) {
  return (
    <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
      {m.gold > 0 && (
        <span data-gold={m.gold}>{t('mail.ui.gold_attached', { gold: formatNumber(m.gold) })}</span>
      )}
      {m.items.map((i, n) => {
        const d = iconOf(i.item, mail);
        return (
          <span
            key={n}
            data-attached-item={i.item}
            title={nameOf(i.item, mail)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 2, cursor: 'pointer' }}
            onClick={() => d && showItemCardFor(d, i.quantity, i.grade)}
          >
            <span
              style={{ width: SLOT - 4, height: SLOT - 4, display: 'grid', placeItems: 'center' }}
            >
              {d && <Icon def={d} />}
            </span>
            {i.quantity > 1 && <span>x{i.quantity}</span>}
          </span>
        );
      })}
    </span>
  );
}

function Inbox({ mail }: { mail: MailState }) {
  const client = useMail((s) => s.client)!;
  const selected = useMail((s) => s.selected);
  const tap = useTouchLayout() ? TAP : {};
  const phone = useTouchLayout();
  const picked = mail.mail.find((m) => m.id === selected);
  const letter = picked ? mail.letters.get(picked.id) : undefined;
  const list = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {mail.mail.map((m) => (
        <button
          key={m.id}
          type="button"
          data-mail={m.id}
          data-read={m.read ? '1' : '0'}
          data-claimed={m.claimed ? '1' : '0'}
          data-selected={m.id === selected ? '1' : '0'}
          style={{
            ...row,
            ...tap,
            borderColor: m.id === selected ? theme.accent : theme.line,
            fontWeight: m.read ? 400 : 700,
          }}
          onClick={() => {
            useMail.getState().select(m.id);
            if (!m.read || !mail.letters.has(m.id)) client.read(m.id);
          }}
        >
          <span>
            {!m.read && (
              <span data-unread style={{ color: theme.accent }}>
                ●{' '}
              </span>
            )}
            <strong>{subjectOf(m)}</strong>
          </span>
          <span style={{ color: theme.muted }}>
            {t('mail.ui.from', { sender: senderOf(m) })}
            {m.returned && ` · ${t('mail.ui.returned')}`}
          </span>
          {!m.claimed && <Items m={m} mail={mail} />}
        </button>
      ))}
      {mail.mail.length === 0 && <span style={{ color: theme.muted }}>{t('mail.ui.empty')}</span>}
      {mail.queued > 0 && (
        <span style={{ color: theme.muted }}>{t('mail.ui.queued', { count: mail.queued })}</span>
      )}
    </div>
  );
  const detail = picked && (
    <div id="mail-letter" data-mail={picked.id} style={{ display: 'grid', gap: 6 }}>
      <strong>{subjectOf(picked)}</strong>
      <span style={{ color: theme.muted }}>
        {t('mail.ui.from', { sender: senderOf(picked) })}
        {picked.expires > 0 && ` · ${t('mail.ui.expires', { date: formatDate(picked.expires) })}`}
      </span>
      <div
        id="mail-body"
        style={{
          whiteSpace: 'pre-wrap',
          userSelect: 'text',
          minHeight: 40,
          overflowWrap: 'anywhere',
        }}
      >
        {letter ? (letter.localized ? t(letter.body, letter.params) : letter.body) : ''}
      </div>
      {(picked.gold > 0 || picked.items.length > 0) &&
        (picked.claimed ? (
          <span style={{ color: theme.muted }}>{t('mail.ui.claimed')}</span>
        ) : (
          <Items m={picked} mail={mail} />
        ))}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {phone && (
          <button
            type="button"
            id="mail-back"
            style={{ ...small, ...tap }}
            onClick={() => useMail.getState().select(null)}
          >
            {t('mail.ui.back')}
          </button>
        )}
        <button
          type="button"
          id="mail-take"
          style={{ ...on, ...tap }}
          disabled={picked.claimed}
          onClick={() => client.claim(picked.id)}
        >
          {t('mail.ui.take')}
        </button>
        <button
          type="button"
          id="mail-delete"
          style={{ ...small, ...tap }}
          disabled={!picked.claimed}
          onClick={() => {
            client.delete(picked.id);
            useMail.getState().select(null);
          }}
        >
          {t('mail.ui.delete')}
        </button>
      </div>
    </div>
  );
  // A phone shows the list or the letter, one at a time; a computer both side by side.
  if (phone) return picked ? detail : list;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
      <div style={{ maxHeight: 300, overflowY: 'auto' }}>{list}</div>
      <div>{detail}</div>
    </div>
  );
}

function Write({ mail }: { mail: MailState }) {
  const client = useMail((s) => s.client)!;
  const draft = useMail((s) => s.draft);
  const inv = useInventory((s) => s.state);
  const tap = useTouchLayout() ? TAP : {};
  const edit = useMail.getState().edit;
  if (!mail.canSend) return <span>{t('mail.ui.cannot_send')}</span>;
  const bag = (inv?.items ?? [])
    .filter((i) => i.place === 'bag' && i.quantity > 0)
    .sort((a, b) => a.tab.localeCompare(b.tab) || a.slot - b.slot);
  const picked = (tab: string, slot: number) =>
    draft.attach.find((a) => a.tab === tab && a.slot === slot);
  const gold = Number.parseInt(draft.gold.replace(/\D/g, '') || '0', 10);
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label style={label}>
        {t('mail.ui.to')}
        <input
          id="mail-to"
          style={input}
          value={draft.to}
          maxLength={24}
          onChange={(e) => edit({ to: e.target.value })}
        />
      </label>
      <label style={label}>
        {t('mail.ui.subject')}
        <input
          id="mail-subject"
          style={input}
          value={draft.subject}
          maxLength={mail.subjectMax}
          onChange={(e) => edit({ subject: e.target.value })}
        />
      </label>
      <label style={label}>
        {t('mail.ui.message')}
        <textarea
          id="mail-text"
          style={{ ...input, minHeight: 56, resize: 'vertical' }}
          value={draft.body}
          maxLength={mail.bodyMax}
          onChange={(e) => edit({ body: e.target.value })}
        />
      </label>
      <label style={label}>
        {t('mail.ui.gold_label')}
        <input
          id="mail-gold"
          inputMode="numeric"
          style={{ ...input, width: 120 }}
          value={draft.gold}
          onChange={(e) => edit({ gold: e.target.value.replace(/\D/g, '').slice(0, 10) })}
        />
      </label>
      <span style={label}>{t('mail.ui.attach')}</span>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', maxHeight: 120, overflowY: 'auto' }}>
        {bag.map((i) => {
          const d = inv?.defs.get(i.item);
          const mine = picked(i.tab, i.slot);
          return (
            <button
              key={`${i.tab}/${i.slot}`}
              type="button"
              data-slot={i.slot}
              data-tab={i.tab}
              data-item={i.item}
              data-picked={mine ? '1' : '0'}
              title={(d?.name && t(d.name)) || `#${i.item}`}
              style={{
                ...small,
                width: SLOT + 4,
                height: SLOT + 4,
                padding: 0,
                display: 'grid',
                placeItems: 'center',
                borderColor: mine ? theme.accent : theme.edge,
              }}
              onClick={() =>
                edit({
                  attach: mine
                    ? draft.attach.filter((a) => a !== mine)
                    : draft.attach.length < mail.maxItems
                      ? [...draft.attach, { tab: i.tab, slot: i.slot, quantity: i.quantity }]
                      : draft.attach,
                })
              }
            >
              {d && <Icon def={d} />}
            </button>
          );
        })}
        {bag.length === 0 && (
          <span style={{ color: theme.muted }}>{t('mail.ui.nothing_attach')}</span>
        )}
      </div>
      {draft.attach.length > 0 && (
        <span id="mail-attached" style={{ color: theme.muted }}>
          {t('mail.ui.attached')}: {draft.attach.length} / {mail.maxItems}
        </span>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button
          id="mail-send"
          type="button"
          style={{ ...on, ...tap }}
          disabled={!draft.to.trim() || !draft.subject.trim()}
          onClick={() =>
            client.send({
              to: draft.to.trim(),
              subject: draft.subject,
              body: draft.body,
              gold: Math.min(gold, mail.maxGold),
              attachments: draft.attach,
            })
          }
        >
          {t('mail.ui.send')}
        </button>
        <span style={{ color: theme.muted }}>
          {t('mail.ui.postage', { postage: formatNumber(mail.postage) })}
        </span>
        {mail.taxRate > 0 && gold > 0 && (
          <span id="mail-tax" style={{ color: theme.muted }}>
            {t('mail.ui.tax', {
              rate: (mail.taxRate / 100).toFixed(2),
              get: formatNumber(gold - Math.floor((gold * mail.taxRate) / 10000)),
            })}
          </span>
        )}
      </div>
    </div>
  );
}

const TABS: MailTab[] = ['inbox', 'write'];
const TAB_TEXT: Record<MailTab, string> = {
  inbox: 'mail.ui.tab_inbox',
  write: 'mail.ui.tab_write',
};

/**
 * The mailbox window (B6.4): opened by the Mail key or button, a mailbox NPC or an event.
 * An inbox with unread marks, a letter with its gold and items and Take, Take all and
 * Delete; a Write tab with the name, subject, text, gold and bag slots to attach. It moves
 * by its title bar on a PC and opens in the same place on a phone. The server decides every
 * limit and refusal; a refusal reads under the window.
 */
export function MailWindow() {
  const { client, state, tab } = useMail(
    useShallow((s) => ({ client: s.client, state: s.state, tab: s.tab })),
  );
  const phone = useTouchLayout();
  useStrings();
  useKeys();
  const open = state?.open === true;
  useEffect(() => {
    if (!client) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'mail') {
        if (useMail.getState().state?.open) client.close();
        else client.open();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [client]);
  if (!client || !state || !open) return null;
  const notice = noticeOf(state);
  const title = `${t('mail.ui.title')} (${keyLabel(keyBindings.keys('mail')[0])})`;
  return (
    <GameWindow
      id="mail"
      name="mail"
      title={title}
      titleId="mail-title"
      closeId="mail-close"
      closeLabel={t('mail.ui.close')}
      width={560}
      home={{ top: TOP, left: safe.left }}
      attrs={{ tab, busy: state.busy ? '1' : '0', count: state.mail.length }}
      onClose={() => client.close()}
    >
      <div>
        <div
          style={{
            display: 'flex',
            gap: 4,
            alignItems: 'center',
            marginBottom: 8,
            flexWrap: 'wrap',
          }}
        >
          {TABS.map((k) => (
            <button
              key={k}
              type="button"
              data-tab-button={k}
              style={{ ...(k === tab ? on : small), ...(phone ? TAP : {}) }}
              onClick={() => useMail.getState().setTab(k)}
            >
              {t(TAB_TEXT[k])}
            </button>
          ))}
          <button
            type="button"
            id="mail-take-all"
            style={{ ...small, ...(phone ? TAP : {}) }}
            onClick={() => client.claimAll()}
          >
            {t('mail.ui.take_all')}
          </button>
          <span id="mail-gold-now" data-gold={state.gold} style={{ marginLeft: 'auto' }}>
            {t('mail.ui.gold', { gold: formatNumber(state.gold) })}
          </span>
          <span id="mail-count" style={{ color: theme.muted, marginLeft: 6 }}>
            {t('mail.ui.count', { count: state.mail.length, capacity: state.capacity })}
          </span>
        </div>
        <div
          style={{
            maxHeight: phone ? undefined : 380,
            overflowY: phone ? undefined : 'auto',
            touchAction: 'pan-y',
          }}
        >
          {tab === 'inbox' && <Inbox mail={state} />}
          {tab === 'write' && <Write mail={state} />}
        </div>
        <div
          id="mail-status"
          role="status"
          data-refused={notice?.refused ? '1' : '0'}
          style={{
            marginTop: 8,
            minHeight: 16,
            color: notice?.refused ? theme.notice : theme.text,
          }}
        >
          {notice?.text ?? ''}
        </div>
      </div>
    </GameWindow>
  );
}

/**
 * The new-mail notice (B6.4): while mail is unread and the mailbox is shut, a small button
 * says so; choosing it opens the mailbox. On a computer and on a phone.
 */
export function MailNotice() {
  const { client, unread, fresh, open } = useMail(
    useShallow((s) => ({
      client: s.client,
      unread: s.state?.unread ?? 0,
      fresh: s.state?.fresh ?? false,
      open: s.state?.open ?? false,
    })),
  );
  useStrings();
  if (!client || open || unread === 0) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <button
        id="mail-new"
        type="button"
        data-unread={unread}
        data-fresh={fresh ? '1' : '0'}
        style={{
          ...on,
          position: 'absolute',
          top: `calc(${safe.top} + 8px)`,
          left: '50%',
          transform: 'translateX(-50%)',
          pointerEvents: 'auto',
          minHeight: 32,
          padding: '4px 14px',
        }}
        onClick={() => client.open()}
      >
        {t('mail.ui.new_mail', { count: unread })}
      </button>
    </div>
  );
}

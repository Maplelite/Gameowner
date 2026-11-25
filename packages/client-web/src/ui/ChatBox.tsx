import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isTyping } from '../controls.js';
import { t, useStrings } from '../game/api.js';
import { COMMAND_ROOM } from '@mmorpg/module-chat/client';
import { colorOf, speakable, useChat, type ShownLine } from '../game/chat.js';
import { useGame } from '../game/state.js';
import { CHAT_LINES } from '@mmorpg/shared';
import { MessageSquare } from 'lucide-react';
import { useUi } from '../store.js';
import { keyboardLift, placedStyle, useScreen, useSlot, useSlotProps } from './layout.js';
import { roundButton } from './round-button.js';
import { control, mix, outline, theme } from './theme.js';
import { PHONE_BODY, useTouchLayout } from './touch-layout.js';

/**
 * The chat box's look (owner, ui-skin: plain styled windows until the artist's skin, B6.12):
 * see-through so the game shows behind it, a line per message in its channel's colour.
 */
const CHAT_CSS = `
#chat .chat-name, #chat-window .chat-name {
  padding: 0; border: none; background: none; color: inherit; font: inherit; font-weight: 700;
  cursor: pointer; text-decoration: underline dotted;
}
#chat .chat-tab[aria-selected='true'], #chat-window .chat-tab[aria-selected='true'] {
  background: ${theme.field}; border-color: ${theme.accentEdge};
}
`;

const tabStyle: CSSProperties = {
  padding: '2px 8px',
  font: `600 12px ${theme.readFont}`,
  color: theme.text,
  background: mix(theme.panel, 60),
  border: `1px solid ${theme.line}`,
  borderRadius: 3,
  cursor: 'pointer',
};

const field: CSSProperties = {
  boxSizing: 'border-box',
  padding: '4px 6px',
  font: `13px ${theme.readFont}`,
  color: theme.text,
  background: mix(theme.panel, 85),
  border: `1px solid ${theme.edge}`,
  borderRadius: 3,
};

/** Elements Enter works on by itself: Enter there is theirs, not "start typing". */
const OWN_ENTER = new Set(['BUTTON', 'A', 'SELECT', 'SUMMARY']);

/**
 * The chat (B7.3, design 2.14.2): on a computer a box at the bottom left above the HUD bar
 * (Enter to type, Enter to send, Escape to leave; tabs; the channel picker; the speaker's
 * name clicked starts a whisper); on a phone a window the Chat button opens. Typing never
 * moves the character: keys typed in a text box are typing, not actions (`isTyping`).
 */
export function ChatBox() {
  const ready = useChat((s) => s.ready);
  const touch = useTouchLayout();
  useStrings();
  if (!ready) return null;
  return touch ? <PhoneChat /> : <PcChat />;
}

/** The lines of the tab shown, scrolled to the newest. */
function Lines({ maxHeight, style }: { maxHeight?: number; style?: CSSProperties }) {
  const { lines, tab, channels } = useChat(
    useShallow((s) => ({ lines: s.lines, tab: s.tab, channels: s.channels })),
  );
  const me = useGame((s) => s.world?.characterId ?? 0);
  const box = useRef<HTMLDivElement>(null);
  const shown = tab === 'all' ? lines : lines.filter((l) => l.channel === tab || l.refused);
  useLayoutEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown.length, tab]);
  return (
    <div
      id="chat-lines"
      ref={box}
      role="log"
      aria-live="polite"
      style={{
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        maxHeight,
        font: `13px/1.35 ${theme.readFont}`,
        textShadow: '0 0 2px #000, 0 0 2px #000',
        ...style,
      }}
    >
      {shown.map((l) => (
        <Line key={l.key} line={l} color={colorOf(channels, l)} me={me} />
      ))}
    </div>
  );
}

function Line({ line, color, me }: { line: ShownLine; color: string; me: number }) {
  const whisperTo = useChat((s) => s.whisperTo);
  // The other player's name starts a whisper to them; one's own does nothing.
  const name =
    line.name === '' ? null : line.from === me && line.whisper !== 'to' ? (
      <b>{line.name}</b>
    ) : (
      <button
        type="button"
        className="chat-name"
        data-name={line.name}
        title={t('chat.ui.whisper_name', { name: line.name })}
        onClick={() => whisperTo(line.name)}
      >
        {line.name}
      </button>
    );
  return (
    <div
      className="chat-line"
      data-channel={line.channel}
      data-from={line.from}
      data-id={line.id}
      data-refused={line.refused}
      style={{ color, overflowWrap: 'anywhere' }}
    >
      {line.whisper ? (
        <Around text={t(`chat.ui.${line.whisper}`, { name: NAME })}>{name}</Around>
      ) : null}
      {line.whisper ? (
        <>: {line.text}</>
      ) : line.emote ? (
        <>
          * {name} {line.text}
        </>
      ) : name ? (
        <>
          {name}: {line.text}
        </>
      ) : (
        line.text
      )}
    </div>
  );
}

/** Where a name goes in a translated text ("To {name}"). */
const NAME = '\u0000';

/** A translated text with something put where its name was. */
function Around({ text, children }: { text: string; children: React.ReactNode }) {
  const [before = '', after = ''] = text.split(NAME);
  return (
    <>
      {before}
      {children}
      {after}
    </>
  );
}

/** All, then a tab per channel the player has (not the server's own). */
function Tabs() {
  const { tab, channels, setTab } = useChat(
    useShallow((s) => ({ tab: s.tab, channels: s.channels, setTab: s.setTab })),
  );
  const tabs = [
    { id: 'all', label: t('chat.ui.all') },
    ...channels.filter((c) => c.id !== 'system').map((c) => ({ id: c.id, label: t(c.label) })),
  ];
  return (
    <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
      {tabs.map((x) => (
        <button
          key={x.id}
          type="button"
          role="tab"
          className="chat-tab"
          data-tab={x.id}
          aria-selected={tab === x.id}
          style={tabStyle}
          onClick={() => setTab(x.id)}
        >
          {x.label}
        </button>
      ))}
    </div>
  );
}

/** The channel picker and the text box (and a Send button on a phone). */
function Input({ touch }: { touch: boolean }) {
  const { draft, speakIn, channels, maxLength, focus } = useChat(
    useShallow((s) => ({
      draft: s.draft,
      speakIn: s.speakIn,
      channels: s.channels,
      maxLength: s.maxLength,
      focus: s.focus,
    })),
  );
  const input = useRef<HTMLInputElement>(null);
  const chat = useChat.getState();
  // A name clicked: the text box takes the focus with `/w name ` in it (not a box just
  // opened: a phone's keyboard would cover the game).
  const focused = useRef(focus);
  useEffect(() => {
    if (focus === focused.current) return;
    focused.current = focus;
    input.current?.focus();
  }, [focus]);
  // Enter anywhere in the game (not in a text box, not on a button) starts typing.
  useEffect(() => {
    if (touch) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat || isTyping(e.target)) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && OWN_ENTER.has(el.tagName)) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [touch]);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      useChat.getState().send();
      // On a computer Enter sends and gives the keys back to the game.
      if (!touch) input.current?.blur();
    } else if (e.key === 'Escape') {
      // Escape only leaves the text box (the draft stays); windows are not closed by it.
      e.preventDefault();
      e.stopPropagation();
      input.current?.blur();
    }
  };
  const can = speakable(channels);
  return (
    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
      <select
        id="chat-channel"
        aria-label={t('chat.ui.channel')}
        value={speakIn}
        style={{ ...field, flex: 'none' }}
        onChange={(e) => chat.setSpeakIn(e.target.value)}
      >
        {can.map((c) => (
          <option key={c.id} value={c.id}>
            {t(c.label)}
          </option>
        ))}
      </select>
      <input
        id="chat-input"
        ref={input}
        type="text"
        autoComplete="off"
        enterKeyHint="send"
        aria-label={t('chat.ui.chat')}
        placeholder={t(touch ? 'chat.ui.type_touch' : 'chat.ui.type')}
        maxLength={maxLength + COMMAND_ROOM}
        value={draft}
        style={{ ...field, flex: 1, minWidth: 0 }}
        onChange={(e) => chat.setDraft(e.target.value)}
        onKeyDown={onKey}
      />
      {touch && (
        <button
          id="chat-send"
          type="button"
          style={{ ...tabStyle, padding: '6px 10px', fontSize: 13 }}
          onClick={() => useChat.getState().send()}
        >
          {t('chat.ui.send')}
        </button>
      )}
    </div>
  );
}

/** Room between the computer's chat box and the world bar beside or below it. */
const BAR_GAP = 8;

/**
 * How far up the computer's chat box goes to clear the world bar (the notices and the
 * portal button, bottom right): beside it on a wide window, above it on a narrow one, so the box
 * never covers the bar's buttons. Measured again when either changes size or the window does.
 */
function useWorldBarLift(box: RefObject<HTMLDivElement | null>): number {
  const [lift, setLift] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const chat = box.current;
      const bar = document.getElementById('world');
      if (!chat || !bar) return;
      const b = bar.getBoundingClientRect();
      const meets = chat.getBoundingClientRect().right + BAR_GAP > b.left;
      // Both stand on the HUD bar: the box's own gap above it then clears the bar too.
      setLift(meets ? Math.ceil(b.height) : 0);
    };
    measure();
    window.addEventListener('resize', measure);
    const sizes = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    const bar = document.getElementById('world');
    if (box.current) sizes?.observe(box.current);
    if (bar) sizes?.observe(bar);
    return () => {
      window.removeEventListener('resize', measure);
      sizes?.disconnect();
    };
  }, [box]);
  return lift;
}

/** A computer's chat box: bottom left, above the HUD bar (and the world bar, if they meet). */
function PcChat() {
  const box = useRef<HTMLDivElement>(null);
  const lift = useWorldBarLift(box);
  const slot = useSlotProps('chat');
  if (!slot) return null;
  return (
    <div
      id="chat"
      ref={box}
      {...slot}
      style={{
        ...slot.style,
        // Above the world bar when they meet (it grows with its text).
        transform: lift > 0 ? `translateY(-${lift}px)` : undefined,
        width: 'min(420px, calc(50% - 24px))',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        padding: 6,
        background: mix(theme.panel, 45),
        border: `1px solid ${theme.line}`,
        borderRadius: 4,
        pointerEvents: 'auto',
      }}
    >
      <style>{CHAT_CSS}</style>
      <Tabs />
      <Lines maxHeight={156} />
      <Input touch={false} />
    </div>
  );
}

/**
 * The phone's chat (B5.9d, TWOM's way): the last few lines show at the bottom in the middle
 * as outlined text with no box, so a new message appears without opening
 * anything. Tapping them (or the Chat button at the top right) expands the chat upward in the
 * middle of the screen; tapping outside it, or its close button, folds it back.
 */
function PhoneChat() {
  const open = useChat((s) => s.open);
  return (
    <>
      <ChatLines />
      {open && <ExpandedChat />}
    </>
  );
}

/** The last lines at the bottom: how many is a setting (0 to 8). */
function ChatLines() {
  const lines = useUi((s) => s.chatLines);
  const slot = useSlotProps('chat');
  const { all, channels } = useChat(useShallow((s) => ({ all: s.lines, channels: s.channels })));
  const shown = all.slice(-Math.max(1, lines));
  if (!slot || lines === 0 || shown.length === 0) return null;
  return (
    <div
      id="chat-peek"
      role="log"
      aria-live="polite"
      aria-label={t('core.hud.touch.chat_lines')}
      {...slot}
      style={{
        ...slot.style,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        overflow: 'hidden',
        font: `13.5px/${CHAT_LINES.lineHeight}px ${theme.readFont}`,
        color: theme.text,
        // No box, and never see-through: each line is outlined solid black all round, as the
        // channels' colours are bright, so it reads on any ground in light and dark (owner,
        // 14 November).
        textShadow: outline('#000'),
        cursor: 'pointer',
        WebkitTouchCallout: 'none',
      }}
      onClick={() => useChat.getState().setOpen(true)}
    >
      {shown.map((l) => (
        <div
          key={l.key}
          className="chat-peek-line"
          data-channel={l.channel}
          style={{
            color: colorOf(channels, l),
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            height: CHAT_LINES.lineHeight,
          }}
        >
          {l.name ? `${l.name}: ${l.text}` : l.text}
        </div>
      ))}
    </div>
  );
}

/**
 * How far the phone's keyboard covers the bottom of the page (interface pixels): the
 * browser's visual viewport is shorter than the page while it is up. Zero when the browser
 * already shrank the page itself.
 */
function useKeyboardLift(): number {
  const [lift, setLift] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const read = () => {
      setLift(
        keyboardLift(window.innerHeight, vv.height, vv.offsetTop, useUi.getState().uiSize / 100),
      );
    };
    read();
    vv.addEventListener('resize', read);
    vv.addEventListener('scroll', read);
    return () => {
      vv.removeEventListener('resize', read);
      vv.removeEventListener('scroll', read);
    };
  }, []);
  return lift;
}

/** The expanded chat: history, channel tabs, the channel picker and the input. */
function ExpandedChat() {
  const slot = useSlot('chat-open');
  const lift = useKeyboardLift();
  const { safe } = useScreen();
  if (!slot) return null;
  // Lifted over the keyboard, and never taller than what is left above it.
  const bottom = slot.y + slot.h - lift;
  const top = Math.max(safe.top, bottom - slot.h);
  const lifted = { ...slot, y: top, h: Math.max(80, bottom - top) };
  return (
    <>
      <div
        id="chat-backdrop"
        aria-hidden="true"
        style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }}
        onClick={() => useChat.getState().setOpen(false)}
      />
      <div
        id="chat-window"
        role="dialog"
        aria-label={t('chat.ui.chat')}
        data-slot="chat-open"
        data-lift={Math.round(lift)}
        style={placedStyle(lifted, {
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          padding: 8,
          background: 'rgba(14, 16, 22, 0.88)',
          border: `1px solid ${theme.edge}`,
          borderRadius: 6,
          pointerEvents: 'auto',
        })}
      >
        <style>{CHAT_CSS}</style>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
          <b style={{ flex: 1, color: theme.text, font: `700 14px ${theme.titleFont}` }}>
            {t('chat.ui.chat')}
          </b>
          <button
            id="chat-close"
            type="button"
            aria-label={t('core.hud.touch.chat_close')}
            style={tabStyle}
            onClick={() => useChat.getState().setOpen(false)}
          >
            {t('chat.ui.close')}
          </button>
        </div>
        <Tabs />
        <Lines style={{ ...PHONE_BODY, flex: 1, minHeight: 24 }} />
        <Input touch />
      </div>
    </>
  );
}

/** The phone's Chat button, round under the gold at the top right, with the lines not read yet. */
export function ChatButton() {
  const { ready, open, unread } = useChat(
    useShallow((s) => ({ ready: s.ready, open: s.open, unread: s.unread })),
  );
  const slot = useSlotProps('chat-button');
  if (!ready || !slot) return null;
  return (
    <button
      id="touch-chat"
      type="button"
      aria-pressed={open}
      aria-label={t('chat.ui.chat')}
      data-unread={unread}
      data-shape="round"
      {...slot}
      style={{
        ...slot.style,
        ...roundButton,
        // Open, the pair swaps (control): still the pair, so it reads in either theme.
        color: open ? control.fill : control.ink,
        background: open ? control.ink : control.fill,
      }}
      onClick={() => useChat.getState().setOpen(!open)}
    >
      <span style={{ display: 'grid', placeItems: 'center', gap: 0 }}>
        <MessageSquare size={18} aria-hidden="true" />
        <span style={{ font: `700 8px/1 ${theme.titleFont}` }}>{t('chat.ui.chat')}</span>
      </span>
      {unread > 0 && !open && (
        <span
          style={{
            position: 'absolute',
            top: -2,
            right: -2,
            minWidth: 16,
            padding: '0 3px',
            borderRadius: 8,
            font: `700 10px/16px ${theme.titleFont}`,
            color: theme.onAccent,
            background: theme.accent,
          }}
        >
          {unread}
        </span>
      )}
    </button>
  );
}

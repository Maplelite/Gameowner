import { useEffect, useState } from 'react';
import { t } from '../game/api.js';
import { useEvents } from '../game/events.js';
import { useCrafting } from '../game/crafting.js';
import { useNpcs } from '../game/npcs.js';
import { noticeOf } from './CraftingWindow.js';
import { actionKey, useKeys } from './keys.js';
import { theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

const button: React.CSSProperties = {
  minHeight: 28,
  padding: '4px 10px',
  font: '600 13px system-ui, sans-serif',
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

/**
 * The context button for the nearest NPC in talk range (B6.6; design 8.1: a context button
 * appears when something is in range), or else the nearest map event the action key reaches
 * (B6.8: "Check Chest"). It names the context key (`interact`, E by default), which uses the
 * nearest of them, or the portal stood by when that is nearer.
 */
function TalkOrEvent() {
  const near = useNpcs((s) => s.near);
  const event = useEvents((s) => s.near);
  // On a touch screen the round context button in the controls does this (B5.9h).
  const touch = useTouchLayout();

  // The hint names the player's own key.
  useKeys();
  if (touch) return null;
  if (near) {
    return (
      <button
        id="npc-talk"
        style={button}
        type="button"
        aria-label={t('npcs.ui.talk', { name: near.name })}
        onClick={() => useNpcs.getState().talk()}
      >
        {t('npcs.ui.talk', { name: near.name })} ({actionKey('interact')})
      </button>
    );
  }
  if (!event) return null;
  return (
    <button
      id="event-act"
      style={button}
      type="button"
      aria-label={event.label}
      onClick={() => useEvents.getState().act()}
    >
      {event.label} ({actionKey('interact')})
    </button>
  );
}

/**
 * The gathering node in reach (B6.10): its context button, or while a gather runs, its Stop
 * button. It stands beside the NPC's and the event's, since a node can lie by an NPC.
 */
function NodeHint() {
  const node = useCrafting((s) => s.near);
  const state = useCrafting((s) => s.state);
  const stop = useCrafting((s) => s.client);
  const working = state?.work ?? null;
  const touch = useTouchLayout();
  // The latest answer, while the crafting window is closed (it shows its own otherwise).
  const [now, setNow] = useState(() => Date.now());
  const notice = state && !state.open ? noticeOf(state) : null;
  const fresh = notice !== null && now - notice.at < 5000;
  useEffect(() => {
    if (!notice) return;
    setNow(Date.now());
    const timer = setTimeout(() => setNow(Date.now()), 5100);
    return () => clearTimeout(timer);
  }, [notice?.at]);
  useKeys();
  const toast = fresh ? (
    <span
      id="node-notice"
      role="status"
      data-refused={notice.refused ? '1' : '0'}
      style={{ color: notice.refused ? '#ffd38a' : '#e8ebf2' }}
    >
      {notice.text}
    </span>
  ) : null;
  if (working?.kind === 'gather') {
    // The gather is under way: its bar, and a way to stop.
    return (
      <>
        {toast}
        <button
          id="gather-stop"
          style={button}
          type="button"
          aria-label={t('crafting.ui.cancel')}
          onClick={() => stop?.cancel()}
        >
          {t('crafting.ui.gathering', { name: node ? t(node.name) : '' })} ·{' '}
          {t('crafting.ui.cancel')}
        </button>
      </>
    );
  }
  if (node && !touch) {
    const mine = state?.levels.find((p) => p.id === node.profession);
    const low = mine !== undefined && mine.level < node.level;
    const profession = (mine?.name && t(mine.name)) || '';
    const label = !node.ready
      ? t('crafting.ui.empty_node', { name: t(node.name) })
      : low
        ? t('crafting.ui.gather_level', {
            name: t(node.name),
            profession,
            level: node.level,
          })
        : t('crafting.ui.gather', { name: t(node.name) });
    // A node the level cannot work is greyed but still tappable: the server says why.
    return (
      <>
        {toast}
        <button
          id="node-gather"
          data-node={node.id}
          data-ready={node.ready ? '1' : '0'}
          data-low={low ? '1' : '0'}
          style={{ ...button, opacity: node.ready && !low ? 1 : 0.6 }}
          type="button"
          aria-label={label}
          disabled={!node.ready}
          onClick={() => useCrafting.getState().gather()}
        >
          {label} ({actionKey('interact')})
        </button>
      </>
    );
  }
  return toast;
}

/** The context buttons: a node's, then the NPC's or the map event's. */
export function TalkHint() {
  return (
    <>
      <NodeHint />
      <TalkOrEvent />
    </>
  );
}

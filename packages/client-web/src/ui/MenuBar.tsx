import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { t, useStrings } from '../game/api.js';
import { useInventory } from '../game/inventory.js';
import { useMail } from '../game/mail.js';
import { useFriends } from '../game/friends.js';
import { useGuild } from '../game/guild.js';
import { useCash } from '../game/cash-shop.js';
import { usePvp } from '../game/pvp.js';
import { useParty } from '../game/party.js';
import { useScrolls } from '../game/scrolls.js';
import { toggleSkills, toggleStats, usePlayerWindows } from '../game/player-windows.js';
import { useQuests } from '../game/quests.js';
import { useGame } from '../game/state.js';
import { paintSelfHead } from '../game/self-portrait.js';
import { keyBindings, useUi } from '../store.js';
import { keyLabel, useKeys } from './keys.js';
import { INTERFACE_ZOOM, useSlotProps } from './layout.js';
import { roundButton } from './round-button.js';
import { control, mix, safe, theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

export interface Entry {
  id: string;
  label: string;
  /** The key action that opens it, for the button's key label. */
  action: string;
  open: boolean;
  toggle(): void;
}

/** The windows the menu opens, in order; a window the game lacks is left out. */
export function useEntries(): Entry[] {
  const s = useGame((g) => !!g.world);
  const skills = usePlayerWindows((p) => p.modules.skills);
  const statsOpen = usePlayerWindows((p) => p.stats.open);
  const skillsOpen = usePlayerWindows((p) => p.skills.open);
  const bag = useInventory(
    useShallow((i) => ({
      ready: !!i.client && !!i.state && i.state.tabs.length > 0,
      bag: i.open.bag,
      gear: i.open.equipment,
    })),
  );
  const quests = useQuests(useShallow((q) => ({ ready: !!q.client && !!q.state, open: q.open })));
  const party = useParty(useShallow((p) => ({ ready: !!p.client, open: p.open })));
  const friends = useFriends(useShallow((f) => ({ ready: !!f.client, open: f.open })));
  const guild = useGuild(useShallow((g) => ({ ready: !!g.client && g.state.on, open: g.open })));
  const pvp = usePvp(useShallow((p) => ({ ready: !!p.client, open: p.open })));
  const mail = useMail(useShallow((m) => ({ ready: !!m.client, open: m.state?.open === true })));
  const cash = useCash(useShallow((c) => ({ ready: !!c.client, open: c.open })));
  // The Scrolls button only shows when the enhancement `menuButton` setting is on (default off):
  // scrolls are normally used at a scroll smith.
  const scrolls = useScrolls(
    useShallow((m) => ({ ready: !!m.client && m.state?.menuButton === true, open: m.open })),
  );
  const settingsOpen = useUi((u) => u.settingsOpen);
  const phone = useTouchLayout();
  if (!s) return [];
  const out: Entry[] = [
    {
      id: 'stats',
      label: t('characters.ui.button'),
      action: 'stats',
      open: statsOpen,
      toggle: () => toggleStats(),
    },
  ];
  if (bag.ready) {
    out.push(
      {
        id: 'equipment',
        label: t('inventory.ui.equipment'),
        action: 'equipment',
        open: bag.gear,
        toggle: () => useInventory.getState().toggle('equipment'),
      },
      {
        id: 'inventory',
        label: t('inventory.ui.bag'),
        action: 'inventory',
        open: bag.bag,
        toggle: () => useInventory.getState().toggle('bag'),
      },
    );
  }
  if (skills) {
    out.push({
      id: 'skills',
      label: t('skills.ui.button'),
      action: 'skills',
      open: skillsOpen,
      toggle: () => toggleSkills(),
    });
  }
  if (quests.ready) {
    out.push({
      id: 'quests',
      label: t('quests.ui.button'),
      action: 'quests',
      open: quests.open,
      toggle: () => useQuests.getState().setOpen(!useQuests.getState().open),
    });
  }
  if (party.ready) {
    out.push({
      id: 'party',
      label: t('parties.ui.button'),
      action: 'party',
      open: party.open,
      toggle: () => useParty.getState().toggle(),
    });
  }
  if (scrolls.ready && bag.ready) {
    out.push({
      id: 'scrolls',
      label: t('enhancement.ui.button'),
      action: 'scrolls',
      open: scrolls.open,
      toggle: () => useScrolls.getState().toggle(),
    });
  }
  if (friends.ready) {
    out.push({
      id: 'friends',
      label: t('friends.ui.button'),
      action: 'friends',
      open: friends.open,
      toggle: () => useFriends.getState().toggle(),
    });
  }
  if (guild.ready) {
    out.push({
      id: 'guild',
      label: t('guilds.ui.button'),
      action: 'guild',
      open: guild.open,
      toggle: () => useGuild.getState().toggle(),
    });
  }
  if (pvp.ready) {
    out.push({
      id: 'pvp',
      label: t('pvp.ui.button'),
      action: 'pvp',
      open: pvp.open,
      toggle: () => usePvp.getState().toggle(),
    });
  }
  if (mail.ready) {
    out.push({
      id: 'mail',
      label: t('mail.ui.button'),
      action: 'mail',
      open: mail.open,
      toggle: () => {
        const { client, state } = useMail.getState();
        if (state?.open) client?.close();
        else client?.open();
      },
    });
  }
  if (cash.ready) {
    out.push({
      id: 'cashshop',
      label: t('cash-shop.ui.title'),
      action: 'cashshop',
      open: cash.open,
      toggle: () => useCash.getState().toggle(),
    });
  }
  // Settings has no button of its own on a phone: it is the menu's last entry (B5.9d).
  if (phone) {
    out.push({
      id: 'settings',
      label: t('core.settings.button'),
      action: 'settings',
      open: settingsOpen,
      toggle: () => useUi.getState().setSettingsOpen(!useUi.getState().settingsOpen),
    });
  }
  return out;
}

const button: React.CSSProperties = {
  padding: '6px 6px',
  font: `600 11px ${theme.readFont}`,
  color: theme.menuText,
  background: mix(theme.menu, 80),
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

/**
 * The menu bar (top left on a computer): a button for each window with its key. On a phone one Menu
 * button opens the same buttons as a grid under it. A choice opens or closes the window.
 */
export function MenuBar({ where }: { where: 'phone' | 'pc' }) {
  const entries = useEntries();
  const phone = useTouchLayout();
  useStrings();
  useKeys();
  if (entries.length === 0 || phone !== (where === 'phone')) return null;
  if (phone) return <PhoneMenu entries={entries} />;
  return (
    <div
      id="menu-bar"
      style={{
        position: 'absolute',
        top: safe.top,
        left: safe.left,
        display: 'flex',
        gap: 3,
        // Clear of the notices in the middle of the top edge.
        maxWidth: 'calc(50% - 90px)',
        flexWrap: 'wrap',
      }}
    >
      {entries.map((e) => (
        <button
          key={e.id}
          id={`menu-${e.id}`}
          type="button"
          aria-pressed={e.open}
          data-key={keyLabel(keyBindings.keys(e.action)[0])}
          style={{ ...button, background: e.open ? theme.field : button.background }}
          onClick={e.toggle}
        >
          {e.label}{' '}
          <span style={{ color: theme.accent }}>({keyLabel(keyBindings.keys(e.action)[0])})</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The phone's Menu button (B5.9d): round, top left, showing the character's face (a plain
 * round button until the art is in). It opens the same entries as a grid under it, Settings
 * among them. A choice opens or closes the window.
 */
function PhoneMenu({ entries }: { entries: Entry[] }) {
  const [shown, setShown] = useState(false);
  const slot = useSlotProps('menu');
  const face = useRef<HTMLCanvasElement>(null);
  const [painted, setPainted] = useState(false);
  // The face, once the character's art is drawn (it is not, for a moment after entering).
  useEffect(() => {
    if (painted) return;
    const draw = () => face.current && paintSelfHead(face.current) && setPainted(true);
    if (draw()) return;
    const timer = setInterval(draw, 400);
    return () => clearInterval(timer);
  }, [painted]);
  if (!slot) return null;
  return (
    // Above the windows (z 5), so the open grid is never under one.
    <div {...slot} style={{ ...slot.style, pointerEvents: 'none', zIndex: 6 }}>
      <button
        id="menu-button"
        type="button"
        aria-label={t('core.hud.menu')}
        aria-expanded={shown}
        data-shape="round"
        data-face={painted}
        style={{
          ...roundButton,
          position: 'relative',
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          pointerEvents: 'auto',
          // Open, the pair swaps (control): still the pair, so it reads in either theme.
          color: shown ? control.fill : control.ink,
          background: shown ? control.ink : control.fill,
        }}
        onClick={() => setShown(!shown)}
      >
        <canvas
          ref={face}
          width={1}
          height={1}
          style={{
            width: '58%',
            height: '58%',
            alignSelf: 'start',
            marginTop: 4,
            imageRendering: 'pixelated',
            opacity: painted ? 1 : 0,
          }}
        />
        <span
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 2,
            font: `700 8px/1 ${theme.titleFont}`,
          }}
        >
          {t('core.hud.menu')}
        </span>
      </button>
      {shown && (
        <div
          id="menu-grid"
          role="menu"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            // The grid is the interface's, not a control: it keeps the interface size.
            zoom: INTERFACE_ZOOM,
            width: 'max-content',
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(84px, 1fr))',
            gap: 6,
            padding: 8,
            background: theme.panel,
            border: `2px solid ${theme.edge}`,
            borderRadius: 8,
            zIndex: 40,
            pointerEvents: 'auto',
          }}
        >
          {entries.map((e) => (
            <button
              key={e.id}
              id={`menu-${e.id}`}
              type="button"
              role="menuitem"
              aria-pressed={e.open}
              style={{
                ...button,
                minHeight: 44,
                background: e.open ? theme.field : button.background,
              }}
              onClick={() => {
                e.toggle();
                setShown(false);
              }}
            >
              {e.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

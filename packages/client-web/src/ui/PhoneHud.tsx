import { useEffect } from 'react';
import { ShoppingBag } from 'lucide-react';
import { formatNumber, t, useStrings } from '../game/api.js';
import { useCoords } from '../game/coords.js';
import { refreshStats, usePlayerWindows } from '../game/player-windows.js';
import { ChatButton } from './ChatBox.js';
import { useHudButtons } from './hud-buttons.js';
import { useSlotProps } from './layout.js';
import { roundButton } from './round-button.js';
import { control, onWorld, theme } from './theme.js';
import { useToastUp } from './QuestWindow.js';
import { useTouchLayout } from './touch-layout.js';

/**
 * The phone HUD's small parts (B5.9d): the gold at the top right, and the spots under the
 * Menu button that modules fill (`registerHudButton`). The Chat and Party buttons, the
 * level and bars, the EXP bar and the controls are with what they belong to.
 */
export function PhoneHud() {
  const phone = useTouchLayout();
  if (!phone) return null;
  return (
    <>
      <Gold />
      <MapCoords />
      <ShopSpot />
      <ChatButton />
    </>
  );
}

/**
 * The player's map coordinates, "x, y" in tiles, at the top middle under the bars (TWOM's;
 * it takes the place of the test server pill on a phone). The quest toast takes its row while
 * it shows.
 */
function MapCoords() {
  const slot = useSlotProps('coords');
  const at = useCoords((s) => s.at);
  const toast = useToastUp();
  if (!slot || !at || toast) return null;
  return (
    <div
      id="map-coords"
      data-x={at.x}
      data-y={at.y}
      aria-label={t('core.hud.coords')}
      {...slot}
      style={{
        ...slot.style,
        display: 'grid',
        placeItems: 'center',
        pointerEvents: 'none',
      }}
    >
      <span
        id="map-coords-text"
        style={{
          padding: '0 8px',
          borderRadius: 999,
          // The controls' pair (owner, 14 November): solid and readable in either theme.
          background: control.fill,
          color: control.ink,
          font: `700 13.5px/1 ${theme.titleFont}`,
          whiteSpace: 'nowrap',
        }}
      >
        {at.x}, {at.y}
      </span>
    </div>
  );
}

/** The art of the money bag the game already uses for gold on the ground (credited there). */
const ITEMS_SHEET = `${import.meta.env.BASE_URL}assets/lpc-items/items.png`;
const GOLD_CELL = { col: 4, row: 2, size: 32 };

/** How often the gold is read again (it changes with every sale and drop). */
const GOLD_MS = 2000;

/** The gold the character carries, at the top right, with the money bag's icon. */
function Gold() {
  const slot = useSlotProps('gold');
  const gold = usePlayerWindows((s) => s.stats.data?.gold);
  useStrings();
  useEffect(() => {
    void refreshStats();
    const id = setInterval(() => void refreshStats(), GOLD_MS);
    return () => clearInterval(id);
  }, []);
  if (!slot) return null;
  return (
    <div
      id="hud-gold"
      data-gold={gold ?? ''}
      aria-label={t('core.hud.gold')}
      {...slot}
      style={{
        ...slot.style,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 4,
        color: onWorld.ink,
        font: `700 18.5px/1 ${theme.titleFont}`,
        textShadow: onWorld.halo,
        pointerEvents: 'none',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          flex: 'none',
          width: GOLD_CELL.size,
          height: GOLD_CELL.size,
          transform: 'scale(0.66)',
          transformOrigin: 'center',
          margin: -5,
          background: `url(${ITEMS_SHEET}) ${-GOLD_CELL.col * GOLD_CELL.size}px ${-GOLD_CELL.row * GOLD_CELL.size}px no-repeat`,
          imageRendering: 'pixelated',
        }}
      />
      <span id="hud-gold-amount">{gold === undefined ? '' : formatNumber(gold)}</span>
    </div>
  );
}

/**
 * The Shop spot, a round button under Menu. Nothing fills it yet (the cash shop, B7.11, will:
 * `registerHudButton('shop', ...)`), and an empty spot draws nothing.
 */
function ShopSpot() {
  const button = useHudButtons((s) => s.spots.shop);
  const slot = useSlotProps('shop');
  if (!button || !slot) return null;
  const Icon = button.icon ?? ShoppingBag;
  return (
    <button
      id="touch-shop"
      type="button"
      aria-label={button.label}
      data-shape="round"
      {...slot}
      style={{ ...slot.style, ...roundButton }}
      onClick={() => button.open()}
    >
      <Icon size={22} />
    </button>
  );
}

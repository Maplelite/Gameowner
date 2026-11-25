import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowUp } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { clearSlot, putItem, putSkill, respawn, swapSlots } from '../game/actions.js';
import { t } from '../game/api.js';
import {
  chargesNow,
  HOTBAR_KEYS,
  nextChargeAt,
  useHud,
  type HudBar,
  type HudCharges,
  type HudCooldown,
  type HudSkill,
  type HudSlot,
} from '../game/hud.js';
import { useInventory } from '../game/inventory.js';
import { BAR_SKILL } from '../game/player-windows.js';
import { BAR_ITEM } from './InventoryWindows.js';
import { touchInput } from '../game/touch.js';
import { actionKey, useKeys } from './keys.js';
import { control, onWorld, theme } from './theme.js';
import { setStatsContent, useSlotProps } from './layout.js';
import { touchLayout, useTouchLayout } from './touch-layout.js';

/** The bottom bar's height (CSS pixels): the world's own bar sits above it. */
export const HUD_HEIGHT = 64;

/**
 * The layout (owner, pc-layout-and-keys): the classic PC bottom bar with a mouse, the phone
 * layout with the touch controls (a touch screen, or the player's choice; B5.9c).
 */
export function phoneLayout(): boolean {
  return touchLayout();
}

/**
 * The HUD's look in one place (owner, ui-skin: the artist's fantasy pixel-art skin replaces
 * it; plain shapes until then: bars, outlines and flashes, never pictures drawn in code).
 */
const HUD_CSS = `
@keyframes hud-cooldown { from { transform: scaleY(1); } to { transform: scaleY(0); } }
@keyframes hud-flash { from { opacity: 0.7; } to { opacity: 0; } }
#hud-bar .hud-fill { transition: width 0.15s linear; }
#hud-bar .hud-shade { opacity: 0; transition: opacity 0.1s; }
#hud-bar .hud-slot[data-short='true'] .hud-shade { opacity: 1; }
#hud-bar .hud-slot[data-holding='true'] { outline: 2px solid ${theme.accent}; }
#hud-bar .hud-slot[data-charges='0'] .hud-charges { color: ${theme.muted}; }
#target-panel, #target-panel * { pointer-events: none !important; }
`;

const barStyle: CSSProperties = {
  position: 'absolute',
  left: 0,
  right: 0,
  bottom: 0,
  height: HUD_HEIGHT,
  boxSizing: 'border-box',
  padding: '6px max(10px, var(--safe-right)) 0 max(10px, var(--safe-left))',
  display: 'grid',
  gridTemplateRows: '1fr 12px',
  gap: 4,
  background: theme.panel,
  borderTop: `1px solid ${theme.edge}`,
  color: theme.text,
  font: `12px ${theme.readFont}`,
  userSelect: 'none',
};

/**
 * The PC classic layout's bottom bar (owner, pc-layout-and-keys: MapleStory style): the
 * level, the HP, MP and other resource bars with numbers, the skill bar, and the EXP bar
 * along the bottom edge. Phones keep the phone layout (`PhoneBars`).
 */
export function BottomBar() {
  const phone = useTouchLayout();
  const { bars, level, shield } = useHud(
    useShallow((s) => ({ bars: s.bars, level: s.level, shield: s.shield })),
  );
  if (phone) {
    return (
      <>
        <PhoneBars bars={bars} level={level} shield={shield} />
        <PhoneExp />
      </>
    );
  }
  return (
    <div id="hud-bar" data-layout="pc" data-level={level} style={barStyle}>
      <style>{HUD_CSS}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <span
          id="hud-level"
          style={{ font: `700 15px ${theme.titleFont}`, color: theme.accent, flex: 'none' }}
        >
          {t('core.hud.level', { level })}
        </span>
        <div style={{ display: 'flex', gap: 8, flex: '1 1 auto', minWidth: 0 }}>
          {bars.map((b) => (
            <Bar key={b.key} bar={b} shield={b.key === 'hp' ? shield : 0} />
          ))}
        </div>
        <AmmoCount />
        <SkillBar />
        <JumpButton />
      </div>
      <ExpBar />
    </div>
  );
}

/**
 * The jump (side view) as a button at the bar's right end: a click jumps, as the key does, and
 * it says which key that is. A platformer needs the jump under the mouse as much as under a
 * thumb, and a player who has rebound it still sees the key that works.
 */
function JumpButton() {
  useKeys();
  const key = actionKey('jump');
  const label = t('core.hud.touch.jump');
  return (
    <button
      type="button"
      id="hud-jump"
      aria-label={`${label} (${key})`}
      title={`${label} (${key})`}
      onPointerDown={(e) => {
        e.preventDefault();
        touchInput.tap('jump');
      }}
      style={{
        // Above the bar's right end, so it is never one of the things a narrow window clips.
        position: 'absolute',
        right: 'max(10px, var(--safe-right))',
        bottom: `calc(100% + 56px)`,
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        height: 40,
        padding: '0 10px',
        borderRadius: 20,
        border: `1px solid ${control.ink}`,
        background: control.fill,
        color: control.ink,
        font: `600 12px ${theme.readFont}`,
        cursor: 'pointer',
      }}
    >
      <ArrowUp size={14} aria-hidden="true" />
      {label}
      <span style={{ opacity: 0.6, font: `500 11px ${theme.readFont}` }}>{key}</span>
    </button>
  );
}

/**
 * The phone layout (B5.9d; owner, 8 November: match TWOM's): the level, the HP bar and the
 * MP bar (with numbers) in one row along the top, beside the Menu button, with no box. The
 * EXP bar is apart, along the bottom edge (`PhoneExp`). No skill bar: touch buttons hold the
 * skills on a phone (B5.9c).
 */
function PhoneBars({ bars, level, shield }: { bars: HudBar[]; level: number; shield: number }) {
  const slot = useSlotProps('stats');
  const row = useRef<HTMLDivElement>(null);
  // The row is sized from what it holds (b59j2): its numbers grow with the level, the HP and
  // MP and a shield. Measured after every draw, in the row's own pixels (before its scale), and
  // again whenever one of its parts changes size alone (a font arriving, a theme's font).
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const parts = [...el.children].filter((c) => c.tagName !== 'STYLE') as HTMLElement[];
    const measure = () => {
      const last = parts.at(-1);
      if (last) setStatsContent(last.offsetLeft + last.offsetWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(measure);
    for (const part of parts) sizes.observe(part);
    return () => sizes.disconnect();
  });
  if (!slot) return null;
  return (
    <div
      ref={row}
      id="hud-bar"
      data-layout="phone"
      data-level={level}
      {...slot}
      style={{
        ...slot.style,
        display: 'flex',
        alignItems: 'center',
        color: theme.text,
        userSelect: 'none',
        pointerEvents: 'none',
      }}
    >
      <style>{HUD_CSS}</style>
      <span
        id="hud-level"
        style={{
          flex: 'none',
          font: `700 18px/1 ${theme.titleFont}`,
          textTransform: 'uppercase',
          color: onWorld.ink,
          textShadow: onWorld.halo,
        }}
      >
        {t('core.hud.level', { level })}
      </span>
      {bars.map((b, i) => (
        <PhoneBar key={b.key} bar={b} first={i === 0} shield={b.key === 'hp' ? shield : 0} />
      ))}
    </div>
  );
}

/** A dark outline round bright text, as the reference's numbers have. */
const OUTLINE =
  '0 0 2px #000, 0 0 2px #000, 1px 1px 0 #000, -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000';

/** The orange of the phone's HP bar (the reference's). */
const PHONE_HP = '#f08c1e';

/**
 * One resource on the phone, as TWOM's: a small label box, a short bar (its size is a share
 * of the screen's height, never of its width) and the numbers outside it, right of it, in the
 * bar's colour with a dark outline. HP and MP stand 49 px apart (12.5% of the height).
 */
function PhoneBar({ bar, shield, first }: { bar: HudBar; shield: number; first: boolean }) {
  const share = bar.max > 0 ? Math.min(1, bar.value / bar.max) : 0;
  const label = bar.label ? t(bar.label) : bar.key.toUpperCase();
  const colour = bar.key === 'hp' ? PHONE_HP : barColour(bar);
  return (
    <div
      className="hud-resource"
      data-key={bar.key}
      data-value={bar.value}
      data-max={bar.max}
      style={{ display: 'flex', alignItems: 'center', flex: 'none', marginLeft: first ? 8 : 49 }}
    >
      <span
        className="hud-label"
        style={{
          boxSizing: 'border-box',
          width: 25,
          height: 17,
          display: 'grid',
          placeItems: 'center',
          font: `700 11px/1 ${theme.titleFont}`,
          // The controls' pair (owner, 14 November): solid and readable in either theme.
          color: control.ink,
          background: control.fill,
          border: `1px solid ${control.ink}`,
          borderRadius: 3,
        }}
      >
        {label}
      </span>
      <span
        className="hud-track"
        style={{
          position: 'relative',
          boxSizing: 'border-box',
          width: bar.key === 'hp' ? 61 : 62,
          height: 17,
          marginLeft: 2,
          background: theme.field,
          border: `1px solid ${theme.edge}`,
          borderRadius: 3,
          overflow: 'hidden',
        }}
      >
        <span
          className="hud-fill"
          style={{
            position: 'absolute',
            inset: '0 auto 0 0',
            width: `${(share * 100).toFixed(1)}%`,
            background: colour,
          }}
        />
      </span>
      <span
        className="hud-num"
        style={{
          marginLeft: 4,
          font: `700 18px/1 ${theme.titleFont}`,
          color: colour,
          textShadow: OUTLINE,
          whiteSpace: 'nowrap',
        }}
      >
        {`${bar.value}/${bar.max}`}
        {shield > 0 ? ` +${shield}` : ''}
      </span>
    </div>
  );
}

/** The thin EXP bar along the very bottom edge of a phone's screen, with its percent. */
function PhoneExp() {
  const slot = useSlotProps('exp');
  if (!slot) return null;
  return (
    <div {...slot} style={{ ...slot.style, pointerEvents: 'none' }}>
      <ExpBar compact />
    </div>
  );
}

/** The most pips a bar shows; past that it is a plain bar. */
const MAX_PIPS = 20;

/** One resource: its label, a filled track in its colour, and its numbers. */
/**
 * A bar's colour: the theme's for HP and MP (B4.10), the resource's own for any other bar
 * (a class bar keeps the colour its class gave it).
 */
const barColour = (bar: HudBar): string =>
  bar.key === 'hp' ? theme.barHp : bar.key === 'mp' ? theme.barMp : bar.color || '#ffffff';

function Bar({ bar, shield, compact = false }: { bar: HudBar; shield: number; compact?: boolean }) {
  const share = bar.max > 0 ? Math.min(1, bar.value / bar.max) : 0;
  const label = bar.label ? t(bar.label) : bar.key.toUpperCase();
  // A class bar (B5.12) is the same bar with its own colour and icon; some show pips.
  const pips = bar.pips && bar.max > 0 && bar.max <= MAX_PIPS;
  return (
    <div
      className="hud-resource"
      data-key={bar.key}
      data-value={bar.value}
      data-max={bar.max}
      data-pips={pips}
      style={{ flex: '1 1 0', minWidth: compact ? 0 : 70, maxWidth: compact ? 'none' : 220 }}
    >
      <div
        style={{
          position: 'relative',
          height: compact ? 16 : 18,
          background: theme.field,
          border: `1px solid ${theme.edge}`,
          borderRadius: 3,
          overflow: 'hidden',
        }}
      >
        {pips ? (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', gap: 2, padding: 2 }}>
            {Array.from({ length: bar.max }, (_, i) => (
              <span
                key={i}
                className="hud-pip"
                data-on={i < Math.floor(bar.value)}
                style={{
                  flex: '1 1 0',
                  background: i < Math.floor(bar.value) ? barColour(bar) : 'transparent',
                  border: `1px solid ${barColour(bar)}`,
                  borderRadius: 2,
                }}
              />
            ))}
          </div>
        ) : (
          <div
            className="hud-fill"
            style={{
              position: 'absolute',
              inset: '0 auto 0 0',
              width: `${(share * 100).toFixed(1)}%`,
              background: barColour(bar),
            }}
          />
        )}
        <span
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 6px',
            font: `700 11px ${theme.titleFont}`,
            textShadow: '0 0 2px #000, 0 0 2px #000',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {bar.icon && /^[0-9a-f]{64}$/.test(bar.icon) && (
              <img
                className="hud-bar-icon"
                src={`/assets/${bar.icon}`}
                alt=""
                width={14}
                height={14}
              />
            )}
            {label}
          </span>
          <span>
            {compact ? `${bar.value}/${bar.max}` : `${bar.value} / ${bar.max}`}
            {shield > 0 ? ` +${shield}` : ''}
          </span>
        </span>
      </div>
    </div>
  );
}

/** The EXP bar along the bottom edge: EXP to the next level and its share. */
export function ExpBar({ compact = false }: { compact?: boolean }) {
  const { exp, expToNext } = useHud(useShallow((s) => ({ exp: s.exp, expToNext: s.expToNext })));
  const share = expToNext > 0 ? Math.min(1, exp / expToNext) : 1;
  const percent = (share * 100).toFixed(2);
  if (compact) {
    // The phone's, as TWOM's: ten segments with the percent at the left end, inside it.
    return (
      <div
        id="hud-exp"
        data-exp={exp}
        data-next={expToNext}
        data-segments={10}
        style={{ position: 'relative', height: '100%', display: 'flex', gap: 2 }}
      >
        {Array.from({ length: 10 }, (_, i) => (
          <span
            key={i}
            className="hud-segment"
            style={{
              position: 'relative',
              flex: '1 1 0',
              boxSizing: 'border-box',
              background: theme.field,
              border: `1px solid ${theme.edge}`,
              overflow: 'hidden',
            }}
          >
            <span
              className="hud-fill"
              style={{
                position: 'absolute',
                inset: '0 auto 0 0',
                width: `${Math.max(0, Math.min(1, share * 10 - i)) * 100}%`,
                background: theme.barExp,
              }}
            />
          </span>
        ))}
        <span
          className="hud-exp-text"
          style={{
            position: 'absolute',
            left: 3,
            top: '50%',
            transform: 'translateY(-50%)',
            font: `700 8px/1 ${theme.titleFont}`,
            color: '#fff',
            textShadow: OUTLINE,
          }}
        >
          {expToNext > 0 ? `${percent}%` : t('core.hud.exp_max')}
        </span>
      </div>
    );
  }
  return (
    <div
      id="hud-exp"
      data-exp={exp}
      data-next={expToNext}
      style={{
        position: 'relative',
        height: 12,
        background: theme.field,
        borderTop: `1px solid ${theme.edge}`,
        overflow: 'hidden',
      }}
    >
      <div
        className="hud-fill"
        style={{
          position: 'absolute',
          inset: '0 auto 0 0',
          width: `${percent}%`,
          background: theme.barExp,
        }}
      />
      <span
        style={{
          position: 'absolute',
          inset: 0,
          textAlign: 'center',
          font: `700 10px ${theme.titleFont}`,
          lineHeight: '12px',
          textShadow: '0 0 2px #000, 0 0 2px #000',
        }}
      >
        {`${t('core.hud.exp')} ${
          expToNext > 0
            ? t('core.hud.exp_value', { exp, next: expToNext, percent })
            : t('core.hud.exp_max')
        }`}
      </span>
    </div>
  );
}

/**
 * What the held weapon shoots and how many shots are left (owner, 8 November), or none for
 * a weapon that needs no ammo. The name is a string key from the server.
 */
export function useAmmo(): { type: string; name: string; count: number } | undefined {
  return useInventory(
    useShallow((s) => {
      const a = s.state?.ammo;
      return a ? { type: a.ammo, name: t(a.name), count: a.count } : undefined;
    }),
  );
}

/** The ammo count on the PC bottom bar, beside the skill bar. */
function AmmoCount() {
  const ammo = useAmmo();
  if (!ammo) return null;
  return (
    <span
      id="hud-ammo"
      data-ammo={ammo.type}
      data-count={ammo.count}
      title={ammo.name}
      style={{
        flex: 'none',
        font: `700 13px ${theme.titleFont}`,
        color: ammo.count === 0 ? theme.notice : theme.text,
        padding: '2px 8px',
        border: `1px solid ${theme.edge}`,
        borderRadius: 4,
      }}
    >
      {t('core.hud.ammo', { name: ammo.name, count: ammo.count })}
    </span>
  );
}

/**
 * The skill bar (design 9.10): each slot with its key, the skill's name (icons are artist
 * art, so a short name until the 496-icon set is in), a cooldown sweeping away, the charges
 * left of a skill with more than one, and shaded while the resource it costs is short. Drag
 * a slot onto another to swap them, or off the bar to empty it.
 */
function SkillBar() {
  // A slot's key is the player's key for it (B2.19b).
  useKeys();
  const { slots, skills, cooldowns, groups, charges, bars, holding, charge } = useHud(
    useShallow((s) => ({
      charge: s.charge,
      slots: s.slots,
      skills: s.skills,
      cooldowns: s.cooldowns,
      groups: s.groups,
      charges: s.charges,
      bars: s.bars,
      holding: s.holding,
    })),
  );
  const [dragging, setDragging] = useState<number | null>(null);
  // Drawn again as a cooldown ends or a charge comes back, so the slots say so at once.
  const [, redraw] = useState(0);
  useEffect(() => {
    const next = nextChange(cooldowns, groups, charges, skills, performance.now());
    if (next === Infinity) return;
    const timer = setTimeout(() => redraw((n) => n + 1), next - performance.now() + 1);
    return () => clearTimeout(timer);
  });
  return (
    <div
      id="skill-bar"
      role="toolbar"
      aria-label={t('core.hud.skill_bar')}
      title={t('core.hud.drag_hint')}
      style={{ display: 'flex', gap: 3, flex: 'none' }}
    >
      {HOTBAR_KEYS.map((_, index) => {
        const slot = slots.find((s) => s.slot === index);
        const skill = slot?.kind === 'skill' ? skills[slot.ref] : undefined;
        const cooling = coolingOf(slot, skill, cooldowns, groups);
        const left =
          skill && skill.charges > 1
            ? chargesNow(charges[skill.skill], skill.charges, performance.now())
            : undefined;
        return (
          <Slot
            key={index}
            index={index}
            slot={slot}
            skill={skill}
            cooling={cooling}
            charges={left}
            short={!!skill && short(skill, bars)}
            holding={!!slot && slot.kind === 'skill' && holding === slot.ref}
            stage={slot?.kind === 'skill' && charge?.skill === slot.ref ? charge.stage : 0}
            onDragStart={() => setDragging(index)}
            onDrop={(item, skill) => {
              if (skill > 0) putSkill(index, skill);
              else if (item > 0) putItem(index, item);
              else if (dragging !== null) swapSlots(dragging, index);
              setDragging(null);
            }}
            onDragEnd={(dropped) => {
              if (!dropped && dragging !== null) clearSlot(dragging);
              setDragging(null);
            }}
          />
        );
      })}
    </div>
  );
}

/**
 * An item on the skill bar as the bag knows it (B6.2, B6.3): its name, how many the bag
 * holds (all stacks), and the wait of its cooldown group while one runs.
 */
export function useBarItem(
  slot: HudSlot | undefined,
): { name: string; count: number; cooling: HudCooldown | undefined } | undefined {
  const ref = slot?.kind === 'item' ? slot.ref : 0;
  const item = useInventory(
    useShallow((s) => {
      if (ref === 0 || !s.client || !s.state) return undefined;
      return {
        name: s.state.defs.get(ref)?.name ?? '',
        count: s.client.count(ref),
        cooling: s.client.cooling(ref),
      };
    }),
  );
  // Drawn again as its wait ends, so the slot says so at once.
  const [, redraw] = useState(0);
  const readyAt = item?.cooling?.readyAt;
  useEffect(() => {
    if (readyAt === undefined) return;
    const timer = setTimeout(() => redraw((n) => n + 1), readyAt - performance.now() + 1);
    return () => clearTimeout(timer);
  }, [readyAt]);
  return item;
}

/** The cooldown that ends last of a skill's own and its group's, if one runs. */
export function coolingOf(
  slot: HudSlot | undefined,
  skill: HudSkill | undefined,
  cooldowns: Record<number, HudCooldown>,
  groups: Record<string, HudCooldown>,
): HudCooldown | undefined {
  if (!slot || slot.kind !== 'skill') return undefined;
  const own = cooldowns[slot.ref];
  const group = skill?.group ? groups[skill.group] : undefined;
  const now = performance.now();
  const best = [own, group]
    .filter((c): c is HudCooldown => !!c && c.readyAt > now)
    .sort((a, b) => b.readyAt - a.readyAt)[0];
  return best;
}

/** When the skill bar next changes by itself: a cooldown ends, or a charge comes back. */
export function nextChange(
  cooldowns: Record<number, HudCooldown>,
  groups: Record<string, HudCooldown>,
  charges: Record<number, HudCharges>,
  skills: Record<number, HudSkill>,
  now: number,
): number {
  let next = Infinity;
  for (const c of [...Object.values(cooldowns), ...Object.values(groups)]) {
    if (c.readyAt > now) next = Math.min(next, c.readyAt);
  }
  for (const [id, c] of Object.entries(charges)) {
    next = Math.min(next, nextChargeAt(c, skills[Number(id)]?.charges ?? 0, now));
  }
  return next;
}

/** Whether the player lacks what a cast costs now (design 5.1: the shaded state). */
export function short(skill: HudSkill, bars: HudBar[]): boolean {
  const pool = bars.find((b) => b.key === skill.resource);
  if (pool && pool.value < skill.cost + (skill.costPercent * pool.max) / 100) return true;
  const hp = bars.find((b) => b.key === 'hp');
  return !!hp && skill.hpCost > 0 && hp.value <= skill.hpCost;
}

function Slot({
  index,
  slot,
  skill,
  cooling,
  charges,
  short: isShort,
  holding,
  stage,
  onDragStart,
  onDrop,
  onDragEnd,
}: {
  index: number;
  slot: HudSlot | undefined;
  skill: HudSkill | undefined;
  cooling: HudCooldown | undefined;
  /** Charges left, for a skill with more than one. */
  charges: number | undefined;
  short: boolean;
  holding: boolean;
  /** The stage a held charge has reached (B5.11); 0 for none. */
  stage: number;
  onDragStart(): void;
  /** A slot or (`item` above 0) an item from the bag let go on this slot. */
  onDrop(item: number, skill: number): void;
  onDragEnd(dropped: boolean): void;
}) {
  const filled = !!slot && slot.kind !== 'empty';
  // An item shows its name, how many the bag holds and its group's wait (B6.3).
  const item = useBarItem(slot);
  const name = slotName(slot, skill, item?.name);
  const tip = slotTip(index, slot, skill, item?.name);
  const sweep = cooling ?? item?.cooling;
  const count = charges ?? item?.count;
  return (
    <div
      className="hud-slot"
      data-slot={index}
      data-kind={slot?.kind ?? 'empty'}
      data-ref={slot?.ref ?? 0}
      data-short={isShort || item?.count === 0}
      data-cooling={!!sweep}
      data-charges={charges ?? ''}
      data-count={item?.count ?? ''}
      data-holding={holding}
      data-stage={stage}
      title={tip}
      aria-label={tip}
      draggable={filled}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(index));
        onDragStart();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(
          Number(e.dataTransfer.getData(BAR_ITEM)) || 0,
          Number(e.dataTransfer.getData(BAR_SKILL)) || 0,
        );
      }}
      onDragEnd={(e) => onDragEnd(e.dataTransfer.dropEffect !== 'none')}
      style={{
        position: 'relative',
        width: 34,
        height: 34,
        boxSizing: 'border-box',
        background: filled ? '#2a3142' : theme.field,
        border: `1px solid ${filled ? theme.accentEdge : theme.line}`,
        borderRadius: 4,
        overflow: 'hidden',
        cursor: filled ? 'grab' : 'default',
      }}
    >
      <span
        style={{
          position: 'absolute',
          left: 2,
          top: 1,
          font: `700 9px ${theme.titleFont}`,
          color: theme.muted,
        }}
      >
        {actionKey(`hotbar.${index + 1}`)}
      </span>
      {filled && (
        <span
          style={{
            position: 'absolute',
            inset: '11px 2px 2px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            font: `600 9px/1 ${theme.readFont}`,
            overflow: 'hidden',
          }}
        >
          {name.slice(0, 8)}
        </span>
      )}
      {/* Shaded while the MP (or what it costs) is short. */}
      <span
        className="hud-shade"
        style={{
          position: 'absolute',
          inset: 0,
          background: 'rgba(10, 14, 40, 0.6)',
        }}
      />
      {sweep && <Sweep key={sweep.readyAt} cooling={sweep} />}
      {stage > 0 && (
        <span
          className="hud-stage"
          style={{
            position: 'absolute',
            left: 2,
            bottom: 1,
            font: `700 10px ${theme.titleFont}`,
            color: theme.accent,
            textShadow: '0 0 2px #000, 0 0 2px #000',
          }}
        >
          {'I'.repeat(Math.min(stage, 4))}
        </span>
      )}
      {count !== undefined && (
        <span
          className="hud-charges"
          style={{
            position: 'absolute',
            right: 2,
            bottom: 1,
            font: `700 10px ${theme.titleFont}`,
            color: theme.accent,
            textShadow: '0 0 2px #000, 0 0 2px #000',
          }}
        >
          {count}
        </span>
      )}
    </div>
  );
}

/** What a skill bar slot holds, by name: a skill's, or an item's (its own name when known). */
export function slotName(slot: HudSlot | undefined, skill: HudSkill | undefined, item?: string) {
  if (!slot || slot.kind === 'empty') return '';
  if (slot.kind === 'item') return item ? t(item) : t('core.hud.item', { id: slot.ref });
  return skill?.name ? t(skill.name) : t('core.hud.skill', { id: slot.ref });
}

/**
 * A slot's tooltip (hover with a mouse, a held finger on touch): the name, and a skill's
 * level and cost.
 */
export function slotTip(
  index: number,
  slot: HudSlot | undefined,
  skill: HudSkill | undefined,
  item?: string,
): string {
  if (!slot || slot.kind === 'empty') return t('core.hud.empty_slot', { slot: index + 1 });
  const name = slotName(slot, skill, item);
  if (slot.kind !== 'skill' || !skill) return name;
  const cost =
    skill.cost > 0
      ? ` · ${t('core.hud.cost', { cost: skill.cost, resource: skill.resource.toUpperCase() })}`
      : '';
  return `${name} · ${t('core.hud.level', { level: skill.level })}${cost}`;
}

/**
 * A cooldown sweeping away: it runs its whole length, started back by the time already gone
 * (a negative delay). Both are fixed as it appears (it is keyed by its end), so redrawing
 * the bar (each HP or MP change) never shortens or restarts it. `tint` is its colour (a touch
 * control's is a share of its own ink, so its label still reads through it).
 */
export function Sweep({
  cooling,
  tint = 'rgba(0, 0, 0, 0.6)',
}: {
  cooling: HudCooldown;
  tint?: string;
}) {
  const [animation] = useState(() => {
    const gone = Math.min(
      cooling.ms,
      Math.max(0, cooling.ms - (cooling.readyAt - performance.now())),
    );
    return `hud-cooldown ${Math.round(cooling.ms)}ms linear ${-Math.round(gone)}ms forwards`;
  });
  return (
    <span
      className="hud-cooldown"
      data-ms={cooling.ms}
      data-ready={Math.round(cooling.readyAt)}
      style={{
        position: 'absolute',
        inset: 0,
        background: tint,
        transformOrigin: 'bottom',
        animation,
      }}
    />
  );
}

/**
 * The death box (owner, pve-death-respawn: MapleStory classic): what the death cost and a
 * button to wake up (in the nearest town by default); a countdown when it wakes by itself.
 */
export function DeathBox() {
  const { dead, death } = useHud(useShallow((s) => ({ dead: s.dead, death: s.death })));
  const [, redraw] = useState(0);
  const auto = death?.autoAt ?? null;
  useEffect(() => {
    if (!dead || auto === null) return;
    const timer = setInterval(() => redraw((n) => n + 1), 250);
    return () => clearInterval(timer);
  }, [dead, auto]);
  if (!dead) return null;
  const seconds = auto === null ? 0 : Math.max(0, Math.ceil((auto - performance.now()) / 1000));
  const place = death?.place ?? 'town';
  return (
    <div
      id="death"
      role="dialog"
      aria-label={t('characters.death.title')}
      data-exp-lost={death?.expLost ?? ''}
      data-place={place}
      style={{
        position: 'absolute',
        left: '50%',
        top: '38%',
        transform: 'translate(-50%, -50%)',
        width: 'min(320px, calc(100% - 32px))',
        boxSizing: 'border-box',
        padding: 18,
        display: 'grid',
        gap: 10,
        textAlign: 'center',
        font: `14px ${theme.readFont}`,
        color: theme.text,
        background: theme.panel,
        border: `1px solid ${theme.edge}`,
        borderRadius: 6,
      }}
    >
      <h2 style={{ margin: 0, font: `700 20px ${theme.titleFont}`, color: theme.danger }}>
        {t('characters.death.title')}
      </h2>
      {death && (
        <p style={{ margin: 0 }}>
          {death.expLost > 0
            ? t('characters.death.exp_lost', { exp: death.expLost })
            : t('characters.death.no_loss')}
        </p>
      )}
      {auto !== null && (
        <p style={{ margin: 0, color: theme.muted }}>{t('characters.death.auto', { seconds })}</p>
      )}
      <button
        id="wake"
        type="button"
        onClick={respawn}
        style={{
          padding: '9px 14px',
          font: `600 14px ${theme.readFont}`,
          color: theme.onAccent,
          background: theme.accent,
          border: `1px solid ${theme.accentEdge}`,
          borderRadius: 4,
          cursor: 'pointer',
        }}
      >
        {t(`characters.death.wake.${place}`)}
      </button>
    </div>
  );
}

/**
 * The target panel (design 5.1: a target HP bar): the chosen target's level and HP, edged in
 * its relation's colour (targeting's), in its slot at the top. Only when the game switches it
 * on (targeting's `targetPanel`, off by default: owner, 14 November, "it is unnecessary"; the
 * monster's own name and HP bar show over it). It only shows: a tap on it still picks what is
 * under it on the game (HUD_CSS).
 */
export function TargetPanel() {
  const target = useHud((s) => s.target);
  const slot = useSlotProps('target');
  if (!target?.panel || !slot) return null;
  const share = target.maxHp > 0 ? Math.min(1, target.hp / target.maxHp) : 0;
  const edge = `#${target.color.toString(16).padStart(6, '0')}`;
  return (
    <div
      id="target-panel"
      data-target={target.entity}
      data-relation={target.relation}
      data-hp={target.hp}
      data-max={target.maxHp}
      aria-label={t('core.hud.target')}
      {...slot}
      style={{
        ...slot.style,
        width: slot.style.width ?? 'min(240px, calc(100% - 32px))',
        boxSizing: 'border-box',
        padding: '4px 8px',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        font: `700 12px ${theme.titleFont}`,
        color: theme.text,
        background: theme.panel,
        border: `1px solid ${edge}`,
        borderRadius: 4,
      }}
    >
      <span style={{ flex: 'none', color: edge }}>
        {t('core.hud.level', { level: target.level })}
      </span>
      <div
        style={{
          position: 'relative',
          flex: '1 1 auto',
          height: 12,
          background: theme.field,
          border: `1px solid ${theme.edge}`,
          borderRadius: 3,
          overflow: 'hidden',
        }}
      >
        <div
          className="hud-fill"
          style={{
            position: 'absolute',
            inset: '0 auto 0 0',
            width: `${(share * 100).toFixed(1)}%`,
            background: theme.barHp,
          }}
        />
      </div>
      <span style={{ flex: 'none', font: `700 10px ${theme.titleFont}` }}>
        {target.hp} / {target.maxHp}
      </span>
    </div>
  );
}

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Swords } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { t } from '../game/api.js';
import { useLoot } from '../game/loot.js';
import { useContextPick } from '../game/context.js';
import { chargesNow, useHud } from '../game/hud.js';
import {
  dpadVector,
  HOLD_MS,
  pageSlot,
  RING_SLOTS,
  skillPages,
  slotExists,
  SLIDE_PX,
  stickVector,
  touchInput,
  touchMode,
} from '../game/touch.js';
import { useUi } from '../store.js';
import { hideTip, showTip } from './HoldTips.js';
import {
  coolingOf,
  nextChange,
  short,
  slotName,
  slotTip,
  Sweep,
  useAmmo,
  useBarItem,
} from './Hud.js';
import { useSlotProps } from './layout.js';
import { control, mix, theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

/**
 * Where everything sits is the layout table's (packages/shared, ui/layout.ts); what is here
 * is what each control looks like inside its box. The sizes below are shares of the stick's
 * reach and of the D-pad's width.
 */
/** The ring and the knob, as shares of the stick's reach: their sizes follow it. */
const STICK = 112 / 136;
const KNOB = 48 / 136;
/** The D-pad's arrow buttons: a third of the pad each. */
const THIRD = 100 / 3;

/**
 * The touch controls' look (owner, engine-drawn-shapes and ui-skin: plain shapes until the
 * artist's skin exists; rings, the stick's base and knob, outlines; never pictures). Every
 * fill, ring and label is the controls' one pair (`control`): solid, so the world never shows
 * through, and readable in the light theme and the dark (owner, 14 November); lit, the two
 * swap. No scrolling, zooming, selecting or long-press menu under a finger.
 */
const TOUCH_CSS = `
#touch [data-hold], #touch button {
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
#touch .touch-slot[data-short='true'] .hud-shade { opacity: 1; }
#touch .touch-slot .hud-shade { opacity: 0; }
#touch .touch-slot[data-holding='true'], #touch [data-held='true'] {
  outline: 3px solid ${theme.accent};
}
#touch .dpad-arrow[data-on='true'] {
  background: ${control.ink} !important;
  color: ${control.fill} !important;
}
`;

/** A short slot's shade and a cooldown's sweep: a share of the ink, so the label still reads. */
const SHADE = mix(control.ink, 25);

const round: CSSProperties = {
  boxSizing: 'border-box',
  display: 'grid',
  placeItems: 'center',
  padding: 0,
  borderRadius: '50%',
  overflow: 'hidden',
  color: control.ink,
  font: `700 11px/1.1 ${theme.readFont}`,
  textAlign: 'center',
  background: control.fill,
  border: `2px solid ${control.ink}`,
  cursor: 'pointer',
};

/**
 * The touch controls (B5.9c; B5.9d lays them out as TWOM's phone game does): the D-pad (or
 * the stick, a setting) at the bottom left, one big attack button in the bottom-right corner
 * with five skill buttons in an arc around it (a page of the skill bar; the page switch
 * moves on), Pick and the two potion slots inside the arc, and, only while the game shows the
 * target panel, a button beside it to clear the target. Every button feeds the same actions as the keys (`touchInput`),
 * so the game cannot tell a finger from a key. Shown only in the touch layout; a computer
 * keeps the classic layout and its keys.
 */
export function TouchControls() {
  const touch = useTouchLayout();
  const moveControl = useUi((s) => s.moveControl);
  // Every finger ends when the controls go (play ends, the touch layout is turned off), the
  // page loses the focus or goes to the background: nothing stays held or walking.
  useEffect(() => {
    if (!touch) return;
    const lost = () => touchInput.releaseAll();
    const hidden = () => document.visibilityState === 'hidden' && lost();
    window.addEventListener('blur', lost);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', lost);
      document.removeEventListener('visibilitychange', hidden);
      lost();
      hideTip();
    };
  }, [touch]);
  // Changing how the character walks lets go of the old control.
  useEffect(() => () => touchInput.steer(0, 0), [moveControl]);
  if (!touch) return null;
  return (
    <div
      id="touch"
      role="group"
      aria-label={t('core.hud.touch.controls')}
      // Its own layer: the buttons' raised labels stay inside it, under a dialogue box (owner).
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <style>{TOUCH_CSS}</style>
      {moveControl === 'stick' ? <Stick /> : <DPad />}
      <Action />
      <Arc />
      <Quick />
      <Jump />
      <PageSwitch />
      <ClearTarget />
    </div>
  );
}

/**
 * The D-pad (B5.9d): four arrows round a middle. A finger on an arrow walks that way; on a
 * corner, or between two arrows, the diagonal; sliding the thumb round turns the walk
 * without lifting; holding keeps walking. It sends the movement vector the stick sends
 * (`touchInput.steer`), so the game cannot tell them apart.
 */
function DPad() {
  const slot = useSlotProps('dpad');
  const pad = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  const vector = useRef({ x: 0, y: 0 });
  const [on, setOn] = useState({ x: 0, y: 0 });
  const steer = (e: PointerEvent) => {
    const r = pad.current!.getBoundingClientRect();
    const v = dpadVector(
      e.clientX - (r.left + r.width / 2),
      e.clientY - (r.top + r.height / 2),
      r.width / 2,
      vector.current,
    );
    touchInput.steer(v.x, v.y);
    setOn((was) => (was.x === v.x && was.y === v.y ? was : { x: v.x, y: v.y }));
  };
  const letGo = (e: PointerEvent) => {
    if (finger.current !== e.pointerId) return;
    finger.current = null;
    touchInput.steer(0, 0);
    vector.current = { x: 0, y: 0 };
    setOn({ x: 0, y: 0 });
  };
  if (!slot) return null;
  const dirs = (x: number, y: number) =>
    `${y < 0 ? 'up' : y > 0 ? 'down' : ''}${x < 0 ? 'left' : x > 0 ? 'right' : ''}`;
  const arrow = (
    name: string,
    col: number,
    row: number,
    Icon: typeof ArrowUp,
    lit: boolean,
    bump: string,
  ) => (
    <div
      key={name}
      className="dpad-arrow"
      data-arrow={name}
      data-on={lit}
      style={{
        position: 'absolute',
        left: `${col * THIRD}%`,
        top: `${row * THIRD}%`,
        width: `${THIRD}%`,
        height: `${THIRD}%`,
        display: 'grid',
        placeItems: 'center',
        boxSizing: 'border-box',
        // A bump of the round pad, rounded on the outside.
        borderRadius: bump,
        background: control.fill,
        border: `2px solid ${control.ink}`,
        pointerEvents: 'none',
      }}
    >
      <Icon size={18} color="currentColor" />
    </div>
  );
  return (
    <div
      id="touch-dpad"
      ref={pad}
      data-hold=""
      data-x={on.x.toFixed(2)}
      data-y={on.y.toFixed(2)}
      data-dir={dirs(on.x, on.y)}
      aria-label={t('core.hud.touch.dpad')}
      {...slot}
      style={{ ...slot.style, color: control.ink }}
      onPointerDown={(e) => {
        if (finger.current !== null) return;
        finger.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        steer(e);
      }}
      onPointerMove={(e) => finger.current === e.pointerId && steer(e)}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
    >
      {/* One round pad: a disc with four bumps round its middle. */}
      <div
        className="dpad-disc"
        style={{
          position: 'absolute',
          inset: `${THIRD / 4}%`,
          borderRadius: '50%',
          boxSizing: 'border-box',
          background: control.fill,
          border: `2px solid ${control.ink}`,
          pointerEvents: 'none',
        }}
      />
      {arrow('up', 1, 0, ArrowUp, on.y < 0, '40% 40% 8px 8px')}
      {arrow('left', 0, 1, ArrowLeft, on.x < 0, '40% 8px 8px 40%')}
      {arrow('right', 2, 1, ArrowRight, on.x > 0, '8px 40% 40% 8px')}
      {arrow('down', 1, 2, ArrowDown, on.y > 0, '8px 8px 40% 40%')}
      <div
        style={{
          position: 'absolute',
          left: `${THIRD}%`,
          top: `${THIRD}%`,
          width: `${THIRD}%`,
          height: `${THIRD}%`,
          boxSizing: 'border-box',
          borderRadius: '50%',
          border: `2px solid ${control.ink}`,
          background: control.fill,
          pointerEvents: 'none',
        }}
      />
    </div>
  );
}

/**
 * The stick (design 8.1: analog, any direction; facing follows), kept as a setting for
 * those who like it more than the D-pad: the finger's offset from its middle is the movement
 * vector, with a small dead zone, until the finger lifts or is lost. It keeps steering when
 * the finger slides past its rim. It is drawn straight on the page as it moves, so nothing
 * redraws per move.
 */
function Stick() {
  const slot = useSlotProps('dpad');
  const base = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  const vector = useRef({ x: 0, y: 0 });
  const place = (x: number, y: number, v: { x: number; y: number }) => {
    const el = base.current!;
    el.dataset.x = v.x.toFixed(2);
    el.dataset.y = v.y.toFixed(2);
    // The knob as far as the finger, never past the rim (a share of its size: no units).
    knob.current!.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  };
  const steer = (e: PointerEvent) => {
    const ring = base.current!.querySelector('.touch-stick-ring')!.getBoundingClientRect();
    const radius = ring.width / 2;
    const dx = e.clientX - (ring.left + radius);
    const dy = e.clientY - (ring.top + ring.height / 2);
    const v = stickVector(dx, dy, radius, vector.current);
    touchInput.steer(v.x, v.y);
    // How far the knob's middle may go, in knob widths: to the ring's rim, less its own half.
    const reach =
      (Math.min(1, Math.hypot(dx, dy) / Math.max(1, radius)) * (STICK - KNOB)) / 2 / KNOB;
    const len = Math.hypot(dx, dy) || 1;
    place((dx / len) * reach, (dy / len) * reach, v);
  };
  const letGo = (e: PointerEvent) => {
    if (finger.current !== e.pointerId) return;
    finger.current = null;
    touchInput.steer(0, 0);
    base.current!.dataset.active = 'false';
    place(0, 0, { x: 0, y: 0 });
  };
  if (!slot) return null;
  return (
    <div
      id="touch-stick"
      ref={base}
      data-hold=""
      data-x="0.00"
      data-y="0.00"
      data-active="false"
      aria-label={t('core.hud.touch.stick')}
      {...slot}
      style={{ ...slot.style, borderRadius: '50%' }}
      onPointerDown={(e) => {
        if (finger.current !== null) return;
        finger.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.dataset.active = 'true';
        steer(e);
      }}
      onPointerMove={(e) => finger.current === e.pointerId && steer(e)}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
    >
      <div
        className="touch-stick-ring"
        style={{
          ...centred(STICK),
          boxSizing: 'border-box',
          borderRadius: '50%',
          background: control.fill,
          border: `2px solid ${control.ink}`,
          pointerEvents: 'none',
        }}
      />
      <div
        ref={knob}
        className="touch-stick-knob"
        style={{
          ...centred(KNOB),
          boxSizing: 'border-box',
          borderRadius: '50%',
          background: control.ink,
          border: `2px solid ${control.fill}`,
          pointerEvents: 'none',
        }}
      />
    </div>
  );
}

/** A round part of the stick, `share` of its size, in its middle. */
function centred(share: number): CSSProperties {
  return {
    position: 'absolute',
    left: `${((1 - share) / 2) * 100}%`,
    top: `${((1 - share) / 2) * 100}%`,
    width: `${share * 100}%`,
    height: `${share * 100}%`,
  };
}

/**
 * A finger on a button that holds an action: as the finger goes down (`hold`: an attack
 * repeats while held, a charge is let go as it lifts) or on a quick tap (`tap`). A tap button
 * held still for `HOLD_MS` shows its tooltip over it until it lifts and then does nothing, so
 * a player can read what it does first. A hold button never shows one: holding Action or a
 * repeating skill is play, and a tooltip would cover the buttons (owner, 8 November, on an
 * iPad: "Holding down the action button brings this up"). A finger that slides off is no tap.
 */
function useHoldButton(actions: readonly string[], mode: 'hold' | 'tap', tip: string) {
  /** The finger on it: the actions and the mode as it went down, so it ends what it began. */
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    actions: readonly string[];
    mode: 'hold' | 'tap';
    timer: number;
    tipped: boolean;
    slid: boolean;
  } | null>(null);
  // The labels and the mode in use now, read as the finger moves.
  const now = useRef({ actions, mode, tip });
  now.current = { actions, mode, tip };
  const end = (e: PointerEvent, lifted: boolean) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    press.current = null;
    window.clearTimeout(p.timer);
    (e.currentTarget as HTMLElement).dataset.held = 'false';
    if (p.tipped) hideTip();
    if (p.mode === 'hold') {
      for (const a of p.actions) touchInput.release(a);
    } else if (lifted && !p.tipped && !p.slid) {
      for (const a of p.actions) touchInput.tap(a);
    }
  };
  useEffect(
    () => () => {
      // Taken off the screen with a finger on it: the action ends.
      const p = press.current;
      if (!p) return;
      press.current = null;
      window.clearTimeout(p.timer);
      if (p.tipped) hideTip();
      if (p.mode === 'hold') for (const a of p.actions) touchInput.release(a);
    },
    [],
  );
  return {
    'data-hold': '',
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (press.current) return;
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      el.dataset.held = 'true';
      const { actions: acts, mode: m } = now.current;
      const timer =
        m === 'tap'
          ? window.setTimeout(() => {
              const p = press.current;
              if (!p || p.slid) return;
              p.tipped = true;
              showTip(now.current.tip, el);
            }, HOLD_MS)
          : 0;
      press.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        actions: acts,
        mode: m,
        timer,
        tipped: false,
        slid: false,
      };
      if (m === 'hold') for (const a of acts) touchInput.press(a);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p || p.id !== e.pointerId || p.slid) return;
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= SLIDE_PX) return;
      p.slid = true;
      if (!p.tipped) window.clearTimeout(p.timer);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => end(e, true),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => end(e, false),
    onLostPointerCapture: (e: PointerEvent<HTMLElement>) => end(e, false),
  };
}

/**
 * The attack button, large in the bottom-right corner. It asks the server to keep hitting the
 * enemy chosen, or the nearest (`target.engage`; owner, combat-targeting-input), then swings
 * (the attack key's `combat.attack`), in that order so the hint "No target" never shows over a
 * ring just chosen (B5.5b): one press, and the server hits on its
 * own time until the enemy falls or the player walks away.
 */
function Action() {
  const dead = useHud((s) => s.dead);
  const ammo = useAmmo();
  const slot = useSlotProps('action');
  // As in TWOM, the Action button talks to the NPC, enters the portal or opens the chest in
  // reach (the interact key's own choice, B5.9h), and attacks otherwise.
  const reach = useContextPick((s) => s.pick.kind !== 'none');
  const attack = useHoldButton(
    dead ? [] : reach ? ['interact'] : ['target.engage', 'attack'],
    'hold',
    t('core.hud.touch.attack_tip'),
  );
  if (!slot) return null;
  return (
    <button
      id="touch-attack"
      type="button"
      aria-label={t('core.hud.touch.action')}
      data-held="false"
      data-context={reach ? '1' : '0'}
      data-empty={ammo?.count === 0 ? 'true' : undefined}
      data-shape="round"
      {...attack}
      {...slot}
      style={{
        ...round,
        ...slot.style,
        font: `700 13px ${theme.titleFont}`,
        gap: 0,
        alignContent: 'center',
      }}
    >
      <Swords size={26} aria-hidden="true" style={{ justifySelf: 'center', marginBottom: -4 }} />
      <span>{t('core.hud.touch.action')}</span>
      {ammo && (
        <span
          id="touch-ammo"
          data-ammo={ammo.type}
          data-count={ammo.count}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 8,
            textAlign: 'center',
            font: `700 10px ${theme.titleFont}`,
            color: control.ink,
            pointerEvents: 'none',
          }}
        >
          {/* Out of ammo, the count swaps the pair (the fill on the ink), as the PC bar marks it. */}
          <span
            style={
              ammo.count === 0
                ? {
                    padding: '0 4px',
                    borderRadius: 3,
                    background: control.ink,
                    color: control.fill,
                  }
                : undefined
            }
          >
            {t('core.hud.ammo', { name: ammo.name, count: ammo.count })}
          </span>
        </span>
      )}
    </button>
  );
}

/** The arc's five skill buttons: the skill bar's slots of the page the switch shows. */
function Arc() {
  const page = useSkillPage();
  return (
    <>
      {RING_SLOTS.map((position) => (
        <SlotButton
          key={position}
          slotId={`arc-${position}`}
          index={pageSlot(page, position)}
          paged
        />
      ))}
    </>
  );
}

/** The page of the skill bar the arc shows, kept on this device and brought into range. */
export function useSkillPage(): number {
  const saved = useUi((s) => s.skillPage);
  const size = useHud((s) => s.hotbarSize);
  return Math.min(saved, skillPages(size) - 1);
}

/**
 * The page switch above the arc: "Slot 1", and an arrow either side to go to the next page
 * of the skill bar (the arc's buttons then hold the next five slots). The potion slots do
 * not page.
 */
function PageSwitch() {
  const slot = useSlotProps('page');
  const page = useSkillPage();
  const size = useHud((s) => s.hotbarSize);
  const pages = skillPages(size);
  if (!slot || pages < 2) return null;
  // As TWOM's "Slot (1)" with "(2)" above it: the page now in a small circle beside the word,
  // and the page a tap goes to (the next, round to the first) in a small circle above.
  const other = (page + 1) % pages;
  const circle: CSSProperties = {
    flex: 'none',
    boxSizing: 'border-box',
    width: 22,
    height: 22,
    display: 'grid',
    placeItems: 'center',
    padding: 0,
    borderRadius: '50%',
    font: `700 11px/1 ${theme.titleFont}`,
    color: control.ink,
    background: control.fill,
    border: `2px solid ${control.ink}`,
  };
  return (
    <div
      id="touch-page"
      data-page={page}
      data-pages={pages}
      {...slot}
      style={{
        ...slot.style,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        pointerEvents: 'none',
      }}
    >
      <button
        id="touch-page-other"
        type="button"
        data-shape="round"
        data-to={other}
        aria-label={t('core.hud.touch.page_label', { page: other + 1 })}
        style={{ ...circle, cursor: 'pointer', pointerEvents: 'auto' }}
        onClick={() => useUi.getState().setSetting('skillPage', other)}
      >
        {other + 1}
      </button>
      <span
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          // The word "Slot" on a fill of its own: it never stands on the world.
          padding: '1px 1px 1px 6px',
          borderRadius: 999,
          font: `700 11px ${theme.titleFont}`,
          color: control.ink,
          background: control.fill,
          whiteSpace: 'nowrap',
        }}
      >
        {t('core.hud.touch.slot')}
        <span id="touch-page-now" style={circle}>
          {page + 1}
        </span>
      </span>
    </div>
  );
}

/**
 * One skill bar slot as a round touch button: what it holds by name (icons are artist art),
 * a cooldown sweeping away, the charges left, a shade while what it costs is short, lit
 * while a charge or channel is held. An item shows how many the bag holds.
 */
function SlotButton({
  slotId,
  index,
  paged = false,
}: {
  slotId: string;
  index: number;
  paged?: boolean;
}) {
  const place = useSlotProps(slotId);
  const size = useHud((s) => s.hotbarSize);
  const exists = slotExists(index, size);
  const { slot, skill, cooldowns, groups, charges, bars, holding, stage } = useHud(
    useShallow((s) => {
      const slot = s.slots.find((x) => x.slot === index);
      return {
        stage: slot?.kind === 'skill' && s.charge?.skill === slot.ref ? s.charge.stage : 0,
        slot,
        skill: slot?.kind === 'skill' ? s.skills[slot.ref] : undefined,
        cooldowns: s.cooldowns,
        groups: s.groups,
        charges: s.charges,
        bars: s.bars,
        holding: s.holding,
      };
    }),
  );
  const item = useBarItem(slot);
  // Drawn again as a cooldown ends or a charge comes back, so the button says so at once.
  const [, redraw] = useState(0);
  useEffect(() => {
    const next = nextChange(
      cooldowns,
      groups,
      charges,
      skill ? { [skill.skill]: skill } : {},
      performance.now(),
    );
    if (next === Infinity) return;
    const timer = setTimeout(() => redraw((n) => n + 1), next - performance.now() + 1);
    return () => clearTimeout(timer);
  });
  const mode = touchMode(slot, skill);
  const tip = slotTip(index, slot, skill, item?.name);
  const handlers = useHoldButton(exists ? [`hotbar.${index + 1}`] : [], mode, tip);
  const cooling = coolingOf(slot, skill, cooldowns, groups) ?? item?.cooling;
  const left =
    skill && skill.charges > 1
      ? chargesNow(charges[skill.skill], skill.charges, performance.now())
      : undefined;
  const filled = !!slot && slot.kind !== 'empty';
  const name = slotName(slot, skill, item?.name);
  if (!place) return null;
  return (
    <button
      type="button"
      className="touch-slot"
      data-index={index}
      data-paged={paged}
      data-shape="round"
      data-exists={exists}
      data-kind={slot?.kind ?? 'empty'}
      data-ref={slot?.ref ?? 0}
      data-mode={mode}
      data-cooling={!!cooling}
      data-short={(!!skill && short(skill, bars)) || item?.count === 0}
      data-charges={left ?? ''}
      data-count={item?.count ?? ''}
      data-holding={!!slot && slot.kind === 'skill' && holding === slot.ref}
      data-stage={stage}
      data-held="false"
      aria-label={tip}
      {...handlers}
      {...place}
      style={{
        ...round,
        ...place.style,
        // Solid whatever it holds: an empty circle has a dashed ring, one past the bar's size a
        // dotted one, never a see-through button.
        borderStyle: filled ? 'solid' : exists ? 'dashed' : 'dotted',
      }}
    >
      {filled && (
        <span style={{ position: 'relative', zIndex: 1, padding: 3 }}>{name.slice(0, 8)}</span>
      )}
      <span className="hud-shade" style={{ position: 'absolute', inset: 0, background: SHADE }} />
      {cooling && <Sweep key={cooling.readyAt} cooling={cooling} tint={SHADE} />}
      {(left ?? item?.count) !== undefined && (
        <span
          className="touch-count"
          style={{
            position: 'absolute',
            right: 5,
            bottom: 3,
            zIndex: 1,
            font: `700 10px ${theme.titleFont}`,
            color: control.ink,
          }}
        >
          {left ?? item?.count}
        </span>
      )}
    </button>
  );
}

/**
 * The pick-up button (owner, loot-ownership-pickup: a button, as in both games; it holds the
 * `pickup` action, which loot's pick-up key also has, B5.7), straight above the Action
 * button, as TWOM's: an up arrow over the words "Pick up". The potions are skill bar slots 6
 * and 7 (an item may sit in any slot), which the arc's second page holds.
 */
function Quick() {
  const pickup = useHoldButton(['pickup'], 'tap', t('core.hud.touch.pickup'));
  const slot = useSlotProps('pick');
  // Whether an item is in reach, as loot's hint knows it (read by tests; nothing is drawn).
  const near = useLoot((s) => s.near !== null);
  if (!slot) return null;
  return (
    <button
      id="touch-pickup"
      type="button"
      aria-label={t('core.hud.touch.pickup')}
      data-near={near ? '1' : '0'}
      data-held="false"
      data-shape="round"
      {...pickup}
      {...slot}
      style={{ ...round, ...slot.style, gap: 0, alignContent: 'center' }}
    >
      <ArrowUp size={16} aria-hidden="true" style={{ justifySelf: 'center', marginBottom: -2 }} />
      <span style={{ font: `700 9px/1.1 ${theme.readFont}` }}>{t('core.hud.touch.pickup')}</span>
    </button>
  );
}

/**
 * The jump (side view), left of the skill arc's foot: a tap jumps, as Space does, so a thumb
 * can jump without leaving the attacks.
 */
function Jump() {
  const jump = useHoldButton(['jump'], 'tap', t('core.hud.touch.jump'));
  const slot = useSlotProps('jump');
  if (!slot) return null;
  return (
    <button
      id="touch-jump"
      type="button"
      aria-label={t('core.hud.touch.jump')}
      data-held="false"
      data-shape="round"
      {...jump}
      {...slot}
      style={{ ...round, ...slot.style, gap: 0, alignContent: 'center' }}
    >
      <ArrowUp size={16} aria-hidden="true" style={{ justifySelf: 'center', marginBottom: -2 }} />
      <span style={{ font: `700 9px/1.1 ${theme.readFont}` }}>{t('core.hud.touch.jump')}</span>
    </button>
  );
}

/**
 * Clears the target, beside the target panel, only while the game shows that panel (a tap
 * where there is no target, or on the target again, clears it too: owner, 14 November).
 */
function ClearTarget() {
  const target = useHud((s) => s.target?.panel === true);
  const clear = useHoldButton(['target.clear'], 'tap', t('core.hud.touch.clear_tip'));
  const slot = useSlotProps('clear');
  if (!target || !slot) return null;
  return (
    <button
      id="touch-clear"
      type="button"
      aria-label={t('core.hud.touch.clear_tip')}
      data-held="false"
      {...clear}
      {...slot}
      style={{
        ...slot.style,
        padding: '0 10px',
        font: `600 13px ${theme.readFont}`,
        color: control.ink,
        background: control.fill,
        border: `1px solid ${control.ink}`,
        borderRadius: 4,
        cursor: 'pointer',
      }}
    >
      {t('core.hud.touch.clear')}
    </button>
  );
}

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { parseIcon } from '@mmorpg/shared';
import { useShallow } from 'zustand/react/shallow';
import {
  columnNameKey,
  inSeconds,
  plainNumber,
  type SkillWindowSkill,
} from '@mmorpg/module-skills/client';
import { isTyping } from '../controls.js';
import { named, t, useStrings } from '../game/api.js';
import { useHud } from '../game/hud.js';
import { openBarMenu } from '../game/bar-menu.js';
import {
  BAR_SKILL,
  learnSkill,
  openSkillCard,
  refreshSkills,
  selectSkillTab,
  toggleSkills,
  usePlayerWindows,
} from '../game/player-windows.js';
import { useGame } from '../game/state.js';
import { keyBindings } from '../store.js';
import { Icon } from './InventoryWindows.js';
import { keyLabel, useKeys } from './keys.js';
import { PlayerWindow, primaryButton, smallButton } from './PlayerWindow.js';
import { theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

// The key that opens the window (owner, pc-layout-and-keys: any key can hold anything);
// defined here so the settings window lists it, rebindable like every other.
if (!keyBindings.has('skills')) {
  keyBindings.define({
    id: 'skills',
    label: 'skills.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyK'],
  });
}

/** A level column's plain name (E19): its string, else the column's own name. */
const columnName = (key: string) => {
  const name = columnNameKey(key);
  const text = t(name.key, name.params);
  return text === name.key ? key : text;
};

/** A level column's value as a person reads it: milliseconds in seconds (E19). */
const columnValue = (key: string, value: number) =>
  inSeconds(key) ? t('skills.ui.seconds', { n: plainNumber(value / 1000) }) : plainNumber(value);

/**
 * The skill window (B6.12): a tab for each job of the character's lineage with the points
 * left in it, each skill's level and maximum, a button that learns or raises it with the
 * prerequisites shown, a tooltip with what the next level does, and the way onto the skill
 * bar: drag the row to a slot, or choose it and tap a slot number (a phone has no drag). A
 * computer opens it with K, a phone with the Skills button. The server decides every learn.
 */
export function SkillsWindow() {
  const open = usePlayerWindows((s) => s.skills.open);
  const ready = useGame((s) => !!s.world);
  const on = usePlayerWindows((s) => s.modules.skills);
  useStrings();
  useKeys();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'skills' && usePlayerWindows.getState().modules.skills) {
        toggleSkills();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // A level can open a skill: read again as it changes.
  const level = useHud((s) => s.level);
  useEffect(() => {
    if (open) void refreshSkills();
  }, [open, level]);
  if (!ready || !on || !open) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      <Body />
    </div>
  );
}

/** The skill list's height: about five rows, less on a short screen (B5.4e). */
const LIST_HEIGHT = 'clamp(110px, calc(100dvh - 250px), 272px)';

function Body() {
  const { data, tab, card, note } = usePlayerWindows(
    useShallow((s) => ({
      data: s.skills.data,
      tab: s.skills.tab,
      card: s.skills.card,
      note: s.skills.note,
    })),
  );
  const phone = useTouchLayout();
  const current = data?.tabs.find((x) => x.job === tab) ?? data?.tabs.at(-1);
  const shown = current?.skills.find((x) => x.skill === card);
  return (
    <PlayerWindow
      id="skills-window"
      title={`${t('skills.ui.title')} (${keyLabel(keyBindings.keys('skills')[0])})`}
      width={340}
      home={{ left: 330, top: 120 }}
      onClose={() => toggleSkills(false)}
    >
      {!data || !current ? (
        <div style={{ color: theme.muted }}>…</div>
      ) : (
        <div style={{ display: 'grid', gap: 6 }}>
          <div role="tablist" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {data.tabs.map((x) => (
              <button
                key={x.job}
                type="button"
                role="tab"
                className="skills-tab"
                data-job={x.job}
                data-points={x.points}
                aria-selected={x.job === current.job}
                style={x.job === current.job ? primaryButton : smallButton}
                onClick={() => selectSkillTab(x.job)}
              >
                {named(x.name, t('skills.ui.job', { job: x.job }))}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div
              id="skills-points"
              data-points={current.points}
              style={{ font: `600 14px ${theme.titleFont}` }}
            >
              {t('skills.ui.points', { points: current.points })}
            </div>
            {phone && (
              // The bar menu with nothing in hand: to take things off the bar (B5.9k).
              <button
                type="button"
                id="skills-edit-bar"
                style={smallButton}
                onClick={() => {
                  toggleSkills(false);
                  openBarMenu('skills');
                }}
              >
                {t('skills.ui.edit_bar')}
              </button>
            )}
          </div>
          {phone && shown ? (
            <SkillCard skill={shown} level={data.level} phone />
          ) : (
            <ScrollBox id="skills-list">
              {current.skills.length === 0 ? (
                <div style={{ color: theme.muted }}>{t('skills.ui.none')}</div>
              ) : (
                <div style={{ display: 'grid', gap: 4 }}>
                  {current.skills.map((s) => (
                    <SkillRow key={s.skill} skill={s} level={data.level} />
                  ))}
                </div>
              )}
            </ScrollBox>
          )}
          <div style={{ color: theme.muted, fontSize: 11 }}>
            {phone ? t('skills.ui.touch_hint') : t('skills.ui.drag_hint')}
          </div>
          {note && (
            <div id="skills-note" role="status" style={{ color: theme.notice }}>
              {note}
            </div>
          )}
          {!phone && shown && <SkillCard skill={shown} level={data.level} />}
        </div>
      )}
    </PlayerWindow>
  );
}

/**
 * A box of a fixed height that scrolls inside (B5.4e): the mouse wheel and a finger move the
 * list, and neither reaches the world under the window.
 */
function ScrollBox({ id, children }: { id: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener('wheel', stop, { passive: true });
    el.addEventListener('touchmove', stop, { passive: true });
    return () => {
      el.removeEventListener('wheel', stop);
      el.removeEventListener('touchmove', stop);
    };
  }, []);
  return (
    <div
      id={id}
      ref={ref}
      style={{
        height: LIST_HEIGHT,
        overflowY: 'auto',
        overscrollBehavior: 'auto',
        touchAction: 'pan-y',
        paddingRight: 2,
      }}
    >
      {children}
    </div>
  );
}

/**
 * The skill's icon from its art (the Skills tab's icon); a skill with none yet shows the
 * first letter of its name in a frame, never a cut-off word.
 */
function SkillIcon({ skill: s }: { skill: SkillWindowSkill }) {
  if (parseIcon(s.icon)) return <Icon def={{ icon: s.icon, part: '', name: s.name }} />;
  return (
    <span
      aria-hidden
      className="skill-icon-none"
      style={{
        display: 'grid',
        placeItems: 'center',
        width: 32,
        height: 32,
        border: `1px solid ${theme.edge}`,
        borderRadius: 4,
        background: theme.field,
        font: `700 16px ${theme.titleFont}`,
        color: theme.accent,
      }}
    >
      {named(s.name, '?').charAt(0).toUpperCase()}
    </span>
  );
}

const numbers = (values: Record<string, number>) =>
  Object.keys(values)
    .sort()
    .map((key) => (
      <div key={key} className="skill-stat" data-key={key} style={{ display: 'flex', gap: 6 }}>
        <span style={{ flex: 1, color: theme.muted }}>{columnName(key)}</span>
        <span>{columnValue(key, values[key]!)}</span>
      </div>
    ));

/**
 * A skill's card (B5.4e, owner: "Pressing a skill should open up its information"): the icon,
 * name, kind, master level, description, cost and what raises it, then the current level's
 * numbers and the highest level's. Beside the window on a computer, in place of the list on a
 * phone, where it carries the slot picker.
 */
function SkillCard({
  skill: s,
  level,
  phone = false,
}: {
  skill: SkillWindowSkill;
  level: number;
  phone?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [flip, setFlip] = useState(false);
  // Beside the window on its right; on its left when the screen has no room.
  useLayoutEffect(() => {
    const frame = ref.current?.closest('[role="dialog"]');
    if (!phone && frame) setFlip(frame.getBoundingClientRect().right + 272 > window.innerWidth);
  }, [phone, s.skill]);
  // Learned and level are two things (B5.4f): a learned skill can wait at level 0, and only a
  // skill with a point in it can be used, so only it goes on the bar.
  const usable = s.level > 0;
  const place: CSSProperties = phone
    ? {
        height: LIST_HEIGHT,
        overflowY: 'auto',
        overscrollBehavior: 'auto',
        touchAction: 'pan-y',
      }
    : {
        position: 'absolute',
        top: -2,
        width: 260,
        maxHeight: 'calc(100dvh - 60px)',
        overflowY: 'auto',
        ...(flip ? { right: 'calc(100% + 6px)' } : { left: 'calc(100% + 6px)' }),
        background: theme.panel,
        border: `2px solid ${theme.edge}`,
        borderRadius: 8,
        boxShadow: '0 6px 18px rgba(0, 0, 0, 0.55)',
      };
  return (
    <div
      id="skill-card"
      ref={ref}
      data-skill={s.skill}
      style={{ display: 'grid', gap: 6, padding: 8, alignContent: 'start', ...place }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div style={{ width: 36, height: 36, display: 'grid', placeItems: 'center' }}>
          <SkillIcon skill={s} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="card-name" style={{ font: `700 14px ${theme.titleFont}` }}>
            {named(s.name, `#${s.skill}`)}
          </div>
          <div style={{ color: theme.muted, fontSize: 12 }}>
            {named(`skills.category.${s.category}`)}
            {s.master < s.max && ` · ${t('skills.ui.master', { master: s.master })}`}
          </div>
        </div>
        <button
          type="button"
          className="card-close"
          style={smallButton}
          aria-label={t('inventory.ui.close')}
          onClick={() => openSkillCard(s.skill)}
        >
          {phone ? t('skills.ui.back') : 'X'}
        </button>
      </div>
      {named(s.description) && (
        <div className="card-about" style={{ whiteSpace: 'pre-wrap' }}>
          {named(s.description)}
        </div>
      )}
      <div style={{ color: theme.muted, fontSize: 12, display: 'grid', gap: 2 }}>
        <span>{s.book ? t('skills.ui.book') : t('skills.ui.cost', { cost: s.spPerLevel })}</span>
        {s.requiredLevel > 1 && (
          <span style={{ color: s.requiredLevel > level ? '#ff7b6b' : undefined }}>
            {t('skills.ui.required_level', { level: s.requiredLevel })}
          </span>
        )}
        {s.prerequisites.map((p) => (
          <span key={p.skill} style={{ color: p.met ? '#7ddc8b' : '#ff7b6b' }}>
            {t('skills.ui.needs', { skill: named(p.name, `#${p.skill}`), level: p.level })}
          </span>
        ))}
      </div>
      <div className="card-current" data-level={s.current?.level ?? 0} style={{ display: 'grid' }}>
        <strong>
          {s.current
            ? t('skills.ui.current_level', { level: s.current.level })
            : s.learned
              ? t('skills.ui.learned')
              : t('skills.ui.not_learned')}
        </strong>
        {s.current && numbers(s.current.values)}
      </div>
      <div className="card-max" data-level={s.maxLevel.level} style={{ display: 'grid' }}>
        <strong>{t('skills.ui.max_level', { level: s.maxLevel.level })}</strong>
        {numbers(s.maxLevel.values)}
      </div>
      {usable && phone && (
        // A touch screen puts it on the bar through the bar menu (B5.9k); a computer drags the row.
        <button
          type="button"
          className="card-bar"
          style={smallButton}
          onClick={() => {
            toggleSkills(false);
            openBarMenu('skills', {
              kind: 'skill',
              id: s.skill,
              name: named(s.name, `#${s.skill}`),
            });
          }}
        >
          {t('skills.ui.put_on_bar')}
        </button>
      )}
    </div>
  );
}

/** What the next level does, as the tooltip lines: each changed number, before to after. */
function nextLines(s: SkillWindowSkill): string[] {
  if (!s.next) return [t('skills.ui.maxed')];
  const lines = [t('skills.ui.next', { level: s.next.level })];
  for (const c of s.next.changes) {
    const from = c.from === null ? '-' : columnValue(c.key, c.from);
    lines.push(`${columnName(c.key)}: ${from} → ${columnValue(c.key, c.to)}`);
  }
  return lines;
}

/** The whole tooltip: name, description, kind, the cost, what is needed, the next level. */
function tipOf(s: SkillWindowSkill): string {
  const lines = [named(s.name, `#${s.skill}`)];
  const about = named(s.description);
  if (about) lines.push(about);
  const kind = named(`skills.category.${s.category}`);
  if (kind) lines.push(kind);
  lines.push(t('skills.ui.level', { level: s.level, max: s.max }));
  if (s.master < s.max) lines.push(t('skills.ui.master', { master: s.master }));
  if (s.book) lines.push(t('skills.ui.book'));
  else lines.push(t('skills.ui.cost', { cost: s.spPerLevel }));
  if (s.requiredLevel > 1) lines.push(t('skills.ui.required_level', { level: s.requiredLevel }));
  for (const p of s.prerequisites) {
    lines.push(t('skills.ui.needs', { skill: named(p.name, `#${p.skill}`), level: p.level }));
  }
  lines.push(...nextLines(s));
  return lines.join('\n');
}

function SkillRow({ skill: s, level }: { skill: SkillWindowSkill; level: number }) {
  const card = usePlayerWindows((x) => x.skills.card);
  const busy = usePlayerWindows((x) => x.skills.busy);
  const learned = s.learned;
  const usable = s.level > 0;
  const name = named(s.name, `#${s.skill}`);
  return (
    <div
      className="skill-row"
      data-skill={s.skill}
      data-level={s.level}
      data-max={s.max}
      data-blocked={s.blocked ?? ''}
      data-open={card === s.skill}
      data-tip={tipOf(s)}
      data-learned={learned ? 'yes' : 'no'}
      draggable={usable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('text/plain', 'skill');
        e.dataTransfer.setData(BAR_SKILL, String(s.skill));
      }}
      onClick={() => openSkillCard(s.skill)}
      style={{
        display: 'grid',
        gap: 2,
        padding: '4px 6px',
        background: card === s.skill ? theme.field : 'transparent',
        border: `1px solid ${card === s.skill ? theme.accentEdge : theme.line}`,
        borderRadius: 4,
        opacity: learned ? 1 : 0.8,
        cursor: usable ? 'grab' : 'pointer',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div style={{ width: 36, height: 36, display: 'grid', placeItems: 'center' }}>
          <SkillIcon skill={s} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="skill-name" style={{ fontWeight: 700, overflowWrap: 'anywhere' }}>
            {name}
          </div>
          <div className="skill-level" style={{ color: theme.muted, fontSize: 12 }}>
            {learned ? t('skills.ui.learned') : t('skills.ui.not_learned')}
            {' · '}
            {t('skills.ui.level', { level: s.level, max: s.max })}
            {s.master < s.max && ` · ${t('skills.ui.master', { master: s.master })}`}
          </div>
        </div>
        <button
          className="skill-learn"
          data-skill={s.skill}
          type="button"
          style={primaryButton}
          disabled={s.blocked !== null || busy}
          title={
            s.blocked
              ? t(`skills.error.${s.blocked}`, {
                  level: s.requiredLevel,
                  max: s.max,
                  master: s.master,
                })
              : undefined
          }
          onClick={(e) => {
            e.stopPropagation();
            void learnSkill(s.skill);
          }}
        >
          {usable
            ? t('skills.ui.raise')
            : learned
              ? t('skills.ui.first_point')
              : t('skills.ui.learn')}
        </button>
      </div>
      {(s.prerequisites.length > 0 || s.requiredLevel > level || s.book) && (
        <div
          className="skill-needs"
          style={{ fontSize: 11, display: 'flex', gap: 6, flexWrap: 'wrap' }}
        >
          {s.book && <span style={{ color: theme.muted }}>{t('skills.ui.book')}</span>}
          {s.requiredLevel > level && (
            <span style={{ color: theme.danger }}>
              {t('skills.ui.required_level', { level: s.requiredLevel })}
            </span>
          )}
          {s.prerequisites.map((p) => (
            <span
              key={p.skill}
              className="skill-prereq"
              data-met={p.met}
              style={{ color: p.met ? theme.good : theme.danger }}
            >
              {t('skills.ui.needs', { skill: named(p.name, `#${p.skill}`), level: p.level })}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The Skills button in the equipment window, beside the Stats button. */
export function SkillsButton({ style, before }: { style: CSSProperties; before?: () => void }) {
  const open = usePlayerWindows((s) => s.skills.open);
  const on = usePlayerWindows((s) => s.modules.skills);
  useStrings();
  if (!on) return null;
  return (
    <button
      id="equipment-skills"
      type="button"
      aria-pressed={open}
      style={{ ...style, background: open ? theme.field : style.background }}
      onClick={() => {
        if (!open) before?.();
        toggleSkills();
      }}
    >
      {t('skills.ui.button')}
    </button>
  );
}

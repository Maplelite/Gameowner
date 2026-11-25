import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { t } from '../game/api.js';
import { dialogue, paintPortrait, useDialogue, type DialogueSpeaker } from '../game/dialogue.js';
import { HUD_HEIGHT } from './Hud.js';
import { safe, theme } from './theme.js';
import { PHONE_BODY, useTouchLayout } from './touch-layout.js';

/** How much larger than its own pixels the speaker's sprite is drawn: PC, then phone. */
const PORTRAIT_SCALE = { pc: 2, phone: 1.5 };

const button: CSSProperties = {
  minHeight: 32,
  padding: '6px 14px',
  font: `600 14px ${theme.readFont}`,
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const quiet: CSSProperties = {
  ...button,
  color: theme.text,
  background: 'transparent',
  border: `1px solid ${theme.edge}`,
};

/**
 * The speaker's own sprite, drawn larger beside the text (owner, dialogue-portraits:
 * MapleStory style; no extra art, it is the NPC as it looks in the world). Drawn again when
 * the speaker changes, and retried while the art loads.
 */
function Portrait({ speaker, scale }: { speaker: DialogueSpeaker; scale: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    setDrawn(false);
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const paint = () => {
      const c = canvas.current;
      if (!c) return;
      if (paintPortrait(c, speaker)) setDrawn(true);
      else if (++tries < 40) timer = setTimeout(paint, 250);
    };
    paint();
    return () => clearTimeout(timer);
  }, [speaker]);
  const size = 64 * scale;
  return (
    <canvas
      id="dialogue-portrait"
      ref={canvas}
      data-drawn={drawn ? '1' : '0'}
      width={64}
      height={64}
      style={{
        width: size,
        height: size,
        imageRendering: 'pixelated',
        background: 'rgba(255, 255, 255, 0.04)',
        border: `1px solid ${theme.line}`,
        borderRadius: 4,
      }}
    />
  );
}

/** The number box of an event's Input Number: a field and OK. */
function NumberInput({ min, max, initial }: { min: number; max: number; initial: number }) {
  const [value, setValue] = useState(String(initial));
  useEffect(() => setValue(String(initial)), [initial, min, max]);
  const ok = () => dialogue.submit(Number(value));
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <input
        id="dialogue-number"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') ok();
          e.stopPropagation();
        }}
        style={{
          width: 120,
          minHeight: 32,
          padding: '4px 8px',
          font: `14px ${theme.readFont}`,
          color: theme.text,
          background: 'rgba(255, 255, 255, 0.06)',
          border: `1px solid ${theme.edge}`,
          borderRadius: 4,
        }}
      />
      <button type="button" id="dialogue-ok" style={button} onClick={ok}>
        {t('events.ui.ok')}
      </button>
    </div>
  );
}

/**
 * The dialogue box (B6.6; design 2.12, events extend it in B6.8 and B6.9): the speaker's
 * sprite and name on the left, the page's text on the right, then the page's choices (an
 * NPC's role buttons), Next while pages are left, and Close. It does not take the keyboard:
 * the game's keys still work, and walking away ends the talk. Escape closes it. On a phone
 * it covers the bottom of the screen, under the player, and its text scrolls.
 */
export function DialogueBox() {
  const view = useDialogue((s) => s.view);
  const touch = useTouchLayout();
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dialogue.close('player');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);
  if (!view) return null;
  const page = view.pages[view.page] ?? { text: '', choices: [] };
  const more = view.page < view.pages.length - 1;
  if (page.narration) return <Narration text={page.text} />;
  const scale = touch ? PORTRAIT_SCALE.phone : PORTRAIT_SCALE.pc;
  // On a phone it covers the bottom (the touch controls are not needed while talking, as in
  // MapleStory's phone game), below the player, who stands in the middle of the screen.
  const place: CSSProperties = touch
    ? {
        bottom: safe.bottom,
        left: '50%',
        transform: 'translateX(-50%)',
        width: `min(720px, calc(100% - ${safe.left} - ${safe.right}))`,
        maxHeight: `calc(50% - ${safe.bottom} - 8px)`,
      }
    : {
        bottom: `calc(${safe.bottom} + ${HUD_HEIGHT + 56}px)`,
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'min(640px, calc(100% - 24px))',
        maxHeight: `calc(100% - ${safe.top} - ${safe.bottom} - ${HUD_HEIGHT + 56}px)`,
      };
  return (
    <div
      id="dialogue"
      role="dialog"
      aria-label={view.speaker?.name ?? 'Dialogue'}
      data-speaker={view.speaker?.entity ?? 0}
      data-page={view.page}
      data-pages={view.pages.length}
      style={{
        position: 'absolute',
        boxSizing: 'border-box',
        display: 'flex',
        gap: 14,
        padding: 12,
        color: theme.text,
        background: theme.panel,
        border: `1px solid ${theme.edge}`,
        borderRadius: 6,
        boxShadow: '0 6px 24px rgba(0, 0, 0, 0.45)',
        font: `14px ${theme.readFont}`,
        pointerEvents: 'auto',
        // Over the HUD, the touch controls and the quest tracker; under the game windows (5).
        zIndex: 4,
        ...place,
      }}
    >
      {view.speaker && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
            flex: 'none',
          }}
        >
          {view.speaker.entity !== 0 && <Portrait speaker={view.speaker} scale={scale} />}
          <b
            id="dialogue-name"
            style={{
              font: `600 13px ${theme.titleFont}`,
              color: theme.accent,
              textAlign: 'center',
            }}
          >
            {view.speaker.name}
          </b>
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0, flex: 1 }}>
        <p
          id="dialogue-text"
          style={{
            margin: 0,
            whiteSpace: 'pre-wrap',
            lineHeight: 1.45,
            flex: 1,
            ...PHONE_BODY,
          }}
        >
          {page.text}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
          {page.choices.map((c) => (
            <button
              key={c.id}
              type="button"
              className="dialogue-choice"
              data-choice={c.id}
              style={button}
              onClick={() => dialogue.choose(c.id)}
            >
              {c.label}
            </button>
          ))}
          {page.input && (
            <NumberInput min={page.input.min} max={page.input.max} initial={page.input.initial} />
          )}
          {page.choices.length === 0 && !page.input && (more || view.canContinue) && (
            <button type="button" style={button} onClick={() => dialogue.next()}>
              {t('npcs.ui.next')}
            </button>
          )}
          {view.page > 0 && (
            <button type="button" style={quiet} onClick={() => dialogue.back()}>
              {t('npcs.ui.back')}
            </button>
          )}
          <button
            type="button"
            id="dialogue-close"
            style={quiet}
            onClick={() => dialogue.close('player')}
          >
            {t('npcs.ui.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * A scene's words (owner, 20 November: "make it not in a normal text, make it larger and the
 * focus"): over the whole screen, the game and the HUD hidden, the words large in the middle on
 * a dark band so they read over any screen effect. A tap, a click, Enter or Space goes on.
 */
function Narration({ text }: { text: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') dialogue.next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div
      id="dialogue"
      role="dialog"
      aria-label="Story"
      data-narration=""
      onClick={() => dialogue.next()}
      style={{
        position: 'absolute',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        padding: `${safe.top} ${safe.right} ${safe.bottom} ${safe.left}`,
        cursor: 'pointer',
        pointerEvents: 'auto',
        // Over the HUD and every game window: the scene is all there is.
        zIndex: 20,
      }}
    >
      <p
        id="dialogue-text"
        style={{
          margin: 0,
          maxWidth: 'min(900px, 86vw)',
          padding: '18px 28px',
          background: 'rgba(8, 10, 16, 0.55)',
          borderRadius: 8,
          color: '#f5ead2',
          font: `clamp(20px, 3.4vmin, 36px) ${theme.readFont}`,
          lineHeight: 1.5,
          textAlign: 'center',
          whiteSpace: 'pre-wrap',
          textShadow: '0 2px 6px rgba(0, 0, 0, 0.9)',
        }}
      >
        {text}
      </p>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { DEFAULT_QUEST_ARROW, QUEST_ARROW_CSS, questArrowPath } from '@mmorpg/shared';

/**
 * How the quest arrow will look in the game, from the settings as they are being edited
 * (owner, 7 November): it circles a stand-in for the character, at its distance and size,
 * in its colour, shape and opacity, pulsing and outlined as set. The game draws it from the
 * same shapes.
 */
export function QuestArrowPreview({ draft }: { draft: Record<string, unknown> }) {
  const pick = <T,>(key: string, fallback: T): T => (draft[key] ?? fallback) as T;
  const look = {
    color: pick('pointerColor', DEFAULT_QUEST_ARROW.color),
    shape: pick('pointerShape', DEFAULT_QUEST_ARROW.shape),
    size: pick('pointerSize', DEFAULT_QUEST_ARROW.size),
    opacity: pick('pointerOpacity', DEFAULT_QUEST_ARROW.opacity),
    distance: pick('pointerDistance', DEFAULT_QUEST_ARROW.distance),
    pulse: pick('pointerPulse', DEFAULT_QUEST_ARROW.pulse),
    outline: pick('pointerOutline', DEFAULT_QUEST_ARROW.outline),
  };
  const on = pick('pointer', true);
  // It goes slowly round, as it would while the player walks about.
  const [angle, setAngle] = useState(-30);
  useEffect(() => {
    const timer = setInterval(() => setAngle((a) => (a + 3) % 360), 50);
    return () => clearInterval(timer);
  }, []);
  const box = Math.max(180, (look.distance + look.size) * 2 + 20);
  const rad = (angle * Math.PI) / 180;
  const x = box / 2 + Math.cos(rad) * look.distance;
  const y = box / 2 + Math.sin(rad) * look.distance;
  return (
    <figure className="arrow-preview" aria-label="Quest arrow preview">
      <style>{QUEST_ARROW_CSS}</style>
      <div className="arrow-preview-stage" style={{ width: box, height: box }}>
        <span className="arrow-preview-player" aria-hidden="true" />
        <span
          className="arrow-preview-ring"
          aria-hidden="true"
          style={{ width: look.distance * 2, height: look.distance * 2 }}
        />
        {on && (
          <div
            id="quest-arrow-preview"
            data-shape={look.shape}
            style={{
              position: 'absolute',
              left: x - look.size / 2,
              top: y - look.size / 2,
              width: look.size,
              height: look.size,
              opacity: look.opacity,
              transform: `rotate(${angle}deg)`,
              filter: look.outline
                ? 'drop-shadow(0 0 1px rgba(0, 0, 0, 0.9)) drop-shadow(0 1px 1px rgba(0, 0, 0, 0.8))'
                : 'none',
            }}
          >
            <div
              style={{
                width: '100%',
                height: '100%',
                background: look.color,
                clipPath: questArrowPath(look.shape),
                animation: look.pulse ? 'quest-arrow-pulse 1.2s ease-in-out infinite' : 'none',
              }}
            />
          </div>
        )}
      </div>
      <figcaption className="muted">
        {on ? 'How the quest arrow looks in the game.' : 'The quest arrow is turned off.'}
      </figcaption>
    </figure>
  );
}

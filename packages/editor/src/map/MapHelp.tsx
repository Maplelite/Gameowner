import { useEffect } from 'react';
import { TOOLS, TOOL_LOOKS } from './tools.js';

const SEEN_KEY = 'map-editor-help-seen';

/** Whether the person has dismissed the first-time help. Safe when storage is blocked. */
export function helpSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberHelpSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Storage is blocked: the help shows again next time, which is harmless.
  }
}

function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose(): void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal" role="presentation" onClick={onClose}>
      <div
        className="modal-card map-help"
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        {children}
        <button type="button" className="primary" onClick={onClose}>
          Got it
        </button>
      </div>
    </div>
  );
}

/** A short guide to the map editor, shown the first time and from the "?" button. */
export function MapHelp({ onClose }: { onClose(): void }) {
  return (
    <section className="map-help-inline" aria-label="How to use the map editor">
      <h3>How to use the map editor</h3>
      <ol>
        <li>Pick a tool in the toolbar, or press its key.</li>
        <li>Pick a tile in the Tiles palette, then click or drag on the map to paint.</li>
        <li>Use the Paint layer list to choose the layer you paint on.</li>
        <li>
          Place NPCs, events, objects and portals with their tools. The list on the right shows
          everything placed; click a row to find it.
        </li>
        <li>Right-drag moves the map and the wheel zooms.</li>
        <li>Press Save often. Saving makes a draft that players do not see yet.</li>
        <li>When you are ready, press Publish so players see it.</li>
      </ol>
      <p className="hint">Press ? at any time for the list of keyboard shortcuts.</p>
      <button type="button" className="small" onClick={onClose}>
        Got it
      </button>
    </section>
  );
}

/** Every key the editor answers to. */
export function ShortcutList({ onClose }: { onClose(): void }) {
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose}>
      <h3>Tools</h3>
      <ul className="shortcut-list">
        {TOOLS.map((t) => (
          <li key={t.id}>
            <kbd>{t.key.toUpperCase()}</kbd> {TOOL_LOOKS[t.id].icon} {t.label}
          </li>
        ))}
      </ul>
      <h3>Editing</h3>
      <ul className="shortcut-list">
        <li>
          <kbd>Ctrl+S</kbd> Save
        </li>
        <li>
          <kbd>Ctrl+Z</kbd> Undo
        </li>
        <li>
          <kbd>Ctrl+Y</kbd> Redo
        </li>
        <li>
          <kbd>Ctrl+C</kbd> Copy the selection
        </li>
        <li>
          <kbd>Ctrl+V</kbd> Paste at the pointer
        </li>
        <li>
          <kbd>Delete</kbd> Remove the picked event, NPC or path point
        </li>
        <li>
          <kbd>?</kbd> Show this list
        </li>
        <li>
          <kbd>Esc</kbd> Close a panel
        </li>
      </ul>
    </Dialog>
  );
}

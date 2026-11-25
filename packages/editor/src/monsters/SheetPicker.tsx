import { useEffect, useState } from 'react';
import { loadManifest, MobPicture } from './MonstersTab.js';

/**
 * The monster sheets of the game as pictures (`lpc-monsters/monsters.json`): a click sets the
 * look `sheet:<name>`. Used where a creature that is not a monster gets a sheet (an NPC).
 */
export function SheetPicker({
  value,
  label,
  disabled,
  onPick,
}: {
  /** The look now (`sheet:<name>` marks one). */
  value: string;
  label: string;
  disabled: boolean;
  onPick(look: string): void;
}) {
  const [sheets, setSheets] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void loadManifest().then((m) => live && setSheets(Object.keys(m).sort()));
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="mob-sheets" role="listbox" aria-label={label}>
      {sheets.map((s) => (
        <button
          key={s}
          type="button"
          role="option"
          title={s}
          aria-selected={value === `sheet:${s}`}
          disabled={disabled}
          onClick={() => onPick(`sheet:${s}`)}
        >
          <MobPicture sprite={`sheet:${s}`} size={44} />
          <span>{s}</span>
        </button>
      ))}
    </div>
  );
}

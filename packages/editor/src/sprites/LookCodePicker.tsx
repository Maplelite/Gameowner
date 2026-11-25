import { useState } from 'react';
import { PartPicker } from './PartPicker.js';
import { bodyNeutralPart, bodyTypesOfIndex, putInLookCode, useLpcLibrary } from './lpc-art.js';

/**
 * Finds LPC art for a look written as text (an NPC's or a monster's `layer=part@palette`
 * words): search the whole set, see it on a body, and put it in the code.
 */
export function LookCodePicker({ code, onChange }: { code: string; onChange(code: string): void }) {
  const lpc = useLpcLibrary();
  const [open, setOpen] = useState(false);
  if (!lpc) return null;
  if (!open) {
    return (
      <button type="button" className="small" onClick={() => setOpen(true)}>
        Find art to add
      </button>
    );
  }
  return (
    <div className="item-art-finder">
      <PartPicker
        library={lpc}
        bodyTypes={bodyTypesOfIndex(lpc.manifest)}
        label="Find art for the look"
        onUse={(id, palette) => {
          const part = lpc.manifest.parts[id]!;
          // The child body is for looks only: its parts keep their body type, the rest
          // are fitted to whoever the look is drawn on.
          const named = lpc.manifest.bodyTypes?.[part.bodyType]?.npcOnly ? id : bodyNeutralPart(id);
          onChange(putInLookCode(code, part.slot, named, palette));
          setOpen(false);
        }}
      />
      <button type="button" className="small" onClick={() => setOpen(false)}>
        Close the finder
      </button>
    </div>
  );
}

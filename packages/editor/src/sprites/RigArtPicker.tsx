import { useEffect, useMemo, useState } from 'react';
import { PAPERDOLL_LAYERS, type PaperdollLayer } from '@mmorpg/render-core';
import { heroKeyOf, heroPartIds, partPicture, useHeroesLibrary } from './hero-art.js';

/**
 * Picking the art an item wears from the character rig: a layer, then one of the parts the
 * rig draws on it, shown as the picture the game's bag draws. The rig's parts are the same on
 * every body (its outfits are drawn for all of them), so one part serves every character.
 */
export function RigArtPicker({
  layer: initialLayer = 'torso',
  part: initialPart = '',
  onUse,
  label = 'Find art',
}: {
  layer?: PaperdollLayer;
  part?: string;
  /** The layer and the part chosen for it. */
  onUse(layer: PaperdollLayer, part: string): void;
  label?: string;
}) {
  const library = useHeroesLibrary();
  const [layer, setLayer] = useState<PaperdollLayer>(initialLayer);
  const [chosen, setChosen] = useState(initialPart);
  const [picture, setPicture] = useState<string>();
  const parts = useMemo(
    () => (library ? heroPartIds(library.manifest, layer) : []),
    [library, layer],
  );
  const layers = useMemo(
    () =>
      PAPERDOLL_LAYERS.filter(
        (l) => library !== undefined && (library === null || library.partsFor(l).length > 0),
      ),
    [library],
  );

  useEffect(() => {
    let live = true;
    setPicture(undefined);
    if (library && chosen) {
      void partPicture(library, chosen).then((url) => live && setPicture(url));
    }
    return () => {
      live = false;
    };
  }, [library, chosen]);

  if (library === null) {
    return <p className="error">The character sprites are missing. Run pnpm heroes:build.</p>;
  }
  return (
    <section className="part-picker" aria-label={label}>
      <div className="art-row">
        <label className="inline">
          Layer
          <select
            aria-label="Art layer"
            value={layer}
            onChange={(e) => {
              setLayer(e.target.value as PaperdollLayer);
              setChosen('');
            }}
          >
            {layers.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          Part
          <select aria-label="Art part" value={chosen} onChange={(e) => setChosen(e.target.value)}>
            <option value="">none</option>
            {parts.map((p) => (
              <option key={p} value={p}>
                {heroKeyOf(p)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {parts.length === 0 && <p className="muted">The rig draws nothing on this layer.</p>}
      {chosen && (
        <div className="part-chosen">
          <div className="part-preview" aria-label="Part preview">
            {picture ? (
              <img
                src={picture}
                alt=""
                width={64}
                height={64}
                style={{ imageRendering: 'pixelated' }}
              />
            ) : (
              <span className="muted">Loading…</span>
            )}
          </div>
          <div className="art-row">
            <code>{chosen}</code>
            <button type="button" onClick={() => onUse(layer, chosen)}>
              Use this part
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

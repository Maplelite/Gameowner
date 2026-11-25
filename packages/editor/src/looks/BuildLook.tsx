import { useEffect, useState } from 'react';
import {
  codeToLook,
  concretePart,
  lookToCode,
  neutralPart,
  type BuilderLook,
  type LpcLibrary,
} from '@mmorpg/render-core';
import { editorApi, errorText } from '../api.js';
import { useStrings } from '../events/DialogText.js';
import { bodyTypesOfIndex, creationBodyTypes, useLpcLibrary } from '../sprites/lpc-art.js';
import { fitForSave, loadedBareLook, LookBuilder } from './LookBuilder.js';
import {
  codeOf,
  LOOK_TYPE,
  refreshSavedLooks,
  useSavedLooks,
  type SavedLook,
} from './saved-looks.js';
import { savedLookKey } from '@mmorpg/shared';

/** A saved look as the builder holds it. */
export const builderLookOf = (saved: Pick<SavedLook, 'body_type' | 'layers'>): BuilderLook => ({
  bodyType: saved.body_type,
  layers: Object.fromEntries(
    saved.layers.map((l) => [
      l.layer,
      { part: l.part, ...(l.palette ? { palette: l.palette } : {}) },
    ]),
  ) as BuilderLook['layers'],
});

/** The row a look is saved as. */
export const rowOfLook = (key: string, name: string, look: BuilderLook) => ({
  key,
  name,
  body_type: look.bodyType,
  layers: Object.entries(look.layers).map(([layer, w]) => ({
    layer,
    part: w!.part,
    palette: w!.palette ?? '',
  })),
});

/**
 * Saves a look as a new named look (a draft row), returning once it is stored. A part that
 * does not fit the look's body type is left out of the row.
 */
export async function saveNewLook(
  library: LpcLibrary,
  key: string,
  name: string,
  look: BuilderLook,
  put: (key: string, text: string) => Promise<void>,
): Promise<void> {
  const nameKey = name.trim() ? `paperdoll.look.${key}.name` : '';
  if (nameKey) await put(nameKey, name.trim());
  await editorApi.put(`/content/${LOOK_TYPE}/${key}`, {
    row: rowOfLook(key, nameKey, await fitForSave(library, look)),
    revision: 0,
  });
  await refreshSavedLooks();
}

const KEY = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * "Build look" for a look written as text (an NPC's or a monster's `sprite`): opens the
 * builder on it, and hands back either the typed code, or a saved look's name
 * (`look:<key>`) after saving what was built under that name. A saved look can also be
 * picked straight from the list. The typed code field stays where it was.
 */
export function BuildLookButton({
  sprite,
  onChange,
  disabled,
}: {
  sprite: string;
  onChange(sprite: string): void;
  disabled?: boolean;
}) {
  const library = useLpcLibrary();
  const saved = useSavedLooks();
  const strings = useStrings();
  const [open, setOpen] = useState(false);
  const [built, setBuilt] = useState<BuilderLook | null>(null);
  const [start, setStart] = useState<BuilderLook | null>(null);
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  // Opened once per click: the sprite text changing later must not reset the builder. A
  // look with nothing yet starts on a body and head, which wait for the art's parts to load.
  useEffect(() => {
    if (!open || !library) return;
    let live = true;
    const asKey = savedLookKey(sprite);
    const row = asKey ? saved.get(asKey) : undefined;
    const read = codeToLook(sprite);
    const first =
      row !== undefined
        ? Promise.resolve(builderLookOf(row))
        : 'look' in read && Object.keys(read.look.layers).length > 0
          ? Promise.resolve(read.look)
          : loadedBareLook(library, 'male');
    void first.then((look) => live && setStart(look));
    return () => {
      live = false;
    };
  }, [open, library]);

  if (!library) return null;
  const savedKey = savedLookKey(sprite);
  return (
    <div className="build-look">
      <div className="art-row">
        <label className="inline">
          Saved look
          <select
            aria-label="Pick a saved look"
            value={savedKey && saved.has(savedKey) ? savedKey : ''}
            disabled={disabled}
            onChange={(e) => e.target.value && onChange(`look:${e.target.value}`)}
          >
            <option value="">none picked</option>
            {[...saved.values()].map((l) => (
              <option key={l.key} value={l.key}>
                {(l.name && strings.textOf(l.name)) || l.key}
              </option>
            ))}
          </select>
        </label>
        {!open && (
          <button
            type="button"
            className="small"
            onClick={() => (setBuilt(null), setStart(null), setOpen(true))}
          >
            Build look
          </button>
        )}
      </div>
      {open && start && (
        <div className="item-art-finder">
          <LookBuilder
            library={library}
            start={start}
            onChange={setBuilt}
            canEdit={!disabled}
            bodyTypes={bodyTypesOfIndex(library.manifest)}
            playerBodyTypes={creationBodyTypes(library.manifest)}
          />
          <div className="art-row">
            <button
              type="button"
              className="small primary"
              disabled={disabled}
              onClick={() => {
                // The code leaves out a part that does not fit the body type.
                void fitForSave(library, built ?? start).then((fit) => {
                  onChange(lookToCode(fit));
                  setOpen(false);
                });
              }}
            >
              Use this look as typed code
            </button>
            <label className="inline">
              Save as
              <input
                aria-label="New saved look key"
                value={key}
                placeholder="key, such as town-guard"
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <label className="inline">
              Name
              <input
                aria-label="New saved look name"
                value={name}
                placeholder="for the list"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="small"
              disabled={disabled || !KEY.test(key)}
              onClick={() => {
                const look = built ?? start;
                void saveNewLook(library, key, name, look, strings.put)
                  .then(() => {
                    onChange(`look:${key}`);
                    setOpen(false);
                    setMessage(null);
                  })
                  .catch((err: unknown) => setMessage(errorText(err)));
              }}
            >
              Save as a named look and use it
            </button>
            <button type="button" className="small" onClick={() => setOpen(false)}>
              Close the builder
            </button>
          </div>
          {message && (
            <p className="error" role="alert">
              {message}
            </p>
          )}
        </div>
      )}
      {savedKey && (
        <p className="hint">
          {saved.has(savedKey) ? (
            <>
              Uses the saved look <code>{savedKey}</code>:{' '}
              <code>{codeOf(saved.get(savedKey)!)}</code>
            </>
          ) : (
            <>
              There is no saved look named <code>{savedKey}</code> yet: the game draws a stand-in.
            </>
          )}
        </p>
      )}
    </div>
  );
}

interface ItemLookPart {
  layer: string;
  part: string;
  palette: string;
}

/**
 * The parts an item keeps after the builder: the builder's layers (the body and head only
 * when the item already had them, as a costume's head does), and the item's own entries the
 * builder cannot hold: an empty part, which empties a layer (a helmet over hair), stays
 * unless a part was chosen for that layer.
 */
export function mergeItemLook(original: ItemLookPart[], final: BuilderLook): ItemLookPart[] {
  const had = new Set(original.filter((l) => l.part).map((l) => l.layer));
  const out = Object.entries(final.layers)
    .filter(([layer]) => (layer !== 'body' && layer !== 'head') || had.has(layer))
    .map(([layer, w]) => ({
      layer,
      part: neutralPart(concretePart(w!.part, final.bodyType)),
      palette: w!.palette ?? '',
    }));
  const taken = new Set(out.map((l) => l.layer));
  for (const l of original) {
    if (!l.part && !taken.has(l.layer)) out.push({ layer: l.layer, part: '', palette: l.palette });
  }
  return out;
}

/** The item's parts on a bare character, to see them on (empty parts have nothing to show). */
export function itemStartLook(base: BuilderLook, original: ItemLookPart[]): BuilderLook {
  const layers = { ...base.layers };
  for (const l of original) {
    if (!l.part) continue;
    layers[l.layer as 'torso'] = {
      part: neutralPart(l.part),
      ...(l.palette ? { palette: l.palette } : {}),
    };
  }
  return { ...base, layers };
}

/**
 * "Build look" for an item's art: the builder opens with the item's parts on a bare
 * character (the body and head are only there to see them on). Applying writes back the
 * parts worn, for any body type; the body and head are left out unless the item had them,
 * and the item's empty-part entries stay. A saved look's parts can be loaded first, to make
 * an item or a costume preview from a look.
 */
export function BuildItemLookButton({
  look,
  onApply,
  disabled,
}: {
  look: ItemLookPart[];
  onApply(look: ItemLookPart[]): void;
  disabled?: boolean;
}) {
  const library = useLpcLibrary();
  const saved = useSavedLooks();
  const [open, setOpen] = useState(false);
  const [built, setBuilt] = useState<BuilderLook | null>(null);
  const [start, setStart] = useState<BuilderLook | null>(null);
  const [from, setFrom] = useState('');
  const [round, setRound] = useState(0);

  // The item's parts are read when the builder opens, or a saved look is loaded.
  useEffect(() => {
    if (!open || !library) return;
    let live = true;
    const source = from ? saved.get(from) : undefined;
    const first = source
      ? Promise.resolve(builderLookOf(source))
      : loadedBareLook(library, 'male').then((base) => itemStartLook(base, look));
    void first.then((l) => live && setStart(l));
    return () => {
      live = false;
    };
  }, [open, library, from, round]);

  if (!library) return null;
  return (
    <div className="build-look">
      {!open ? (
        <button
          type="button"
          className="small"
          onClick={() => (setBuilt(null), setStart(null), setOpen(true))}
        >
          Build look
        </button>
      ) : (
        start && (
          <div className="item-art-finder">
            <label className="inline">
              Start from a saved look
              <select
                aria-label="Start from a saved look"
                value={from}
                onChange={(e) => (
                  setFrom(e.target.value),
                  setBuilt(null),
                  setStart(null),
                  setRound((n) => n + 1)
                )}
              >
                <option value="">the item as it is</option>
                {[...saved.values()].map((l) => (
                  <option key={l.key} value={l.key}>
                    {l.key}
                  </option>
                ))}
              </select>
            </label>
            <LookBuilder
              key={`${from}:${round}`}
              library={library}
              start={start}
              onChange={setBuilt}
              canEdit={!disabled}
              bodyTypes={bodyTypesOfIndex(library.manifest)}
              playerBodyTypes={creationBodyTypes(library.manifest)}
            />
            <p className="hint">
              The body and head are only there to see the item on; they are not saved with it.
            </p>
            <div className="art-row">
              <button
                type="button"
                className="small primary"
                disabled={disabled}
                onClick={() => {
                  void fitForSave(library, built ?? start).then((fit) => {
                    onApply(mergeItemLook(look, fit));
                    setOpen(false);
                  });
                }}
              >
                Use these parts for the item
              </button>
              <button type="button" className="small" onClick={() => setOpen(false)}>
                Close the builder
              </button>
            </div>
          </div>
        )
      )}
    </div>
  );
}

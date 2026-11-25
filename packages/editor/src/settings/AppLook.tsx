import { useEffect, useState } from 'react';
import type { LibraryAsset } from '@mmorpg/module-editor';
import {
  FALLBACK_COLOURS,
  ICON_PROBLEMS,
  iconProblem,
  MASKABLE_SCALE,
  shortNameOf,
} from '@mmorpg/module-editor/app-icon';
import { editorApi, errorText } from '../api.js';

type Values = Record<string, unknown>;
type Picture = Pick<LibraryAsset, 'hash' | 'name' | 'mime' | 'width' | 'height'>;

/** The settings this panel owns: the generic form leaves them out. */
export const APP_KEYS = new Set([
  'appName',
  'appShortName',
  'appIcon',
  'appThemeColour',
  'appBackgroundColour',
]);

const DEFAULT_ICON = '/api/editor/app/default-icon.png';

/** A picture that cannot be the icon, as a message; undefined when it can. */
export function pictureProblem(p: Picture): string | undefined {
  if (p.mime !== 'image/png' || p.width === null || p.height === null) {
    return 'The icon picture must be a PNG.';
  }
  const problem = iconProblem(p.width, p.height);
  return problem && ICON_PROBLEMS[problem];
}

/** The game's name and the UI theme's dark colours, which the apps follow until set. */
function useFollowed() {
  const [followed, setFollowed] = useState({
    game: 'KichiCreator',
    ...FALLBACK_COLOURS,
  });
  useEffect(() => {
    const json = (path: string) => fetch(path).then((r) => (r.ok ? r.json() : Promise.reject()));
    void json('/api/accounts/sign-up')
      .then((s: { game?: string }) => s.game && setFollowed((f) => ({ ...f, game: s.game! })))
      .catch(() => undefined);
    void json('/api/themes/theme')
      .then(
        (p: {
          chosen: string;
          themes: { id: string; dark: { panel: string; field: string } }[];
        }) => {
          const dark = p.themes.find((t) => t.id === p.chosen)?.dark;
          if (dark) {
            setFollowed((f) => ({ ...f, themeColour: dark.field, backgroundColour: dark.panel }));
          }
        },
      )
      .catch(() => undefined);
  }, []);
  return followed;
}

/**
 * The app's name, icon picture and colours (B9.3), with a live preview of what a phone's
 * home screen and the opening splash will show. The icon is picked from the asset library:
 * a square PNG at least 512 pixels wide; one that is not says why and is not taken.
 */
export function AppLook({ draft, onChange }: { draft: Values; onChange(next: Values): void }) {
  const followed = useFollowed();
  const text = (key: string) => String(draft[key] ?? '');
  const set = (key: string, value: string) => onChange({ ...draft, [key]: value });
  const [assets, setAssets] = useState<Picture[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const hash = text('appIcon');
  const [current, setCurrent] = useState<Picture | null>(null);

  useEffect(() => {
    if (!picking && assets && (!hash || current?.hash === hash)) return;
    editorApi
      .get<{ assets: Picture[] }>('/assets?kind=image')
      .then((r) => {
        setAssets(r.assets);
        setCurrent(r.assets.find((a) => a.hash === hash) ?? null);
      })
      .catch((err: unknown) => setMessage(errorText(err)));
  }, [picking, hash]);

  const colour = (key: 'appThemeColour' | 'appBackgroundColour', followedValue: string) => {
    const own = text(key);
    return own || followedValue;
  };
  const themeColour = colour('appThemeColour', followed.themeColour);
  const backgroundColour = colour('appBackgroundColour', followed.backgroundColour);
  const picture = hash ? `/assets/${hash}.png` : DEFAULT_ICON;
  const name = text('appName') || followed.game;
  const short = text('appShortName') || shortNameOf(name);

  const pick = (asset: Picture) => {
    const problem = pictureProblem(asset);
    setMessage(problem ?? null);
    if (problem) return;
    setCurrent(asset);
    setPicking(false);
    set('appIcon', asset.hash);
  };

  const colourField = (
    key: 'appThemeColour' | 'appBackgroundColour',
    label: string,
    followedValue: string,
  ) => {
    const follows = text(key) === '';
    return (
      <div className="app-colour" data-colour={key}>
        <label>
          {label}
          <input
            type="color"
            aria-label={label}
            value={colour(key, followedValue)}
            onChange={(e) => set(key, e.target.value)}
          />
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={follows}
            onChange={(e) => set(key, e.target.checked ? '' : followedValue)}
          />{' '}
          Follow the UI theme
        </label>
      </div>
    );
  };

  const tile = (shape: 'round' | 'square', id: string) => (
    <figure className="app-tile" data-shape={shape} id={id}>
      <div
        className="app-tile-icon"
        style={{ background: backgroundColour, borderRadius: shape === 'round' ? '50%' : '22%' }}
      >
        <img
          src={picture}
          alt=""
          style={{ width: `${MASKABLE_SCALE * 100}%`, height: `${MASKABLE_SCALE * 100}%` }}
        />
      </div>
      <figcaption>{shape === 'round' ? 'Round mask' : 'Square mask'}</figcaption>
    </figure>
  );

  return (
    <section className="app-look" aria-label="Phone app" data-icon={hash || 'default'}>
      <h3>Phone app</h3>
      <p className="hint">
        What the game and the editor are called and look like once installed from a phone&apos;s
        browser. Empty names use the game&apos;s name.
      </p>
      <div className="setting" data-setting="appName">
        <label>
          App name
          <input
            type="text"
            maxLength={45}
            placeholder={followed.game}
            value={text('appName')}
            onChange={(e) => set('appName', e.target.value)}
          />
        </label>
      </div>
      <div className="setting" data-setting="appShortName">
        <label>
          Short name (under the icon, up to 12 letters)
          <input
            type="text"
            maxLength={12}
            placeholder={short}
            value={text('appShortName')}
            onChange={(e) => set('appShortName', e.target.value)}
          />
        </label>
      </div>
      <div className="setting" data-setting="appIcon">
        <span className="field-label">Icon picture</span>
        <div className="actions">
          <button id="app-icon-pick" type="button" onClick={() => setPicking(!picking)}>
            {picking ? 'Close the library' : 'Pick from the asset library…'}
          </button>
          {hash && (
            <button type="button" onClick={() => (setCurrent(null), set('appIcon', ''))}>
              Use the default icon
            </button>
          )}
        </div>
        {hash && current && (
          <span className="ok" id="app-icon-check" role="status">
            ✓ {current.name}: {current.width} × {current.height}, square
          </span>
        )}
        {!hash && <span className="muted">The default icon, from the credited item art.</span>}
        {message && (
          <span className="error" id="app-icon-problem" role="alert">
            {message}
          </span>
        )}
        {picking && (
          <ul className="app-icon-library" aria-label="Pictures in the asset library">
            {(assets ?? []).map((a) => {
              const problem = pictureProblem(a);
              return (
                <li key={a.hash}>
                  <button
                    type="button"
                    className={problem ? 'type disabled' : 'type'}
                    data-asset={a.hash}
                    data-ok={problem ? 'no' : 'yes'}
                    title={problem ?? `${a.width} × ${a.height}`}
                    onClick={() => pick(a)}
                  >
                    <img
                      src={`/assets/${a.hash}.${a.mime === 'image/png' ? 'png' : a.mime === 'image/webp' ? 'webp' : 'jpg'}`}
                      alt=""
                    />
                    <span>{a.name}</span>
                    <span className="muted">
                      {a.width ?? '?'} × {a.height ?? '?'}
                    </span>
                  </button>
                </li>
              );
            })}
            {assets?.length === 0 && (
              <li className="muted">No pictures yet: add some in the Resource manager.</li>
            )}
          </ul>
        )}
      </div>
      {colourField('appThemeColour', 'Bar colour', followed.themeColour)}
      {colourField('appBackgroundColour', 'Splash colour', followed.backgroundColour)}
      <figure className="app-preview" aria-label="Home screen icon and splash preview">
        <div className="app-preview-icons">
          {tile('round', 'app-preview-round')}
          {tile('square', 'app-preview-square')}
        </div>
        <figure
          className="app-splash"
          id="app-preview-splash"
          data-bar={themeColour}
          data-background={backgroundColour}
        >
          <div className="app-splash-bar" style={{ background: themeColour }} />
          <div className="app-splash-body" style={{ background: backgroundColour }}>
            <img src={picture} alt="" />
            <span>{name}</span>
          </div>
          <figcaption>Opening splash ({short} on the home screen)</figcaption>
        </figure>
      </figure>
    </section>
  );
}

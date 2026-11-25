import { useEffect, useSyncExternalStore } from 'react';
import { Download, Share, X } from 'lucide-react';
import { dismissInstall, installApp, offerShown, useInstallOffer } from '../pwa/index.js';
import { t } from '../game/api.js';
import { theme } from './theme.js';

const button: React.CSSProperties = {
  minHeight: 36,
  padding: '4px 12px',
  display: 'inline-flex',
  gap: 6,
  alignItems: 'center',
  font: `600 14px ${theme.readFont}`,
  color: theme.buttonText,
  background: theme.button,
  border: `1px solid ${theme.buttonEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const card: React.CSSProperties = {
  display: 'flex',
  gap: 10,
  alignItems: 'flex-start',
  padding: '8px 10px',
  font: `13px ${theme.readFont}`,
  color: theme.text,
  background: theme.panel,
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
};

/**
 * Installing the game as an app (B9.3): an Install button where the browser has a prompt
 * (Android Chrome, Edge, desktop Chrome), and on an iPhone or iPad, which has none, a card
 * with the two steps. Never inside an installed app. On the login screen it is dismissable
 * and stays dismissed; in the settings window (`always`) it is there to be found.
 */
const SHORT = '(max-height: 500px)';
const watchShort = (fn: () => void) => {
  const q = window.matchMedia(SHORT);
  q.addEventListener('change', fn);
  return () => q.removeEventListener('change', fn);
};

export function InstallOffer({ always = false }: { always?: boolean }) {
  const offer = useInstallOffer(always);
  // A phone held sideways has no room under the form: the offer sits in the corner instead.
  const short = useSyncExternalStore(watchShort, () => window.matchMedia(SHORT).matches);
  const shownNow = !always && offer !== null;
  useEffect(() => {
    // Shown once: the next visit does not offer it again (the settings window still does).
    if (shownNow) offerShown();
  }, [shownNow]);
  if (!offer) return null;
  // On the login screen it sits at the foot of the screen, clear of the form, which is
  // taller than a phone held sideways; in the settings window it is part of the window.
  const place: React.CSSProperties = always
    ? { margin: '0 10px 8px' }
    : short
      ? {
          position: 'absolute',
          right: 'max(8px, var(--safe-right, 0px))',
          bottom: 'max(8px, var(--safe-bottom))',
          width: 200,
          boxSizing: 'border-box',
          fontSize: 12,
          zIndex: 4,
        }
      : {
          position: 'absolute',
          left: '50%',
          bottom: 'max(8px, var(--safe-bottom))',
          transform: 'translateX(-50%)',
          width: 'min(420px, calc(100% - 24px))',
          boxSizing: 'border-box',
          zIndex: 4,
        };
  const dismiss = always ? null : (
    <button
      id="install-dismiss"
      type="button"
      aria-label={t('core.install.dismiss')}
      title={t('core.install.dismiss')}
      style={{ ...button, minHeight: 28, padding: 2, border: 'none', background: 'transparent' }}
      onClick={dismissInstall}
    >
      <X aria-hidden size={16} />
    </button>
  );
  if (offer === 'button') {
    return (
      <div
        id="install-offer"
        data-offer="button"
        style={{ ...card, ...place, alignItems: 'center' }}
      >
        <button id="install-button" type="button" style={button} onClick={() => void installApp()}>
          <Download aria-hidden size={16} />
          {t('core.install.button')}
        </button>
        {dismiss}
      </div>
    );
  }
  return (
    <div id="install-card" role="note" data-offer="ios-steps" style={{ ...card, ...place }}>
      <div style={{ flex: '1 1 auto' }}>
        <strong>{t('core.install.ios.title')}</strong>
        <ol style={{ margin: '4px 0 0', paddingLeft: 20 }}>
          <li>
            {t('core.install.ios.step1')}{' '}
            <Share aria-label="Share" size={14} style={{ verticalAlign: '-2px' }} />
          </li>
          <li>{t('core.install.ios.step2')}</li>
        </ol>
      </div>
      {dismiss}
    </div>
  );
}

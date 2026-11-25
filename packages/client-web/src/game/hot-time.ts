import { create } from 'zustand';
import { NO_HOT_TIME, type HotTimeClient, type HotTimeView } from '@mmorpg/module-hot-time/client';

/**
 * Hot time on the HUD (owner, 18 November): what is on now, and a banner for a while when one
 * starts or ends (`banner` is 'start' or 'end' until `bannerUntil`).
 */
export const useHotTime = create<{
  view: HotTimeView;
  offset: number;
  banner: '' | 'start' | 'end';
  bannerUntil: number;
}>(() => ({ view: NO_HOT_TIME, offset: 0, banner: '', bannerUntil: 0 }));

/** How long the start and end banners show. */
export const BANNER_MS = 10_000;

export class HotTime {
  private stop: (() => void) | undefined;
  use(client: HotTimeClient | undefined): void {
    this.stop?.();
    this.stop = undefined;
    useHotTime.setState({ view: client?.view ?? NO_HOT_TIME, banner: '', bannerUntil: 0 });
    if (!client) return;
    this.stop = client.onState((view) => {
      const change = view.change === 'start' || view.change === 'end' ? view.change : '';
      useHotTime.setState({
        view,
        offset: client.offset,
        ...(change ? { banner: change, bannerUntil: Date.now() + BANNER_MS } : {}),
      });
    });
  }
  reset(): void {
    this.use(undefined);
  }
}

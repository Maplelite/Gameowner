import { useEffect, useState } from 'react';

/**
 * Whether the editor runs on a touch screen (a phone or a tablet: the owner's iPad Pro 13 and
 * Galaxy S25 Ultra, 19 November). The map editor then lays itself out for fingers: the map
 * fills the screen, the tools sit in a rail, the panels slide in from the right. A mouse keeps
 * the desktop layout.
 */
export const TOUCH_QUERY = '(pointer: coarse)';

export function isTouch(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(TOUCH_QUERY).matches;
}

export function useTouch(): boolean {
  const [touch, setTouch] = useState(isTouch);
  useEffect(() => {
    const mq = window.matchMedia?.(TOUCH_QUERY);
    if (!mq) return;
    const on = () => setTouch(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return touch;
}

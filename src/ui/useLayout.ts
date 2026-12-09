import { useEffect, useState } from 'react';

export type Layout = 'mobile' | 'desktop';

function detect(): Layout {
  const forced = localStorage.getItem('layout');
  if (forced === 'mobile' || forced === 'desktop') return forced;
  const coarse = matchMedia('(pointer: coarse)').matches;
  return innerWidth < 900 || (coarse && Math.min(innerWidth, innerHeight) < 820) ? 'mobile' : 'desktop';
}

/** Phone and PC get different screens (not just a stretched layout). */
export function useLayout(): [Layout, (l: Layout | 'auto') => void] {
  const [layout, setLayout] = useState<Layout>(detect);
  useEffect(() => {
    const on = () => setLayout(detect());
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  const force = (l: Layout | 'auto') => {
    if (l === 'auto') localStorage.removeItem('layout');
    else localStorage.setItem('layout', l);
    setLayout(detect());
  };
  return [layout, force];
}

/** Keep the screen on while processing (phones stop work when the screen sleeps). */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let dead = false;
    const acquire = async () => {
      try {
        lock = await navigator.wakeLock.request('screen');
      } catch {
        /* denied, e.g. battery saver */
      }
    };
    const onVis = () => document.visibilityState === 'visible' && !dead && acquire();
    acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      dead = true;
      document.removeEventListener('visibilitychange', onVis);
      lock?.release().catch(() => {});
    };
  }, [active]);
}

export function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

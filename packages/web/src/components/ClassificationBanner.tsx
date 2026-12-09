import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { toast } from '../store/useToasts';

export interface Banner {
  text: string;
  color: string;
}

/** How long a click hides the banner for. */
export const HIDE_MS = 30 * 60 * 1000;
const HIDE_KEY = 'midden.banner.hidden';
/** Fired after an admin saves the banner, so this browser shows the change at once. */
export const BANNER_CHANGED = 'midden:banner-changed';
/** Pick up a banner an admin changes without needing a reload. */
const REFRESH_MS = 5 * 60 * 1000;

/** Black or white, whichever reads better on `hex` (WCAG contrast). */
export function textColorFor(hex: string): '#000000' | '#ffffff' {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return '#ffffff';
  const lin = (h: string): number => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin(m[1]!) + 0.7152 * lin(m[2]!) + 0.0722 * lin(m[3]!);
  // Contrast with white is 1.05/(L+.05), with black (L+.05)/.05; they are equal at L ≈ 0.179.
  return L > 0.179 ? '#000000' : '#ffffff';
}

/** When a click on this text hid the banner until, or 0. A changed banner shows again at once. */
export function hiddenUntil(text: string, now = Date.now()): number {
  try {
    const raw = localStorage.getItem(HIDE_KEY);
    if (!raw) return 0;
    const v = JSON.parse(raw) as { text?: string; until?: number };
    return v.text === text && typeof v.until === 'number' && v.until > now ? v.until : 0;
  } catch {
    return 0;
  }
}

function hide(text: string, now = Date.now()): number {
  const until = now + HIDE_MS;
  try {
    localStorage.setItem(HIDE_KEY, JSON.stringify({ text, until }));
  } catch {
    // Storage blocked: it still hides until the page reloads.
  }
  return until;
}

interface Shown {
  banner: Banner | null;
  /** Hidden by a click until this time, or 0. */
  until: number;
}

function useServerBanner(): [Shown, (s: Shown) => void] {
  const [shown, setShown] = useState<Shown>({ banner: null, until: 0 });
  useEffect(() => {
    let alive = true;
    const load = (): void => {
      void api<{ banner: Banner | null }>('GET', '/api/banner')
        .then((r) => {
          if (alive)
            setShown({ banner: r.banner, until: r.banner ? hiddenUntil(r.banner.text) : 0 });
        })
        .catch(() => {
          // Keep whatever was showing; the next refresh tries again.
        });
    };
    load();
    const t = setInterval(load, REFRESH_MS);
    window.addEventListener(BANNER_CHANGED, load);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener(BANNER_CHANGED, load);
    };
  }, []);
  return [shown, setShown];
}

/**
 * The server-wide classification marking, across the top of every page. Clicking it hides it
 * for 30 minutes in this browser. While it shows, `html.has-banner` makes room for it.
 */
export function ClassificationBanner() {
  const [{ banner, until }, setShown] = useServerBanner();

  // Come back when the 30 minutes are up.
  useEffect(() => {
    if (!until) return;
    const t = setTimeout(() => setShown({ banner, until: 0 }), Math.max(0, until - Date.now()));
    return () => clearTimeout(t);
  }, [banner, until, setShown]);

  const visible = !!banner && !until;
  useEffect(() => {
    document.documentElement.classList.toggle('has-banner', visible);
    return () => document.documentElement.classList.remove('has-banner');
  }, [visible]);

  if (!banner || !visible) return null;
  return (
    <button
      type="button"
      className="classbanner"
      data-testid="classification-banner"
      style={{ background: banner.color, color: textColorFor(banner.color) }}
      title="Click to hide for 30 minutes"
      aria-label={`${banner.text}. Click to hide for 30 minutes.`}
      onClick={() => {
        setShown({ banner, until: hide(banner.text) });
        toast('Banner hidden for 30 minutes');
      }}
    >
      {banner.text}
    </button>
  );
}

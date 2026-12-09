import { useEffect, useRef, useState, type ReactNode } from 'react';

/** The size of an element, kept current as it resizes. */
function useBoxSize(): [React.RefObject<HTMLDivElement | null>, { w: number; h: number }] {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (): void => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  return [ref, box];
}

/**
 * Scales its content (of a known natural size) to fit the space it is given, for screens with
 * no one to scroll them. Never scales up past `max`.
 */
export function FitBox({
  width,
  height,
  max = 1.6,
  children,
}: {
  width: number;
  height: number;
  max?: number;
  children: ReactNode;
}) {
  const [ref, box] = useBoxSize();
  const scale = box.w && box.h ? Math.min(box.w / width, box.h / height, max) : 1;
  return (
    <div ref={ref} className="fitbox">
      <div
        className="fitbox-in"
        style={{
          width,
          height,
          transform: `translate(-50%, -50%) scale(${scale})`,
        }}
      >
        {children}
      </div>
    </div>
  );
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * A camera over content too big to fit readably: scaled to fill the width (between `min` and
 * `max`), and moved so the point `focus` (in the content's own pixels) sits in the middle of
 * the space below the pinned `head`. A tall graph is then read a part at a time, the way a
 * person would scroll it. `head` is drawn again, pinned to the top at the same scale and
 * sideways position, so lane names stay in view; it must be `headH` tall.
 */
export function ZoomBox({
  width,
  height,
  focus,
  min = 0.8,
  max = 2.4,
  moveMs = 1200,
  head,
  headH = 0,
  children,
}: {
  width: number;
  height: number;
  focus: { x: number; y: number };
  min?: number;
  max?: number;
  /** How long the camera takes to move to a new focus; 0 jumps. */
  moveMs?: number;
  head?: ReactNode;
  headH?: number;
  children: ReactNode;
}) {
  const [ref, box] = useBoxSize();
  // Glide only once this size has been on screen for a frame: the first measurement, or the
  // window resizing, should snap into place rather than drift there over a long pan.
  const size = `${box.w}x${box.h}`;
  const [settled, setSettled] = useState('');
  useEffect(() => {
    if (!box.w) return;
    const id = requestAnimationFrame(() => setSettled(size));
    return () => cancelAnimationFrame(id);
  }, [box.w, size]);
  const s = box.w ? clamp(box.w / width, min, max) : 1;
  const w = width * s;
  const h = height * s;
  const top = head ? headH * s : 0;
  const tx = w <= box.w ? (box.w - w) / 2 : clamp(box.w / 2 - focus.x * s, box.w - w, 0);
  const ty =
    h <= box.h ? (box.h - h) / 2 : clamp(top + (box.h - top) / 2 - focus.y * s, box.h - h, 0);
  const move = moveMs && settled === size ? `transform ${moveMs}ms ease-in-out` : 'none';
  const pinned = head && ty < 0;
  return (
    // Hidden until measured, so the unscaled first frame never shows.
    <div ref={ref} className="fitbox zoombox" style={{ visibility: box.w ? 'visible' : 'hidden' }}>
      <div
        className="zoombox-in"
        style={{
          width,
          height,
          transform: `translate(${tx}px, ${ty}px) scale(${s})`,
          transition: move,
        }}
      >
        {children}
      </div>
      {pinned && (
        <div className="zoombox-head" style={{ height: top }}>
          <div
            className="zoombox-in"
            style={{ width, transform: `translate(${tx}px, 0) scale(${s})`, transition: move }}
          >
            {head}
          </div>
        </div>
      )}
    </div>
  );
}

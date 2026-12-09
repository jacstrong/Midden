/**
 * Plays a kiosk: shows its current screen full-window, follows the server's clock and remote
 * control, and takes the keyboard on the kiosk itself (which holds off remote control for a
 * while). The case a screen shows is attached read-only to the page's case store, so the
 * graph and map draw exactly as they do in the app.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CASE_SCREENS,
  emptyState,
  KIOSK_SCREEN_LABEL,
  type Kiosk,
  type KioskAction,
  type KioskLive,
} from '@midden/core';
import { api, ApiError } from '../lib/api';
import { useCaseStore } from '../store/useCaseStore';
import { useTerrain } from '../store/useTerrain';
import { ServerStore } from '../store/ServerStore';
import { LocalFileStore } from '../store/LocalFileStore';
import { MemoryTerrain, ServerTerrain } from '../lib/terrain';
import { textColorFor, type Banner } from '../components/ClassificationBanner';
import { KioskChannel, type KioskView } from './channel';
import { Screen } from './screens';

const READ_ONLY = { read: true, edit: false, manage: false, role: 'viewer' } as const;

export function Player({
  kioskId,
  device,
  onUnpaired,
}: {
  kioskId: string;
  /** A paired screen (no one signed in), rather than someone's own session. */
  device: boolean;
  onUnpaired?: () => void;
}) {
  const [kiosk, setKiosk] = useState<Kiosk | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [live, setLive] = useState<KioskLive | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const channel = useRef<KioskChannel | null>(null);

  const load = useMemo(
    () => () =>
      api<KioskView>('GET', `/api/kiosks/${encodeURIComponent(kioskId)}`)
        .then((v) => {
          setKiosk(v.kiosk);
          setBanner(v.banner);
          setLive((cur) => cur ?? v.live);
          setProblem(null);
        })
        .catch((err: unknown) => {
          if (err instanceof ApiError && err.status === 401) {
            if (device) onUnpaired?.();
            else setProblem('Sign in to show this kiosk.');
          } else setProblem('This kiosk does not exist, or it is not yours to show.');
        }),
    [kioskId, device, onUnpaired],
  );

  useEffect(() => {
    void load();
    const ch = new KioskChannel(kioskId, 'player', {
      state: setLive,
      config: (k) => {
        if (!k) setProblem('This kiosk was deleted.');
        else void load(); // the banner may change with the settings
      },
      reject: (m) => {
        setNotice(m);
        setTimeout(() => setNotice(null), 4000);
      },
      connection: setOnline,
    });
    channel.current = ch;
    return () => {
      ch.close();
      channel.current = null;
    };
  }, [kioskId, load]);

  const screens = kiosk?.config.screens ?? [];
  const index = live ? Math.min(live.index, Math.max(0, screens.length - 1)) : 0;
  const screen = screens[index] ?? null;
  const reduceMotion = useReducedMotion(kiosk?.config.reduceMotion ?? false);

  // The case a screen shows. The last one stays attached through screens that need none, so
  // cycling between a case's graph and a clock doesn't reload the case every time.
  const caseId = screen && CASE_SCREENS.includes(screen.kind) ? (screen.caseId ?? null) : null;
  const attached = useCaseStore((s) => s.caseId);
  useEffect(() => {
    if (!caseId || caseId === useCaseStore.getState().caseId || !kiosk) return;
    const me = { id: device ? `kiosk:${kiosk.id}` : kiosk.ownerId, name: kiosk.name };
    useCaseStore
      .getState()
      .attachAdapter(new ServerStore(caseId, me), { caseId, me, access: READ_ONLY });
    useTerrain.getState().setStore(new ServerTerrain(caseId, false));
  }, [caseId, kiosk, device]);
  useEffect(
    () => () => {
      useCaseStore.getState().attachAdapter(new LocalFileStore(emptyState()));
      useTerrain.getState().setStore(new MemoryTerrain());
    },
    [],
  );

  // The kiosk's own keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      let action: KioskAction | null = null;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') action = { do: 'next' };
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') action = { do: 'prev' };
      else if (e.key === ' ') action = live?.paused ? { do: 'resume' } : { do: 'pause' };
      else if (/^[1-9]$/.test(e.key)) action = { do: 'goto', index: Number(e.key) - 1 };
      else if (e.key === 'f') void toggleFullscreen();
      if (!action) return;
      e.preventDefault();
      if (action.do === 'goto' && action.index >= screens.length) return;
      channel.current?.control(action, true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [live?.paused, screens.length]);

  const idle = useIdleCursor();

  if (problem)
    return (
      <div className="kiosk-msg">
        <p>{problem}</p>
        <a className="btn" href={device ? '#/kiosk' : '#/kiosks'}>
          {device ? 'Pair again' : 'Kiosks'}
        </a>
      </div>
    );
  if (!kiosk || !live) return <div className="kiosk-msg">Loading the kiosk…</div>;

  return (
    <div
      className={'kiosk' + (reduceMotion ? ' still' : '') + (idle ? ' idle' : '')}
      data-testid="kiosk-player"
      data-screen={screen?.kind ?? 'none'}
    >
      {banner && (
        <div
          className="kiosk-banner"
          style={{ background: banner.color, color: textColorFor(banner.color) }}
          data-testid="kiosk-banner"
        >
          {banner.text}
        </div>
      )}
      <header className="kiosk-head">
        <div className="brand">
          <i className="dot" />
          <b>MIDDEN</b>
          <span>{kiosk.name}</span>
        </div>
        <div className="kiosk-title">
          {screen ? KIOSK_SCREEN_LABEL[screen.kind] : 'No screens yet'}
          {caseId && attached === caseId && <CaseName />}
        </div>
        <div className="kiosk-dots" aria-label={`Screen ${index + 1} of ${screens.length}`}>
          {screens.map((s, i) => (
            <i key={s.id} className={i === index ? 'on' : ''} />
          ))}
        </div>
        {live.paused && <span className="kiosk-flag">Held</span>}
        {!online && <span className="kiosk-flag bad">Reconnecting…</span>}
        <button
          className="btn ghost kiosk-fs"
          onClick={() => void toggleFullscreen()}
          title="Full screen (F)"
        >
          ⛶
        </button>
      </header>
      <Progress key={live.startedAt + (live.endsAt ?? '')} live={live} />
      <main className="kiosk-body">
        {screen ? (
          <Screen
            key={screen.id}
            screen={screen}
            kiosk={kiosk}
            reduceMotion={reduceMotion}
            ready={!caseId || attached === caseId}
          />
        ) : (
          <div className="kiosk-msg">
            <p>This kiosk has no screens. Add some on the Kiosks page.</p>
          </div>
        )}
      </main>
      {notice && <div className="kiosk-notice">{notice}</div>}
    </div>
  );
}

function CaseName() {
  const name = useCaseStore((s) => s.state.case.name);
  const loaded = useCaseStore((s) => s.loaded);
  return loaded && name ? <span className="kiosk-case"> · {name}</span> : null;
}

/** A thin bar that runs down to the next screen. */
function Progress({ live }: { live: KioskLive }) {
  // Measured once per screen (the parent keys this by it); the CSS animation does the rest.
  const [left] = useState(() =>
    live.endsAt ? Math.max(0, Date.parse(live.endsAt) - Date.now()) : 0,
  );
  if (!live.endsAt) return <div className="kiosk-progress" />;
  const total = Date.parse(live.endsAt) - Date.parse(live.startedAt);
  return (
    <div className="kiosk-progress">
      <i
        style={{
          animationDuration: `${left}ms`,
          width: `${total ? (left / total) * 100 : 0}%`,
        }}
      />
    </div>
  );
}

async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    // Some browsers refuse without a click; the button is there for that.
  }
}

/** Still pictures when the kiosk asks for them, the OS does, or simplified mode is on. */
function useReducedMotion(configured: boolean): boolean {
  const [os, setOs] = useState(
    () =>
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const on = (): void => setOs(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  const lite =
    typeof document !== 'undefined' && document.documentElement.classList.contains('lite');
  return configured || os || lite;
}

/** Hide the pointer once it has been still for a few seconds. */
function useIdleCursor(): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const wake = (): void => {
      setIdle(false);
      if (t) clearTimeout(t);
      t = setTimeout(() => setIdle(true), 3000);
    };
    wake();
    window.addEventListener('mousemove', wake);
    return () => {
      window.removeEventListener('mousemove', wake);
      if (t) clearTimeout(t);
    };
  }, []);
  return idle;
}

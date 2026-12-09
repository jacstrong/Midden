/** The screens a kiosk cycles through. Case screens read the page's (read-only) case store. */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import {
  kioskReplayPace,
  fmtTs,
  hostName,
  layoutBranchGraph,
  sortedEvents,
  TACTIC_BY_ID,
  type ClockZone,
  type Kiosk,
  type KioskScreen,
  type KioskTaskSummary,
} from '@midden/core';
import { api, type OpHistoryItem } from '../lib/api';
import { useCaseStore } from '../store/useCaseStore';
import { BranchGraphSvg } from '../views/BranchGraphSvg';
import { MapView } from '../views/MapView';
import { describeOp } from '../views/historyText';
import { trunc } from '../lib/format';
import { FitBox, ZoomBox } from '../replay/FitBox';
import ReplayView from '../replay/ReplayView';
import { landDots, subsolarPoint, sunHeight } from './world';

export interface ScreenProps {
  screen: KioskScreen;
  kiosk: Kiosk;
  reduceMotion: boolean;
  /** The screen's case is attached to the case store. */
  ready: boolean;
}

export function Screen(props: ScreenProps) {
  switch (props.screen.kind) {
    case 'graph':
      return <GraphScreen {...props} />;
    case 'map':
      return <MapScreen {...props} />;
    case 'replay':
      return <ReplayScreen {...props} />;
    case 'clock':
      return <ClockScreen {...props} />;
    case 'daynight':
      return <DayNightScreen {...props} />;
    case 'activity':
      return <ActivityScreen {...props} />;
    case 'tasks':
      return <TasksScreen {...props} />;
    case 'retro':
      return <RetroScreen {...props} />;
  }
}

/** The case's state once its snapshot has arrived, or a placeholder. */
function useKioskCase(ready: boolean) {
  const state = useCaseStore((s) => s.state);
  const loaded = useCaseStore((s) => s.loaded);
  return { state, loaded: ready && loaded };
}

function Waiting({ what = 'the case' }: { what?: string }) {
  return <div className="kiosk-msg dim">Loading {what}…</div>;
}

function GraphScreen({ ready, screen, reduceMotion }: ScreenProps) {
  const { state, loaded } = useKioskCase(ready);
  // A tall graph starts at the first events and glides down to the latest over the screen's
  // time, leaving a few seconds at each end to read. Reduced motion just shows the latest.
  const [panned, setPanned] = useState(!!reduceMotion);
  const panMs = reduceMotion ? 0 : Math.max(2000, (screen.seconds - 6) * 1000);
  useEffect(() => {
    if (reduceMotion || !loaded) return;
    const id = setTimeout(() => setPanned(true), 3000);
    return () => clearTimeout(id);
  }, [reduceMotion, loaded]);
  const events = useMemo(() => sortedEvents(state), [state]);
  const layout = useMemo(
    () =>
      layoutBranchGraph(
        state,
        events,
        { mode: 'seq', tz: 'utc', laneAll: false },
        (e) => TACTIC_BY_ID[e.tactic]?.color ?? null,
      ),
    [state, events],
  );
  if (!screen.caseId) return <div className="kiosk-msg">Pick a case for this screen.</div>;
  if (!loaded) return <Waiting />;
  if (!events.length) return <div className="kiosk-msg">No events in this case yet.</div>;
  const headH = layout.groups.length ? 142 : 120;
  const latest = events.slice(-6).reverse();
  return (
    <div className="kiosk-split">
      <div className="kiosk-stage">
        <ZoomBox
          width={layout.width + 140}
          height={headH + 8 + layout.height}
          focus={{ x: (layout.width + 140) / 2, y: panned ? headH + layout.height : 0 }}
          moveMs={panMs}
          headH={headH + 8}
          head={
            <div className="replay-graph" style={{ width: layout.width + 140 }}>
              <BranchGraphSvg state={state} layout={layout} tz="utc" headOnly />
            </div>
          }
        >
          <div className="replay-graph" style={{ width: layout.width + 140 }}>
            <BranchGraphSvg state={state} layout={layout} tz="utc" />
          </div>
        </ZoomBox>
      </div>
      <aside className="kiosk-side">
        <h3>Latest events</h3>
        {latest.map((e) => (
          <div key={e.id} className="kiosk-ev">
            <span className="rt">{fmtTs(e, 'utc', true)}</span>
            <span className="rh">{hostName(state, e.hostId)}</span>
            <b>{trunc(e.activity || e.indicator || '(no description)', 90)}</b>
          </div>
        ))}
      </aside>
    </div>
  );
}

function MapScreen({ ready, screen }: ScreenProps) {
  const { loaded } = useKioskCase(ready);
  if (!screen.caseId) return <div className="kiosk-msg">Pick a case for this screen.</div>;
  if (!loaded) return <Waiting />;
  return (
    <div className="kiosk-map">
      <MapView />
    </div>
  );
}

function ReplayScreen({ ready, screen, reduceMotion }: ScreenProps) {
  const { state, loaded } = useKioskCase(ready);
  const events = useMemo(() => sortedEvents(state), [state]);
  const { replayStepSeconds, replaySeconds } = screen;
  const pace = useMemo(
    // Just the pace fields: the screen object is new on every config message.
    () => kioskReplayPace({ replayStepSeconds, replaySeconds }),
    [replayStepSeconds, replaySeconds],
  );
  if (!screen.caseId) return <div className="kiosk-msg">Pick a case for this screen.</div>;
  if (!loaded) return <Waiting />;
  return (
    <ReplayView
      state={state}
      events={events}
      tz="utc"
      mode="kiosk"
      scope={screen.replayScope ?? 'auto'}
      hostId={screen.replayHostId}
      pace={pace}
      runKey={screen.id}
      reduceMotion={reduceMotion}
    />
  );
}

// ---- Clocks ----

function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function zonesOf(screen: KioskScreen): ClockZone[] {
  return screen.zones?.length
    ? screen.zones
    : [
        { label: 'UTC', tz: 'UTC' },
        { label: 'Here', tz: localZone() },
      ];
}

/** Whether the browser knows a time zone name. */
export function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function useNow(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

interface ZoneTime {
  time: string;
  date: string;
  /** e.g. UTC+02:00 */
  offset: string;
  /** Whole days ahead of (+) or behind (−) UTC's date. */
  dayShift: number;
  ok: boolean;
}

function zoneTime(now: Date, tz: string, seconds: boolean): ZoneTime {
  if (!validZone(tz)) return { time: '--:--', date: '', offset: tz, dayShift: 0, ok: false };
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
    hourCycle: 'h23',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZoneName: 'longOffset',
  }).formatToParts(now);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
  const time = [get('hour'), get('minute'), ...(seconds ? [get('second')] : [])].join(':');
  const offset = get('timeZoneName').replace('GMT', 'UTC') || 'UTC';
  const local = Date.UTC(Number(get('year')), monthIndex(get('month')), Number(get('day')));
  const utc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return {
    time,
    date: `${get('weekday')} ${get('day')} ${get('month')}`,
    offset: offset === 'UTC' ? 'UTC±00:00' : offset,
    dayShift: Math.round((local - utc) / 86_400_000),
    ok: true,
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthIndex = (m: string): number => Math.max(0, MONTHS.indexOf(m.slice(0, 3)));

function ClockScreen({ screen, reduceMotion }: ScreenProps) {
  const now = useNow(reduceMotion ? 15_000 : 1000);
  const zones = zonesOf(screen);
  return (
    <div className={'kiosk-clocks n' + Math.min(zones.length, 6)} data-testid="kiosk-clocks">
      {zones.map((z) => {
        const t = zoneTime(now, z.tz, !reduceMotion);
        return (
          <div key={z.label + z.tz} className={'kclock' + (t.ok ? '' : ' bad')}>
            <div className="kclock-label">{z.label}</div>
            <div className="kclock-time">{t.time}</div>
            <div className="kclock-date">
              {t.date}
              {t.dayShift !== 0 && (
                <span className="kclock-shift">
                  {t.dayShift > 0 ? ` +${t.dayShift}` : ` ${t.dayShift}`} day
                </span>
              )}
            </div>
            <div className="kclock-zone">
              {t.ok ? `${z.tz} · ${t.offset}` : `Unknown time zone “${z.tz}”`}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---- Day and night ----

const DOTS = landDots(2.5);

function DayNightScreen({ screen, reduceMotion }: ScreenProps) {
  const now = useNow(60_000);
  const sun = subsolarPoint(now);
  const zones = zonesOf(screen);
  const W = 720;
  const H = 360;
  const x = (lon: number): number => ((lon + 180) / 360) * W;
  const y = (lat: number): number => ((90 - lat) / 180) * H;
  // The terminator: where the sun's height is zero, one latitude per longitude.
  const term = useMemo(() => {
    const pts: string[] = [];
    const [sl, sn] = sun;
    const tanD = Math.tan(((Math.abs(sl) < 0.1 ? 0.1 : sl) * Math.PI) / 180);
    for (let lon = -180; lon <= 180; lon += 3) {
      const lat = (Math.atan(-Math.cos(((lon - sn) * Math.PI) / 180) / tanD) * 180) / Math.PI;
      pts.push(`${x(lon).toFixed(1)},${y(lat).toFixed(1)}`);
    }
    // Close over the pole that is in darkness.
    const darkPole = sl > 0 ? H : 0;
    return `M0,${darkPole} L${pts.join(' L')} L${W},${darkPole} Z`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sun[0], sun[1]]);
  return (
    <div className="kiosk-daynight" data-testid="kiosk-daynight">
      <div className="kiosk-stage">
        <FitBox width={W} height={H} max={3}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="dn-map">
            {[-60, -30, 0, 30, 60].map((lat) => (
              <line key={lat} x1={0} x2={W} y1={y(lat)} y2={y(lat)} className="dn-grid" />
            ))}
            {[-120, -60, 0, 60, 120].map((lon) => (
              <line key={lon} y1={0} y2={H} x1={x(lon)} x2={x(lon)} className="dn-grid" />
            ))}
            {DOTS.map(([lat, lon]) => {
              const h = sunHeight(lat, lon, sun);
              const cls = h > 0.05 ? 'day' : h > -0.1 ? 'dusk' : 'night';
              return (
                <circle
                  key={`${lat},${lon}`}
                  cx={x(lon)}
                  cy={y(lat)}
                  r={2.1}
                  className={'dn-' + cls}
                />
              );
            })}
            <path d={term} className="dn-shade" />
            <circle
              cx={x(sun[1])}
              cy={y(sun[0])}
              r={9}
              className={'dn-sun' + (reduceMotion ? '' : ' glow')}
            />
          </svg>
        </FitBox>
      </div>
      <div className="dn-zones">
        {zones.map((z) => {
          const t = zoneTime(now, z.tz, false);
          return (
            <div key={z.label + z.tz}>
              <span>{z.label}</span>
              <b>{t.time}</b>
              <i>{t.date}</i>
            </div>
          );
        })}
        <div>
          <span>Sun overhead</span>
          <b>
            {Math.abs(sun[0]).toFixed(0)}°{sun[0] >= 0 ? 'N' : 'S'} {Math.abs(sun[1]).toFixed(0)}°
            {sun[1] >= 0 ? 'E' : 'W'}
          </b>
        </div>
      </div>
    </div>
  );
}

// ---- Activity ----

function ActivityScreen({ ready, screen, kiosk }: ScreenProps) {
  const { state, loaded } = useKioskCase(ready);
  const seq = useCaseStore((s) => s.seq);
  const [items, setItems] = useState<OpHistoryItem[] | null>(null);
  const limit = screen.limit ?? 12;
  const caseId = screen.caseId;
  useEffect(() => {
    if (!caseId || !loaded) return;
    let alive = true;
    // Throttle: a busy case changes many times a second.
    const t = setTimeout(() => {
      api<{ ops: OpHistoryItem[] }>(
        'GET',
        `/api/cases/${encodeURIComponent(caseId)}/ops?before=${Number.MAX_SAFE_INTEGER}&limit=${limit}`,
      )
        .then((r) => alive && setItems([...r.ops].reverse()))
        .catch(() => alive && setItems([]));
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [caseId, loaded, seq, limit, kiosk.id]);
  if (!caseId) return <div className="kiosk-msg">Pick a case for this screen.</div>;
  if (!loaded || !items) return <Waiting what="the latest activity" />;
  if (!items.length) return <div className="kiosk-msg">Nothing has happened in this case yet.</div>;
  return (
    <div className="kiosk-feed" data-testid="kiosk-feed">
      {items.map((i) => (
        <div key={i.seq} className="kfeed">
          <span className="rt">{ago(i.ts)}</span>
          <span className="who">{i.actor.name}</span>
          <b>{describeOp(i.op, state)}</b>
        </div>
      ))}
    </div>
  );
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

// ---- Tasks ----

const CATEGORIES: { id: string; label: string; color: string }[] = [
  { id: 'backlog', label: 'Backlog', color: 'var(--dim)' },
  { id: 'todo', label: 'To do', color: 'var(--cy)' },
  { id: 'in_progress', label: 'In progress', color: 'var(--vi)' },
  { id: 'blocked', label: 'Blocked', color: 'var(--rd)' },
];

function TasksScreen({ screen, kiosk }: ScreenProps) {
  const [summary, setSummary] = useState<KioskTaskSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const teamId = screen.teamId;
  useEffect(() => {
    if (!teamId) return;
    let alive = true;
    const load = (): void => {
      api<{ summary: KioskTaskSummary }>(
        'GET',
        `/api/kiosks/${encodeURIComponent(kiosk.id)}/tasks?team=${encodeURIComponent(teamId)}`,
      )
        .then((r) => alive && (setSummary(r.summary), setFailed(false)))
        .catch(() => alive && setFailed(true));
    };
    load();
    const id = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [teamId, kiosk.id]);
  if (!teamId) return <div className="kiosk-msg">Pick a team for this screen.</div>;
  if (failed && !summary) return <div className="kiosk-msg">Could not load the team’s tasks.</div>;
  if (!summary) return <Waiting what="tasks" />;
  return (
    <div className="kiosk-tasks" data-testid="kiosk-tasks">
      <h2>{summary.teamName}</h2>
      <div className="ktiles">
        {CATEGORIES.map((c) => (
          <div key={c.id} className="ktile" style={{ color: c.color }}>
            <b>{summary.byCategory[c.id] ?? 0}</b>
            <span>{c.label}</span>
          </div>
        ))}
        <div className="ktile" style={{ color: 'var(--am)' }}>
          <b>{summary.unclaimed}</b>
          <span>Unclaimed</span>
        </div>
        <div className="ktile" style={{ color: summary.overdue ? 'var(--rd)' : 'var(--dim)' }}>
          <b>{summary.overdue}</b>
          <span>Overdue</span>
        </div>
        <div className="ktile" style={{ color: 'var(--gr)' }}>
          <b>{summary.doneWeek}</b>
          <span>Done this week</span>
        </div>
      </div>
      <h3>Recently moved</h3>
      <div className="kiosk-feed">
        {summary.recent.map((t) => (
          <div key={t.num} className="kfeed">
            <span className="rt">T-{t.num}</span>
            <span className="who">{t.status}</span>
            <b>{trunc(t.title, 100)}</b>
          </div>
        ))}
        {!summary.recent.length && <div className="dim">No open tasks.</div>}
      </div>
    </div>
  );
}

// ---- Idle ----

/** A small seeded random source, so the rain looks scattered but is the same on every screen. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Each drop gets its own place, length, brightness and speed. The delay is negative, so the
 * rain is already falling when the screen appears instead of starting as one sheet.
 */
interface LavaBlob {
  left: number;
  size: number;
  secs: number;
  delay: number;
  /** Sideways offset in vw at the ends of the trip; 0 at the middle. */
  dx: number;
  /** Where the blob rests when motion is off, in % of the lamp's height. */
  still: number;
}

/**
 * Lava lamp blobs. Each one makes the whole trip: it rises out of the bottom pool, melts into
 * the top one, waits there, and sinks back down to melt into the bottom again, so blobs keep
 * coming and going. Cycles are spread evenly so the lamp is never empty.
 *
 * Merging pairs share a cycle and drift together sideways: two blobs leave the bottom apart,
 * run into each other on the way up and travel as one, then pull apart on the way down.
 */
const LAVA: LavaBlob[] = (() => {
  const r = seeded(7);
  const out: LavaBlob[] = [];
  const trips = 11;
  for (let k = 0; k < trips; k++) {
    const secs = 46 + r() * 22;
    // Even spacing round the cycle, with a little jitter so it never looks like a queue.
    const delay = -Math.round(((k + r() * 0.5) / trips) * secs);
    const left = 6 + r() * 72;
    const size = 9 + r() * 10;
    const still = Math.round(10 + r() * 70);
    if (k % 3 === 1) {
      const gap = 6 + r() * 5;
      const other = 7 + r() * 8;
      out.push({ left, size, secs: Math.round(secs), delay, dx: -gap, still });
      out.push({ left, size: other, secs: Math.round(secs), delay, dx: gap, still: still + 12 });
    } else {
      out.push({ left, size, secs: Math.round(secs), delay, dx: (r() - 0.5) * 6, still });
    }
  }
  return out;
})();

function LavaLamp({
  reduceMotion,
  children,
}: {
  reduceMotion: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <div className={`retro lava${reduceMotion ? ' still' : ''}`} data-testid="kiosk-retro">
      {/* The "goo": blur the blobs together, then sharpen the alpha back into hard edges. */}
      <svg width="0" height="0" aria-hidden style={{ position: 'absolute' }}>
        <filter id="lava-goo">
          <feGaussianBlur in="SourceGraphic" stdDeviation="16" />
          <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -11" />
        </filter>
      </svg>
      <div className="lava-wax">
        <i className="lava-pool bottom" />
        <i className="lava-pool top" />
        {LAVA.map((b, i) => (
          <i
            key={i}
            className="lava-blob"
            style={
              {
                left: `${b.left}%`,
                width: `${b.size}vmin`,
                height: `${b.size * 1.1}vmin`,
                animationDuration: `${b.secs}s`,
                animationDelay: `${b.delay}s`,
                '--dx': `${b.dx.toFixed(1)}vw`,
                '--still': `${b.still}cqh`,
              } as CSSProperties
            }
          />
        ))}
      </div>
      {children}
    </div>
  );
}

const RAIN = (() => {
  const r = seeded(33);
  return Array.from({ length: 64 }, () => {
    const secs = 4 + r() * 6;
    return {
      left: r() * 100,
      len: 6 + r() * 16,
      width: r() < 0.25 ? 2 : 1,
      opacity: 0.25 + r() * 0.5,
      secs: Math.round(secs * 100) / 100,
      delay: -Math.round(r() * secs * 100) / 100,
      // Where the drop hangs when motion is off.
      y: Math.round(r() * 100 - 80),
    };
  });
})();

function RetroScreen({ screen, reduceMotion }: ScreenProps) {
  const style = screen.retroStyle ?? 'grid';
  const now = useNow(reduceMotion ? 30_000 : 1000);
  const time = (
    <div className="retro-time">
      {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      <span>MIDDEN</span>
    </div>
  );
  if (style === 'lava') return <LavaLamp reduceMotion={reduceMotion}>{time}</LavaLamp>;
  return (
    <div
      className={`retro retro-style-${style}${reduceMotion ? ' still' : ''}`}
      data-testid="kiosk-retro"
    >
      <div className="retro-sky" />
      <div className="retro-sun" />
      {style === 'sun' && <div className="retro-hills" />}
      {style === 'rain' && (
        <div className="retro-rain">
          {RAIN.map((d, i) => (
            <i
              key={i}
              style={
                {
                  left: `${d.left}%`,
                  width: d.width,
                  opacity: d.opacity,
                  animationDuration: `${d.secs}s`,
                  animationDelay: `${d.delay}s`,
                  '--len': `${d.len}%`,
                  '--y': `${d.y}%`,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}
      <div className="retro-floor" />
      {time}
    </div>
  );
}

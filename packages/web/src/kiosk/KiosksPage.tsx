/**
 * Kiosks you manage: make one, choose its screens, watch and steer what it shows, open it on
 * this computer, and pair wall screens to it. Loaded on demand from `#/kiosks`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CASE_SCREENS,
  KIOSK_SCREEN_KINDS,
  KIOSK_SCREEN_LABEL,
  MAX_KIOSK_SCREENS,
  MAX_SCREEN_SECONDS,
  MIN_SCREEN_SECONDS,
  kioskReplayPace,
  replayBranches,
  replayLengthMs,
  sortedEvents,
  TEAM_SCREENS,
  uid,
  type CaseState,
  type ClockZone,
  type Kiosk,
  type KioskAction,
  type KioskConfig,
  type KioskDevice,
  type KioskLive,
  type KioskScreen,
  type KioskScreenKind,
} from '@midden/core';
import { api, ApiError, type CaseSummary } from '../lib/api';
import { useSession } from '../store/useSession';
import { toast } from '../store/useToasts';
import { HostedChrome } from '../components/HostedChrome';
import { ConfirmModal } from '../components/Modal';
import { KioskChannel, type KioskView } from './channel';
import { validZone } from './screens';
import { PaceOptions, paceOf, paceValue } from '../replay/pace';
import './kiosk.css';

interface TeamLite {
  id: string;
  name: string;
  members: { userId: string }[];
}

interface KioskList {
  kiosks: Kiosk[];
  settings: { pairing: boolean };
}
const fetchKiosks = (): Promise<KioskList> => api<KioskList>('GET', '/api/kiosks');

const fail = (err: unknown, what: string): void =>
  toast(err instanceof ApiError ? err.message : `Could not ${what}`, 'bad');

export default function KiosksPage() {
  const user = useSession((s) => s.user);
  const [kiosks, setKiosks] = useState<Kiosk[] | null>(null);
  const [pairing, setPairing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [teams, setTeams] = useState<TeamLite[]>([]);

  const show = useCallback((r: KioskList): Kiosk[] => {
    setKiosks(r.kiosks);
    setPairing(r.settings.pairing);
    return r.kiosks;
  }, []);
  const reload = useCallback(async (): Promise<Kiosk[]> => show(await fetchKiosks()), [show]);

  useEffect(() => {
    fetchKiosks()
      .then((r) => {
        const ks = show(r);
        setSelected((cur) => cur ?? ks[0]?.id ?? null);
      })
      .catch((err: unknown) => fail(err, 'load kiosks'));
    api<{ cases: CaseSummary[] }>('GET', '/api/cases?archived=0')
      .then((r) => setCases(r.cases))
      .catch(() => {});
    api<{ teams: TeamLite[] }>('GET', '/api/teams')
      .then((r) => setTeams(r.teams))
      .catch(() => {});
  }, [show]);

  const create = async (): Promise<void> => {
    try {
      const r = await api<{ kiosk: Kiosk }>('POST', '/api/kiosks', {
        name: 'New kiosk',
        config: {
          screens: [{ id: uid('ks'), kind: 'clock', seconds: 30 }],
          showBanner: true,
          reduceMotion: false,
        } satisfies KioskConfig,
      });
      await reload();
      setSelected(r.kiosk.id);
    } catch (err) {
      fail(err, 'make the kiosk');
    }
  };

  const setPairingOn = async (on: boolean): Promise<void> => {
    try {
      const r = await api<{ pairing: boolean }>('PUT', '/api/admin/kiosk-settings', {
        pairing: on,
      });
      setPairing(r.pairing);
    } catch (err) {
      fail(err, 'change the setting');
    }
  };

  // Teams the kiosk's owner can put on it: their own, or any for an admin.
  const myTeams = useMemo(
    () =>
      user?.role === 'admin'
        ? teams
        : teams.filter((t) => t.members.some((m) => m.userId === user?.id)),
    [teams, user],
  );

  return (
    <HostedChrome title="Kiosks">
      <div className="kiosks-page" data-testid="kiosks-page">
        <aside className="kiosks-list">
          <div className="toolbar">
            <b>Kiosks</b>
            <span className="sp" />
            {user?.role !== 'viewer' && (
              <button className="btn pri sm" onClick={() => void create()} data-testid="kiosk-new">
                + New kiosk
              </button>
            )}
          </div>
          {kiosks === null && <p className="dim">Loading…</p>}
          {kiosks?.length === 0 && (
            <p className="dim">
              A kiosk is a shared screen for the team space: it cycles through the branch graph, the
              network map, an attack replay, clocks and more, and you steer it from here.
            </p>
          )}
          {kiosks?.map((k) => (
            <button
              key={k.id}
              className={'kiosk-item' + (k.id === selected ? ' on' : '')}
              onClick={() => setSelected(k.id)}
            >
              <b>{k.name}</b>
              <span>
                {k.config.screens.length} screen{k.config.screens.length === 1 ? '' : 's'}
                {k.ownerId !== user?.id ? ` · ${k.ownerName}` : ''}
              </span>
            </button>
          ))}
          {user?.role === 'admin' && (
            <label className="ck kiosk-admin" title="Admins only">
              <input
                type="checkbox"
                checked={pairing}
                onChange={(e) => void setPairingOn(e.target.checked)}
                data-testid="kiosk-pairing-setting"
              />{' '}
              Let screens pair as kiosks from the sign-in page. While this is off, paired screens
              stop showing their kiosk.
            </label>
          )}
        </aside>
        <section className="kiosk-detail">
          {selected && kiosks?.some((k) => k.id === selected) ? (
            <KioskEditor
              key={selected}
              kioskId={selected}
              cases={cases}
              teams={myTeams}
              pairing={pairing}
              onSaved={() => void reload()}
              onDeleted={() => {
                setSelected(null);
                void reload();
              }}
            />
          ) : (
            kiosks?.length !== 0 && <p className="dim">Pick a kiosk.</p>
          )}
        </section>
      </div>
    </HostedChrome>
  );
}

interface Draft {
  name: string;
  config: KioskConfig;
}

function KioskEditor({
  kioskId,
  cases,
  teams,
  pairing,
  onSaved,
  onDeleted,
}: {
  kioskId: string;
  cases: CaseSummary[];
  teams: TeamLite[];
  pairing: boolean;
  onSaved: () => void;
  onDeleted: () => void;
}) {
  const [view, setView] = useState<KioskView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [live, setLive] = useState<KioskLive | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const channel = useRef<KioskChannel | null>(null);
  const now = useNow(1000);

  const showView = useCallback((v: KioskView) => {
    setView(v);
    setDraft({ name: v.kiosk.name, config: v.kiosk.config });
    setLive(v.live);
  }, []);
  const load = useCallback(
    () =>
      api<KioskView>('GET', `/api/kiosks/${kioskId}`)
        .then(showView)
        .catch((err: unknown) => fail(err, 'load the kiosk')),
    [kioskId, showView],
  );

  useEffect(() => {
    void load();
    const ch = new KioskChannel(kioskId, 'controller', {
      state: setLive,
      config: () => {},
      reject: (m) => toast(m, 'bad'),
      connection: () => {},
    });
    channel.current = ch;
    return () => ch.close();
  }, [kioskId, load]);

  if (!view || !draft) return <p className="dim">Loading…</p>;
  const saved = view.kiosk;
  const dirty =
    JSON.stringify(draft) !== JSON.stringify({ name: saved.name, config: saved.config });
  const control = (action: KioskAction): void => channel.current?.control(action);
  const setScreens = (screens: KioskScreen[]): void =>
    setDraft({ ...draft, config: { ...draft.config, screens } });

  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      const r = await api<{ kiosk: Kiosk }>('PUT', `/api/kiosks/${kioskId}`, draft);
      setView({ ...view, kiosk: r.kiosk });
      setDraft({ name: r.kiosk.name, config: r.kiosk.config });
      toast('Kiosk saved');
      onSaved();
    } catch (err) {
      fail(err, 'save the kiosk');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (): Promise<void> => {
    try {
      await api('DELETE', `/api/kiosks/${kioskId}`);
      onDeleted();
    } catch (err) {
      fail(err, 'delete the kiosk');
    }
  };

  const openHere = (): void => {
    // A window of its own, ready to drag to the other monitor and make full screen.
    window.open(
      `#/kiosk/${encodeURIComponent(kioskId)}`,
      `midden-kiosk-${kioskId}`,
      'popup,width=1280,height=720',
    );
  };

  const locked = live?.lockedUntil && Date.parse(live.lockedUntil) > now;
  const showing = saved.config.screens[live?.index ?? 0];

  return (
    <div className="kiosk-editor" data-testid="kiosk-editor">
      <div className="toolbar">
        <input
          className="kiosk-name"
          value={draft.name}
          maxLength={80}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          aria-label="Kiosk name"
        />
        <span className="sp" />
        <button className="btn" onClick={openHere} data-testid="kiosk-open">
          Open on this computer
        </button>
        <button
          className="btn pri"
          disabled={!dirty || saving || !draft.name.trim()}
          onClick={() => void save()}
          data-testid="kiosk-save"
        >
          {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
        </button>
        <button className="btn ghost" onClick={() => setConfirmDelete(true)}>
          Delete
        </button>
      </div>

      <div className="kpanel" data-testid="kiosk-live">
        <h3>Live</h3>
        {live && saved.config.screens.length ? (
          <>
            <p>
              Showing{' '}
              <b>
                {live.index + 1}. {showing ? KIOSK_SCREEN_LABEL[showing.kind] : '—'}
              </b>
              {live.paused ? ' · held' : ''} · {live.players} screen
              {live.players === 1 ? '' : 's'} showing it
            </p>
            {locked && (
              <p className="warn">
                Someone is using the kiosk’s keyboard; remote control resumes shortly.
              </p>
            )}
            <div className="toolbar">
              <button
                className="btn"
                onClick={() => control({ do: 'prev' })}
                data-testid="kiosk-prev"
              >
                ◀ Previous
              </button>
              {live.paused ? (
                <button
                  className="btn"
                  onClick={() => control({ do: 'resume' })}
                  data-testid="kiosk-resume"
                >
                  ▶ Resume
                </button>
              ) : (
                <button
                  className="btn"
                  onClick={() => control({ do: 'pause' })}
                  data-testid="kiosk-pause"
                >
                  ❚❚ Hold this screen
                </button>
              )}
              <button
                className="btn"
                onClick={() => control({ do: 'next' })}
                data-testid="kiosk-next"
              >
                Next ▶
              </button>
              <label className="ck">
                Every screen for{' '}
                <select
                  value={live.interval ?? ''}
                  onChange={(e) =>
                    control({
                      do: 'interval',
                      seconds: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  aria-label="Time on each screen"
                >
                  <option value="">its own time</option>
                  {[10, 30, 60, 120, 300].map((s) => (
                    <option key={s} value={s}>
                      {s < 60 ? `${s} s` : `${s / 60} min`}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="dim">
              On the kiosk itself: ← → change screen, ↑ ↓ step through a replay, Space holds, 1–9
              jump, F full screen. Using its keyboard holds off remote control for 30 seconds.
            </p>
          </>
        ) : (
          <p className="dim">Save some screens first.</p>
        )}
      </div>

      <div className="kpanel">
        <h3>Screens</h3>
        {draft.config.screens.map((s, i) => (
          <ScreenRow
            key={s.id}
            index={i}
            screen={s}
            count={draft.config.screens.length}
            cases={cases}
            teams={teams}
            live={!dirty && live?.index === i}
            onChange={(next) =>
              setScreens(draft.config.screens.map((x) => (x.id === s.id ? next : x)))
            }
            onMove={(d) => {
              const list = [...draft.config.screens];
              const [it] = list.splice(i, 1);
              list.splice(i + d, 0, it!);
              setScreens(list);
            }}
            onRemove={() => setScreens(draft.config.screens.filter((x) => x.id !== s.id))}
            onShow={
              dirty
                ? null
                : (pin) => {
                    control({ do: 'goto', index: i });
                    if (pin) control({ do: 'pause' });
                  }
            }
          />
        ))}
        {draft.config.screens.length < MAX_KIOSK_SCREENS && (
          <AddScreen
            onAdd={(kind) =>
              setScreens([
                ...draft.config.screens,
                {
                  id: uid('ks'),
                  kind,
                  seconds: kind === 'replay' ? 180 : 30,
                  ...(CASE_SCREENS.includes(kind) && cases[0] ? { caseId: cases[0].id } : {}),
                  ...(TEAM_SCREENS.includes(kind) && teams[0] ? { teamId: teams[0].id } : {}),
                },
              ])
            }
          />
        )}
      </div>

      <div className="kpanel">
        <h3>Display</h3>
        <label className="ck">
          <input
            type="checkbox"
            checked={draft.config.showBanner}
            onChange={(e) =>
              setDraft({ ...draft, config: { ...draft.config, showBanner: e.target.checked } })
            }
          />{' '}
          Show the classification banner (a banner set on the server always shows)
        </label>
        <label className="ck">
          <input
            type="checkbox"
            checked={draft.config.reduceMotion}
            onChange={(e) =>
              setDraft({ ...draft, config: { ...draft.config, reduceMotion: e.target.checked } })
            }
          />{' '}
          Reduce motion: still idle screens and no transitions, for slow display hardware
        </label>
      </div>

      <Devices
        kioskId={kioskId}
        devices={view.devices}
        pairing={pairing}
        onChange={() => void load()}
      />

      {confirmDelete && (
        <ConfirmModal
          title="Delete this kiosk?"
          message={`“${saved.name}” and its paired screens will stop working. This cannot be undone.`}
          okLabel="Delete"
          danger
          onOk={() => void remove()}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </div>
  );
}

function AddScreen({ onAdd }: { onAdd: (kind: KioskScreenKind) => void }) {
  return (
    <div className="toolbar">
      <select
        value=""
        onChange={(e) => e.target.value && onAdd(e.target.value as KioskScreenKind)}
        aria-label="Add a screen"
        data-testid="kiosk-add-screen"
      >
        <option value="">+ Add a screen…</option>
        {KIOSK_SCREEN_KINDS.map((k) => (
          <option key={k} value={k}>
            {KIOSK_SCREEN_LABEL[k]}
          </option>
        ))}
      </select>
    </div>
  );
}

function ScreenRow({
  index,
  screen,
  count,
  cases,
  teams,
  live,
  onChange,
  onMove,
  onRemove,
  onShow,
}: {
  index: number;
  screen: KioskScreen;
  count: number;
  cases: CaseSummary[];
  teams: TeamLite[];
  live: boolean;
  onChange: (s: KioskScreen) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  /** Null while there are unsaved changes: the live kiosk still has the saved screens. */
  onShow: ((pin: boolean) => void) | null;
}) {
  const set = (patch: Partial<KioskScreen>): void => onChange({ ...screen, ...patch });
  const needsCase = CASE_SCREENS.includes(screen.kind);
  const needsTeam = TEAM_SCREENS.includes(screen.kind);
  return (
    <div className={'kscreen' + (live ? ' live' : '')} data-testid="kiosk-screen-row">
      <div className="toolbar">
        <span className="kscreen-n">{index + 1}</span>
        <b>{KIOSK_SCREEN_LABEL[screen.kind]}</b>
        {needsCase && (
          <select
            value={screen.caseId ?? ''}
            onChange={(e) => set({ caseId: e.target.value || undefined, replayHostId: undefined })}
            aria-label="Case"
          >
            <option value="">Pick a case…</option>
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.restricted ? '🔒 ' : ''}
                {c.number ? `${c.number} · ` : ''}
                {c.name}
              </option>
            ))}
          </select>
        )}
        {needsTeam && (
          <select
            value={screen.teamId ?? ''}
            onChange={(e) => set({ teamId: e.target.value || undefined })}
            aria-label="Team"
          >
            <option value="">Pick a team…</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        <label className="ck">
          for{' '}
          <input
            type="number"
            min={MIN_SCREEN_SECONDS}
            max={MAX_SCREEN_SECONDS}
            value={screen.seconds}
            onChange={(e) =>
              set({
                seconds: Math.min(
                  MAX_SCREEN_SECONDS,
                  Math.max(
                    MIN_SCREEN_SECONDS,
                    Math.round(Number(e.target.value) || MIN_SCREEN_SECONDS),
                  ),
                ),
              })
            }
            style={{ width: 64 }}
            aria-label="Seconds on screen"
          />{' '}
          s
        </label>
        <span className="sp" />
        {onShow && (
          <>
            <button className="btn sm" onClick={() => onShow(false)} title="Show this screen now">
              Show
            </button>
            <button
              className="btn sm"
              onClick={() => onShow(true)}
              title="Show this screen and hold it there"
            >
              Pin
            </button>
          </>
        )}
        <button
          className="btn sm ghost"
          disabled={index === 0}
          onClick={() => onMove(-1)}
          aria-label="Move up"
        >
          ↑
        </button>
        <button
          className="btn sm ghost"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
          aria-label="Move down"
        >
          ↓
        </button>
        <button className="btn sm ghost" onClick={onRemove} aria-label="Remove screen">
          ✕
        </button>
      </div>
      {screen.kind === 'replay' && <ReplayOptions screen={screen} set={set} />}
      {(screen.kind === 'clock' || screen.kind === 'daynight') && (
        <ZonesEditor zones={screen.zones ?? []} onChange={(zones) => set({ zones })} />
      )}
      {screen.kind === 'retro' && (
        <div className="toolbar kscreen-opts">
          Style{' '}
          <select
            value={screen.retroStyle ?? 'grid'}
            onChange={(e) => set({ retroStyle: e.target.value as KioskScreen['retroStyle'] })}
          >
            <option value="grid">Sunset grid</option>
            <option value="sun">Sun and hills</option>
            <option value="rain">Neon rain</option>
            <option value="lava">Lava lamp</option>
          </select>
        </div>
      )}
      {screen.kind === 'activity' && (
        <div className="toolbar kscreen-opts">
          Show the latest{' '}
          <select
            value={screen.limit ?? 12}
            onChange={(e) => set({ limit: Number(e.target.value) })}
          >
            {[6, 12, 20, 30].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>{' '}
          changes
        </div>
      )}
    </div>
  );
}

/** A case's replay branches and event count, for the replay options. */
function useCaseReplayInfo(
  caseId: string | undefined,
): { branches: { hostId: string; label: string; count: number }[]; total: number } | null {
  const [info, setInfo] = useState<{
    caseId: string;
    branches: { hostId: string; label: string; count: number }[];
    total: number;
  } | null>(null);
  useEffect(() => {
    if (!caseId) return;
    let alive = true;
    api<{ state: CaseState }>('GET', `/api/cases/${encodeURIComponent(caseId)}/state`)
      .then((r) => {
        if (!alive) return;
        const events = sortedEvents(r.state);
        setInfo({
          caseId,
          total: events.length,
          branches: replayBranches(r.state, events).map((b) => ({
            hostId: b.hostId,
            label: b.label,
            count: b.eventIds.length,
          })),
        });
      })
      .catch(() => alive && setInfo(null));
    return () => {
      alive = false;
    };
  }, [caseId]);
  return info && info.caseId === caseId ? info : null;
}

const fmtLength = (ms: number): string => {
  const s = Math.ceil(ms / 1000);
  return s < 90 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ''}`.trim();
};

function ReplayOptions({
  screen,
  set,
}: {
  screen: KioskScreen;
  set: (p: Partial<KioskScreen>) => void;
}) {
  const scope = screen.replayScope ?? 'auto';
  const info = useCaseReplayInfo(screen.caseId);
  const pace = kioskReplayPace(screen);
  // How many events one playthrough covers. Auto shows one playthrough per visit, and the
  // whole case is its longest, so size the screen for that.
  const branch =
    info?.branches.find((b) => b.hostId === screen.replayHostId) ?? info?.branches[0] ?? null;
  const count = !info ? null : scope === 'branch' ? (branch?.count ?? 0) : info.total;
  const lengthMs = count === null ? null : replayLengthMs(count, pace);
  const fitSeconds =
    lengthMs === null ? null : Math.min(MAX_SCREEN_SECONDS, Math.ceil(lengthMs / 1000) + 2);
  return (
    <div className="toolbar kscreen-opts">
      Replay{' '}
      <select
        value={scope}
        onChange={(e) => set({ replayScope: e.target.value as KioskScreen['replayScope'] })}
        aria-label="What to replay"
      >
        <option value="auto">Auto: whole case, then each branch, one per visit</option>
        <option value="case">The whole case</option>
        <option value="branch">One branch</option>
      </select>
      {scope === 'branch' && (
        <select
          value={screen.replayHostId ?? ''}
          onChange={(e) => set({ replayHostId: e.target.value || undefined })}
          aria-label="Branch"
        >
          <option value="">First host reached</option>
          {info?.branches.map((h) => (
            <option key={h.hostId} value={h.hostId}>
              Path to {h.label}
            </option>
          ))}
        </select>
      )}
      at{' '}
      <select
        value={paceValue(pace)}
        onChange={(e) => {
          const p = paceOf(e.target.value);
          if ('stepMs' in p) set({ replayStepSeconds: p.stepMs / 1000, replaySeconds: undefined });
          else set({ replaySeconds: p.totalMs / 1000, replayStepSeconds: undefined });
        }}
        aria-label="Replay speed"
        data-testid="kiosk-replay-pace"
      >
        <PaceOptions />
      </select>
      {lengthMs !== null && fitSeconds !== null && (
        <span className="dim" data-testid="kiosk-replay-length">
          One playthrough of {count} events takes {fmtLength(lengthMs)}.
          {screen.seconds < fitSeconds ? (
            <>
              {' '}
              The screen moves on before it ends.{' '}
              <button className="btn sm" onClick={() => set({ seconds: fitSeconds })}>
                Show it for {fmtLength(fitSeconds * 1000)}
              </button>
            </>
          ) : null}
        </span>
      )}
    </div>
  );
}

function ZonesEditor({
  zones,
  onChange,
}: {
  zones: ClockZone[];
  onChange: (z: ClockZone[]) => void;
}) {
  const [label, setLabel] = useState('');
  const [tz, setTz] = useState('');
  const ok = label.trim() && validZone(tz.trim());
  return (
    <div className="kscreen-opts">
      {zones.length === 0 && (
        <span className="dim">Shows UTC and this computer’s zone until you add some.</span>
      )}
      {zones.map((z, i) => (
        <span key={z.label + z.tz} className="kzone">
          {z.label} <i>{z.tz}</i>
          <button
            className="btn sm ghost"
            onClick={() => onChange(zones.filter((_, j) => j !== i))}
            aria-label={`Remove ${z.label}`}
          >
            ✕
          </button>
        </span>
      ))}
      {zones.length < 8 && (
        <span className="toolbar">
          <input
            placeholder="Label, e.g. Op time"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={40}
          />
          <input
            placeholder="Zone, e.g. Asia/Seoul or UTC"
            value={tz}
            onChange={(e) => setTz(e.target.value)}
            list="kiosk-zones"
            maxLength={64}
          />
          <datalist id="kiosk-zones">
            {supportedZones().map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          <button
            className="btn sm"
            disabled={!ok}
            onClick={() => {
              onChange([...zones, { label: label.trim(), tz: tz.trim() }]);
              setLabel('');
              setTz('');
            }}
          >
            Add zone
          </button>
        </span>
      )}
    </div>
  );
}

function supportedZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
  try {
    return ['UTC', ...(intl.supportedValuesOf?.('timeZone') ?? [])];
  } catch {
    return ['UTC'];
  }
}

function Devices({
  kioskId,
  devices,
  pairing,
  onChange,
}: {
  kioskId: string;
  devices: KioskDevice[];
  pairing: boolean;
  onChange: () => void;
}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const pair = async (): Promise<void> => {
    try {
      await api('POST', `/api/kiosks/${kioskId}/devices`, {
        code,
        name: name.trim() || 'Kiosk screen',
      });
      toast('Screen paired; it will show the kiosk in a moment');
      setCode('');
      setName('');
      onChange();
    } catch (err) {
      fail(err, 'pair the screen');
    }
  };
  const unpair = async (d: KioskDevice): Promise<void> => {
    try {
      await api('DELETE', `/api/kiosks/${kioskId}/devices/${d.id}`);
      onChange();
    } catch (err) {
      fail(err, 'unpair the screen');
    }
  };
  return (
    <div className="kpanel" data-testid="kiosk-devices">
      <h3>Paired screens</h3>
      {!pairing && (
        <p className="dim">
          Pairing is off on this server, so only “Open on this computer” works. An admin can turn it
          on at the bottom of the kiosk list.
        </p>
      )}
      {devices.map((d) => (
        <div key={d.id} className="toolbar">
          <b>{d.name}</b>
          <span className="dim">
            paired {new Date(d.createdAt).toLocaleDateString()}
            {d.lastSeenAt ? ` · last seen ${new Date(d.lastSeenAt).toLocaleString()}` : ''}
          </span>
          <span className="sp" />
          <button className="btn sm ghost" onClick={() => void unpair(d)}>
            Unpair
          </button>
        </div>
      ))}
      {pairing && (
        <>
          <p className="dim">
            On the wall screen, open Midden and choose “Use this screen as a kiosk” on the sign-in
            page. Enter the code it shows here.
          </p>
          <div className="toolbar">
            <input
              placeholder="Code, e.g. ABC-123"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              maxLength={16}
              style={{ width: 150, textTransform: 'uppercase' }}
              data-testid="kiosk-pair-code"
            />
            <input
              placeholder="Name, e.g. Ops room TV"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
            />
            <button
              className="btn"
              disabled={code.trim().length < 4}
              onClick={() => void pair()}
              data-testid="kiosk-pair"
            >
              Pair a screen
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** The time, refreshed every `everyMs`, for rendering things that expire. */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

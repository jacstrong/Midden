import { useEffect } from 'react';
import { create } from 'zustand';
import { useUiStore, VIEW_IDS, type ViewId } from '../store/useUiStore';

export type CaseView = ViewId | 'history';
export const CASE_VIEWS: CaseView[] = [...VIEW_IDS, 'history'];

export type Route =
  | { kind: 'login' }
  | { kind: 'cases' }
  | { kind: 'users' }
  /** Server-wide settings (admin): the classification banner. */
  | { kind: 'settings' }
  | { kind: 'tokens' }
  | { kind: 'password' }
  /** A case view; `eventId` or `hostId` opens that event's or host's editor over it. */
  | {
      kind: 'case';
      caseId: string;
      view: CaseView;
      eventId?: string | undefined;
      hostId?: string | undefined;
    }
  /** A task board or table; `taskNum` opens that task's drawer over it. */
  | { kind: 'tasks'; viewId: string; taskNum: number | null }
  /** Counts for leads: open work, throughput, cycle time, burndown. */
  | { kind: 'insights' }
  | { kind: 'teams' }
  | { kind: 'playbooks' }
  /** Notifications, or the preferences for them. */
  | { kind: 'inbox'; tab: 'inbox' | 'prefs' }
  /** The kiosks you manage (lazy-loaded). */
  | { kind: 'kiosks' }
  /**
   * A kiosk on this screen: `kioskId` plays it under your own session (a second monitor);
   * null is a screen paired to a kiosk, or waiting to be paired.
   */
  | { kind: 'kiosk'; kioskId: string | null }
  | { kind: 'standalone'; view: ViewId };

const isView = (v: string | undefined): v is ViewId => !!v && (VIEW_IDS as string[]).includes(v);
const isCaseView = (v: string | undefined): v is CaseView =>
  !!v && (CASE_VIEWS as string[]).includes(v);
/** The path segment before an item id in a case route: `e` for an event, `h` for a host. */
const isItemMark = (v: string | undefined): v is 'e' | 'h' => v === 'e' || v === 'h';

/**
 * Hash routes work from file:// too. Hosted: #/cases, #/c/<id>/<view>[/e/<eventId>|/h/<hostId>] (or
 * #/c/<id>/e/<eventId> and #/c/<id>/h/<hostId> for a bare event or host link), #/tasks/<view>[/t/<num>], #/tasks/insights,
 * #/teams, #/playbooks, #/inbox[/prefs], #/users, #/settings, #/login. Standalone: #/<view>.
 */
export function parseRoute(hash: string, mode: 'server' | 'standalone'): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (mode === 'standalone')
    return { kind: 'standalone', view: isView(parts[0]) ? parts[0] : 'graph' };
  switch (parts[0]) {
    case 'login':
      return { kind: 'login' };
    case 'users':
      return { kind: 'users' };
    case 'settings':
      return { kind: 'settings' };
    case 'tokens':
      return { kind: 'tokens' };
    case 'password':
      return { kind: 'password' };
    case 'teams':
      return { kind: 'teams' };
    case 'kiosks':
      return { kind: 'kiosks' };
    case 'kiosk':
      return { kind: 'kiosk', kioskId: parts[1] ? decodeURIComponent(parts[1]) : null };
    case 'playbooks':
      return { kind: 'playbooks' };
    case 'inbox':
      return { kind: 'inbox', tab: parts[1] === 'prefs' ? 'prefs' : 'inbox' };
    case 'tasks': {
      if (parts[1] === 'insights') return { kind: 'insights' };
      // #/tasks, #/tasks/<view>, #/tasks/<view>/t/<num>, and #/tasks/t/<num> for a bare link
      const bare = parts[1] === 't';
      const viewId = bare ? 'mine' : parts[1] || 'mine';
      const numPart = bare ? parts[2] : parts[2] === 't' ? parts[3] : undefined;
      const n = numPart ? Number(numPart.replace(/^T-/i, '')) : NaN;
      return { kind: 'tasks', viewId, taskNum: Number.isInteger(n) && n > 0 ? n : null };
    }
    case 'c': {
      const caseId = parts[1];
      if (!caseId) return { kind: 'cases' };
      // #/c/<id>/<e|h>/<itemId> or #/c/<id>/<view>/<e|h>/<itemId>
      const at = isItemMark(parts[2]) ? 2 : isItemMark(parts[3]) ? 3 : -1;
      const mark = at > 0 ? parts[at] : undefined;
      const raw = at > 0 ? parts[at + 1] : undefined;
      const itemId = raw ? decodeURIComponent(raw) : undefined;
      // a bare host link lands on the hosts tab; everything else on the graph
      const fallback: CaseView = at === 2 && mark === 'h' ? 'hosts' : 'graph';
      const view = isCaseView(parts[2]) ? parts[2] : fallback;
      if (!itemId) return { kind: 'case', caseId, view };
      return mark === 'h'
        ? { kind: 'case', caseId, view, hostId: itemId }
        : { kind: 'case', caseId, view, eventId: itemId };
    }
    default:
      return { kind: 'cases' };
  }
}

export function routeHash(r: Route): string {
  switch (r.kind) {
    case 'login':
      return '#/login';
    case 'cases':
      return '#/cases';
    case 'users':
      return '#/users';
    case 'settings':
      return '#/settings';
    case 'tokens':
      return '#/tokens';
    case 'password':
      return '#/password';
    case 'case':
      return (
        `#/c/${r.caseId}/${r.view}` +
        (r.eventId
          ? `/e/${encodeURIComponent(r.eventId)}`
          : r.hostId
            ? `/h/${encodeURIComponent(r.hostId)}`
            : '')
      );
    case 'tasks':
      return `#/tasks/${r.viewId}` + (r.taskNum ? `/t/${r.taskNum}` : '');
    case 'insights':
      return '#/tasks/insights';
    case 'teams':
      return '#/teams';
    case 'kiosks':
      return '#/kiosks';
    case 'kiosk':
      return r.kioskId ? `#/kiosk/${encodeURIComponent(r.kioskId)}` : '#/kiosk';
    case 'playbooks':
      return '#/playbooks';
    case 'inbox':
      return r.tab === 'prefs' ? '#/inbox/prefs' : '#/inbox';
    case 'standalone':
      return `#/${r.view}`;
  }
}

/** Back-compat helper used by tests: which UI view a hash points at in standalone mode. */
export function parseHash(hash: string): ViewId | null {
  const m = /^#\/?([a-z]+)/.exec(hash);
  const v = m?.[1];
  return isView(v) ? v : null;
}

interface RouteState {
  route: Route;
  /** `replace` swaps the current history entry instead of adding one, so Back skips it. */
  navigate(r: Route, opts?: { replace?: boolean }): void;
}

const MODE = __MIDDEN_MODE__ === 'standalone' ? 'standalone' : 'server';

export const useRoute = create<RouteState>((set) => ({
  route: parseRoute(typeof location !== 'undefined' ? location.hash : '', MODE),
  navigate(r, opts) {
    const h = routeHash(r);
    if (location.hash !== h) {
      if (opts?.replace) history.replaceState(history.state, '', h);
      else location.hash = h;
    }
    set({ route: { ...r } });
  },
}));

/** Keeps the route store and the UI view in sync with the address bar. */
export function useHashRouter(): void {
  const navigate = useRoute((s) => s.navigate);
  const setView = useUiStore((s) => s.setView);
  useEffect(() => {
    const sync = (): void => {
      const r = parseRoute(location.hash, MODE);
      useRoute.setState({ route: r });
      if (r.kind === 'standalone') setView(r.view);
      if (r.kind === 'case' && r.view !== 'history') setView(r.view);
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [navigate, setView]);
}

/** Navigate to a view within the current context (standalone view or case view). */
export function goToView(view: CaseView): void {
  const { route, navigate } = useRoute.getState();
  if (route.kind === 'case') navigate({ ...route, view });
  else if (route.kind === 'standalone' && view !== 'history')
    navigate({ kind: 'standalone', view });
}

/** The address of an event in a hosted case, as it would appear in the address bar. */
export function eventUrl(caseId: string, eventId: string, view: CaseView = 'graph'): string {
  return location.href.split('#')[0] + routeHash({ kind: 'case', caseId, view, eventId });
}

/** The address of a host in a hosted case, as it would appear in the address bar. */
export function hostUrl(caseId: string, hostId: string, view: CaseView = 'hosts'): string {
  return location.href.split('#')[0] + routeHash({ kind: 'case', caseId, view, hostId });
}

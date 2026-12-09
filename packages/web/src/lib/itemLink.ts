import { useEffect, useRef } from 'react';
import { useRoute, type Route } from './router';
import { useUiStore, type ModalState } from '../store/useUiStore';
import { useCaseStore } from '../store/useCaseStore';
import { toast } from '../store/useToasts';

/** Something in a case that has its own address: an event or a host. */
interface Item {
  kind: 'event' | 'host';
  id: string;
}

type CaseRoute = Extract<Route, { kind: 'case' }>;

const same = (a: Item | undefined, b: Item | undefined): boolean =>
  a?.kind === b?.kind && a?.id === b?.id;

/** The saved event or host whose editor is open, if any (a new one has no address yet). */
function openItem(modal: ModalState): Item | undefined {
  if ((modal.kind === 'event' || modal.kind === 'host') && modal.id)
    return { kind: modal.kind, id: modal.id };
  return undefined;
}

/** The event or host an address points at. */
function routeItem(r: CaseRoute): Item | undefined {
  if (r.eventId) return { kind: 'event', id: r.eventId };
  if (r.hostId) return { kind: 'host', id: r.hostId };
  return undefined;
}

function withItem(r: CaseRoute, item: Item | undefined): CaseRoute {
  return {
    ...r,
    eventId: item?.kind === 'event' ? item.id : undefined,
    hostId: item?.kind === 'host' ? item.id : undefined,
  };
}

/**
 * Keeps an event's or host's editor and the address bar in step in a hosted case, so copying
 * the URL links to it: opening one writes `#/c/<case>/<view>/e/<id>` (or `/h/<id>` for a host),
 * closing it takes it off again, and arriving at such an address (a pasted link, or one edited
 * by hand) opens it once the case has loaded. Both directions replace the history entry, so
 * Back leaves the case rather than toggling the editor.
 */
export function useItemLink(caseId: string): void {
  const route = useRoute((s) => s.route);
  const modal = useUiStore((s) => s.modal);
  const ready = useCaseStore((s) => s.loaded && s.caseId === caseId);
  const linked = route.kind === 'case' && route.caseId === caseId ? routeItem(route) : undefined;
  const linkedKind = linked?.kind;
  const linkedId = linked?.id;

  // Editor → address bar. Runs on a change of editor only, so a link that has just been
  // opened keeps its item while the case loads.
  const shown = useRef<Item | undefined>(undefined);
  useEffect(() => {
    const item = openItem(modal);
    const prev = shown.current;
    shown.current = item;
    if (same(item, prev)) return;
    const { route: r, navigate } = useRoute.getState();
    if (r.kind !== 'case' || r.caseId !== caseId) return;
    const current = routeItem(r);
    if (item) {
      if (!same(current, item)) navigate(withItem(r, item), { replace: true });
    } else if (prev && same(current, prev)) {
      navigate(withItem(r, undefined), { replace: true });
    }
  }, [modal, caseId]);

  // Address bar → editor, once the case has loaded.
  useEffect(() => {
    if (!linkedKind || !linkedId || !ready) return;
    const item: Item = { kind: linkedKind, id: linkedId };
    const ui = useUiStore.getState();
    if (same(openItem(ui.modal), item)) return;
    const state = useCaseStore.getState().state;
    if (item.kind === 'event' && state.events[item.id]) {
      ui.select(item.id);
      ui.openModal({ kind: 'event', id: item.id });
      return;
    }
    if (item.kind === 'host' && state.hosts[item.id]) {
      ui.openModal({ kind: 'host', id: item.id });
      return;
    }
    toast(`That ${item.kind} is not in this case. It may have been deleted.`, 'bad');
    const { route: r, navigate } = useRoute.getState();
    if (r.kind === 'case') navigate(withItem(r, undefined), { replace: true });
  }, [linkedKind, linkedId, ready]);
}

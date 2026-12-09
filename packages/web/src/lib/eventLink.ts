import { useEffect, useRef } from 'react';
import { useRoute } from './router';
import { useUiStore } from '../store/useUiStore';
import { useCaseStore } from '../store/useCaseStore';
import { toast } from '../store/useToasts';

/**
 * Keeps an event's editor and the address bar in step in a hosted case, so copying the URL
 * links to the event: opening an event writes `#/c/<case>/<view>/e/<id>`, closing it takes the
 * event off again, and arriving at such an address (a pasted link, or one edited by hand)
 * opens the event once the case has loaded. Both directions replace the history entry, so
 * Back leaves the case rather than toggling the editor.
 */
export function useEventLink(caseId: string): void {
  const route = useRoute((s) => s.route);
  const modal = useUiStore((s) => s.modal);
  const ready = useCaseStore((s) => s.loaded && s.caseId === caseId);
  const eventId = route.kind === 'case' && route.caseId === caseId ? route.eventId : undefined;

  // Editor → address bar. Runs on a change of editor only, so a link that has just been
  // opened keeps its event while the case loads.
  const shown = useRef<string | undefined>(undefined);
  useEffect(() => {
    const id = modal.kind === 'event' && modal.id ? modal.id : undefined;
    const prev = shown.current;
    shown.current = id;
    if (id === prev) return;
    const { route: r, navigate } = useRoute.getState();
    if (r.kind !== 'case' || r.caseId !== caseId) return;
    if (id) {
      if (r.eventId !== id) navigate({ ...r, eventId: id }, { replace: true });
    } else if (prev && r.eventId === prev) {
      navigate({ ...r, eventId: undefined }, { replace: true });
    }
  }, [modal, caseId]);

  // Address bar → editor, once the case's events are here.
  useEffect(() => {
    if (!eventId || !ready) return;
    const ui = useUiStore.getState();
    if (ui.modal.kind === 'event' && ui.modal.id === eventId) return;
    if (useCaseStore.getState().state.events[eventId]) {
      ui.select(eventId);
      ui.openModal({ kind: 'event', id: eventId });
      return;
    }
    toast('That event is not in this case. It may have been deleted.', 'bad');
    const { route: r, navigate } = useRoute.getState();
    if (r.kind === 'case') navigate({ ...r, eventId: undefined }, { replace: true });
  }, [eventId, ready]);
}

/** What the "link a case item" picker searches: hosts, events and indicators. */
import {
  fmtParts,
  hostName,
  iocIndex,
  sortedEvents,
  toEpoch,
  type CaseRef,
  type CaseState,
} from '@midden/core';

export interface RefCandidate {
  ref: CaseRef;
  /** Inserted as the link label unless text was selected. */
  label: string;
  detail: string;
  /** Lower-cased text searched besides the label. */
  hay: string;
}

const KIND_ORDER: Record<CaseRef['kind'], number> = { host: 0, ioc: 1, event: 2, attachment: 3 };

const utcMinute = (ts: string): string => {
  const p = fmtParts(toEpoch(ts), 0);
  return `${p.date} ${p.time.slice(0, 5)}Z`;
};

export function refCandidates(state: CaseState): RefCandidate[] {
  const out: RefCandidate[] = [];
  for (const h of Object.values(state.hosts))
    out.push({
      ref: { kind: 'host', id: h.id },
      label: h.name,
      detail: [h.ip, h.role].filter(Boolean).join(' · ') || 'host',
      hay: [h.name, h.ip, h.role, h.os].join(' ').toLowerCase(),
    });
  const events = sortedEvents(state);
  for (const g of Object.values(iocIndex(events)))
    out.push({
      ref: { kind: 'ioc', id: g.value },
      label: g.value,
      detail: `${g.type || 'indicator'} · ${g.events.length} sighting${g.events.length === 1 ? '' : 's'}`,
      hay: [g.value, g.type].join(' ').toLowerCase(),
    });
  for (const e of events) {
    const what = e.activity || e.indicator || 'Event';
    out.push({
      ref: { kind: 'event', id: e.id },
      label: what.length > 80 ? what.slice(0, 79) + '…' : what,
      detail: `${utcMinute(e.ts)} · ${hostName(state, e.hostId)}`,
      hay: [what, e.indicator, e.user, e.technique, hostName(state, e.hostId)]
        .join(' ')
        .toLowerCase(),
    });
  }
  return out;
}

/**
 * Best matches first: label starts with the query, then label contains it, then any other
 * field does. Within a rank, hosts before indicators before events (events keep time order).
 */
export function searchRefs(all: RefCandidate[], query: string, limit = 12): RefCandidate[] {
  const q = query.trim().toLowerCase();
  const scored: Array<[number, number, RefCandidate]> = [];
  all.forEach((c, i) => {
    if (!q) return void scored.push([0, i, c]);
    const label = c.label.toLowerCase();
    const rank = label.startsWith(q) ? 0 : label.includes(q) ? 1 : c.hay.includes(q) ? 2 : -1;
    if (rank >= 0) scored.push([rank, i, c]);
  });
  scored.sort(
    (a, b) => a[0] - b[0] || KIND_ORDER[a[2].ref.kind] - KIND_ORDER[b[2].ref.kind] || a[1] - b[1],
  );
  return scored.slice(0, limit).map((s) => s[2]);
}

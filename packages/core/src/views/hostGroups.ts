/**
 * Sorting and grouping of hosts, shared by the Hosts tab, the branch graph's lanes and the
 * host filter. A group is named by a token such as `net:10.1.2.0/24`, `crit:high` or
 * `status:compromised`; the same token is what the host filter stores when an analyst picks
 * a whole group, so the filter keeps its meaning even if the view's prefix length changes.
 */
import type { CaseState, Event, Host } from '../domain/types.js';
import { CRITICALITY, HOST_STATUS } from '../domain/reference.js';
import { compareIps, hostIps, netKey } from '../ip/ip.js';
import { toEpoch } from '../time/time.js';

export type HostSort = 'first' | 'last' | 'name' | 'ip' | 'crit' | 'status';
export type HostGroupBy = 'none' | 'subnet' | 'crit' | 'status';

export const HOST_SORTS: ReadonlyArray<{ id: HostSort; label: string }> = [
  { id: 'first', label: 'First activity' },
  { id: 'last', label: 'Last activity' },
  { id: 'name', label: 'Name' },
  { id: 'ip', label: 'IP address' },
  { id: 'crit', label: 'Criticality' },
  { id: 'status', label: 'Status' },
];

export const HOST_GROUPINGS: ReadonlyArray<{ id: HostGroupBy; label: string }> = [
  { id: 'none', label: 'No grouping' },
  { id: 'subnet', label: 'Subnet' },
  { id: 'crit', label: 'Criticality' },
  { id: 'status', label: 'Status' },
];

/** Prefix lengths offered for subnet grouping. IPv6 addresses always group by /64. */
export const SUBNET_PREFIXES = [8, 12, 16, 20, 22, 23, 24, 25, 26, 27, 28] as const;
export const DEFAULT_SUBNET_BITS = 24;

export interface HostOrder {
  sort: HostSort;
  group: HostGroupBy;
  /** IPv4 prefix length for subnet grouping. */
  bits: number;
}

export interface HostGroup {
  /** Group token (`net:…`, `crit:…`, `status:…`), or '' for the leftovers group. */
  key: string;
  label: string;
  color: string | null;
  ids: string[];
}

export interface HostActivity {
  /** Order in which the attacker first reached the host (as target or pivot source). */
  rank: number;
  first: number;
  last: number;
}

/** First-reached rank and first/last activity per host id, from events in timeline order. */
export function hostActivity(events: Event[]): Map<string, HostActivity> {
  const m = new Map<string, HostActivity>();
  for (const e of events) {
    const t = toEpoch(e.ts);
    for (const id of [e.srcHostId, e.hostId]) {
      if (!id) continue;
      const a = m.get(id);
      if (a) {
        a.last = Math.max(a.last, t);
      } else {
        m.set(id, { rank: m.size, first: t, last: t });
      }
    }
  }
  return m;
}

const CRIT_RANK = new Map<string, number>(CRITICALITY.map((c, i) => [c, i]));
const STATUS_RANK = new Map<string, number>(HOST_STATUS.map((s, i) => [s.id, i]));
const STATUS_BY_ID = new Map(HOST_STATUS.map((s) => [s.id as string, s]));
const CRIT_COLOR: Record<string, string> = {
  'crown jewel': '#ff2e88',
  high: '#ffb020',
  moderate: '#22e8ff',
  low: '#6d8299',
};

const nameCmp = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Host ids (lane keys may also be non-host keys such as the unassigned lane) in the requested
 * order. Ties fall back to first-reached order, then name, so the result is stable.
 */
export function sortHostIds(
  state: Pick<CaseState, 'hosts'>,
  ids: string[],
  sort: HostSort,
  activity: Map<string, HostActivity>,
): string[] {
  const pos = new Map(ids.map((id, i) => [id, i]));
  const rank = (id: string): number => activity.get(id)?.rank ?? 1e9 + pos.get(id)!;
  const host = (id: string): Host | undefined => state.hosts[id];
  const firstIp = (id: string): string | undefined => hostIps(host(id)?.ip ?? '')[0];
  const by = (a: string, b: string): number => {
    switch (sort) {
      case 'first':
        return 0;
      case 'last': {
        // Most recently active first; hosts with no activity at the end.
        const la = activity.get(a)?.last ?? -Infinity;
        const lb = activity.get(b)?.last ?? -Infinity;
        return la === lb ? 0 : lb > la ? 1 : -1;
      }
      case 'name':
        return nameCmp(host(a)?.name ?? '￿', host(b)?.name ?? '￿');
      case 'ip': {
        const ia = firstIp(a);
        const ib = firstIp(b);
        if (!ia || !ib) return ia ? -1 : ib ? 1 : 0;
        return compareIps(ia, ib);
      }
      case 'crit':
        return (
          (CRIT_RANK.get(host(a)?.crit ?? '') ?? 99) - (CRIT_RANK.get(host(b)?.crit ?? '') ?? 99)
        );
      case 'status':
        return (
          (STATUS_RANK.get(host(a)?.status ?? '') ?? 99) -
          (STATUS_RANK.get(host(b)?.status ?? '') ?? 99)
        );
    }
  };
  return [...ids].sort(
    (a, b) =>
      by(a, b) ||
      rank(a) - rank(b) ||
      nameCmp(host(a)?.name ?? '', host(b)?.name ?? '') ||
      pos.get(a)! - pos.get(b)!,
  );
}

/** Every group a host belongs to under a grouping: one per subnet its addresses fall in. */
export function hostGroupTokens(host: Host | undefined, by: HostGroupBy, bits: number): string[] {
  if (!host || by === 'none') return [];
  if (by === 'crit') return host.crit ? ['crit:' + host.crit] : [];
  if (by === 'status') return host.status ? ['status:' + host.status] : [];
  const nets: string[] = [];
  for (const ip of hostIps(host.ip)) {
    const k = netKey(ip, bits);
    if (k !== 'unknown' && !nets.includes(k)) nets.push(k);
  }
  return nets.map((n) => 'net:' + n);
}

/** Human label for a group token. */
export function hostGroupLabel(token: string): string {
  const [kind, value = ''] = splitToken(token);
  if (kind === 'net') return value;
  if (kind === 'crit') return value.charAt(0).toUpperCase() + value.slice(1);
  if (kind === 'status') return STATUS_BY_ID.get(value)?.label ?? value;
  return token;
}

/** Label for a group token with its kind, for filter chips: `Subnet 10.1.2.0/24`. */
export function hostGroupChipLabel(token: string): string {
  const [kind] = splitToken(token);
  const prefix = kind === 'net' ? 'Subnet' : kind === 'crit' ? 'Criticality' : 'Status';
  return `${prefix}: ${hostGroupLabel(token)}`;
}

export function hostGroupColor(token: string): string | null {
  const [kind, value = ''] = splitToken(token);
  if (kind === 'crit') return CRIT_COLOR[value] ?? null;
  if (kind === 'status') return STATUS_BY_ID.get(value)?.color ?? null;
  return null;
}

/** True when a token names a group rather than a single host id. */
export function isHostGroupToken(token: string): boolean {
  return /^(net|crit|status):/.test(token);
}

function splitToken(token: string): [string, string | undefined] {
  const i = token.indexOf(':');
  return i < 0 ? [token, undefined] : [token.slice(0, i), token.slice(i + 1)];
}

function groupRank(token: string): [number, string] {
  const [kind, value = ''] = splitToken(token);
  if (kind === 'crit') return [CRIT_RANK.get(value) ?? 99, value];
  if (kind === 'status') return [STATUS_RANK.get(value) ?? 99, value];
  return [0, value];
}

function compareGroups(a: string, b: string): number {
  if (a.startsWith('net:') && b.startsWith('net:')) {
    const ba = a.slice(4).split('/')[0]!;
    const bb = b.slice(4).split('/')[0]!;
    return compareIps(ba, bb) || nameCmp(a, b);
  }
  const [ra, va] = groupRank(a);
  const [rb, vb] = groupRank(b);
  return ra - rb || nameCmp(va, vb);
}

const LEFTOVER_LABEL: Record<HostGroupBy, string> = {
  none: '',
  subnet: 'No address',
  crit: 'Criticality not set',
  status: 'Status not set',
};

/**
 * Sorts the ids, then splits them into groups in a natural order (subnets by address,
 * criticality from crown jewel down, status from compromised down). Ids with no group, such
 * as hosts with no address or lanes that are not case hosts, go in a last group keyed ''.
 *
 * `multi` says what to do with a host in several subnets: `all` lists it in each (the Hosts
 * tab), `first` only in its first address's subnet (graph lanes, which cannot repeat).
 */
export function groupHosts(
  state: Pick<CaseState, 'hosts'>,
  ids: string[],
  order: HostOrder,
  activity: Map<string, HostActivity>,
  multi: 'all' | 'first' = 'all',
): HostGroup[] {
  const sorted = sortHostIds(state, ids, order.sort, activity);
  if (order.group === 'none') return [{ key: '', label: '', color: null, ids: sorted }];
  const groups = new Map<string, string[]>();
  const leftovers: string[] = [];
  for (const id of sorted) {
    let tokens = hostGroupTokens(state.hosts[id], order.group, order.bits);
    if (multi === 'first') tokens = tokens.slice(0, 1);
    if (!tokens.length) leftovers.push(id);
    for (const t of tokens) {
      const list = groups.get(t);
      if (list) list.push(id);
      else groups.set(t, [id]);
    }
  }
  const out: HostGroup[] = [...groups.keys()].sort(compareGroups).map((key) => ({
    key,
    label: hostGroupLabel(key),
    color: hostGroupColor(key),
    ids: groups.get(key)!,
  }));
  if (leftovers.length)
    out.push({ key: '', label: LEFTOVER_LABEL[order.group], color: null, ids: leftovers });
  return out;
}

/** Whether a host belongs to the group a token names (any of its addresses, for subnets). */
export function hostInGroup(host: Host, token: string): boolean {
  const [kind, value = ''] = splitToken(token);
  if (kind === 'crit') return host.crit === value;
  if (kind === 'status') return host.status === value;
  if (kind === 'net') {
    const bits = Number(value.split('/')[1]);
    if (!Number.isFinite(bits)) return false;
    return hostIps(host.ip).some((ip) => netKey(ip, bits) === value);
  }
  return false;
}

/**
 * Host ids that match any of the host-filter picks: host ids as they are, and every host in
 * each picked group. Returns null when there are no picks (no host filter).
 */
export function resolveHostPicks(
  state: Pick<CaseState, 'hosts'>,
  picks: string[],
): Set<string> | null {
  if (!picks.length) return null;
  const out = new Set<string>();
  const groups: string[] = [];
  for (const p of picks) {
    if (isHostGroupToken(p)) groups.push(p);
    else out.add(p);
  }
  if (groups.length)
    for (const h of Object.values(state.hosts))
      if (groups.some((g) => hostInGroup(h, g))) out.add(h.id);
  return out;
}

/** Groups present among the case's hosts, for the host filter's group picks. */
export function hostGroupOptions(
  state: Pick<CaseState, 'hosts'>,
  bits: number,
): Array<{ token: string; label: string; count: number }> {
  const hosts = Object.values(state.hosts);
  const out: Array<{ token: string; label: string; count: number }> = [];
  for (const by of ['subnet', 'crit', 'status'] as const) {
    const counts = new Map<string, number>();
    for (const h of hosts)
      for (const t of hostGroupTokens(h, by, bits)) counts.set(t, (counts.get(t) ?? 0) + 1);
    for (const t of [...counts.keys()].sort(compareGroups))
      out.push({ token: t, label: hostGroupChipLabel(t), count: counts.get(t)! });
  }
  return out;
}

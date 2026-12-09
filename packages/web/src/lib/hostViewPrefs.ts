/**
 * How the Hosts tab and the branch graph sort and group hosts, and the subnet prefix length
 * both use, remembered per browser. Nothing here is written to the case.
 */
import { create } from 'zustand';
import {
  DEFAULT_SUBNET_BITS,
  HOST_GROUPINGS,
  HOST_SORTS,
  SUBNET_PREFIXES,
  type HostGroupBy,
  type HostOrder,
  type HostSort,
} from '@midden/core';

export type HostViewId = 'hosts' | 'graph';

export interface HostViewPrefs {
  hosts: { sort: HostSort; group: HostGroupBy };
  graph: { sort: HostSort; group: HostGroupBy };
  bits: number;
}

const KEY = 'midden:host-views';

export function defaultHostViewPrefs(): HostViewPrefs {
  return {
    hosts: { sort: 'first', group: 'none' },
    graph: { sort: 'first', group: 'none' },
    bits: DEFAULT_SUBNET_BITS,
  };
}

const isSort = (v: unknown): v is HostSort => HOST_SORTS.some((s) => s.id === v);
const isGroup = (v: unknown): v is HostGroupBy => HOST_GROUPINGS.some((g) => g.id === v);

function view(raw: unknown, fallback: HostViewPrefs['hosts']): HostViewPrefs['hosts'] {
  const r = (raw ?? {}) as Partial<HostViewPrefs['hosts']>;
  return {
    sort: isSort(r.sort) ? r.sort : fallback.sort,
    group: isGroup(r.group) ? r.group : fallback.group,
  };
}

export function loadHostViewPrefs(): HostViewPrefs {
  const d = defaultHostViewPrefs();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<HostViewPrefs> | null;
    return {
      hosts: view(raw?.hosts, d.hosts),
      graph: view(raw?.graph, d.graph),
      bits: (SUBNET_PREFIXES as readonly number[]).includes(raw?.bits as number)
        ? (raw!.bits as number)
        : d.bits,
    };
  } catch {
    return d;
  }
}

interface HostViewStore extends HostViewPrefs {
  setView(id: HostViewId, patch: Partial<HostViewPrefs['hosts']>): void;
  setBits(bits: number): void;
}

function save(p: HostViewPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ hosts: p.hosts, graph: p.graph, bits: p.bits }));
  } catch {
    // Private browsing or a full quota: the choice lasts for this page instead.
  }
}

export const useHostViewPrefs = create<HostViewStore>((set, get) => ({
  ...loadHostViewPrefs(),
  setView(id, patch) {
    set({ [id]: { ...get()[id], ...patch } } as Partial<HostViewPrefs>);
    save(get());
  },
  setBits(bits) {
    set({ bits });
    save(get());
  },
}));

/** The order a view should use, with the shared prefix length. */
export function useHostOrder(id: HostViewId): HostOrder {
  const v = useHostViewPrefs((s) => s[id]);
  const bits = useHostViewPrefs((s) => s.bits);
  return { ...v, bits };
}

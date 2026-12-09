import {
  HOST_GROUPINGS,
  HOST_SORTS,
  SUBNET_PREFIXES,
  type HostGroupBy,
  type HostSort,
} from '@midden/core';
import { useHostViewPrefs, type HostViewId } from '../lib/hostViewPrefs';

/** Group-by, prefix length (for subnets) and sort pickers for the Hosts tab and the graph. */
export function HostOrderControls({
  view,
  sortLabel = 'Sort',
}: {
  view: HostViewId;
  sortLabel?: string;
}) {
  const prefs = useHostViewPrefs((s) => s[view]);
  const bits = useHostViewPrefs((s) => s.bits);
  const setView = useHostViewPrefs((s) => s.setView);
  const setBits = useHostViewPrefs((s) => s.setBits);
  const idp = view === 'graph' ? 'g' : 'h';
  return (
    <div className="hostorder">
      <label htmlFor={idp + 'Group'}>Group</label>
      <select
        id={idp + 'Group'}
        value={prefs.group}
        onChange={(e) => setView(view, { group: e.target.value as HostGroupBy })}
      >
        {HOST_GROUPINGS.map((g) => (
          <option key={g.id} value={g.id}>
            {g.label}
          </option>
        ))}
      </select>
      {prefs.group === 'subnet' && (
        <select
          aria-label="Subnet prefix length"
          title="IPv4 prefix length (IPv6 always groups by /64)"
          value={bits}
          onChange={(e) => setBits(Number(e.target.value))}
        >
          {SUBNET_PREFIXES.map((b) => (
            <option key={b} value={b}>
              /{b}
            </option>
          ))}
        </select>
      )}
      <label htmlFor={idp + 'Sort'}>{sortLabel}</label>
      <select
        id={idp + 'Sort'}
        value={prefs.sort}
        onChange={(e) => setView(view, { sort: e.target.value as HostSort })}
      >
        {HOST_SORTS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>
    </div>
  );
}

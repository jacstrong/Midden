import { describe, expect, it } from 'vitest';
import { demoCaseState } from '@midden/core';
import { refCandidates, searchRefs } from './caseRefSearch';

describe('case item search', () => {
  const all = refCandidates(demoCaseState());

  it('offers every host, indicator and event', () => {
    const kinds = new Set(all.map((c) => c.ref.kind));
    expect(kinds).toEqual(new Set(['host', 'ioc', 'event']));
    expect(all.find((c) => c.ref.id === 'h_dc')?.label).toBe('DC-CORP-01');
    const ip = all.find((c) => c.ref.kind === 'ioc' && c.ref.id === '185.243.115.44');
    expect(ip?.detail).toMatch(/sightings?$/);
  });

  it('ranks label prefixes first, then hosts before indicators before events', () => {
    const hits = searchRefs(all, 'srv');
    expect(hits.slice(0, 2).map((c) => c.label)).toEqual(['SRV-FILE-02', 'SRV-BKP-01']);
    expect(hits.slice(2).every((c) => c.ref.kind !== 'host' || !c.label.startsWith('SRV'))).toBe(
      true,
    );
  });

  it('matches other fields when the label does not, and is case-insensitive', () => {
    const hits = searchRefs(all, 'dc-corp-01');
    expect(hits[0]).toMatchObject({ ref: { kind: 'host', id: 'h_dc' } });
    // events on that host match through their host name
    expect(hits.slice(1).some((c) => c.ref.kind === 'event')).toBe(true);
  });

  it('returns nothing for a query that matches nothing, and limits the list', () => {
    expect(searchRefs(all, 'zzzz-no-such-thing')).toEqual([]);
    expect(searchRefs(all, '', 5)).toHaveLength(5);
  });
});

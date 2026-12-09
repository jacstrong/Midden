import { describe, expect, it } from 'vitest';
import { demoCaseState } from '../demo/demoCase.js';
import { sortedEvents } from '../codec/casefile.js';
import { TACTIC_BY_ID } from '../domain/reference.js';
import type { CaseState } from '../domain/types.js';
import { defaultFilters, filterEvents } from './derive.js';
import { G, layoutBranchGraph } from './graph.js';
import {
  groupHosts,
  hostActivity,
  hostGroupOptions,
  hostGroupTokens,
  resolveHostPicks,
  sortHostIds,
} from './hostGroups.js';

const base = demoCaseState();
// Give the DC a second address in another subnet to exercise multi-IP hosts.
const state: CaseState = {
  ...base,
  hosts: { ...base.hosts, h_dc: { ...base.hosts.h_dc!, ip: '10.20.1.5, 10.30.0.5' } },
};
const events = sortedEvents(state);
const act = hostActivity(events);
const ids = Object.keys(state.hosts);

describe('host sorting', () => {
  it('orders by first-reached, name, ip, criticality and status', () => {
    expect(sortHostIds(state, ids, 'first', act)).toEqual([
      'h_wks',
      'h_file',
      'h_dc',
      'h_bkp',
      'h_vpn',
    ]);
    expect(sortHostIds(state, ids, 'name', act)).toEqual([
      'h_dc',
      'h_bkp',
      'h_file',
      'h_vpn',
      'h_wks',
    ]);
    expect(sortHostIds(state, ids, 'ip', act)).toEqual([
      'h_dc',
      'h_wks',
      'h_file',
      'h_bkp',
      'h_vpn',
    ]);
    expect(sortHostIds(state, ids, 'crit', act)).toEqual([
      'h_dc',
      'h_bkp',
      'h_file',
      'h_vpn',
      'h_wks',
    ]);
    expect(sortHostIds(state, ids, 'status', act).at(-1)).toBe('h_vpn');
    // Hosts with no activity go last when sorting by last activity.
    expect(sortHostIds(state, ids, 'last', act).at(-1)).toBe('h_vpn');
  });
});

describe('host grouping', () => {
  it('groups by subnet with a configurable prefix, listing multi-IP hosts in each', () => {
    const g24 = groupHosts(state, ids, { group: 'subnet', sort: 'first', bits: 24 }, act);
    expect(g24.map((g) => [g.label, g.ids])).toEqual([
      ['10.20.1.0/24', ['h_dc']],
      ['10.20.4.0/24', ['h_wks']],
      ['10.20.9.0/24', ['h_file', 'h_bkp']],
      ['10.30.0.0/24', ['h_dc']],
      ['172.16.0.0/24', ['h_vpn']],
    ]);
    const g16 = groupHosts(state, ids, { group: 'subnet', sort: 'name', bits: 16 }, act, 'first');
    expect(g16.map((g) => [g.label, g.ids])).toEqual([
      ['10.20.0.0/16', ['h_dc', 'h_bkp', 'h_file', 'h_wks']],
      ['172.16.0.0/16', ['h_vpn']],
    ]);
  });

  it('groups by criticality and status in severity order, with leftovers last', () => {
    const crit = groupHosts(state, ids, { group: 'crit', sort: 'first', bits: 24 }, act);
    expect(crit.map((g) => g.key)).toEqual(['crit:crown jewel', 'crit:high', 'crit:moderate']);
    const st = groupHosts(
      state,
      [...ids, '__unassigned'],
      { group: 'status', sort: 'first', bits: 24 },
      act,
    );
    expect(st.map((g) => g.label)).toEqual(['Compromised', 'Clean', 'Status not set']);
    expect(st.at(-1)!.ids).toEqual(['__unassigned']);
  });

  it('gives a host with no address no subnet', () => {
    expect(hostGroupTokens({ ...state.hosts.h_wks!, ip: '' }, 'subnet', 24)).toEqual([]);
  });
});

describe('host filter picks', () => {
  it('resolves hosts and groups, OR within the host filter and AND across filters', () => {
    expect(resolveHostPicks(state, [])).toBeNull();
    expect([...resolveHostPicks(state, ['net:10.20.9.0/24', 'h_vpn'])!].sort()).toEqual([
      'h_bkp',
      'h_file',
      'h_vpn',
    ]);
    // Any of a multi-IP host's addresses counts.
    expect([...resolveHostPicks(state, ['net:10.30.0.0/16'])!]).toEqual(['h_dc']);
    expect([...resolveHostPicks(state, ['crit:crown jewel'])!].sort()).toEqual(['h_bkp', 'h_dc']);

    const f = defaultFilters();
    const wks = filterEvents(state, { ...f, hosts: ['h_wks'] }).length;
    const dc = filterEvents(state, { ...f, hosts: ['h_dc'] }).length;
    const both = filterEvents(state, { ...f, hosts: ['h_wks', 'h_dc'] }).length;
    expect(both).toBeGreaterThan(Math.max(wks, dc));
    expect(both).toBeLessThanOrEqual(wks + dc);
    const tactics = filterEvents(state, { ...f, tactics: ['TA0006', 'TA0008'] });
    expect(tactics.every((e) => e.tactic === 'TA0006' || e.tactic === 'TA0008')).toBe(true);
    const and = filterEvents(state, { ...f, hosts: ['h_wks'], tactics: ['TA0006', 'TA0008'] });
    expect(
      and.every((e) => tactics.includes(e) && (e.hostId === 'h_wks' || e.srcHostId === 'h_wks')),
    ).toBe(true);
  });

  it('lists the groups present for the filter', () => {
    const opts = hostGroupOptions(state, 24);
    expect(opts.find((o) => o.token === 'net:10.20.9.0/24')).toMatchObject({ count: 2 });
    expect(opts.find((o) => o.token === 'status:clean')?.label).toBe('Status: Clean');
  });
});

describe('grouped branch graph', () => {
  it('bands lanes by group with a gap, a multi-IP host in its first subnet', () => {
    const l = layoutBranchGraph(
      state,
      events,
      {
        mode: 'seq',
        tz: 'utc',
        laneAll: true,
        order: { group: 'subnet', sort: 'first', bits: 24 },
      },
      (e) => TACTIC_BY_ID[e.tactic]?.color ?? null,
    );
    expect(l.groups.map((g) => g.label)).toEqual([
      '10.20.1.0/24',
      '10.20.4.0/24',
      '10.20.9.0/24',
      '172.16.0.0/24',
    ]);
    expect(l.lanes.map((x) => x.key)).toEqual(['h_dc', 'h_wks', 'h_file', 'h_bkp', 'h_vpn']);
    expect(l.lanes[1]!.x - l.lanes[0]!.x).toBe(G.LW + G.GAP);
    expect(l.lanes[3]!.x - l.lanes[2]!.x).toBe(G.LW);
    expect(l.groups[2]).toMatchObject({ x0: l.lanes[2]!.x, x1: l.lanes[3]!.x });
    expect(l.width).toBe(G.PAD + 5 * G.LW + 3 * G.GAP + 10);
  });
});

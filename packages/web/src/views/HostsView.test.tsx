import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { defaultFilters, demoCaseState } from '@midden/core';
import { HostsView } from './HostsView';
import { useCaseStore } from '../store/useCaseStore';
import { useUiStore } from '../store/useUiStore';
import { useRoute } from '../lib/router';
import { useHostViewPrefs } from '../lib/hostViewPrefs';

describe('HostsView', () => {
  beforeEach(async () => {
    await useCaseStore.getState().replace(demoCaseState());
    useUiStore.setState({
      view: 'hosts',
      filters: { ...defaultFilters(), q: 'leftover', tactics: ['TA0001'] },
      modal: { kind: 'none' },
    });
    location.hash = '#/hosts';
    useRoute.setState({ route: { kind: 'standalone', view: 'hosts' } });
  });

  it('opens the branch graph filtered to just that host', async () => {
    render(<HostsView />);
    const state = useCaseStore.getState().state;
    const first = Object.values(state.hosts)[0]!;
    fireEvent.click(screen.getAllByTestId('host-view-graph')[0]!);
    expect(useUiStore.getState().filters).toEqual({ ...defaultFilters(), hosts: [first.id] });
    expect(location.hash).toBe('#/graph');
    // the button does not also open the host editor
    expect(useUiStore.getState().modal).toEqual({ kind: 'none' });
  });
});

describe('HostsView grouping', () => {
  beforeEach(async () => {
    const s = demoCaseState();
    s.hosts.h_dc!.ip = '10.20.1.5, 10.20.9.200';
    await useCaseStore.getState().replace(s);
    useHostViewPrefs.setState({ hosts: { sort: 'name', group: 'subnet' }, bits: 24 });
  });

  it('groups cards by subnet and lists a multi-subnet host under each', () => {
    render(<HostsView />);
    const groups = screen.getAllByTestId('host-group');
    expect(groups.map((g) => g.querySelector('h3')!.textContent)).toEqual([
      '10.20.1.0/241 host',
      '10.20.4.0/241 host',
      '10.20.9.0/243 hosts',
      '172.16.0.0/241 host',
    ]);
    expect(groups[2]!.querySelectorAll('h4')[0]!.textContent).toBe('DC-CORP-01');
    expect(screen.getAllByTestId('host-also-in').map((n) => n.textContent)).toEqual([
      'Also listed under 10.20.9.0/24',
      'Also listed under 10.20.1.0/24',
    ]);
  });
});

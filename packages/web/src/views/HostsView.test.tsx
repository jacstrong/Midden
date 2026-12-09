import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { defaultFilters, demoCaseState } from '@midden/core';
import { HostsView } from './HostsView';
import { useCaseStore } from '../store/useCaseStore';
import { useUiStore } from '../store/useUiStore';
import { useRoute } from '../lib/router';

describe('HostsView', () => {
  beforeEach(async () => {
    await useCaseStore.getState().replace(demoCaseState());
    useUiStore.setState({
      view: 'hosts',
      filters: { ...defaultFilters(), q: 'leftover', tactic: 'TA0001' },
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
    expect(useUiStore.getState().filters).toEqual({ ...defaultFilters(), host: first.id });
    expect(location.hash).toBe('#/graph');
    // the button does not also open the host editor
    expect(useUiStore.getState().modal).toEqual({ kind: 'none' });
  });
});

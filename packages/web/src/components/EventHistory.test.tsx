import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { apply, demoCaseState, type Op } from '@midden/core';
import { EventEditor } from './EventEditor';
import { useCaseStore } from '../store/useCaseStore';
import { useUiStore } from '../store/useUiStore';
import type * as ApiModule from '../lib/api';
import type { OpHistoryItem } from '../lib/api';

const api = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<typeof ApiModule>()),
  api: (method: string, url: string, body?: unknown) => api.call(method, url, body),
}));

const EV = 'ev_demo_04';
const item = (seq: number, name: string, ts: string, op: Op, inverse: Op | null = null) =>
  ({
    seq,
    ts,
    actor: { id: name.toLowerCase(), name },
    type: op.type,
    op,
    inverse,
    clientOpId: null,
    baseSeq: null,
  }) as OpHistoryItem;

const added = item(3, 'ANN', '2026-12-01T09:00:00.000Z', {
  type: 'event.add',
  event: demoCaseState().events[EV]!,
});
const edited = item(
  9,
  'BOB',
  '2026-12-02T10:30:15.000Z',
  { type: 'event.set', id: EV, patch: { user: 'CORP\\bob' } },
  { type: 'event.set', id: EV, patch: { user: 'CORP\\j.reyes' } },
);

/** The server's answers: the head page (oldest first, as the API sends it) and the first op. */
function serve(ops: OpHistoryItem[]): void {
  api.call.mockImplementation((method: string, url: string) => {
    if (method === 'GET' && url.includes('after=0&limit=1'))
      return Promise.resolve({ ops: ops.slice(0, 1) });
    if (method === 'GET') return Promise.resolve({ ops, seq: 20 });
    return Promise.reject(new Error(`unexpected ${method} ${url}`));
  });
}

async function seed(history: boolean): Promise<void> {
  await useCaseStore.getState().replace(demoCaseState());
  useCaseStore.setState({
    caseId: 'c1',
    seq: 20,
    access: { ...useCaseStore.getState().access, edit: true },
    capabilities: { ...useCaseStore.getState().capabilities, history },
  });
}

describe('event history in the event editor', () => {
  beforeEach(() => {
    api.call.mockReset();
    useUiStore.getState().closeModal();
  });

  it('shows who created and last edited the event, from its ops', async () => {
    await seed(true);
    serve([added, edited]);
    render(<EventEditor id={EV} />);
    expect(await screen.findByTestId('event-created')).toHaveTextContent(
      'Created by ANN · 2026-12-01 09:00:00 UTC',
    );
    expect(screen.getByTestId('event-edited')).toHaveTextContent(
      'Last edited by BOB · 2026-12-02 10:30:15 UTC',
    );
    const head = api.call.mock.calls.find(([, url]) => String(url).includes('before='));
    expect(head?.[1]).toBe(`/api/cases/c1/ops?entity=${EV}&limit=100&before=21`);
    // The table is closed until asked for.
    expect(screen.queryAllByTestId('history-row')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('event-history-toggle'));
    expect(screen.getAllByTestId('history-row').map((r) => r.firstChild?.textContent)).toEqual([
      '9',
      '3',
    ]);
  });

  it('shows no last edit when only the add is recorded', async () => {
    await seed(true);
    serve([added]);
    render(<EventEditor id={EV} />);
    expect(await screen.findByTestId('event-created')).toHaveTextContent('Created by ANN');
    expect(screen.queryByTestId('event-edited')).toBeNull();
  });

  it('is left out where there is no op log', async () => {
    await seed(false);
    render(<EventEditor id={EV} />);
    expect(screen.queryByTestId('event-history')).toBeNull();
    expect(api.call).not.toHaveBeenCalled();
  });

  it('reverts a change after a second click and reloads an unedited form', async () => {
    await seed(true);
    serve([added, edited]);
    const before = useCaseStore.getState().state;
    // Start from the edited value, as the store would hold it after #9.
    await useCaseStore.getState().replace(apply(before, edited.op));
    useCaseStore.setState({ seq: 20 });
    render(<EventEditor id={EV} />);
    await screen.findByTestId('event-created');
    expect((screen.getByLabelText('Account') as HTMLInputElement).value).toBe('CORP\\bob');
    fireEvent.click(screen.getByTestId('event-history-toggle'));

    api.call.mockImplementation((method: string, url: string, body?: unknown) => {
      if (method === 'POST') {
        expect(url).toBe('/api/cases/c1/revert');
        expect(body).toEqual({ seq: 9 });
        return Promise.resolve({ seq: 21 });
      }
      return Promise.resolve({ ops: [added, edited] });
    });
    // The add has no inverse, so only #9 offers Revert.
    expect(screen.getAllByTestId('revert')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('revert'));
    fireEvent.click(screen.getByTestId('revert-confirm'));
    await waitFor(() =>
      expect(api.call).toHaveBeenCalledWith('POST', expect.any(String), expect.anything()),
    );

    // The revert reaches the local case over the socket.
    await act(async () => {
      const cur = useCaseStore.getState().state;
      await useCaseStore.getState().replace(apply(cur, edited.inverse!));
      useCaseStore.setState({ seq: 21 });
    });
    await waitFor(() =>
      expect((screen.getByLabelText('Account') as HTMLInputElement).value).toBe('CORP\\j.reyes'),
    );
  });
});

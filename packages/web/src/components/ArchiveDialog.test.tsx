import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { apply, demoCaseState, type AttachmentMeta, type CaseState } from '@midden/core';
import { ArchiveDialog } from './ArchiveDialog';
import type * as ApiModule from '../lib/api';
import type * as DownloadModule from '../lib/download';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<typeof ApiModule>()),
  api: (method: string, url: string) => api.get(method, url),
}));

const build = vi.hoisted(() => ({
  buildArchive: vi.fn(),
  serverSource: vi.fn((caseId: string, loaded: unknown) => ({ caseId, loaded })),
}));
vi.mock('../archive', () => build);

const download = vi.hoisted(() => vi.fn());
vi.mock('../lib/download', async (orig) => ({
  ...(await orig<typeof DownloadModule>()),
  downloadBlob: download,
}));

function att(id: string, size: number, dangerous: boolean): AttachmentMeta {
  return {
    id,
    sha256: id.padEnd(64, '0'),
    md5: '',
    size,
    mime: 'image/png',
    name: `${id}.bin`,
    target: { kind: 'event', id: 'x' },
    uploadedBy: 'u1',
    uploadedByName: 'Ann',
    createdAt: '2026-07-15T10:00:00Z',
    note: '',
    dangerous,
  };
}

function withFiles(): CaseState {
  let s = demoCaseState();
  s = apply(s, { type: 'attachment.add', att: att('a1', 2 * 1024 * 1024, false) });
  s = apply(s, { type: 'attachment.add', att: att('a2', 1000, true) });
  return s;
}

const TARGET = { kind: 'server', caseId: 'c1', name: 'Operation Glasshouse' } as const;

beforeEach(() => {
  api.get.mockResolvedValue({ state: withFiles(), seq: 9 });
  build.buildArchive.mockResolvedValue({
    blob: new Blob(['zip']),
    fileName: 'Glasshouse.zip',
    folder: 'Glasshouse',
    paths: [],
    warnings: [],
  });
});
afterEach(() => vi.clearAllMocks());

describe('ArchiveDialog', () => {
  it('reads the case and says what the archive will hold', async () => {
    render(<ArchiveDialog target={TARGET} onClose={() => {}} />);
    expect(api.get).toHaveBeenCalledWith('GET', '/api/cases/c1/state');
    expect(await screen.findByTestId('archive-evidence')).toHaveTextContent(
      '1 evidence file, 2.0 MB',
    );
    expect(screen.getByTestId('archive-contents')).toHaveTextContent('The full change history');
    expect(screen.getByTestId('archive-dangerous')).toHaveTextContent('Include 1 dangerous file');
  });

  it('counts dangerous files in once ticked, and exports with them', async () => {
    const onClose = vi.fn();
    render(<ArchiveDialog target={TARGET} onClose={onClose} />);
    const box = await screen.findByRole('checkbox');
    fireEvent.click(box);
    expect(screen.getByTestId('archive-evidence')).toHaveTextContent('2 evidence files');
    await act(async () => {
      fireEvent.click(screen.getByTestId('archive-go'));
    });
    await waitFor(() => expect(download).toHaveBeenCalledWith('Glasshouse.zip', expect.any(Blob)));
    expect(build.serverSource).toHaveBeenCalledWith(
      'c1',
      { state: expect.anything(), seq: 9 },
      expect.any(String),
    );
    expect(build.buildArchive.mock.calls[0]![1]).toMatchObject({ dangerous: true });
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the error and stays open when the export fails', async () => {
    build.buildArchive.mockRejectedValue(new Error('The archive would be larger than 4 GB'));
    const onClose = vi.fn();
    render(<ArchiveDialog target={TARGET} onClose={onClose} />);
    await screen.findByTestId('archive-evidence');
    await act(async () => {
      fireEvent.click(screen.getByTestId('archive-go'));
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('larger than 4 GB');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('archive-go')).toBeEnabled();
  });

  it('offers no dangerous option when the case has none', async () => {
    api.get.mockResolvedValue({ state: demoCaseState(), seq: 1 });
    render(<ArchiveDialog target={TARGET} onClose={() => {}} />);
    expect(await screen.findByTestId('archive-evidence')).toHaveTextContent('0 evidence files');
    expect(screen.queryByTestId('archive-dangerous')).toBeNull();
  });
});

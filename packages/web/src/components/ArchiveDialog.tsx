/**
 * Export case archive: one zip with everything about a case. The dialog shows what will go in and
 * how big it is; the code that builds the archive loads only when someone presses Export.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CaseState } from '@midden/core';
import { api, ApiError } from '../lib/api';
import { downloadBlob } from '../lib/download';
import { MemoryTerrain } from '../lib/terrain';
import { archivePlan } from '../archive/plan';
import type { ArchiveProgress, ArchiveSource } from '../archive/build';
import { useCaseStore } from '../store/useCaseStore';
import { useSession } from '../store/useSession';
import { useTerrain } from '../store/useTerrain';
import { toast } from '../store/useToasts';
import { humanSize, INFECTED_PASSWORD } from './AttachmentDialogs';
import { Modal } from './Modal';
import { StylePicker } from '../views/report/print/PdfDialog';
import { usePrintPrefs, type PrintStyle } from '../views/report/print/printPrefs';

const PAGE_STYLES: Array<{ id: PrintStyle; name: string; detail: string }> = [
  { id: 'cyber', name: 'Cyberpunk', detail: 'The app’s dark neon look.' },
  { id: 'paper', name: 'Print-friendly', detail: 'Black on white. Best for printing.' },
];

export type ArchiveTarget =
  /** A case on the server, exported from the cases page without opening it. */
  | { kind: 'server'; caseId: string; name: string }
  /** The case open in the standalone file. */
  | { kind: 'local' };

const plural = (n: number, one: string, many = one + 's'): string =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function ArchiveDialog({ target, onClose }: { target: ArchiveTarget; onClose: () => void }) {
  const user = useSession((s) => s.user);
  const [loaded, setLoaded] = useState<{ state: CaseState; seq: number } | null>(() => {
    if (target.kind !== 'local') return null;
    const cs = useCaseStore.getState();
    return { state: cs.state, seq: cs.seq };
  });
  const [error, setError] = useState('');
  const [dangerous, setDangerous] = useState(false);
  const [style, setStyle] = useState<PrintStyle>(() => usePrintPrefs.getState().style);
  const [progress, setProgress] = useState<ArchiveProgress | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (target.kind === 'local') return;
    let alive = true;
    api<{ state: CaseState; seq: number }>(
      'GET',
      `/api/cases/${encodeURIComponent(target.caseId)}/state`,
    )
      .then((r) => alive && setLoaded(r))
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : 'Could not read the case'),
      );
    return () => {
      alive = false;
    };
  }, [target]);

  // Closing the dialog mid-export stops it.
  useEffect(() => () => abort.current?.abort(), []);

  const server = target.kind === 'server';
  const plan = useMemo(
    () =>
      loaded &&
      archivePlan(
        { state: loaded.state, attachment: server, scanRaw: server, history: server },
        dangerous,
      ),
    [loaded, server, dangerous],
  );

  const run = async (): Promise<void> => {
    if (!loaded) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setProgress({ done: 0, total: 1, label: 'Loading the exporter' });
    try {
      const mod = await import('../archive');
      const exportedBy = user?.displayName || user?.username || 'someone';
      let src: ArchiveSource;
      if (target.kind === 'server') {
        src = mod.serverSource(target.caseId, loaded, exportedBy);
      } else {
        const terrain = useTerrain.getState().store;
        src = {
          state: loaded.state,
          exportedBy: 'the standalone app',
          terrain: terrain instanceof MemoryTerrain ? terrain.all() : undefined,
        };
      }
      usePrintPrefs.getState().set({ style });
      const out = await mod.buildArchive(src, {
        dangerous,
        style,
        signal: ctl.signal,
        onProgress: setProgress,
      });
      downloadBlob(out.fileName, out.blob);
      toast(`Archive downloaded (${humanSize(out.blob.size)})`);
      for (const w of out.warnings) toast(w, 'warn');
      onClose();
    } catch (err) {
      if (ctl.signal.aborted) {
        toast('Export cancelled');
      } else {
        setError(err instanceof Error ? err.message : 'The export failed');
      }
      setProgress(null);
    } finally {
      abort.current = null;
    }
  };

  const cancel = (): void => abort.current?.abort();
  const name = target.kind === 'server' ? target.name : loaded?.state.case.name;
  const busy = progress !== null;

  return (
    <Modal
      title="Export case archive"
      onClose={() => {
        cancel();
        onClose();
      }}
      narrow
      foot={
        busy ? (
          <button className="btn" onClick={cancel} data-testid="archive-cancel">
            Cancel
          </button>
        ) : (
          <>
            <button className="btn ghost" onClick={onClose}>
              Close
            </button>
            <button
              className="btn pri"
              onClick={() => void run()}
              disabled={!plan}
              data-testid="archive-go"
            >
              Export
            </button>
          </>
        )
      }
    >
      <p className="archive-lede">
        A zip of <b>{name || 'this case'}</b> to keep or hand over: a page to read it in any
        browser, the case file, the CSVs
        {server ? ', the change history, the evidence and the original scan files' : ''}, with a
        checksum for every file.
      </p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {!plan && !error && <p className="archive-dim">Reading the case…</p>}
      {plan && loaded && (
        <ul className="archive-contents" data-testid="archive-contents">
          <li>
            {plural(Object.keys(loaded.state.events).length, 'event')},{' '}
            {plural(Object.keys(loaded.state.hosts).length, 'host')}
          </li>
          {server ? (
            <li data-testid="archive-evidence">
              {plural(plan.evidence.length, 'evidence file')}
              {plan.evidence.length > 0 && `, ${humanSize(plan.evidenceBytes)}`}
            </li>
          ) : (
            Object.keys(loaded.state.attachments).length > 0 && (
              <li className="archive-dim">
                No evidence files: the standalone app doesn&rsquo;t keep them. Their names and
                hashes are listed.
              </li>
            )
          )}
          {server && plan.scans.length > 0 && <li>{plural(plan.scans.length, 'scan file')}</li>}
          {server && <li>The full change history</li>}
        </ul>
      )}
      {plan && server && plan.dangerous > 0 && (
        <label className="archive-danger" data-testid="archive-dangerous">
          <input
            type="checkbox"
            checked={dangerous}
            disabled={busy}
            onChange={(e) => setDangerous(e.target.checked)}
          />
          <span>
            <b>Include {plural(plan.dangerous, 'dangerous file')}</b>
            <br />
            Each goes in its own zip, encrypted with the password{' '}
            <code className="pw">{INFECTED_PASSWORD}</code>, as when you download it. If you leave
            them out, the archive lists them by hash.
          </span>
        </label>
      )}
      {plan && (
        <div className="archive-style">
          <StylePicker style={style} onChange={setStyle} details={PAGE_STYLES} />
        </div>
      )}
      {progress && (
        <div className="archive-progress" data-testid="archive-progress">
          <progress max={progress.total} value={progress.done} />
          <div className="archive-dim" aria-live="polite">
            {progress.label}
          </div>
        </div>
      )}
    </Modal>
  );
}

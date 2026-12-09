/** Where an archive's files come from: the server's API, or the case open in the standalone file. */
import type { CaseState } from '@midden/core';
import type { OpHistoryItem } from '../lib/api';
import { ApiError, notifyUnauthorized } from '../lib/api';
import type { ArchiveSource } from './build';

async function fetchBlob(url: string, signal: AbortSignal): Promise<Blob> {
  const res = await fetch(url, { credentials: 'same-origin', signal });
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) throw new ApiError(res.status, 'error', `Could not download ${url} (${res.status})`);
  return res.blob();
}

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  return JSON.parse(await (await fetchBlob(url, signal)).text()) as T;
}

/** The history is read in pages of the server's largest size. */
const PAGE = 2000;

export function serverSource(
  caseId: string,
  loaded: { state: CaseState; seq: number },
  exportedBy: string,
): ArchiveSource {
  const base = `/api/cases/${encodeURIComponent(caseId)}`;
  return {
    state: loaded.state,
    seq: loaded.seq,
    exportedBy,
    attachment: (att, signal) =>
      fetchBlob(`${base}/attachments/${encodeURIComponent(att.id)}`, signal),
    scanRaw: (scan, signal) =>
      fetchBlob(`${base}/scans/${encodeURIComponent(scan.id)}/raw`, signal),
    history: async (signal) => {
      const all: OpHistoryItem[] = [];
      let after = 0;
      for (;;) {
        const page = await fetchJson<{ ops: OpHistoryItem[] }>(
          `${base}/ops?after=${after}&limit=${PAGE}`,
          signal,
        );
        all.push(...page.ops);
        if (page.ops.length < PAGE) break;
        after = page.ops[page.ops.length - 1]!.seq;
        // Stop at the snapshot, so the history matches the state in the archive.
        if (after >= loaded.seq) break;
      }
      return all.filter((o) => o.seq <= loaded.seq);
    },
  };
}

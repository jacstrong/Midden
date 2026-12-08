/**
 * What an archive will hold. Small and free of the archive code itself, so the export dialog can
 * show counts and sizes before anything heavy loads.
 */
import type { AttachmentMeta, CaseState } from '@midden/core';

export interface PlanSource {
  state: CaseState;
  /** Truthy when evidence files can be fetched. */
  attachment?: unknown;
  /** Truthy when the original scan files can be fetched. */
  scanRaw?: unknown;
  /** Truthy when the change history can be read. */
  history?: unknown;
}

const byCreated = (a: AttachmentMeta, b: AttachmentMeta): number =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** What an export will hold, for the dialog to show before it starts. */
export function archivePlan(src: PlanSource, dangerous: boolean) {
  const all = Object.values(src.state.attachments).sort(byCreated);
  const risky = all.filter((a) => a.dangerous);
  const evidence = src.attachment ? all.filter((a) => dangerous || !a.dangerous) : [];
  return {
    evidence,
    leftOut: src.attachment ? (dangerous ? [] : risky) : all,
    dangerous: risky.length,
    evidenceBytes: evidence.reduce((n, a) => n + a.size, 0),
    scans: src.scanRaw ? Object.values(src.state.scans) : [],
    history: !!src.history,
  };
}

export type ArchivePlan = ReturnType<typeof archivePlan>;

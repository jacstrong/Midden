/**
 * The case archive: one zip holding everything about a case, for someone who will never open it
 * in Midden again. Loaded only when someone exports (see ArchiveDialog), so none of this is in
 * the main bundle.
 *
 * Where the files come from is an `ArchiveSource`, so the same builder serves the server (which
 * keeps evidence, original scan files and history) and the standalone file (which keeps none).
 */
import {
  buildIocCsv,
  buildTimelineCsv,
  csvEscape,
  writeCaseFile,
  type AttachmentMeta,
  type CaseMeta,
  type CaseState,
  type ScanHost,
  type ScanMeta,
} from '@midden/core';
import type { OpHistoryItem } from '../lib/api';
import { describeOp } from '../views/historyText';
import type { PrintStyle } from '../views/report/print/printPrefs';
import { renderPage } from './page';
import { archivePlan, type ArchivePlan } from './plan';
import { crc32OfBlob, ZipWriter } from './zip';

export interface ArchiveSource {
  state: CaseState;
  /** The last change included, when the source knows it. */
  seq?: number | undefined;
  /** Parsed scans to embed in case.json (standalone). */
  terrain?: Record<string, ScanHost[]> | undefined;
  exportedBy: string;
  /** Absent where there is no evidence store. A dangerous file comes back already wrapped. */
  attachment?: ((att: AttachmentMeta, signal: AbortSignal) => Promise<Blob>) | undefined;
  /** The scan file as uploaded. */
  scanRaw?: ((scan: ScanMeta, signal: AbortSignal) => Promise<Blob>) | undefined;
  history?: ((signal: AbortSignal) => Promise<OpHistoryItem[]>) | undefined;
}

export interface ArchiveProgress {
  done: number;
  total: number;
  label: string;
}

export interface ArchiveOptions {
  /** Include dangerous evidence, each inside a zip with the password `infected`. */
  dangerous: boolean;
  /** The look of index.html. */
  style?: PrintStyle | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((p: ArchiveProgress) => void) | undefined;
  now?: Date | undefined;
}

export interface ArchiveResult {
  blob: Blob;
  fileName: string;
  /** The archive's top folder, which every path inside starts with. */
  folder: string;
  /** Paths inside the folder, in the order they were added. */
  paths: string[];
  warnings: string[];
}

/** File and folder names no file system objects to. */
export function safeName(name: string, max = 100): string {
  const clean = name
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\p{Cc}+/gu, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '_')
    .replace(/[. ]+$/, '');
  if (clean.length <= max) return clean || 'file';
  // Keep the extension when shortening.
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 && clean.length - dot <= 12 ? clean.slice(dot) : '';
  return clean.slice(0, max - ext.length).trimEnd() + ext;
}

export function archiveFolderName(c: Pick<CaseMeta, 'name' | 'number'>): string {
  return safeName(
    [c.number, c.name || 'Untitled investigation']
      .map((p) => p.trim())
      .filter(Boolean)
      .join(' '),
    120,
  );
}

export function evidencePath(att: AttachmentMeta): string {
  return `evidence/${att.sha256.slice(0, 12)}-${safeName(att.name)}${att.dangerous ? '.zip' : ''}`;
}

export function scanPath(scan: ScanMeta): string {
  return `scans/${scan.rawSha256.slice(0, 12)}-${safeName(scan.name, 80)}.${scan.fmt === 'xml' ? 'xml' : 'nmap'}`;
}

const hex = (buf: ArrayBuffer): string =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sha256(blob: Blob): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
}

const text = (s: string, type = 'text/plain;charset=utf-8'): Blob => new Blob([s], { type });

export function historyCsv(items: OpHistoryItem[], state: CaseState): string {
  const rows = ['seq,timestamp_utc,actor_id,actor,change,type,payload,inverse'];
  for (const i of items)
    rows.push(
      [
        i.seq,
        i.ts,
        i.actor.id,
        i.actor.name,
        describeOp(i.op, state),
        i.type,
        JSON.stringify(i.op),
        i.inverse ? JSON.stringify(i.inverse) : '',
      ]
        .map(csvEscape)
        .join(','),
    );
  return rows.join('\r\n') + '\r\n';
}

export async function buildArchive(
  src: ArchiveSource,
  opts: ArchiveOptions,
): Promise<ArchiveResult> {
  const signal = opts.signal ?? new AbortController().signal;
  const now = opts.now ?? new Date();
  const { state } = src;
  const folder = archiveFolderName(state.case);
  const zip = new ZipWriter();
  const sums: string[] = [];
  const paths: string[] = [];
  const warnings: string[] = [];
  const plan = archivePlan(src, opts.dangerous);
  const evidence: Record<string, string> = {};
  const scans: Record<string, string> = {};

  const total = 6 + (plan.history ? 1 : 0) + plan.evidence.length + plan.scans.length;
  let done = 0;
  const step = (label: string): void => {
    signal.throwIfAborted();
    opts.onProgress?.({ done, total, label });
  };

  const add = async (path: string, data: Blob, knownSha?: string): Promise<string> => {
    signal.throwIfAborted();
    const digest = await sha256(data);
    if (knownSha && digest !== knownSha)
      warnings.push(`${path} does not match the SHA-256 recorded when it was uploaded.`);
    await zip.add({ name: `${folder}/${path}`, data, crc32: await crc32OfBlob(data), mtime: now });
    sums.push(`${digest}  ${path}`);
    paths.push(path);
    done++;
    return digest;
  };

  step('Writing the case file');
  const file = writeCaseFile(state, {
    generator: `MIDDEN ${__MIDDEN_VERSION__}`,
    now: now.toISOString(),
    terrain: src.terrain,
  });
  await add('case.json', text(JSON.stringify(file, null, 2), 'application/json'));

  step('Writing the CSV files');
  await add('timeline.csv', text(buildTimelineCsv(state), 'text/csv;charset=utf-8'));
  await add('indicators.csv', text(buildIocCsv(state), 'text/csv;charset=utf-8'));

  if (src.history) {
    step('Reading the history');
    await add('history.csv', text(historyCsv(await src.history(signal), state)));
  }

  for (const [i, att] of plan.evidence.entries()) {
    step(`Adding evidence ${i + 1} of ${plan.evidence.length}: ${att.name}`);
    const blob = await src.attachment!(att, signal);
    // A wrapped file's hash is the zip's, not the sample's, so only bare files can be checked.
    await add(evidencePath(att), blob, att.dangerous ? undefined : att.sha256);
    evidence[att.id] = evidencePath(att);
  }

  for (const [i, scan] of plan.scans.entries()) {
    step(`Adding scan ${i + 1} of ${plan.scans.length}: ${scan.name}`);
    await add(scanPath(scan), await src.scanRaw!(scan, signal), scan.rawSha256);
    scans[scan.id] = scanPath(scan);
  }

  step('Writing the page');
  const page = renderPage({
    state,
    style: opts.style ?? 'paper',
    exportedBy: src.exportedBy,
    exportedAt: now,
    seq: src.seq,
    version: __MIDDEN_VERSION__,
    evidence,
    scans,
    evidenceKept: !!src.attachment,
    files: [...paths, 'README.txt', 'SHA256SUMS'],
  });
  await add('index.html', text(page, 'text/html;charset=utf-8'));
  await add('README.txt', text(readme(src, plan, now, warnings)));

  step('Writing the checksums');
  await zip.add({
    name: `${folder}/SHA256SUMS`,
    data: text(sums.join('\n') + '\n'),
    mtime: now,
  });
  paths.push('SHA256SUMS');
  done++;
  opts.onProgress?.({ done, total, label: 'Done' });

  return { blob: zip.finish(), fileName: `${folder}.zip`, folder, paths, warnings };
}

function readme(src: ArchiveSource, plan: ArchivePlan, now: Date, warnings: string[]): string {
  const c = src.state.case;
  const when = now.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lines = [
    [c.number, c.name || 'Untitled investigation'].filter(Boolean).join(' '),
    '',
    `Exported from Midden ${__MIDDEN_VERSION__} on ${when} by ${src.exportedBy}.`,
    src.seq !== undefined
      ? `It is a snapshot of the case as it stood after change #${src.seq}.`
      : 'It is a snapshot of the case as it stood then.',
    '',
    'What is here',
    '',
    'index.html      The case to read, in any browser. It needs only the files next to it.',
    'case.json       The full case file. Midden can open it again: Open in the standalone',
    '                app, or "Merge a case file into this case" on a server. Evidence is',
    '                not imported back from this archive.',
    'timeline.csv    Every event, oldest first.',
    'indicators.csv  Every indicator, with its sightings.',
  ];
  if (plan.history)
    lines.push('history.csv     Every change to the case: who, when, what, and the change itself.');
  if (plan.evidence.length)
    lines.push(
      'evidence/       The original files, named by the start of their SHA-256 and their name.',
    );
  if (plan.scans.length) lines.push('scans/          The nmap output files as they were uploaded.');
  lines.push(
    'SHA256SUMS      A SHA-256 for every file. Check them with',
    '                  sha256sum -c SHA256SUMS          (Linux)',
    '                  shasum -a 256 -c SHA256SUMS      (macOS)',
  );

  const risky = plan.evidence.filter((a) => a.dangerous);
  if (risky.length) {
    lines.push(
      '',
      'Dangerous files',
      '',
      `${risky.length} file${risky.length === 1 ? ' was' : 's were'} flagged as dangerous (malware, weaponised documents).`,
      'Each is inside its own zip, encrypted with the password "infected" so nothing opens it',
      'by accident and no scanner quarantines it. Open them only somewhere meant for it.',
      "The hashes in SHA256SUMS are of those zips; the samples' own hashes are below.",
      '',
      ...risky.map((a) => `  ${a.sha256}  ${a.name}`),
    );
  }
  if (plan.leftOut.length) {
    const why = !src.attachment
      ? 'The standalone app keeps no evidence files, so none are in this archive. Their hashes:'
      : 'These files were flagged as dangerous and left out. Their hashes:';
    lines.push(
      '',
      'Not included',
      '',
      why,
      '',
      ...plan.leftOut.map((a) => `  ${a.sha256}  ${a.name}`),
    );
  }
  if (!src.scanRaw && Object.keys(src.state.scans).length)
    lines.push(
      '',
      'Scans are in case.json as parsed hosts; the original nmap files were not kept.',
    );
  if (warnings.length) lines.push('', 'Warnings', '', ...warnings.map((w) => `  ${w}`));
  return lines.join('\n') + '\n';
}

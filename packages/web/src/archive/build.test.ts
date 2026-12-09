import { Blob as NodeBlob } from 'node:buffer';
import { createHash, webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  apply,
  demoCaseState,
  type AttachmentMeta,
  type CaseState,
  type ScanMeta,
} from '@midden/core';
import type { OpHistoryItem } from '../lib/api';
import { readZip, type ReadEntry } from '../test/readZip';
import { archiveFolderName, buildArchive, safeName, type ArchiveSource } from './build';

// The page needs a DOM (this runs under jsdom), but jsdom's Blob can't be read back; Node's can.
vi.stubGlobal('Blob', NodeBlob);
vi.stubGlobal('crypto', webcrypto);

const enc = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s);
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

const SHOT = enc('PNG pretend bytes');
const SAMPLE = enc('MZ pretend malware');
const WRAPPED = enc('PK pretend wrapped zip');
const SCAN = enc('<nmaprun></nmaprun>');

function att(
  id: string,
  name: string,
  data: Uint8Array,
  dangerous = false,
  at = '2026-07-15T10:00:00Z',
): AttachmentMeta {
  return {
    id,
    sha256: sha(data),
    md5: '',
    size: data.length,
    mime: 'application/octet-stream',
    name,
    target: { kind: 'event', id: 'x' },
    uploadedBy: 'u1',
    uploadedByName: 'Ann',
    createdAt: at,
    note: '',
    dangerous,
  };
}

function caseWithFiles(): CaseState {
  let s = demoCaseState();
  s = apply(s, { type: 'attachment.add', att: att('a1', 'beacon.png', SHOT) });
  s = apply(s, {
    type: 'attachment.add',
    att: att('a2', 'dropper.exe', SAMPLE, true, '2026-07-15T11:00:00Z'),
  });
  const scan: ScanMeta = {
    id: 'sc1',
    name: 'DMZ sweep',
    phase: 'discovery',
    fmt: 'xml',
    args: '-sn',
    nmapVersion: '7.95',
    startedAt: '',
    finishedAt: '',
    elapsedS: null,
    hostsUp: 1,
    hostsDown: 0,
    hostsTotal: 1,
    rawSha256: sha(SCAN),
    uploadedBy: 'u1',
    uploadedAt: '2026-07-15T09:30:00Z',
    status: 'ready',
    error: '',
  };
  return { ...s, scans: { ...s.scans, sc1: scan } };
}

const history: OpHistoryItem[] = [
  {
    seq: 1,
    ts: '2026-07-15T09:00:00Z',
    actor: { id: 'u1', name: 'Ann' },
    type: 'case.set',
    op: { type: 'case.set', patch: { name: 'Glasshouse' } },
    inverse: null,
    clientOpId: null,
    baseSeq: null,
  },
];

function serverLike(state: CaseState, files = new Map<string, Uint8Array>()): ArchiveSource {
  return {
    state,
    seq: 42,
    exportedBy: 'Ann',
    attachment: async (a) =>
      new Blob([
        (files.get(a.id) ??
          (a.dangerous ? WRAPPED : a.id === 'a1' ? SHOT : SAMPLE)) as Uint8Array<ArrayBuffer>,
      ]),
    scanRaw: async () => new Blob([SCAN]),
    history: async () => history,
  };
}

async function open(src: ArchiveSource, dangerous = false) {
  const out = await buildArchive(src, { dangerous, now: new Date('2026-12-08T12:00:00Z') });
  const entries = readZip(new Uint8Array(await out.blob.arrayBuffer()));
  const byPath = new Map<string, ReadEntry>(
    entries.map((e) => [e.name.slice(out.folder.length + 1), e]),
  );
  const textOf = (p: string): string => new TextDecoder().decode(byPath.get(p)!.data);
  return { out, entries, byPath, textOf };
}

describe('buildArchive', () => {
  it('puts every file under one folder named after the case', async () => {
    const state = caseWithFiles();
    const { out, entries } = await open(serverLike(state));
    expect(out.folder).toBe(archiveFolderName(state.case));
    expect(out.fileName).toBe(`${out.folder}.zip`);
    expect(entries.every((e) => e.name.startsWith(out.folder + '/'))).toBe(true);
  });

  it('holds the case file, CSVs, history, evidence, scans, page, readme and checksums', async () => {
    const { byPath, textOf } = await open(serverLike(caseWithFiles()));
    expect([...byPath.keys()]).toEqual([
      'case.json',
      'timeline.csv',
      'indicators.csv',
      'history.csv',
      `evidence/${sha(SHOT).slice(0, 12)}-beacon.png`,
      `scans/${sha(SCAN).slice(0, 12)}-DMZ sweep.xml`,
      'index.html',
      'README.txt',
      'SHA256SUMS',
    ]);
    const file = JSON.parse(textOf('case.json')) as { case: { name: string } };
    expect(file.case.name).toBe(caseWithFiles().case.name);
    expect(textOf('history.csv')).toContain('Ann');
    expect(textOf('history.csv').split('\r\n')[0]).toBe(
      'seq,timestamp_utc,actor_id,actor,change,type,payload,inverse',
    );
    expect(textOf('index.html')).not.toMatch(/<script/i);
  });

  it('lists a checksum for every other file, and each one verifies', async () => {
    const { byPath, textOf } = await open(serverLike(caseWithFiles()), true);
    const lines = textOf('SHA256SUMS').trim().split('\n');
    expect(lines).toHaveLength(byPath.size - 1);
    for (const line of lines) {
      const [hash, path] = line.split('  ') as [string, string];
      expect(sha(byPath.get(path)!.data), path).toBe(hash);
    }
  });

  it('leaves dangerous files out by default and lists them by hash', async () => {
    const { byPath, textOf } = await open(serverLike(caseWithFiles()));
    expect([...byPath.keys()].some((p) => p.includes('dropper'))).toBe(false);
    const readme = textOf('README.txt');
    expect(readme).toContain('flagged as dangerous and left out');
    expect(readme).toContain(`${sha(SAMPLE)}  dropper.exe`);
  });

  it('includes dangerous files wrapped when asked, with the samples’ own hashes in the readme', async () => {
    const { byPath, textOf } = await open(serverLike(caseWithFiles()), true);
    const path = `evidence/${sha(SAMPLE).slice(0, 12)}-dropper.exe.zip`;
    expect(new TextDecoder().decode(byPath.get(path)!.data)).toBe('PK pretend wrapped zip');
    const readme = textOf('README.txt');
    expect(readme).toContain('password "infected"');
    expect(readme).toContain(`${sha(SAMPLE)}  dropper.exe`);
    expect(readme).not.toContain('left out');
  });

  it('warns when a file does not match the hash recorded at upload', async () => {
    const files = new Map([['a1', enc('not the screenshot')]]);
    const { out, textOf } = await open(serverLike(caseWithFiles(), files));
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatch(/beacon\.png does not match/);
    expect(textOf('README.txt')).toContain('Warnings');
  });

  it('from the standalone file, has no evidence, scans or history, and says so', async () => {
    const { byPath, textOf } = await open({
      state: caseWithFiles(),
      exportedBy: 'the standalone app',
    });
    expect([...byPath.keys()]).toEqual([
      'case.json',
      'timeline.csv',
      'indicators.csv',
      'index.html',
      'README.txt',
      'SHA256SUMS',
    ]);
    const readme = textOf('README.txt');
    expect(readme).toContain('The standalone app keeps no evidence files');
    expect(readme).toContain('original nmap files were not kept');
  });

  it('stops when cancelled', async () => {
    const ctl = new AbortController();
    const src = serverLike(caseWithFiles());
    const slow: ArchiveSource = {
      ...src,
      attachment: async (a, signal) => {
        ctl.abort();
        return src.attachment!(a, signal);
      },
    };
    await expect(buildArchive(slow, { dangerous: false, signal: ctl.signal })).rejects.toThrow();
  });

  it('reports progress up to the total', async () => {
    const seen: number[] = [];
    let total = 0;
    await buildArchive(serverLike(caseWithFiles()), {
      dangerous: true,
      onProgress: (p) => {
        seen.push(p.done);
        total = p.total;
      },
    });
    expect(seen.at(-1)).toBe(total);
    expect(total).toBe(10);
  });
});

describe('safeName', () => {
  it('replaces characters file systems refuse and keeps the extension when shortening', () => {
    expect(safeName('a/b\\c:d*e?.txt')).toBe('a_b_c_d_e_.txt');
    expect(safeName('..hidden')).toBe('_hidden');
    expect(safeName('   ')).toBe('file');
    const long = safeName('x'.repeat(200) + '.pcapng');
    expect(long.length).toBe(100);
    expect(long.endsWith('.pcapng')).toBe(true);
  });
});

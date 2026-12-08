import { describe, expect, it } from 'vitest';
import {
  addSectionOp,
  apply,
  demoCaseState,
  type AttachmentMeta,
  type CaseState,
  type ScanMeta,
} from '@midden/core';
import { eventAnchor, hostAnchor, pathHref, renderPage, type PageInput } from './page';

const att = (id: string, patch: Partial<AttachmentMeta> = {}): AttachmentMeta => ({
  id,
  sha256: id.padEnd(64, 'a'),
  md5: '',
  size: 1234,
  mime: 'image/png',
  name: `${id}.png`,
  target: { kind: 'event', id: 'ev_demo_04' },
  uploadedBy: 'u1',
  uploadedByName: 'Ann',
  createdAt: '2026-07-15T10:00:00Z',
  note: '',
  dangerous: false,
  ...patch,
});

const SCAN: ScanMeta = {
  id: 'sc1',
  name: 'DMZ sweep',
  phase: 'discovery',
  fmt: 'xml',
  args: 'nmap -sn 10.0.0.0/24',
  nmapVersion: '7.95',
  startedAt: '',
  finishedAt: '',
  elapsedS: null,
  hostsUp: 3,
  hostsDown: 253,
  hostsTotal: 256,
  rawSha256: 'b'.repeat(64),
  uploadedBy: 'u1',
  uploadedAt: '2026-07-15T09:30:00Z',
  status: 'ready',
  error: '',
};

function richCase(): CaseState {
  let s = demoCaseState();
  const host = Object.values(s.hosts)[0]!;
  s = apply(s, { type: 'attachment.add', att: att('att_shot', { name: 'beacon #1?.png' }) });
  s = apply(s, {
    type: 'attachment.add',
    att: att('att_bad', {
      name: 'dropper.exe',
      mime: 'application/octet-stream',
      dangerous: true,
      target: { kind: 'host', id: host.id },
    }),
  });
  s = apply(
    s,
    addSectionOp(s, {
      id: 'sec_rc',
      title: 'Root cause',
      template: '',
      body: [
        `It began on [the host](midden:host/${host.id}) with [an event](midden:event/ev_demo_04).`,
        'The beacon went to [185.243.115.44](midden:ioc/185.243.115.44).',
        'A deleted host: [gone](midden:host/h_gone).',
        '![The alert](midden:attachment/att_shot)',
        '![](midden:attachment/att_bad)',
      ].join('\n\n'),
    }),
  );
  s = apply(s, {
    type: 'report.draft.set',
    key: 'sec_rc',
    draft: { by: 'Ann via triage-bot', at: '2026-12-08T10:00:00Z' },
  });
  return { ...s, scans: { sc1: SCAN } };
}

function input(state: CaseState, patch: Partial<PageInput> = {}): PageInput {
  return {
    state,
    style: 'paper',
    exportedBy: 'Ann',
    exportedAt: new Date('2026-12-08T12:00:00Z'),
    seq: 42,
    version: '1.2.3',
    evidence: { att_shot: 'evidence/att_shotaaaa-beacon #1?.png' },
    scans: { sc1: 'scans/bbbbbbbbbbbb-DMZ sweep.xml' },
    evidenceKept: true,
    files: [
      'case.json',
      'evidence/att_shotaaaa-beacon #1?.png',
      'scans/bbbbbbbbbbbb-DMZ sweep.xml',
      'README.txt',
      'SHA256SUMS',
    ],
    ...patch,
  };
}

const parse = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');
const unescape = (s: string): string =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
const attrs = (html: string, name: string): string[] =>
  [...html.matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'g'))].map((m) => unescape(m[1]!));

describe('the archive page', () => {
  const html = renderPage(input(richCase()));

  it('has no script, no event handlers and nothing loaded from elsewhere', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).not.toMatch(/javascript:/i);
    for (const src of attrs(html, 'src')) expect(src).not.toMatch(/^[a-z]+:|^\/\//i);
    expect(html).toMatch(/<style>\n[\s\S]{1000,}<\/style>/);
  });

  it('gives every in-page link a target', () => {
    const ids = new Set(attrs(html, 'id'));
    const local = attrs(html, 'href').filter((h) => h.startsWith('#'));
    expect(local.length).toBeGreaterThan(50);
    const missing = local.filter((h) => !ids.has(h.slice(1)));
    expect(missing).toEqual([]);
  });

  it('points every file link and picture at a file in the archive', () => {
    const files = new Set(input(richCase()).files);
    const rel = [...attrs(html, 'href'), ...attrs(html, 'src')].filter(
      (h) => !h.startsWith('#') && !/^[a-z]+:/i.test(h),
    );
    expect(rel.length).toBeGreaterThan(3);
    for (const h of rel) expect(files, h).toContain(h.split('/').map(decodeURIComponent).join('/'));
    expect(pathHref('evidence/a #1?.png')).toBe('evidence/a%20%231%3F.png');
  });

  it('turns report references into links to the host, event, indicator and picture', () => {
    const host = Object.values(richCase().hosts)[0]!;
    expect(html).toContain(`href="#${hostAnchor(host.id)}"`);
    expect(html).toContain(`href="#${eventAnchor('ev_demo_04')}"`);
    expect(html).toMatch(/<a class="md-ref" data-ref-kind="ioc" href="#ioc-\d+"/);
    expect(html).toMatch(/<span class="md-ref deleted" data-ref-kind="host">gone<\/span>/);
    const img = parse(html).querySelector('[data-report-section="sec_rc"] img');
    expect(img?.getAttribute('src')).toBe('evidence/att_shotaaaa-beacon%20%231%3F.png');
    expect(img?.getAttribute('alt')).toBe('The alert');
  });

  it('marks agent drafts', () => {
    expect(html).toContain('Agent draft by triage-bot, not yet reviewed.');
  });

  it('describes a dangerous file that was left out without linking to it', () => {
    expect(html).toContain('Flagged as dangerous, and not included in this archive.');
    expect(html).not.toContain('dropper.exe"');
  });

  it('lists every event, host, indicator, file and scan', () => {
    const s = richCase();
    for (const id of Object.keys(s.events)) expect(html).toContain(`id="${eventAnchor(id)}"`);
    for (const id of Object.keys(s.hosts)) expect(html).toContain(`id="${hostAnchor(id)}"`);
    expect(html).toContain('id="file-att_bad"');
    expect(html).toContain('id="scan-sc1"');
    expect(html).toContain('href="scans/bbbbbbbbbbbb-DMZ%20sweep.xml"');
    expect(html).toContain('The case as it stood after change #42');
  });

  it('escapes text from the case', () => {
    let s = demoCaseState();
    const h = Object.values(s.hosts)[0]!;
    s = apply(s, { type: 'host.set', id: h.id, patch: { name: '<img src=x onerror=alert(1)>' } });
    s = apply(s, { type: 'case.set', patch: { name: '</title><script>alert(1)</script>' } });
    const out = renderPage(input(s, { evidence: {}, scans: {}, files: [] }));
    const doc = parse(out);
    expect(doc.querySelectorAll('script')).toHaveLength(0);
    expect(doc.querySelectorAll('[onerror]')).toHaveLength(0);
    expect(doc.querySelectorAll('img[src="x"]')).toHaveLength(0);
    expect(doc.title).toBe('IR-2026-0142 </title><script>alert(1)</script>');
    expect(doc.querySelector(`#${hostAnchor(h.id)} h3`)?.textContent).toBe(
      '<img src=x onerror=alert(1)>',
    );
  });

  it('says when the standalone app kept no evidence', () => {
    const out = renderPage(input(richCase(), { evidence: {}, scans: {}, evidenceKept: false }));
    expect(out).toContain('came from the standalone app, which keeps no evidence files');
    expect(out).toContain('the parsed hosts are in case.json');
  });

  it('uses the chosen style', () => {
    expect(html).toContain('<html lang="en" data-style="paper">');
    expect(renderPage(input(richCase(), { style: 'cyber' }))).toContain('data-style="cyber"');
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, within } from '@testing-library/react';
import { apply, demoCaseState, setSectionHiddenOp, type CaseState } from '@midden/core';
import { useCaseStore } from '../../../store/useCaseStore';
import { PrintRoot } from './PrintRoot';
import { printSections } from './PrintReport';
import { defaultPageSize, loadPrintPrefs, usePrintPrefs } from './printPrefs';
import { tlpColour } from './tlp';
import { contrastOnWhite, inkOnWhite } from './ink';

const titles = (s: CaseState): string[] => printSections(s, 'utc').map((x) => x.title);

describe('printSections', () => {
  it('follows the layout and leaves out hidden and unwritten sections', () => {
    let s = demoCaseState();
    expect(titles(s)).toEqual([
      'Summary',
      'Root cause',
      'Overview',
      'Key events',
      'Affected systems',
      'Timeline',
      'Indicators of compromise',
      'ATT&CK coverage',
      'Recommendations',
    ]);
    s = apply(s, setSectionHiddenOp(s, 'timeline', true));
    s = apply(s, { type: 'case.set', patch: { summary: '' } });
    s = apply(s, {
      type: 'report.section.add',
      section: { id: 'sec_blank', title: 'Later', body: '  ', template: '' },
    });
    expect(titles(s)).not.toContain('Timeline');
    expect(titles(s)).not.toContain('Summary');
    expect(titles(s)).not.toContain('Later');
  });
});

describe('PrintRoot', () => {
  beforeEach(() => usePrintPrefs.setState({ style: 'paper', page: 'a4' }));
  afterEach(() => useCaseStore.setState({ caseId: null }));

  const mount = async (state: CaseState) => {
    await useCaseStore.getState().replace(state);
    const view = render(<PrintRoot />);
    const root = document.getElementById('print-root')!;
    return { view, root, q: within(root) };
  };

  it('prints a cover, a contents list and numbered sections, next to the app', async () => {
    const { root, q } = await mount(demoCaseState());
    expect(root.parentElement).toBe(document.body);
    expect(root.className).toBe('print-root print-paper');
    const cover = q.getByTestId('print-cover');
    expect(cover.textContent).toContain('Operation Glasshouse');
    expect(cover.textContent).toContain('IR-2026-0142');
    const label = within(cover).getByText('TLP:AMBER+STRICT');
    expect(label.style.color).toBe('rgb(255, 192, 0)');
    expect(cover.textContent).toContain('J. Meyer');

    const contents = within(q.getByTestId('print-contents')).getAllByRole('link');
    expect(contents.map((a) => a.textContent)).toEqual(titles(demoCaseState()));
    expect(contents[1]!.getAttribute('href')).toBe('#print-sec_demo_root_cause');
    const heads = [...root.querySelectorAll('.print-section h2')].map((h) => h.textContent);
    expect(heads.slice(0, 2)).toEqual(['1. Summary', '2. Root cause']);
    expect(root.querySelector('#print-sec_demo_root_cause')).toBeTruthy();
  });

  it('renders links as plain text, with nothing to click or edit', async () => {
    const { root } = await mount(demoCaseState());
    expect(root.querySelectorAll('button, input, textarea')).toHaveLength(0);
    const rc = root.querySelector('[data-print-section="sec_demo_root_cause"]')!;
    const ref = within(rc as HTMLElement).getByText('WKS-FIN-014');
    expect(ref.tagName).toBe('SPAN');
    expect(ref.className).toBe('md-ref');
  });

  it('shows case images eagerly where a server can serve them', async () => {
    let s = apply(demoCaseState(), {
      type: 'case.set',
      patch: { summary: '![beacon.png](midden:attachment/att_1)' },
    });
    s = apply(s, {
      type: 'attachment.add',
      att: {
        id: 'att_1',
        sha256: 'ab'.repeat(32),
        size: 10,
        mime: 'image/png',
        name: 'beacon.png',
        target: { kind: 'section', id: 'summary' },
        uploadedBy: 'u1',
        uploadedByName: 'Ana',
        createdAt: '2026-12-08T00:00:00Z',
        md5: '',
        note: '',
        dangerous: false,
      },
    });
    const caps = useCaseStore.getState().capabilities;
    useCaseStore.setState({ caseId: 'c1', capabilities: { ...caps, attachments: true } });
    try {
      const { root } = await mount(s);
      const img = root.querySelector('[data-print-section="summary"] img')!;
      expect(img.getAttribute('src')).toBe('/api/cases/c1/attachments/att_1');
      expect(img.getAttribute('loading')).toBeNull();
      // a caption that only repeats the file name is left off
      expect(root.querySelector('.md-caption')).toBeNull();
    } finally {
      useCaseStore.setState({ capabilities: caps });
    }
  });

  it('sets the page size, and marks the document only while mounted', async () => {
    const { view, root } = await mount(demoCaseState());
    expect(root.querySelector('style')!.textContent).toContain('size: A4');
    expect(document.documentElement.classList.contains('has-print-root')).toBe(true);
    view.rerender(<PrintRoot />);
    usePrintPrefs.getState().set({ page: 'letter' });
    await Promise.resolve();
    view.rerender(<PrintRoot />);
    expect(document.querySelector('#print-root style')!.textContent).toContain('size: letter');
    view.unmount();
    expect(document.getElementById('print-root')).toBeNull();
    expect(document.documentElement.classList.contains('has-print-root')).toBe(false);
  });
});

describe('print preferences', () => {
  it('defaults to Letter where the region uses it and A4 elsewhere', () => {
    expect(defaultPageSize('en-US')).toBe('letter');
    expect(defaultPageSize('fr-CA')).toBe('letter');
    expect(defaultPageSize('es-MX')).toBe('letter');
    expect(defaultPageSize('en')).toBe('letter');
    expect(defaultPageSize('en-GB')).toBe('a4');
    expect(defaultPageSize('de')).toBe('a4');
    expect(defaultPageSize('ja-JP')).toBe('a4');
    expect(defaultPageSize('not a locale!')).toBe('a4');
    expect(defaultPageSize(undefined)).toBe('a4');
  });

  it('remembers choices and ignores anything unexpected', () => {
    usePrintPrefs.getState().set({ style: 'cyber', page: 'a4' });
    expect(JSON.parse(localStorage.getItem('midden:print')!)).toEqual({
      style: 'cyber',
      page: 'a4',
    });
    expect(loadPrintPrefs()).toEqual({ style: 'cyber', page: 'a4' });
    localStorage.setItem('midden:print', '{"style":"neon","page":"tabloid"}');
    expect(loadPrintPrefs().style).toBe('paper');
    expect(['letter', 'a4']).toContain(loadPrintPrefs().page);
    localStorage.setItem('midden:print', 'not json');
    expect(loadPrintPrefs().style).toBe('paper');
    localStorage.removeItem('midden:print');
  });
});

describe('tlpColour', () => {
  it('uses the TLP 2.0 colours and ignores other markings', () => {
    expect(tlpColour('TLP:AMBER+STRICT')).toBe('#FFC000');
    expect(tlpColour('tlp:red')).toBe('#FF2B2B');
    expect(tlpColour('Internal · TLP:GREEN')).toBe('#33FF00');
    expect(tlpColour('TLP:CLEAR')).toBe('#FFFFFF');
    expect(tlpColour('CONFIDENTIAL')).toBeNull();
  });
});

describe('inkOnWhite', () => {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  it('darkens neon colours just enough to read on paper, keeping dark ones', () => {
    for (const neon of ['#4dff9a', '#22e8ff', '#a0d911', '#ffb020', '#ff2e88']) {
      const out = inkOnWhite(neon);
      expect(contrastOnWhite(rgb(out))).toBeGreaterThanOrEqual(4.5);
      expect(contrastOnWhite(rgb(out))).toBeLessThan(6);
    }
    expect(inkOnWhite('#4f6dd6')).toBe('#4f6dd6');
    expect(inkOnWhite('var(--dim)')).toBe('var(--dim)');
  });

  it('is used for tactic colours in the print-friendly copy only', async () => {
    await useCaseStore.getState().replace(demoCaseState());
    usePrintPrefs.setState({ style: 'paper', page: 'a4' });
    const view = render(<PrintRoot />);
    const discovery = () =>
      within(document.querySelector<HTMLElement>('[data-print-section="attack"]')!).getByText(
        'Discovery',
      );
    expect(discovery().style.color).not.toBe('rgb(77, 255, 154)');
    expect(document.documentElement.dataset.printStyle).toBe('paper');
    view.unmount();
    expect(document.documentElement.dataset.printStyle).toBeUndefined();
  });
});

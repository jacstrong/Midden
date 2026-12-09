import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { demoCaseState } from '@midden/core';
import { useCaseStore } from '../../../store/useCaseStore';
import { ReportView } from '../ReportView';
import { cssString, pageCss } from './pageCss';
import { pdfFileName } from './printJob';
import { usePrintPrefs } from './printPrefs';

describe('pageCss', () => {
  const base = {
    page: 'a4' as const,
    style: 'paper' as const,
    classification: 'TLP:AMBER+STRICT',
    caseLine: 'Operation Glasshouse · IR-2026-0142',
  };

  it('sets the size and puts the banner, case and page numbers in the margins', () => {
    const css = pageCss(base);
    expect(css).toContain('size: A4;');
    expect(css).toMatch(
      /@top-center \{ content: "TLP:AMBER\+STRICT"; color: #FFC000; background: #000;/,
    );
    expect(css).toContain('@bottom-left { content: "Operation Glasshouse · IR-2026-0142";');
    expect(css).toContain('content: "Page " counter(page) " of " counter(pages);');
    // a badge as wide as the 16-character label, not a band across the page
    expect(css).toContain('width: calc(16ch + 1.28em + 6mm);');
    // Firefox gets no page margin (it would leave white bars round a dark page)
    expect(css).toMatch(/@supports \(-moz-appearance: none\) \{\s*@page \{ margin: 0; \}/);
    // none of it on the cover
    expect(css).toMatch(/@page :first \{[^}]*@top-center \{ content: none; \}/);
  });

  it('prints a non-TLP marking as plain text, and no banner without one', () => {
    expect(pageCss({ ...base, classification: 'CONFIDENTIAL' })).toMatch(
      /@top-center \{ content: "CONFIDENTIAL"; color: #000;/,
    );
    expect(pageCss({ ...base, style: 'cyber', classification: 'CONFIDENTIAL' })).toContain(
      'color: #22e8ff;',
    );
    const none = pageCss({ ...base, classification: '  ' });
    expect(none.split('@page :first')[0]).not.toContain('@top-center');
    expect(pageCss({ ...base, page: 'letter' })).toContain('size: letter;');
  });

  it('escapes case text so it can only ever be a string', () => {
    expect(cssString('a"b\\c')).toBe('"a\\22 b\\5c c"');
    expect(cssString('two\nlines\t here')).toBe('"two lines here"');
    expect(cssString('</style><script>')).toBe('"\\3c /style\\3e \\3c script\\3e "');
    expect(cssString('x} body { display: none')).toBe('"x\\7d  body \\7b  display: none"');
  });
});

describe('pdfFileName', () => {
  it('names the file after the case, without characters file systems refuse', () => {
    expect(pdfFileName({ number: 'IR-2026-0142', name: 'Operation Glasshouse' })).toBe(
      'IR-2026-0142 Operation Glasshouse report',
    );
    expect(pdfFileName({ number: '', name: 'A/B: "test"?' })).toBe('A B test report');
    expect(pdfFileName({ number: '', name: '' })).toBe('Untitled investigation report');
    expect(pdfFileName({ number: '', name: 'x'.repeat(300) }).length).toBeLessThanOrEqual(120);
  });
});

describe('Download PDF', () => {
  let printed: Array<{ title: string; style: string | undefined; cls: string }>;

  beforeEach(async () => {
    localStorage.removeItem('midden:print');
    usePrintPrefs.setState({ style: 'paper', page: 'letter', job: null });
    printed = [];
    vi.spyOn(window, 'print').mockImplementation(() => {
      printed.push({
        title: document.title,
        style: document.documentElement.dataset.printStyle,
        cls: document.getElementById('print-root')!.className,
      });
    });
    document.title = 'MIDDEN';
    await useCaseStore.getState().replace(demoCaseState());
    useCaseStore.setState({
      access: { read: true, edit: true, manage: true, role: 'local' } as never,
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('asks for a style and size, prints in that style, then puts everything back', async () => {
    render(<ReportView />);
    fireEvent.click(screen.getByTestId('pdf-open'));
    const dlg = screen.getByRole('dialog', { name: 'Download PDF' });
    expect((within(dlg).getByLabelText(/Print-friendly/) as HTMLInputElement).checked).toBe(true);
    expect((within(dlg).getByLabelText(/Letter/) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dlg).getByLabelText(/Cyberpunk/));
    fireEvent.click(within(dlg).getByLabelText(/A4/));
    expect(dlg.textContent).toContain('Background graphics');
    await act(async () => {
      fireEvent.click(screen.getByTestId('pdf-continue'));
    });
    await vi.waitFor(() => expect(printed).toHaveLength(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(printed[0]).toEqual({
      title: 'IR-2026-0142 Operation Glasshouse report',
      style: 'cyber',
      cls: 'print-root print-cyber',
    });
    expect(document.querySelector('#print-root style')!.textContent).toContain('size: A4;');
    expect(JSON.parse(localStorage.getItem('midden:print')!)).toEqual({
      style: 'cyber',
      page: 'a4',
    });

    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(document.title).toBe('MIDDEN');
    expect(document.getElementById('print-root')!.className).toBe('print-root print-paper');
  });

  it('leaves the browser’s own print command on Print-friendly whatever was chosen last', () => {
    usePrintPrefs.setState({ style: 'cyber' });
    render(<ReportView />);
    expect(document.getElementById('print-root')!.className).toBe('print-root print-paper');
    expect(document.documentElement.dataset.printStyle).toBe('paper');
  });

  it('closes without printing on Cancel', () => {
    render(<ReportView />);
    fireEvent.click(screen.getByTestId('pdf-open'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(printed).toEqual([]);
  });
});

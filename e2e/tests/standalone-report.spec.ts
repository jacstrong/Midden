import { expect, test, type Locator, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const STANDALONE = resolve(import.meta.dirname, '../../packages/web/dist-standalone/index.html');

test.describe('report sections (standalone)', () => {
  test.skip(!existsSync(STANDALONE), 'run `pnpm build:standalone` first');

  const openReport = async (page: Page): Promise<void> => {
    await page.goto(pathToFileURL(STANDALONE).href);
    await page.getByTestId('load-demo').click();
    await expect(page.getByTestId('st-events')).toHaveText('14');
    await page.getByTestId('tab-report').click();
    await expect(page.getByTestId('report')).toBeVisible();
  };

  const section = (page: Page, key: string) =>
    page.getByTestId('report').locator(`[data-section="${key}"]`);

  /**
   * HTML5 drag with explicit mouse steps. `locator.dragTo` never started a drag here when the
   * target was scrolled out of view, so scroll each end into view and move in steps.
   */
  const drag = async (page: Page, handle: Locator, target: Locator): Promise<void> => {
    await handle.scrollIntoViewIfNeeded();
    const a = (await handle.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 - 20, { steps: 5 });
    await target.scrollIntoViewIfNeeded();
    const b = (await target.boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 6, { steps: 10 });
    await page.mouse.up();
  };

  const headings = (md: string): string[] => md.split('\n').filter((l) => l.startsWith('## '));

  test('writes, reorders and hides sections, and the download follows', async ({ page }) => {
    await openReport(page);
    const report = page.getByTestId('report');

    // add a section from a template and write it
    await page.getByTestId('report-add-section').click();
    await page.getByRole('button', { name: 'Root cause', exact: true }).click();
    const editor = page.getByTestId('section-editor');
    await expect(editor.getByLabel('Section title')).toHaveValue('Root cause');
    await editor
      .getByLabel('Section text (Markdown)')
      .fill('Phishing with a **macro-enabled** workbook.\n\n- [x] confirmed by EDR');
    await editor.getByLabel('Section text (Markdown)').press('Control+Enter');
    await expect(editor).toHaveCount(0);
    // the example case has written sections of its own; this is the new one
    const written = report.locator(
      'section[data-section^="sec_"]:not([data-section^="sec_demo_"])',
    );
    await expect(written.locator('strong')).toHaveText('macro-enabled');
    await expect(written.locator('input[type=checkbox]')).toBeChecked();

    // drag it above the overview
    // WebKit under load sometimes drops the drag start, so try again until the order changes
    await expect(async () => {
      await written.hover();
      await drag(page, written.getByTestId('section-drag'), section(page, 'overview'));
      await expect(report.locator('[data-section]').nth(2)).toHaveAttribute(
        'data-section',
        /^sec_(?!demo_)/,
        { timeout: 1500 },
      );
    }).toPass({ timeout: 15_000 });

    // hide the timeline, then check the strip offers it back
    await section(page, 'timeline').hover();
    await section(page, 'timeline').getByRole('button', { name: 'Hide' }).click();
    await expect(section(page, 'timeline')).toHaveCount(0);
    await expect(page.getByTestId('report-hidden')).toContainText('Timeline');

    // edit the summary in place
    await section(page, 'summary').locator('.report-section-body').click();
    await editor.getByLabel('Section text (Markdown)').fill('Contained at 17:58Z.');
    await editor.getByTestId('section-save').click();
    await expect(section(page, 'summary')).toContainText('Contained at 17:58Z.');

    // the Markdown download has the same order and leaves the hidden section out
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download .md' }).click(),
    ]);
    const saved = join(mkdtempSync(join(tmpdir(), 'midden-e2e-')), download.suggestedFilename());
    await download.saveAs(saved);
    const md = readFileSync(saved, 'utf8');
    expect(headings(md)).toEqual([
      '## Summary',
      '## Root cause',
      '## Root cause',
      '## Overview',
      '## Key events',
      '## Affected systems',
      '## Indicators of compromise',
      '## ATT&CK coverage',
      '## Recommendations',
    ]);
    expect(md).toContain('Contained at 17:58Z.');
    expect(md).toContain('Phishing with a **macro-enabled** workbook.');
  });

  test('links a host from the summary, opens it, and exports it as plain text', async ({
    page,
  }) => {
    await openReport(page);
    await section(page, 'summary').hover();
    await section(page, 'summary').getByRole('button', { name: 'Edit' }).click();
    const editor = page.getByTestId('section-editor');
    const text = editor.getByLabel('Section text (Markdown)');
    await text.fill('');
    await text.pressSequentially('Domain controller [[');
    const find = page.getByRole('combobox', { name: 'Find a host, event or indicator' });
    await expect(find).toBeFocused();
    await find.fill('dc-corp');
    await find.press('Enter');
    await expect(text).toHaveValue('Domain controller [DC-CORP-01](midden:host/h_dc)');
    await editor.getByTestId('section-save').click();

    const link = section(page, 'summary').getByRole('button', { name: 'DC-CORP-01' });
    await link.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('textbox').first()).toHaveValue('DC-CORP-01');
    await page.keyboard.press('Escape');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download .md' }).click(),
    ]);
    const saved = join(mkdtempSync(join(tmpdir(), 'midden-e2e-')), download.suggestedFilename());
    await download.saveAs(saved);
    const md = readFileSync(saved, 'utf8');
    expect(md).toContain('Domain controller **DC-CORP-01**');
    expect(md).not.toContain('midden:');
  });

  /** Pages and the first page's size in points, read from the PDF's own page objects. */
  const pdfPages = (pdf: Buffer): { count: number; size: [number, number] } => {
    const text = pdf.toString('latin1');
    const count = (text.match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(text);
    return { count, size: box ? [Math.round(+box[1]!), Math.round(+box[2]!)] : [0, 0] };
  };

  test('prints the whole report, not just the first screen, at the chosen size', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(browserName !== 'chromium', 'only Chromium can make a PDF under Playwright');
    // Start from Letter; the init script runs on every load, so it only fills in a blank.
    await page.addInitScript(() => {
      if (!localStorage.getItem('midden:print'))
        localStorage.setItem('midden:print', JSON.stringify({ style: 'paper', page: 'letter' }));
    });
    await openReport(page);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#print-root')).toBeVisible();
    await expect(page.locator('#root')).toBeHidden();
    await expect(page.getByTestId('print-cover')).toContainText('Operation Glasshouse');

    const letter = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    await testInfo.attach('report-letter.pdf', { body: letter, contentType: 'application/pdf' });
    const l = pdfPages(letter);
    // cover, contents, and the example report's sections run to several more pages
    expect(l.count).toBeGreaterThanOrEqual(5);
    expect(l.size).toEqual([612, 792]);

    await page.evaluate(() =>
      localStorage.setItem('midden:print', JSON.stringify({ style: 'paper', page: 'a4' })),
    );
    // still emulating print, and the reload comes back to the Report tab. Wait for autosave to
    // have written the case first: on a fast runner the steps above finish inside its debounce,
    // and the reload then came back to an empty case.
    await expect
      .poll(() =>
        page.evaluate(() => localStorage.getItem('midden.standalone.autosave.v1') !== null),
      )
      .toBe(true);
    await page.reload();
    await expect(page.locator('#print-root')).toBeVisible();
    const a4 = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    await testInfo.attach('report-a4.pdf', { body: a4, contentType: 'application/pdf' });
    expect(pdfPages(a4).size).toEqual([595, 842]);
  });

  test('Download PDF prints the chosen style and size, named after the case', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(browserName !== 'chromium', 'only Chromium can make a PDF under Playwright');
    await openReport(page);
    // Stand in for the browser's print dialog, noting what it would have been given.
    await page.evaluate(() => {
      (window as unknown as { printed: string[] }).printed = [];
      window.print = () => {
        (window as unknown as { printed: string[] }).printed.push(document.title);
      };
    });
    await page.getByRole('button', { name: 'Download PDF' }).click();
    const dlg = page.getByRole('dialog', { name: 'Download PDF' });
    await dlg.getByText('Cyberpunk', { exact: true }).click();
    await dlg.getByLabel(/A4/).check();
    await dlg.getByTestId('pdf-continue').click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { printed: string[] }).printed))
      .toEqual(['IR-2026-0142 Operation Glasshouse report']);
    await expect(page.locator('#print-root')).toHaveClass(/print-cyber/);

    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    await testInfo.attach('report-cyber-a4.pdf', { body: pdf, contentType: 'application/pdf' });
    const p = pdfPages(pdf);
    expect(p.size).toEqual([595, 842]);
    expect(p.count).toBeGreaterThanOrEqual(5);

    // the choice is remembered for next time
    await page.emulateMedia({ media: 'screen' });
    await page.getByRole('button', { name: 'Download PDF' }).click();
    await expect(dlg.getByLabel(/Cyberpunk/)).toBeChecked();
    await expect(dlg.getByLabel(/A4/)).toBeChecked();
  });

  test('Case details no longer edits the summary', async ({ page }) => {
    await openReport(page);
    await page.getByRole('button', { name: 'Edit case details' }).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole('textbox')).toHaveCount(4);
    await expect(dlg).toContainText('written on the Report tab');
  });
});

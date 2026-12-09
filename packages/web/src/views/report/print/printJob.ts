/**
 * Printing the report from the PDF dialog: switch the print copy to the chosen style, wait
 * for it to render and for its images to load, name the document after the case (browsers
 * offer the title as the PDF's file name), open the print dialog, and put it all back after.
 */
import type { CaseMeta } from '@midden/core';
import { usePrintPrefs, type PrintStyle } from './printPrefs';

/** The file name a browser will offer: `IR-2026-0142 Operation Glasshouse report`. */
export function pdfFileName(c: Pick<CaseMeta, 'name' | 'number'>): string {
  const name = [c.number, c.name || 'Untitled investigation', 'report']
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ')
    // Characters no file system accepts, and control characters.
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return name.slice(0, 120).trim();
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()));

/** Resolves once every image in `root` has loaded or failed, or after `timeoutMs`. */
export function imagesReady(root: ParentNode | null, timeoutMs = 8000): Promise<void> {
  const pending = [...(root?.querySelectorAll('img') ?? [])].filter((img) => !img.complete);
  if (!pending.length) return Promise.resolve();
  const loaded = Promise.all(
    pending.map(
      (img) =>
        new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        }),
    ),
  ).then(() => undefined);
  return Promise.race([loaded, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}

export async function printReport(
  style: PrintStyle,
  caseMeta: Pick<CaseMeta, 'name' | 'number'>,
  print: () => void = () => window.print(),
): Promise<void> {
  usePrintPrefs.setState({ job: { style, at: Date.now() } });
  // Let React render the copy in the new style, and the browser lay it out.
  await nextFrame();
  await nextFrame();
  await imagesReady(document.getElementById('print-root'));

  const title = document.title;
  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    window.removeEventListener('afterprint', finish);
    document.title = title;
    usePrintPrefs.setState({ job: null });
  };
  window.addEventListener('afterprint', finish);
  document.title = pdfFileName(caseMeta);
  print();
}

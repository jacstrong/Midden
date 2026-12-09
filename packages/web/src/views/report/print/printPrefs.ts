/**
 * How the report is printed: the style and the page size, remembered per browser. The PDF
 * dialog changes them; the print copy on the Report tab follows them.
 */
import { create } from 'zustand';

export type PrintStyle = 'cyber' | 'paper';
export type PageSize = 'letter' | 'a4';

export interface PrintPrefs {
  style: PrintStyle;
  page: PageSize;
}

const KEY = 'midden:print';

/** Countries that use US Letter; everyone else uses A4. */
const LETTER_REGIONS = new Set(['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'GT', 'PR']);

/** Letter where the browser's locale says the region uses it, otherwise A4. */
export function defaultPageSize(locale: string | undefined): PageSize {
  if (!locale) return 'a4';
  let region: string | undefined;
  try {
    region = new Intl.Locale(locale).maximize().region;
  } catch {
    region = undefined;
  }
  return region && LETTER_REGIONS.has(region.toUpperCase()) ? 'letter' : 'a4';
}

export function loadPrintPrefs(): PrintPrefs {
  const fallback: PrintPrefs = {
    style: 'paper',
    page: defaultPageSize(typeof navigator === 'undefined' ? undefined : navigator.language),
  };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<PrintPrefs> | null;
    return {
      style: raw?.style === 'cyber' || raw?.style === 'paper' ? raw.style : fallback.style,
      page: raw?.page === 'letter' || raw?.page === 'a4' ? raw.page : fallback.page,
    };
  } catch {
    return fallback;
  }
}

/** One run of the PDF dialog: the style it asked for, and when, for the cover's date. */
export interface PrintJob {
  style: PrintStyle;
  at: number;
}

interface PrintStore extends PrintPrefs {
  /** Set while the dialog's print is under way; the browser's own print command has none. */
  job: PrintJob | null;
  set(patch: Partial<PrintPrefs>): void;
}

export const usePrintPrefs = create<PrintStore>((set, get) => ({
  ...loadPrintPrefs(),
  job: null,
  set(patch) {
    set(patch);
    const { style, page } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ style, page }));
    } catch {
      // Private browsing or a full quota: the choice lasts for this page instead.
    }
  },
}));

/** The CSS `size` value for a page size. */
export const PAGE_SIZE_CSS: Record<PageSize, string> = { letter: 'letter', a4: 'A4' };

/**
 * The style the print copy uses right now: the dialog's choice during its print, otherwise
 * Print-friendly, so Ctrl/⌘+P never spends a printer's ink on the dark theme.
 */
export const useActivePrintStyle = (): PrintStyle => usePrintPrefs((s) => s.job?.style ?? 'paper');

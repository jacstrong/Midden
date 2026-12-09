/**
 * Download PDF: choose a style and a page size, then the browser's print dialog opens on the
 * print copy of the report, where "Save as PDF" makes the file. Both choices are remembered.
 */
import { useState } from 'react';
import { pendingDrafts } from '@midden/core';
import { Modal } from '../../../components/Modal';
import { useCaseStore } from '../../../store/useCaseStore';
import { printReport } from './printJob';
import { usePrintPrefs, type PageSize, type PrintStyle } from './printPrefs';

const STYLES: Array<{ id: PrintStyle; name: string; detail: string }> = [
  {
    id: 'cyber',
    name: 'Cyberpunk',
    detail: 'The app’s dark neon look, edge to edge. Best on screen.',
  },
  {
    id: 'paper',
    name: 'Print-friendly',
    detail: 'Black on white, light on ink. Best for printing and sharing.',
  },
];

const SIZES: Array<{ id: PageSize; name: string; detail: string }> = [
  { id: 'letter', name: 'Letter', detail: '8.5 × 11 in' },
  { id: 'a4', name: 'A4', detail: '210 × 297 mm' },
];

/** The two looks, as cards. The case archive's export offers the same choice. */
export function StylePicker({
  style,
  onChange,
  details = STYLES,
}: {
  style: PrintStyle;
  onChange: (style: PrintStyle) => void;
  details?: Array<{ id: PrintStyle; name: string; detail: string }>;
}) {
  return (
    <fieldset className="pdf-choice">
      <legend>Style</legend>
      <div className="pdf-styles">
        {details.map((s) => (
          <label key={s.id} className={'pdf-style' + (style === s.id ? ' on' : '')}>
            <input
              type="radio"
              name="pdf-style"
              value={s.id}
              checked={style === s.id}
              onChange={() => onChange(s.id)}
            />
            <span className={`pdf-swatch pdf-swatch-${s.id}`} aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            <span className="pdf-style-name">{s.name}</span>
            <span className="pdf-style-detail">{s.detail}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function PdfDialog({ onClose }: { onClose: () => void }) {
  const prefs = usePrintPrefs();
  const drafts = useCaseStore((s) => pendingDrafts(s.state).length);
  const [style, setStyle] = useState<PrintStyle>(prefs.style);
  const [page, setPage] = useState<PageSize>(prefs.page);

  const go = (): void => {
    prefs.set({ style, page });
    onClose();
    const c = useCaseStore.getState().state.case;
    void printReport(style, c);
  };

  return (
    <Modal
      title="Download PDF"
      onClose={onClose}
      narrow
      foot={
        <>
          <span className="sp" />
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" onClick={go} data-testid="pdf-continue">
            Continue
          </button>
        </>
      }
    >
      <StylePicker style={style} onChange={setStyle} />
      <fieldset className="pdf-choice">
        <legend>Page size</legend>
        <div className="pdf-sizes">
          {SIZES.map((z) => (
            <label key={z.id} className={'ck pdf-size' + (page === z.id ? ' on' : '')}>
              <input
                type="radio"
                name="pdf-page"
                value={z.id}
                checked={page === z.id}
                onChange={() => setPage(z.id)}
              />{' '}
              {z.name} <span className="dimmer">{z.detail}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {drafts > 0 && (
        <p className="pdf-drafts" data-testid="pdf-drafts">
          This report has {drafts === 1 ? 'an agent draft' : `${drafts} agent drafts`} that nobody
          has accepted yet. {drafts === 1 ? 'It is' : 'They are'} marked as not reviewed in the PDF.
        </p>
      )}
      <p className="hint pdf-next">
        Your browser’s print dialog opens next. Choose <b>Save as PDF</b> as the destination, and
        leave Margins on Default.
        {style === 'cyber' && (
          <>
            {' '}
            If the dark background comes out white, turn on Background graphics there (Print
            backgrounds in Firefox and Safari).
          </>
        )}
      </p>
    </Modal>
  );
}

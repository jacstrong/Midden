/**
 * Mounts the print copy of the report next to the app, in `#print-root`. It is hidden on
 * screen; when printing, the stylesheet hides the app and shows this instead, at the page
 * size the reader chose. While it is mounted, the browser's own print command prints the
 * report properly too.
 */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { PrintMode } from '../CaseRefLink';
import { useCaseStore } from '../../../store/useCaseStore';
import { PrintReport } from './PrintReport';
import { pageCss } from './pageCss';
import { useActivePrintStyle, usePrintPrefs } from './printPrefs';
import { tlpColour } from './tlp';

export function PrintRoot() {
  const style = useActivePrintStyle();
  const page = usePrintPrefs((s) => s.page);
  const c = useCaseStore((s) => s.state.case);
  const caseLine = [c.name || 'Untitled investigation', c.number].filter(Boolean).join(' · ');
  const tlp = tlpColour(c.classification);

  useEffect(() => {
    const html = document.documentElement;
    html.classList.add('has-print-root');
    return () => html.classList.remove('has-print-root');
  }, []);

  // The page background (margins included) belongs to <html>, so the theme is marked there too.
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.printStyle = style;
    return () => {
      delete html.dataset.printStyle;
    };
  }, [style]);

  return createPortal(
    <div id="print-root" className={`print-root print-${style}`} data-page={page}>
      <style>{pageCss({ page, style, classification: c.classification, caseLine })}</style>
      {/* Firefox only: repeated on every page, standing in for the page-margin furniture. */}
      <div className="print-running print-running-top" aria-hidden="true">
        {c.classification.trim() && (
          <span
            className={'print-running-banner' + (tlp ? ' tlp' : '')}
            style={tlp ? { color: tlp } : undefined}
          >
            {c.classification.trim()}
          </span>
        )}
      </div>
      <div className="print-running print-running-bottom" aria-hidden="true">
        {caseLine}
      </div>
      <PrintMode.Provider value={true}>
        <PrintReport />
      </PrintMode.Provider>
    </div>,
    document.body,
  );
}

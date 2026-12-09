/**
 * Type-ahead for linking a host, event or indicator from report text. Opened from the editor
 * toolbar or by typing `[[`. Arrow keys move, Enter picks, Escape closes.
 */
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import type { CaseRef } from '@midden/core';
import { useCaseStore } from '../../store/useCaseStore';
import { refCandidates, searchRefs, type RefCandidate } from './caseRefSearch';

const KIND_LABEL: Record<CaseRef['kind'], string> = {
  host: 'Host',
  event: 'Event',
  ioc: 'Indicator',
  attachment: 'File',
};

export function CaseRefPicker({
  onPick,
  onClose,
}: {
  onPick(c: RefCandidate): void;
  onClose(): void;
}) {
  const state = useCaseStore((s) => s.state);
  const all = useMemo(() => refCandidates(state), [state]);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const results = searchRefs(all, q);
  const id = useId();
  const optionId = (i: number): string => `${id}-opt-${i}`;

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = results.length;
      if (n) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const c = results[active];
      if (c) onPick(c);
    } else if (e.key === 'Escape') {
      // Close only the picker, not the whole editor.
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div className="ref-picker" data-testid="ref-picker">
      <input
        type="text"
        role="combobox"
        aria-label="Find a host, event or indicator"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={results.length ? optionId(active) : undefined}
        placeholder="Find a host, event or indicator…"
        value={q}
        autoFocus
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKey}
        onBlur={(e) => {
          // Clicking an option blurs the input first; let the click land.
          if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null)) onClose();
        }}
      />
      <ul id={`${id}-list`} role="listbox" aria-label="Case items">
        {results.map((c, i) => (
          <li
            key={`${c.ref.kind}:${c.ref.id}`}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            className={i === active ? 'on' : undefined}
            onMouseEnter={() => setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(c)}
          >
            <span className={`kind k-${c.ref.kind}`}>{KIND_LABEL[c.ref.kind]}</span>
            <span className="label">{c.label}</span>
            <span className="detail">{c.detail}</span>
          </li>
        ))}
        {!results.length && (
          <li className="none" aria-disabled="true">
            {all.length ? 'Nothing matches.' : 'This case has no hosts, events or indicators yet.'}
          </li>
        )}
      </ul>
    </div>
  );
}

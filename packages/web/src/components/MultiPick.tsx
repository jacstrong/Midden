import { useId, useMemo, useRef, useState } from 'react';

export interface PickOption {
  value: string;
  label: string;
  /** Chip text once picked, when it needs more context than the list does. */
  chip?: string | undefined;
  /** Heading the option is listed under, e.g. "Hosts" or "Subnets". */
  section?: string | undefined;
  /** Extra text on the right of the option, such as a count or an address. */
  hint?: string | undefined;
  color?: string | undefined;
}

/**
 * A type-to-search multi-select: picking an option adds a removable chip under the field.
 * Matching is the caller's business; this only edits the list of picked values.
 */
export function MultiPick({
  id,
  label,
  placeholder,
  options,
  selected,
  onChange,
  chipLabel,
  testId,
}: {
  id: string;
  label: string;
  placeholder: string;
  options: PickOption[];
  selected: string[];
  onChange(next: string[]): void;
  /** Label for a picked value that is no longer among the options (e.g. a deleted host). */
  chipLabel?: ((value: string) => string) | undefined;
  testId?: string | undefined;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const byValue = useMemo(() => new Map(options.map((o) => [o.value, o])), [options]);

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return options.filter(
      (o) =>
        !selected.includes(o.value) &&
        (!needle ||
          o.label.toLowerCase().includes(needle) ||
          (o.hint ?? '').toLowerCase().includes(needle)),
    );
  }, [options, selected, q]);

  const pick = (v: string): void => {
    onChange([...selected, v]);
    setQ('');
    setActive(0);
    input.current?.focus();
  };
  const remove = (v: string): void => onChange(selected.filter((x) => x !== v));

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      const m = matches[active];
      if (open && m) {
        e.preventDefault();
        pick(m.value);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.stopPropagation();
        setOpen(false);
      }
    } else if (e.key === 'Backspace' && !q && selected.length) {
      remove(selected[selected.length - 1]!);
    }
  };

  const activeId = open && matches[active] ? `${listId}-${active}` : undefined;

  return (
    <div className="field multipick" data-testid={testId}>
      <label htmlFor={id}>{label}</label>
      <div className="mpbox">
        <input
          ref={input}
          type="text"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          placeholder={selected.length ? 'Add another…' : placeholder}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKey}
        />
        {open && (
          <ul className="mplist" id={listId} role="listbox" aria-label={label}>
            {matches.length === 0 && <li className="mpnone">No matches</li>}
            {matches.map((o, i) => {
              const head = o.section && o.section !== matches[i - 1]?.section ? o.section : null;
              return (
                <li key={o.value} role="presentation">
                  {head && <div className="mpsec">{head}</div>}
                  <div
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={'mpopt' + (i === active ? ' on' : '')}
                    // mousedown, not click, so the pick lands before the input's blur closes the list.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(o.value);
                    }}
                    onMouseEnter={() => setActive(i)}
                  >
                    {o.color && <i style={{ background: o.color }} />}
                    <span>{o.label}</span>
                    {o.hint && <s>{o.hint}</s>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {selected.length > 0 && (
        <div className="chiprow">
          {selected.map((v) => {
            const o = byValue.get(v);
            const text = o?.chip ?? o?.label ?? chipLabel?.(v) ?? v;
            return (
              <span
                key={v}
                className="pickchip"
                style={o?.color ? ({ '--c': o.color } as React.CSSProperties) : undefined}
                data-testid="filter-chip"
              >
                {text}
                <button type="button" aria-label={`Remove ${text}`} onClick={() => remove(v)}>
                  ✕
                </button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

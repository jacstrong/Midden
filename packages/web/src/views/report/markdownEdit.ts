/**
 * Toolbar formatting for the section editor's textarea. Pure: takes the text and selection,
 * returns the new text and selection. Applying the same format twice undoes it.
 */
export interface EditState {
  value: string;
  start: number;
  end: number;
}

export type FormatKind =
  'bold' | 'italic' | 'code' | 'link' | 'heading' | 'bullet' | 'numbered' | 'quote';

const WRAP: Partial<Record<FormatKind, { mark: string; placeholder: string }>> = {
  bold: { mark: '**', placeholder: 'bold text' },
  italic: { mark: '_', placeholder: 'italic text' },
  code: { mark: '`', placeholder: 'code' },
};

const PREFIX: Partial<Record<FormatKind, { add: (i: number) => string; match: RegExp }>> = {
  heading: { add: () => '# ', match: /^#{1,6} / },
  bullet: { add: () => '- ', match: /^[-*+] / },
  numbered: { add: (i) => `${i + 1}. `, match: /^\d+\. / },
  quote: { add: () => '> ', match: /^> ?/ },
};

function wrap(s: EditState, mark: string, placeholder: string): EditState {
  const { value, start, end } = s;
  const before = value.slice(start - mark.length, start);
  const after = value.slice(end, end + mark.length);
  if (before === mark && after === mark && start >= mark.length) {
    return {
      value:
        value.slice(0, start - mark.length) +
        value.slice(start, end) +
        value.slice(end + mark.length),
      start: start - mark.length,
      end: end - mark.length,
    };
  }
  const sel = value.slice(start, end) || placeholder;
  return {
    value: value.slice(0, start) + mark + sel + mark + value.slice(end),
    start: start + mark.length,
    end: start + mark.length + sel.length,
  };
}

function prefixLines(s: EditState, add: (i: number) => string, match: RegExp): EditState {
  const { value, start } = s;
  // A selection ending just after a newline does not include the next line.
  const end = s.end > start && value[s.end - 1] === '\n' ? s.end - 1 : s.end;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const nl = value.indexOf('\n', end);
  const lineEnd = nl < 0 ? value.length : nl;
  const lines = value.slice(lineStart, lineEnd).split('\n');
  const all = lines.every((l) => match.test(l));
  const next = all ? lines.map((l) => l.replace(match, '')) : lines.map((l, i) => add(i) + l);
  const block = next.join('\n');
  return {
    value: value.slice(0, lineStart) + block + value.slice(lineEnd),
    start: lineStart,
    end: lineStart + block.length,
  };
}

function link(s: EditState): EditState {
  const { value, start, end } = s;
  const sel = value.slice(start, end);
  if (/^https?:\/\/\S+$/.test(sel)) {
    const text = 'link text';
    return {
      value: value.slice(0, start) + `[${text}](${sel})` + value.slice(end),
      start: start + 1,
      end: start + 1 + text.length,
    };
  }
  const text = sel || 'link text';
  const url = 'https://';
  const at = start + text.length + 3;
  return {
    value: value.slice(0, start) + `[${text}](${url})` + value.slice(end),
    start: at,
    end: at + url.length,
  };
}

export function applyFormat(s: EditState, kind: FormatKind): EditState {
  if (kind === 'link') return link(s);
  if (kind === 'code' && s.value.slice(s.start, s.end).includes('\n')) {
    const sel = s.value.slice(s.start, s.end).replace(/\n$/, '');
    const block = '```\n' + sel + '\n```';
    return {
      value: s.value.slice(0, s.start) + block + s.value.slice(s.end),
      start: s.start + 4,
      end: s.start + 4 + sel.length,
    };
  }
  const w = WRAP[kind];
  if (w) return wrap(s, w.mark, w.placeholder);
  const p = PREFIX[kind]!;
  return prefixLines(s, p.add, p.match);
}

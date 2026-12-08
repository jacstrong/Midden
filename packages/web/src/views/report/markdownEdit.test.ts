import { describe, expect, it } from 'vitest';
import { applyFormat, type EditState, type FormatKind } from './markdownEdit';

/** Write a state as text with « » marking the selection, so expectations read naturally. */
const show = (s: EditState): string =>
  s.value.slice(0, s.start) + '«' + s.value.slice(s.start, s.end) + '»' + s.value.slice(s.end);
const parse = (marked: string): EditState => {
  const start = marked.indexOf('«');
  const end = marked.indexOf('»') - 1;
  return { value: marked.replace('«', '').replace('»', ''), start, end };
};
const fmt = (marked: string, kind: FormatKind): string => show(applyFormat(parse(marked), kind));

describe('applyFormat', () => {
  it('wraps the selection, or a placeholder, and unwraps on a second press', () => {
    expect(fmt('a «word» b', 'bold')).toBe('a **«word»** b');
    expect(fmt('a **«word»** b', 'bold')).toBe('a «word» b');
    expect(fmt('a «» b', 'italic')).toBe('a _«italic text»_ b');
    expect(fmt('run «whoami» now', 'code')).toBe('run `«whoami»` now');
  });

  it('turns a multi-line selection into a fenced code block', () => {
    expect(fmt('«ls\npwd\n»', 'code')).toBe('```\n«ls\npwd»\n```');
  });

  it('prefixes whole lines and toggles the prefix off', () => {
    expect(fmt('one\nt«wo\nthr»ee\nfour', 'bullet')).toBe('one\n«- two\n- three»\nfour');
    expect(fmt('«- two\n- three»', 'bullet')).toBe('«two\nthree»');
    expect(fmt('«a\nb\nc»', 'numbered')).toBe('«1. a\n2. b\n3. c»');
    expect(fmt('«1. a\n2. b»', 'numbered')).toBe('«a\nb»');
    expect(fmt('x«»', 'heading')).toBe('«# x»');
    expect(fmt('«## x»', 'heading')).toBe('«x»');
    expect(fmt('«quoted»', 'quote')).toBe('«> quoted»');
  });

  it('only prefixes lines that are partly selected, not one after a trailing newline', () => {
    expect(fmt('«a\n»b', 'quote')).toBe('«> a»\nb');
  });

  it('builds links around text or a URL', () => {
    expect(fmt('see «advisory» here', 'link')).toBe('see [advisory](«https://») here');
    expect(fmt('«https://x.test/a»', 'link')).toBe('[«link text»](https://x.test/a)');
    expect(fmt('«»', 'link')).toBe('[link text](«https://»)');
  });
});

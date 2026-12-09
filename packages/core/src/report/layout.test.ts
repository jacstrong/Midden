import { describe, expect, it } from 'vitest';
import { apply, emptyState } from '../ops/reducer.js';
import { REPORT_BUILTIN_KEYS, type CaseState, type ReportSection } from '../domain/types.js';
import {
  addSectionOp,
  moveSectionOp,
  placeSectionOp,
  resolveLayout,
  setSectionHiddenOp,
} from './layout.js';
import { REPORT_TEMPLATES, reportTemplate } from './templates.js';

const section = (id: string, title = id): ReportSection => ({
  id,
  title,
  body: '',
  template: '',
});

const keys = (s: CaseState): string[] => resolveLayout(s).map((r) => r.key);
const hiddenKeys = (s: CaseState): string[] =>
  resolveLayout(s)
    .filter((r) => r.hidden)
    .map((r) => r.key);

describe('resolveLayout', () => {
  it('uses the built-in order when no layout is stored', () => {
    const s = emptyState();
    expect(keys(s)).toEqual([...REPORT_BUILTIN_KEYS]);
    expect(resolveLayout(s).every((r) => r.kind === 'builtin' && !r.hidden)).toBe(true);
  });

  it('appends sections the layout does not mention, in insertion order', () => {
    let s = emptyState();
    s = apply(s, { type: 'report.section.add', section: section('sec_b') });
    s = apply(s, { type: 'report.section.add', section: section('sec_a') });
    expect(keys(s)).toEqual([...REPORT_BUILTIN_KEYS, 'sec_b', 'sec_a']);
    const written = resolveLayout(s).find((r) => r.key === 'sec_a');
    expect(written).toMatchObject({ kind: 'written', section: { id: 'sec_a' } });
  });

  it('skips stale and duplicate keys and appends built-ins the layout lacks', () => {
    let s = emptyState();
    s = apply(s, { type: 'report.section.add', section: section('sec_1') });
    s = apply(s, {
      type: 'report.layout.set',
      layout: {
        order: ['timeline', 'sec_gone', 'sec_1', 'timeline', 'summary'],
        hidden: ['iocs', 'sec_gone'],
      },
    });
    expect(keys(s)).toEqual([
      'timeline',
      'sec_1',
      'summary',
      'overview',
      'key-events',
      'hosts',
      'iocs',
      'attack',
    ]);
    expect(hiddenKeys(s)).toEqual(['iocs']);
  });

  it('keeps a removed section out without touching the layout', () => {
    let s = emptyState();
    s = apply(s, addSectionOp(s, section('sec_1'), 0));
    expect(keys(s)[0]).toBe('sec_1');
    s = apply(s, { type: 'report.section.remove', id: 'sec_1' });
    expect(keys(s)).toEqual([...REPORT_BUILTIN_KEYS]);
    expect(s.report.layout?.order).toContain('sec_1');
  });
});

describe('layout ops', () => {
  it('adds a section at a position, defaulting to the end', () => {
    let s = emptyState();
    s = apply(s, addSectionOp(s, section('sec_end')));
    s = apply(s, addSectionOp(s, section('sec_two'), 1));
    expect(keys(s).slice(0, 3)).toEqual(['summary', 'sec_two', 'overview']);
    expect(keys(s).at(-1)).toBe('sec_end');
    expect(s.report.sections.sec_two?.title).toBe('sec_two');
  });

  it('moves a section and clamps the index', () => {
    let s = emptyState();
    s = apply(s, moveSectionOp(s, 'timeline', 0));
    expect(keys(s)[0]).toBe('timeline');
    s = apply(s, moveSectionOp(s, 'timeline', 99));
    expect(keys(s).at(-1)).toBe('timeline');
    expect(moveSectionOp(s, 'nope', 0)).toEqual({ type: 'noop' });
  });

  it('places a section before or after a neighbour, past hidden sections', () => {
    let s = emptyState();
    s = apply(s, setSectionHiddenOp(s, 'hosts', true));
    // timeline's visible neighbour above is key-events; hosts is hidden between them
    s = apply(s, placeSectionOp(s, 'timeline', 'key-events', 'before'));
    expect(keys(s).slice(0, 5)).toEqual(['summary', 'overview', 'timeline', 'key-events', 'hosts']);
    s = apply(s, placeSectionOp(s, 'summary', 'attack', 'after'));
    expect(keys(s).at(-1)).toBe('summary');
    expect(hiddenKeys(s)).toEqual(['hosts']);
    expect(placeSectionOp(s, 'summary', 'summary', 'before')).toEqual({ type: 'noop' });
    expect(placeSectionOp(s, 'nope', 'summary', 'before')).toEqual({ type: 'noop' });
    expect(placeSectionOp(s, 'summary', 'nope', 'before')).toEqual({ type: 'noop' });
  });

  it('hides and shows a section, keeping its position', () => {
    let s = emptyState();
    s = apply(s, setSectionHiddenOp(s, 'timeline', true));
    expect(hiddenKeys(s)).toEqual(['timeline']);
    expect(keys(s)).toEqual([...REPORT_BUILTIN_KEYS]);
    s = apply(s, setSectionHiddenOp(s, 'timeline', false));
    expect(hiddenKeys(s)).toEqual([]);
    expect(setSectionHiddenOp(s, 'nope', true)).toEqual({ type: 'noop' });
  });

  it('writes back a layout without stale keys', () => {
    let s = emptyState();
    s = apply(s, {
      type: 'report.layout.set',
      layout: { order: ['sec_gone', 'timeline'], hidden: ['sec_gone'] },
    });
    s = apply(s, setSectionHiddenOp(s, 'iocs', true));
    expect(s.report.layout?.order).not.toContain('sec_gone');
    expect(s.report.layout?.hidden).toEqual(['iocs']);
  });
});

describe('templates', () => {
  it('have unique ids, titles and prompts', () => {
    const ids = REPORT_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of REPORT_TEMPLATES) {
      expect(t.title).toBeTruthy();
      expect(t.prompt.length).toBeGreaterThan(20);
    }
    expect(reportTemplate('root-cause')?.title).toBe('Root cause');
    expect(reportTemplate('nope')).toBeUndefined();
  });
});

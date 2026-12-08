/**
 * The report's section order. Everything that renders the report (screen, print, Markdown,
 * MCP) goes through `resolveLayout`, so they cannot disagree about order or visibility.
 *
 * The stored layout is allowed to be stale: keys of deleted sections are skipped, and sections
 * or built-ins the layout does not mention are appended. That keeps `report.section.remove`
 * independent of the layout, so its inverse stays a single op, like host and event removal.
 */
import {
  REPORT_BUILTIN_KEYS,
  type CaseState,
  type ReportBuiltinKey,
  type ReportLayout,
  type ReportSection,
} from '../domain/types.js';
import type { Op } from '../ops/ops.js';

export type ResolvedSection =
  | { key: ReportBuiltinKey; kind: 'builtin'; hidden: boolean }
  | { key: string; kind: 'written'; section: ReportSection; hidden: boolean };

const BUILTIN = new Set<string>(REPORT_BUILTIN_KEYS);

export const isBuiltinKey = (key: string): key is ReportBuiltinKey => BUILTIN.has(key);

/** Headings of the built-in sections, as the report shows them. */
export const REPORT_BUILTIN_TITLES: Readonly<Record<ReportBuiltinKey, string>> = {
  summary: 'Summary',
  overview: 'Overview',
  'key-events': 'Key events',
  hosts: 'Affected systems',
  timeline: 'Timeline',
  iocs: 'Indicators of compromise',
  attack: 'ATT&CK coverage',
};

/** Built-in sections an analyst writes rather than the report generating them. */
export const WRITTEN_BUILTINS: ReadonlySet<ReportBuiltinKey> = new Set(['summary']);

/** Effective section order, including hidden sections (flagged), with stale keys dropped. */
export function resolveLayout(state: CaseState): ResolvedSection[] {
  const { sections, layout } = state.report;
  const hidden = new Set(layout?.hidden ?? []);
  const seen = new Set<string>();
  const out: ResolvedSection[] = [];
  const push = (key: string): void => {
    if (seen.has(key)) return;
    if (isBuiltinKey(key)) {
      seen.add(key);
      out.push({ key, kind: 'builtin', hidden: hidden.has(key) });
      return;
    }
    const section = sections[key];
    if (!section) return;
    seen.add(key);
    out.push({ key, kind: 'written', section, hidden: hidden.has(key) });
  };
  for (const key of layout?.order ?? REPORT_BUILTIN_KEYS) push(key);
  for (const key of REPORT_BUILTIN_KEYS) push(key);
  for (const key of Object.keys(sections)) push(key);
  return out;
}

/** The layout written back after a change: every current key, nothing stale. */
function layoutOf(resolved: ResolvedSection[]): ReportLayout {
  return {
    order: resolved.map((r) => r.key),
    hidden: resolved.filter((r) => r.hidden).map((r) => r.key),
  };
}

/** Op that moves `key` to `index` in the visible-and-hidden order. Noop when `key` is unknown. */
export function moveSectionOp(state: CaseState, key: string, index: number): Op {
  const resolved = resolveLayout(state);
  const from = resolved.findIndex((r) => r.key === key);
  if (from < 0) return { type: 'noop' };
  const [item] = resolved.splice(from, 1);
  const to = Math.max(0, Math.min(index, resolved.length));
  resolved.splice(to, 0, item!);
  return { type: 'report.layout.set', layout: layoutOf(resolved) };
}

/**
 * Op that puts `key` directly before or after `targetKey`. This is what drag-and-drop and
 * "move up/down" use, since both think in neighbours rather than indexes (hidden sections sit
 * in the order too, so an index counted on screen would be wrong). Noop for unknown keys.
 */
export function placeSectionOp(
  state: CaseState,
  key: string,
  targetKey: string,
  where: 'before' | 'after',
): Op {
  if (key === targetKey) return { type: 'noop' };
  const resolved = resolveLayout(state);
  const from = resolved.findIndex((r) => r.key === key);
  if (from < 0) return { type: 'noop' };
  const [item] = resolved.splice(from, 1);
  const to = resolved.findIndex((r) => r.key === targetKey);
  if (to < 0) return { type: 'noop' };
  resolved.splice(where === 'before' ? to : to + 1, 0, item!);
  return { type: 'report.layout.set', layout: layoutOf(resolved) };
}

/** Op that hides or shows `key`. Noop when `key` is unknown. */
export function setSectionHiddenOp(state: CaseState, key: string, hidden: boolean): Op {
  const resolved = resolveLayout(state);
  const item = resolved.find((r) => r.key === key);
  if (!item) return { type: 'noop' };
  item.hidden = hidden;
  return { type: 'report.layout.set', layout: layoutOf(resolved) };
}

/** Op that adds a written section at `index` (default: the end). */
export function addSectionOp(state: CaseState, section: ReportSection, index?: number): Op {
  const resolved = resolveLayout(state);
  const at = index === undefined ? resolved.length : Math.max(0, Math.min(index, resolved.length));
  resolved.splice(at, 0, { key: section.id, kind: 'written', section, hidden: false });
  return {
    type: 'batch',
    ops: [
      { type: 'report.section.add', section },
      { type: 'report.layout.set', layout: layoutOf(resolved) },
    ],
  };
}

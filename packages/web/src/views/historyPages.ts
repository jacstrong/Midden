import type { OpHistoryItem } from '../lib/api';

/** Rows per page on the History view. */
export const PAGE = 100;

/**
 * Merge a freshly fetched head page (newest first) into the loaded list (newest first).
 * Older pages already loaded are kept. If more than a page of changes arrived since the
 * last fetch, the head no longer touches the loaded list, so start over from the head
 * rather than show a list with a hole in it.
 */
export function mergeHead(cur: OpHistoryItem[], head: OpHistoryItem[]): OpHistoryItem[] {
  if (!head.length) return cur;
  if (!cur.length) return head;
  const oldestOfHead = head[head.length - 1]!.seq;
  const newestLoaded = cur[0]!.seq;
  if (oldestOfHead > newestLoaded + 1) return head;
  return [...head, ...cur.filter((it) => it.seq < oldestOfHead)];
}

/** Append an older page (newest first), skipping any rows already loaded. */
export function mergeOlder(cur: OpHistoryItem[], older: OpHistoryItem[]): OpHistoryItem[] {
  const oldestLoaded = cur.length ? cur[cur.length - 1]!.seq : Infinity;
  return [...cur, ...older.filter((it) => it.seq < oldestLoaded)];
}

/** Op seqs start at 1 and have no gaps, so anything above 1 has older changes. */
export function hasOlder(items: OpHistoryItem[]): boolean {
  return items.length > 0 && items[items.length - 1]!.seq > 1;
}

/**
 * One entity's loaded history, newest first. Its seqs have gaps (other entities' changes),
 * so whether there is more is known only from the page size: a short page is the end.
 */
export interface EntityHistory {
  items: OpHistoryItem[];
  more: boolean;
}

/**
 * Merge a fresh head page into one entity's loaded history. A short head is the whole
 * history. A full head that reaches back into what is loaded keeps the older rows; one that
 * does not may have a hole behind it, so start over from the head.
 */
export function mergeEntityHead(
  cur: EntityHistory,
  head: OpHistoryItem[],
  page: number = PAGE,
): EntityHistory {
  if (head.length < page) return { items: head, more: false };
  const oldestOfHead = head[head.length - 1]!.seq;
  const newestLoaded = cur.items[0]?.seq;
  if (newestLoaded === undefined || newestLoaded < oldestOfHead) return { items: head, more: true };
  return { items: [...head, ...cur.items.filter((it) => it.seq < oldestOfHead)], more: cur.more };
}

/** Append an older page of one entity's history. */
export function mergeEntityOlder(
  cur: EntityHistory,
  older: OpHistoryItem[],
  page: number = PAGE,
): EntityHistory {
  return { items: mergeOlder(cur.items, older), more: older.length >= page };
}

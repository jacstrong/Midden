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

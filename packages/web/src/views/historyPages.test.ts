import { describe, expect, it } from 'vitest';
import type { OpHistoryItem } from '../lib/api';
import { hasOlder, mergeHead, mergeOlder } from './historyPages';

/** Items for seqs hi..lo, newest first, as the History view holds them. */
const range = (hi: number, lo: number): OpHistoryItem[] =>
  Array.from({ length: hi - lo + 1 }, (_, i) => ({ seq: hi - i }) as OpHistoryItem);
const seqs = (items: OpHistoryItem[]): number[] => items.map((i) => i.seq);

describe('history paging', () => {
  it('keeps older pages when a new change refreshes the head, without duplicates', () => {
    // 250 changes: head 250..151, then "Load older" brought in 150..51.
    let items = mergeOlder(range(250, 151), range(150, 51));
    expect(seqs(items)).toEqual(seqs(range(250, 51)));
    // A new change arrives; the head refetch is 251..152.
    items = mergeHead(items, range(251, 152));
    expect(seqs(items)).toEqual(seqs(range(251, 51)));
    expect(new Set(seqs(items)).size).toBe(items.length);
    expect(hasOlder(items)).toBe(true);
  });

  it('starts over from the head if more than a page arrived since the last fetch', () => {
    const items = mergeHead(range(300, 201), range(450, 351));
    expect(seqs(items)).toEqual(seqs(range(450, 351)));
  });

  it('does not duplicate rows if an older page overlaps what is loaded', () => {
    expect(seqs(mergeOlder(range(10, 6), range(7, 1)))).toEqual(seqs(range(10, 1)));
  });

  it('stops offering older changes once seq 1 is loaded', () => {
    expect(hasOlder(range(5, 1))).toBe(false);
    expect(hasOlder([])).toBe(false);
  });
});

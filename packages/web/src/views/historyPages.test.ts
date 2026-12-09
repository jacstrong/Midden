import { describe, expect, it } from 'vitest';
import type { OpHistoryItem } from '../lib/api';
import { hasOlder, mergeEntityHead, mergeEntityOlder, mergeHead, mergeOlder } from './historyPages';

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

describe("one entity's history paging", () => {
  const of = (...n: number[]): OpHistoryItem[] => n.map((seq) => ({ seq }) as OpHistoryItem);

  it('treats a short head as the whole history', () => {
    const h = mergeEntityHead({ items: of(9, 4), more: false }, of(12, 9, 4), 3 + 1);
    expect(seqs(h.items)).toEqual([12, 9, 4]);
    expect(h.more).toBe(false);
  });

  it('keeps older rows behind a full head that overlaps them, and pages back by size', () => {
    let h = mergeEntityHead({ items: [], more: false }, of(40, 30, 20), 3);
    expect(h.more).toBe(true);
    h = mergeEntityOlder(h, of(10, 5), 3);
    expect(seqs(h.items)).toEqual([40, 30, 20, 10, 5]);
    expect(h.more).toBe(false);
    // A new change: the head refetch is 50, 40, 30 and reaches into what is loaded.
    h = mergeEntityHead(h, of(50, 40, 30), 3);
    expect(seqs(h.items)).toEqual([50, 40, 30, 20, 10, 5]);
    expect(h.more).toBe(false);
  });

  it('starts over when a full head does not reach what is loaded', () => {
    const h = mergeEntityHead({ items: of(20, 10), more: false }, of(90, 80, 70), 3);
    expect(seqs(h.items)).toEqual([90, 80, 70]);
    expect(h.more).toBe(true);
  });
});

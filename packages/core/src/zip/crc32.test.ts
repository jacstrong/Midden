import { describe, expect, it } from 'vitest';
import { CRC32_START, crc32, crc32Final, crc32Update } from './crc32.js';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(bytes('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('gives the same answer fed in pieces', () => {
    const data = bytes('The quick brown fox jumps over the lazy dog');
    let c = CRC32_START;
    c = crc32Update(c, data.subarray(0, 10));
    c = crc32Update(c, data.subarray(10));
    expect(crc32Final(c)).toBe(crc32(data));
    expect(crc32(data)).toBe(0x414fa339);
  });
});

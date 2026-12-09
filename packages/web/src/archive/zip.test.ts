// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { crc32 } from '@midden/core';
import { crc32OfBlob, ZipWriter } from './zip';
import { readZip } from '../test/readZip';

const enc = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s);
const bytes = async (b: Blob): Promise<Uint8Array> => new Uint8Array(await b.arrayBuffer());

describe('ZipWriter', () => {
  it('writes stored entries a reader can walk, with UTF-8 names', async () => {
    const zip = new ZipWriter();
    await zip.add({ name: 'Case/README.txt', data: new Blob([enc('hello\n')]) });
    await zip.add({
      name: 'Case/evidence/ab12-résumé ✓.png',
      data: new Blob([new Uint8Array([0, 1, 2, 255])]),
    });
    await zip.add({ name: 'Case/empty.csv', data: new Blob([]) });
    const out = await bytes(zip.finish());
    const entries = readZip(out);
    expect(entries.map((e) => e.name)).toEqual([
      'Case/README.txt',
      'Case/evidence/ab12-résumé ✓.png',
      'Case/empty.csv',
    ]);
    expect(new TextDecoder().decode(entries[0]!.data)).toBe('hello\n');
    expect([...entries[1]!.data]).toEqual([0, 1, 2, 255]);
    expect(entries[2]!.data.length).toBe(0);
    expect(entries.every((e) => e.flags & 0x0800)).toBe(true);
  });

  it('streams a CRC over a blob that matches the one-shot CRC', async () => {
    const data = new Uint8Array(300_000).map((_, i) => (i * 7) & 0xff);
    expect(await crc32OfBlob(new Blob([data]))).toBe(crc32(data));
  });

  it('refuses the same path twice', async () => {
    const zip = new ZipWriter();
    await zip.add({ name: 'a.txt', data: new Blob([enc('1')]) });
    await expect(zip.add({ name: 'a.txt', data: new Blob([enc('2')]) })).rejects.toThrow(
      /Duplicate/,
    );
  });

  it('writes an empty archive', async () => {
    expect(readZip(await bytes(new ZipWriter().finish()))).toEqual([]);
  });
});

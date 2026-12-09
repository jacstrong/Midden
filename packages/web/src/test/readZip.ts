/**
 * A minimal reader for stored zips, for tests: it walks the central directory the way unzip does
 * and checks each local header agrees. Not used by the app.
 */
import { crc32 } from '@midden/core';

export interface ReadEntry {
  name: string;
  data: Uint8Array;
  crc32: number;
  flags: number;
}

export function readZip(buf: Uint8Array): ReadEntry[] {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const eocd = buf.byteLength - 22;
  if (v.getUint32(eocd, true) !== 0x06054b50) throw new Error('no end of central directory');
  const count = v.getUint16(eocd + 10, true);
  const size = v.getUint32(eocd + 12, true);
  let p = v.getUint32(eocd + 16, true);
  if (p + size !== eocd) throw new Error('central directory does not end at the end record');
  const dec = new TextDecoder('utf-8', { fatal: true });
  const out: ReadEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error(`bad central header ${i}`);
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const comment = v.getUint16(p + 32, true);
    const offset = v.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    if (method !== 0 || csize !== usize) throw new Error(`${name}: not stored`);
    if (v.getUint32(offset, true) !== 0x04034b50) throw new Error(`${name}: bad local header`);
    const lNameLen = v.getUint16(offset + 26, true);
    const lExtra = v.getUint16(offset + 28, true);
    if (v.getUint32(offset + 14, true) !== crc) throw new Error(`${name}: local CRC differs`);
    if (dec.decode(buf.subarray(offset + 30, offset + 30 + lNameLen)) !== name)
      throw new Error(`${name}: local name differs`);
    const start = offset + 30 + lNameLen + lExtra;
    const data = buf.subarray(start, start + csize);
    if (crc32(data) !== crc) throw new Error(`${name}: CRC mismatch`);
    out.push({ name, data, crc32: crc, flags });
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

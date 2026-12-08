/**
 * CRC-32 (the IEEE polynomial zip uses), shared by the server's wrapped-evidence download and the
 * browser's case archive. Small enough that a dependency would cost more than it saves.
 */

const TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  TABLE[n] = c >>> 0;
}

/** One step of the CRC register. ZipCrypto's key schedule uses this too. */
export const crcByte = (crc: number, byte: number): number =>
  (TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)) >>> 0;

/** Where a running CRC-32 starts. Feed chunks to `crc32Update`, then finish with `crc32Final`. */
export const CRC32_START = 0xffffffff;

export function crc32Update(crc: number, data: Uint8Array): number {
  let c = crc;
  for (let i = 0; i < data.length; i++) c = (TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8)) >>> 0;
  return c;
}

export const crc32Final = (crc: number): number => ~crc >>> 0;

export function crc32(data: Uint8Array, seed = 0): number {
  return crc32Final(crc32Update(~seed >>> 0, data));
}

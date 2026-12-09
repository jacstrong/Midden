/**
 * A zip writer for the case archive: stored entries (no compression), UTF-8 names, no zip64.
 *
 * Stored because most of what goes in (screenshots, captures, wrapped samples) is compressed
 * already, and because it keeps this small enough not to need a dependency. The archive is a
 * `Blob` built from the entries' own `Blob`s, so a large evidence file is never copied into
 * JavaScript memory a second time; the browser can keep it on disk.
 */
import { CRC32_START, crc32Final, crc32Update } from '@midden/core';

const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const EOCD = 22;
const VERSION = 20;
/** Bit 11: the name is UTF-8. */
const FLAGS = 0x0800;
const MAX_32 = 0xffffffff;

export class ZipTooLargeError extends Error {
  constructor() {
    super('The archive would be larger than 4 GB, which this export cannot write.');
    this.name = 'ZipTooLargeError';
  }
}

export interface ZipEntryInput {
  /** Path inside the archive, with `/` between folders. */
  name: string;
  data: Blob;
  /** CRC-32 of `data`, when the caller has already read it. */
  crc32?: number | undefined;
  mtime?: Date | undefined;
}

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** CRC-32 of a blob, read as a stream so a large file isn't held whole. */
export async function crc32OfBlob(blob: Blob): Promise<number> {
  let crc = CRC32_START;
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    crc = crc32Update(crc, value);
  }
  return crc32Final(crc);
}

export class ZipWriter {
  private readonly parts: BlobPart[] = [];
  private readonly central: Uint8Array<ArrayBuffer>[] = [];
  private readonly names = new Set<string>();
  private offset = 0;
  private centralSize = 0;
  private readonly encoder = new TextEncoder();

  get size(): number {
    return this.offset;
  }

  async add(entry: ZipEntryInput): Promise<void> {
    if (this.names.has(entry.name)) throw new Error(`Duplicate archive path: ${entry.name}`);
    if (this.central.length >= 0xffff) throw new ZipTooLargeError();
    const name = this.encoder.encode(entry.name);
    const size = entry.data.size;
    if (this.offset + LOCAL_HEADER + name.length + size > MAX_32) throw new ZipTooLargeError();
    const crc = entry.crc32 ?? (await crc32OfBlob(entry.data));
    const { time, date } = dosDateTime(entry.mtime ?? new Date());

    const local = new DataView(new ArrayBuffer(LOCAL_HEADER));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, VERSION, true);
    local.setUint16(6, FLAGS, true);
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);

    const c = new DataView(new ArrayBuffer(CENTRAL_HEADER));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, VERSION, true);
    c.setUint16(6, VERSION, true);
    c.setUint16(8, FLAGS, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, size, true);
    c.setUint32(24, size, true);
    c.setUint16(28, name.length, true);
    // 30 extra, 32 comment, 34 disk, 36 internal and 38 external attributes stay 0.
    c.setUint32(42, this.offset, true);

    this.parts.push(local.buffer, name, entry.data);
    this.central.push(new Uint8Array(c.buffer), name);
    this.names.add(entry.name);
    this.offset += LOCAL_HEADER + name.length + size;
    this.centralSize += CENTRAL_HEADER + name.length;
  }

  finish(): Blob {
    const count = this.central.length / 2;
    if (this.offset + this.centralSize + EOCD > MAX_32) throw new ZipTooLargeError();
    const end = new DataView(new ArrayBuffer(EOCD));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, count, true);
    end.setUint16(10, count, true);
    end.setUint32(12, this.centralSize, true);
    end.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.central, end.buffer], { type: 'application/zip' });
  }
}

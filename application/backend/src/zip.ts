import { crc32 } from 'node:zlib';
import type { Readable } from 'node:stream';

// Writes a ZIP archive while it is sent, without a temporary file.
//
// The files are stored without compression: disk images hardly compress and
// stay fast to write. Every entry uses ZIP64, so files over 4 GiB work, and
// the size of the archive is known in advance (zipSize), which lets the
// browser show the progress of a download. The CRC is only known after
// reading a file, so it follows the data in a data descriptor.
// https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT

export type ZipEntry = {
  // Path in the archive, with "/" as separator.
  name: string;
  size: number;
  modified: Date;
  // Unix file mode, e.g. 0o644.
  mode?: number;
  // The content, exactly `size` bytes.
  open: () => Readable | Promise<Readable>;
};

const LOCAL_HEADER = 30;
const LOCAL_ZIP64 = 20;
const DATA_DESCRIPTOR = 24;
const CENTRAL_HEADER = 46;
const CENTRAL_ZIP64 = 28;
const END_RECORDS = 56 + 20 + 22;
const MAX32 = 0xffffffff;
// ZIP64 needs version 4.5.
const VERSION = 45;
// Data descriptor follows, names are UTF-8.
const FLAGS = 0x0008 | 0x0800;

const nameBytes = (name: string) => Buffer.from(name, 'utf8');

export function zipSize(entries: ZipEntry[]) {
  let size = END_RECORDS;
  for (const entry of entries) {
    const name = nameBytes(entry.name).length;
    size += LOCAL_HEADER + name + LOCAL_ZIP64 + entry.size + DATA_DESCRIPTOR;
    size += CENTRAL_HEADER + name + CENTRAL_ZIP64;
  }
  return size;
}

// MS-DOS date and time in local time, as unzip tools expect it.
function dosDateTime(date: Date) {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time:
      (date.getHours() << 11) |
      (date.getMinutes() << 5) |
      Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function localHeader(entry: ZipEntry, name: Buffer) {
  const header = Buffer.alloc(LOCAL_HEADER + name.length + LOCAL_ZIP64);
  const { time, date } = dosDateTime(entry.modified);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(VERSION, 4);
  header.writeUInt16LE(FLAGS, 6);
  header.writeUInt16LE(0, 8); // Stored
  header.writeUInt16LE(time, 10);
  header.writeUInt16LE(date, 12);
  header.writeUInt32LE(0, 14); // CRC, in the data descriptor
  header.writeUInt32LE(MAX32, 18);
  header.writeUInt32LE(MAX32, 22);
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(LOCAL_ZIP64, 28);
  name.copy(header, LOCAL_HEADER);
  const extra = LOCAL_HEADER + name.length;
  header.writeUInt16LE(0x0001, extra);
  header.writeUInt16LE(16, extra + 2);
  header.writeBigUInt64LE(BigInt(entry.size), extra + 4);
  header.writeBigUInt64LE(BigInt(entry.size), extra + 12);
  return header;
}

function dataDescriptor(crc: number, size: number) {
  const descriptor = Buffer.alloc(DATA_DESCRIPTOR);
  descriptor.writeUInt32LE(0x08074b50, 0);
  descriptor.writeUInt32LE(crc, 4);
  descriptor.writeBigUInt64LE(BigInt(size), 8);
  descriptor.writeBigUInt64LE(BigInt(size), 16);
  return descriptor;
}

function centralHeader(
  entry: ZipEntry,
  name: Buffer,
  crc: number,
  offset: number
) {
  const header = Buffer.alloc(CENTRAL_HEADER + name.length + CENTRAL_ZIP64);
  const { time, date } = dosDateTime(entry.modified);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE((3 << 8) | VERSION, 4); // Made on Unix
  header.writeUInt16LE(VERSION, 6);
  header.writeUInt16LE(FLAGS, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(time, 12);
  header.writeUInt16LE(date, 14);
  header.writeUInt32LE(crc, 16);
  header.writeUInt32LE(MAX32, 20);
  header.writeUInt32LE(MAX32, 24);
  header.writeUInt16LE(name.length, 28);
  header.writeUInt16LE(CENTRAL_ZIP64, 30);
  header.writeUInt16LE(0, 32); // Comment
  header.writeUInt16LE(0, 34); // Disk
  header.writeUInt16LE(0, 36); // Internal attributes
  header.writeUInt32LE(((0o100000 | (entry.mode ?? 0o644)) << 16) >>> 0, 38);
  header.writeUInt32LE(MAX32, 42);
  name.copy(header, CENTRAL_HEADER);
  const extra = CENTRAL_HEADER + name.length;
  header.writeUInt16LE(0x0001, extra);
  header.writeUInt16LE(24, extra + 2);
  header.writeBigUInt64LE(BigInt(entry.size), extra + 4);
  header.writeBigUInt64LE(BigInt(entry.size), extra + 12);
  header.writeBigUInt64LE(BigInt(offset), extra + 20);
  return header;
}

function endRecords(count: number, directorySize: number, directory: number) {
  const records = Buffer.alloc(END_RECORDS);
  // ZIP64 end of central directory record
  records.writeUInt32LE(0x06064b50, 0);
  records.writeBigUInt64LE(44n, 4);
  records.writeUInt16LE((3 << 8) | VERSION, 12);
  records.writeUInt16LE(VERSION, 14);
  records.writeUInt32LE(0, 16);
  records.writeUInt32LE(0, 20);
  records.writeBigUInt64LE(BigInt(count), 24);
  records.writeBigUInt64LE(BigInt(count), 32);
  records.writeBigUInt64LE(BigInt(directorySize), 40);
  records.writeBigUInt64LE(BigInt(directory), 48);
  // ZIP64 end of central directory locator
  records.writeUInt32LE(0x07064b50, 56);
  records.writeUInt32LE(0, 60);
  records.writeBigUInt64LE(BigInt(directory + directorySize), 64);
  records.writeUInt32LE(1, 72);
  // End of central directory record, everything in the ZIP64 records
  records.writeUInt32LE(0x06054b50, 76);
  records.writeUInt16LE(0, 80);
  records.writeUInt16LE(0, 82);
  records.writeUInt16LE(0xffff, 84);
  records.writeUInt16LE(0xffff, 86);
  records.writeUInt32LE(MAX32, 88);
  records.writeUInt32LE(MAX32, 92);
  records.writeUInt16LE(0, 96);
  return records;
}

// Writes the archive chunk by chunk. `write` should wait while the receiver
// is busy, so that large files are not buffered in memory. `check` runs
// before every file and before the end, it may throw to abort, e.g. when the
// files are no longer safe to read.
export async function writeZip(
  entries: ZipEntry[],
  write: (chunk: Uint8Array) => Promise<void>,
  check?: () => Promise<void>
) {
  let offset = 0;
  const send = async (chunk: Uint8Array) => {
    await write(chunk);
    offset += chunk.length;
  };
  const written: {
    entry: ZipEntry;
    name: Buffer;
    crc: number;
    offset: number;
  }[] = [];
  for (const entry of entries) {
    await check?.();
    const name = nameBytes(entry.name);
    const start = offset;
    await send(localHeader(entry, name));
    let crc = 0;
    let size = 0;
    const stream = await entry.open();
    try {
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        size += chunk.length;
        // A file that grew would corrupt the archive and its announced size.
        if (size > entry.size) throw new Error(`${entry.name} has changed.`);
        crc = crc32(chunk, crc);
        await send(chunk);
      }
    } finally {
      stream.destroy();
    }
    if (size !== entry.size) throw new Error(`${entry.name} has changed.`);
    await send(dataDescriptor(crc, size));
    written.push({ entry, name, crc, offset: start });
  }
  await check?.();
  const directory = offset;
  for (const x of written)
    await send(centralHeader(x.entry, x.name, x.crc, x.offset));
  await send(endRecords(written.length, offset - directory, directory));
}

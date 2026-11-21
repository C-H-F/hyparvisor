import { crc32 } from 'node:zlib';

// Reads a ZIP archive while it is received, entry by entry, without seeking.
// That works for archives of writeZip (zip.ts) and others whose entries are
// stored without compression and with their size in the local header. The
// central directory at the end is not needed and skipped.

export type ZipReadEntry = {
  name: string;
  size: number;
  modified: Date;
};

// Pulls exact amounts of bytes out of a stream of chunks.
class ByteReader {
  private buffer: Buffer = Buffer.alloc(0);
  private done = false;
  constructor(private source: AsyncIterator<Uint8Array>) {}

  private async fill() {
    if (this.done) return false;
    const next = await this.source.next();
    if (next.done) {
      this.done = true;
      return false;
    }
    // A view, not a copy: uploads of many gigabytes pass through here.
    const value = next.value;
    const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    this.buffer = this.buffer.length
      ? Buffer.concat([this.buffer, chunk])
      : chunk;
    return true;
  }

  async exact(length: number) {
    while (this.buffer.length < length)
      if (!(await this.fill())) throw new Error('The archive is incomplete.');
    const result = this.buffer.subarray(0, length);
    this.buffer = this.buffer.subarray(length);
    return result;
  }

  // The next `length` bytes, as they come in.
  async *chunks(length: number) {
    let left = length;
    while (left > 0) {
      if (this.buffer.length === 0 && !(await this.fill()))
        throw new Error('The archive is incomplete.');
      const chunk = this.buffer.subarray(0, Math.min(left, this.buffer.length));
      this.buffer = this.buffer.subarray(chunk.length);
      left -= chunk.length;
      yield chunk;
    }
  }
}

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const DESCRIPTOR = 0x08074b50;
const MAX32 = 0xffffffff;

function dosDate(time: number, date: number) {
  return new Date(
    (date >> 9) + 1980,
    ((date >> 5) & 0xf) - 1,
    date & 0x1f,
    time >> 11,
    (time >> 5) & 0x3f,
    (time & 0x1f) * 2
  );
}

// Calls `onEntry` for every entry with its content; what it does not read
// is skipped. Throws if the archive is broken, compressed or a CRC does not match; the
// CRC is checked after `onEntry`, which has to undo what it did then.
export async function readZip(
  source: AsyncIterable<Uint8Array>,
  onEntry: (
    entry: ZipReadEntry,
    content: AsyncIterable<Uint8Array>
  ) => Promise<void>
) {
  const reader = new ByteReader(source[Symbol.asyncIterator]());
  for (;;) {
    const signature = (await reader.exact(4)).readUInt32LE(0);
    if (signature === CENTRAL_HEADER) return;
    if (signature !== LOCAL_HEADER) throw new Error('Not a ZIP archive.');
    const header = await reader.exact(26);
    const flags = header.readUInt16LE(2);
    const method = header.readUInt16LE(4);
    const modified = dosDate(header.readUInt16LE(6), header.readUInt16LE(8));
    let crc = header.readUInt32LE(10);
    let size = header.readUInt32LE(18);
    const nameLength = header.readUInt16LE(22);
    const extraLength = header.readUInt16LE(24);
    const name = (await reader.exact(nameLength)).toString(
      flags & 0x0800 ? 'utf8' : 'latin1'
    );
    const extra = await reader.exact(extraLength);
    let zip64 = false;
    for (let at = 0; at + 4 <= extra.length; ) {
      const id = extra.readUInt16LE(at);
      const length = extra.readUInt16LE(at + 2);
      if (id === 0x0001 && size === MAX32 && length >= 8) {
        // Uncompressed size first, the same as the compressed when stored.
        size = Number(extra.readBigUInt64LE(at + 4));
        zip64 = true;
      }
      at += 4 + length;
    }
    if (flags & 0x0001) throw new Error(`${name} is encrypted.`);
    if (method !== 0)
      throw new Error(
        `${name} is compressed. Only backups of Hyparvisor, or archives without compression, can be restored.`
      );
    const hasDescriptor = (flags & 0x0008) !== 0;
    if (size === MAX32 || (hasDescriptor && size === 0 && !zip64))
      throw new Error(`The size of ${name} is not known in advance.`);

    let actual = 0;
    let read = 0;
    const content = (async function* () {
      for await (const chunk of reader.chunks(size)) {
        actual = crc32(chunk, actual);
        read += chunk.length;
        yield chunk;
      }
    })();
    await onEntry({ name, size, modified }, content);
    // Skips what onEntry did not read.
    for await (const chunk of reader.chunks(size - read))
      actual = crc32(chunk, actual);

    if (hasDescriptor) {
      let first = (await reader.exact(4)).readUInt32LE(0);
      if (first === DESCRIPTOR) first = (await reader.exact(4)).readUInt32LE(0);
      crc = first;
      await reader.exact(zip64 ? 16 : 8);
    }
    if (crc !== actual) throw new Error(`${name} is damaged (CRC mismatch).`);
  }
}

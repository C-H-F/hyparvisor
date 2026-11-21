// Reads manifest.json and domain.xml from the start of a backup ZIP file,
// without loading the rest. Backups of Hyparvisor (backend/src/zip.ts) begin
// with these two entries, stored without compression.

const LOCAL_HEADER = 0x04034b50;
const DESCRIPTOR = 0x08074b50;
const MAX32 = 0xffffffff;

async function bytesAt(file: File, start: number, length: number) {
  const buffer = await file.slice(start, start + length).arrayBuffer();
  if (buffer.byteLength < length) throw new Error('The file is incomplete.');
  return new DataView(buffer);
}

export async function readBackupHead(file: File) {
  const texts: Record<string, string> = {};
  let offset = 0;
  for (let i = 0; i < 2; i++) {
    const header = await bytesAt(file, offset, 30);
    if (header.getUint32(0, true) !== LOCAL_HEADER)
      throw new Error('This is not a ZIP file.');
    const flags = header.getUint16(6, true);
    const method = header.getUint16(8, true);
    let size = header.getUint32(22, true);
    const nameLength = header.getUint16(26, true);
    const extraLength = header.getUint16(28, true);
    const names = await bytesAt(file, offset + 30, nameLength + extraLength);
    const name = new TextDecoder().decode(
      new Uint8Array(names.buffer, 0, nameLength)
    );
    let zip64 = false;
    for (let at = nameLength; at + 4 <= names.byteLength; ) {
      const id = names.getUint16(at, true);
      const length = names.getUint16(at + 2, true);
      if (id === 0x0001 && size === MAX32 && length >= 8) {
        size = Number(names.getBigUint64(at + 4, true));
        zip64 = true;
      }
      at += 4 + length;
    }
    if (method !== 0 || size === MAX32)
      throw new Error('This is not a backup of Hyparvisor.');
    const start = offset + 30 + nameLength + extraLength;
    texts[name] = await file.slice(start, start + size).text();
    offset = start + size;
    if (flags & 0x0008) {
      const next = await bytesAt(file, offset, 4);
      if (next.getUint32(0, true) === DESCRIPTOR) offset += 4;
      offset += zip64 ? 20 : 12;
    }
  }
  const manifest = texts['manifest.json'];
  const xml = texts['domain.xml'];
  if (manifest === undefined || xml === undefined)
    throw new Error('This is not a backup of Hyparvisor.');
  return { manifest, xml };
}

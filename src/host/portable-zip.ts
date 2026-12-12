// The portable package uses a deliberately small ZIP profile. A writer knows every size up front. A reader
// verifies both directories and the CRCs, bounds inflation, and returns bytes only. No ZIP attributes, symlinks,
// permissions or directory entries are ever installed. File names and the package layout are checked in portable.ts.
import { crc32, inflateRawSync } from 'node:zlib';
import { zipSync } from 'fflate';

const MAX_ENTRIES = 4096;
export const MAX_BYTES = 256 * 1024 * 1024;

export class Contents extends Map<string, Uint8Array> {
  private sizeBytes = 0;
  private names = new Set<string>();

  check(name: string, bytes: number) {
    if (this.size >= MAX_ENTRIES || bytes + this.sizeBytes > MAX_BYTES)
      throw new Error('a portable package holds at most 4096 files and 256 MiB uncompressed');
    if (!name || name.length > 1024 || name.split('/').some(part =>
      !part || (part.startsWith('.') && part !== '.web') || /[\\:*?"<>|\x00-\x1f]|[. ]$/.test(part)
      || /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])([ .]|$)/i.test(part)))
      throw new Error('invalid portable file path');
    if (this.names.has(name.normalize('NFC').toUpperCase())) throw new Error('duplicate portable file path');
  }

  override set(name: string, bytes: Uint8Array): this {
    this.check(name, bytes.length);
    this.names.add(name.normalize('NFC').toUpperCase());
    this.sizeBytes += bytes.length;
    return super.set(name, bytes);
  }

  encode(): Uint8Array {
    const ordered = [...this.keys()].sort().map(key => [key, this.get(key)!]);
    // fflate uses local clock fields for DOS timestamps. Give it the same clock reading in every time zone.
    const zip = zipSync(Object.fromEntries(ordered), { mtime: new Date(2000, 0, 1) });
    if (zip.length > MAX_BYTES) throw new Error('portable file larger than 256 MiB');
    return zip;
  }
}

/** Accept exactly the ZIP32 layout used by Contents.encode, including uncompressed entries for already packed media. */
export function decode(zip: Buffer): Contents {
  const end = zip.length - 22;
  const invalid = () => { throw new Error('damaged or unsupported portable .topo archive'); };
  if (end < 0 || zip.length > MAX_BYTES || zip.readUInt32LE(end) !== 0x06054b50 || zip.readUInt32LE(end + 4)
      || zip.readUInt16LE(end + 20)) invalid();
  const count = zip.readUInt16LE(end + 10), directory = zip.readUInt32LE(end + 16);
  if (!count || count > MAX_ENTRIES || zip.readUInt16LE(end + 8) !== count || directory + zip.readUInt32LE(end + 12) !== end) invalid();

  const out = new Contents();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let at = directory, local = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || local + 30 > directory || zip.readUInt32LE(at) !== 0x02014b50
        || zip.readUInt32LE(local) !== 0x04034b50 || zip.readUInt32LE(at + 42) !== local) invalid();
    const flags = zip.readUInt16LE(at + 8), method = zip.readUInt16LE(at + 10);
    const crc = zip.readUInt32LE(at + 16), size = zip.readUInt32LE(at + 20), length = zip.readUInt32LE(at + 24);
    const n = zip.readUInt16LE(at + 28);
    // Compare the local and central records from flags through extra length, then compare the name bytes.
    const start = local + 30 + n;
    if ((flags & ~0x806) || (method !== 0 && method !== 8) || zip.readUInt32LE(at + 30) || zip.readUInt16LE(at + 34)
        || at + 46 + n > end || start + size > directory
        || !zip.subarray(at + 8, at + 32).equals(zip.subarray(local + 6, local + 30))
        || !zip.subarray(at + 46, at + 46 + n).equals(zip.subarray(local + 30, start))) invalid();
    const name = decoder.decode(zip.subarray(local + 30, start));
    out.check(name, length);
    const payload = zip.subarray(start, start + size);
    const bytes = method === 8 ? inflateRawSync(payload, { maxOutputLength: Math.max(1, length) }) : payload;
    if (bytes.length !== length || crc32(bytes) !== crc) invalid();
    out.set(name, bytes);
    local = start + size;
    at += 46 + n;
  }
  if (local !== directory || at !== end) invalid();
  return out;
}

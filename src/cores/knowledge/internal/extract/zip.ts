import { KNOWLEDGE_LIMITS } from "../limits";

/** Limits of the zip inside a DOCX; mammoth does not bound decompression, so they are checked first (KNO-D4). */
export const ZIP_LIMITS = {
  totalUncompressedBytes: 50 * 1024 * 1024,
  maxRatio: 100,
  maxEntries: 2_000,
  /** Entries smaller than this skip the ratio test: a repetitive small part is normal, and the total bounds them. */
  ratioFloorBytes: 64 * 1024,
} as const;

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_LOCATOR_SIZE = 20;
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_SIZE = 22;
const CENTRAL_SIZE = 46;
const MAX_COMMENT = 0xffff;

/**
 * Reads the central directory of a zip, with no library, and says whether it is safe to hand to mammoth.
 * Rejects: no directory, a directory that does not end exactly where the end record starts, zip64 (a Word
 * file under 10 MB never needs it), more than 2,000 entries, more than 50 MB uncompressed in total or an
 * entry that compresses more than 100 times. Sizes are what the archive declares; the child's limits are
 * the backstop for an archive that lies about them.
 *
 * It has to read the same directory as JSZip, which mammoth uses, or a decoy gets past it. JSZip trusts
 * the offset in the end record only when it is consistent, takes the bytes between `offset + size` and the
 * end record as prefix to skip, and reads records for as long as it finds the signature, whatever the
 * count. So here the directory must end exactly at the end record, and the walk must end exactly there:
 * no gap for a second directory, no extra record after the `entries` counted.
 */
export function zipLooksSafe(bytes: Uint8Array): boolean {
  if (bytes.length < EOCD_SIZE || bytes.length > KNOWLEDGE_LIMITS.docxBytes) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let at = bytes.length - EOCD_SIZE; at >= Math.max(0, bytes.length - EOCD_SIZE - MAX_COMMENT); at--) {
    if (view.getUint32(at, true) === EOCD_SIGNATURE) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) return false;
  const entries = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  const disk = view.getUint16(eocd + 4, true);
  const directoryDisk = view.getUint16(eocd + 6, true);
  if (disk === 0xffff || directoryDisk === 0xffff) return false;
  if (entries === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) return false;
  if (eocd >= ZIP64_LOCATOR_SIZE && view.getUint32(eocd - ZIP64_LOCATOR_SIZE, true) === ZIP64_LOCATOR_SIGNATURE) return false;
  if (entries === 0 || entries > ZIP_LIMITS.maxEntries) return false;
  if (directoryOffset + directorySize !== eocd) return false;

  let total = 0;
  let at = directoryOffset;
  for (let entry = 0; entry < entries; entry++) {
    if (at + CENTRAL_SIZE > eocd || view.getUint32(at, true) !== CENTRAL_SIGNATURE) return false;
    const compressed = view.getUint32(at + 20, true);
    const uncompressed = view.getUint32(at + 24, true);
    if (compressed === 0xffffffff || uncompressed === 0xffffffff) return false;
    total += uncompressed;
    if (total > ZIP_LIMITS.totalUncompressedBytes) return false;
    if (uncompressed >= ZIP_LIMITS.ratioFloorBytes && uncompressed > compressed * ZIP_LIMITS.maxRatio) return false;
    at += CENTRAL_SIZE + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  // Exactly at the end record: another record, or a gap, would be read differently by JSZip.
  return at === eocd;
}

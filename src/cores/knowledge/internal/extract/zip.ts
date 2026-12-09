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
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_SIZE = 22;
const CENTRAL_SIZE = 46;
const MAX_COMMENT = 0xffff;

/**
 * Reads the central directory of a zip, with no library, and says whether it is safe to hand to mammoth.
 * Rejects: no directory, a directory that does not fit the file, zip64 (a Word file under 10 MB never
 * needs it), more than 2,000 entries, more than 50 MB uncompressed in total or an entry that compresses
 * more than 100 times. Sizes are what the archive declares; the child's heap limit is the backstop for
 * an archive that lies about them.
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
  if (entries === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) return false;
  if (entries === 0 || entries > ZIP_LIMITS.maxEntries) return false;
  if (directoryOffset + directorySize > eocd) return false;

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
  return at <= eocd;
}

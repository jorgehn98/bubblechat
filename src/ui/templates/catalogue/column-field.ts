/**
 * A column's key as a form carries it, in a field name or a value. The key is a CSV header, and multipart/form-data
 * rewrites quotes and line breaks in names and line breaks in values, so it travels percent-encoded.
 */
export const encodeKey = (key: string): string => encodeURIComponent(key);

/** The key back. A text that is not one `encodeKey` wrote stays as it is: it names no column, or the one it says. */
export function decodeKey(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

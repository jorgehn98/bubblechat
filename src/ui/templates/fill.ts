/**
 * Fills `{name}` placeholders in a text: `fill("Archivar {name}", { name })`.
 * Texts stay plain strings (serialisable, translatable); an unknown
 * placeholder is left as it is so a missing value is visible, not silent.
 */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (Object.hasOwn(values, key) ? values[key]! : match));
}

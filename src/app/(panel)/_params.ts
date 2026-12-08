export type SearchParams = Promise<Partial<Record<string, string | string[]>>>;

/** The first value of a query parameter (a repeated one arrives as an array). */
export function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
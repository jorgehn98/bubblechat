/**
 * Whether a column of the page holds figures, so the table can right-align it in mono.
 * The catalogue has no column types: every non-empty value on the page must read as a number,
 * with a decimal comma or point, thousands separators, a leading minus, and a currency symbol
 * or percent sign. A value with a leading zero and more digits ("08001", "007") is a code,
 * not a figure. A column with no values at all is not numeric.
 */
const FIGURE =
  /^[-−+]?\s?\p{Sc}?\s?[-−]?(?!0\d)(?:\d{1,3}(?:[.,'   ]\d{3})+|\d+)(?:[.,]\d+)?\s?(?:%|\p{Sc})?$/u;

export function isNumericColumn(values: ReadonlyArray<string | undefined>): boolean {
  const filled = values.filter((value): value is string => value !== undefined && value.trim() !== "");
  return filled.length > 0 && filled.every((value) => FIGURE.test(value.trim()));
}

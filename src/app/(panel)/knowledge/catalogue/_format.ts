import type { ImportCounts } from "@/cores/catalogue";
import type { CsvDelimiter, CsvEncoding } from "@/platform/csv";
import type { Locale, Messages } from "@/platform/i18n";
import type { ImportCount } from "@/ui/templates/catalogue/CatalogueImportTemplate";

const ENCODINGS: Record<CsvEncoding, string> = { "utf-8": "UTF-8", "windows-1252": "Windows-1252" };
export const encodingName = (encoding: CsvEncoding): string => ENCODINGS[encoding];

export function separatorName(names: Messages["catalogue"]["import"]["separators"], delimiter: CsvDelimiter): string {
  return delimiter === "," ? names.comma : delimiter === ";" ? names.semicolon : names.tab;
}

/** A share of 0–100, as the locale writes it ("34 %" in Spanish, "34%" in English). */
export const percentText = (locale: Locale, percent: number): string => new Intl.NumberFormat(locale, { style: "percent" }).format(percent / 100);

/** A time the import took: milliseconds under a second, seconds with one decimal after. */
export function durationText(locale: Locale, milliseconds: number): string {
  const [value, unit] = milliseconds < 1000 ? [milliseconds, "millisecond"] : [milliseconds / 1000, "second"];
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: 1 }).format(value);
}

/** "14, 208 and 3,311". */
export const listText = (locale: Locale, numbers: number[]): string =>
  new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(numbers.map((n) => new Intl.NumberFormat(locale).format(n)));

export function countTexts(locale: Locale, counts: ImportCounts): Record<ImportCount, string> {
  const number = new Intl.NumberFormat(locale);
  return {
    inserted: number.format(counts.inserted),
    updated: number.format(counts.updated),
    unchanged: number.format(counts.unchanged),
    deleted: number.format(counts.deleted),
    ignored: number.format(counts.ignored),
  };
}

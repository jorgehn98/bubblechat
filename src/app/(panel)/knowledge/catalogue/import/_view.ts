import type { ImportPreview } from "@/cores/catalogue";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import type { CatalogueImportTemplateProps } from "@/ui/templates/catalogue/CatalogueImportTemplate";
import { fill } from "@/ui/templates/fill";
import type { FormAction } from "@/ui/templates/form-action";

import { countTexts, durationText, encodingName, listText, percentText, separatorName } from "../_format";

type State = CatalogueImportTemplateProps["state"];

/** The forms the preview, the stale notice and the options talk to; the page binds them to the bot and the import. */
export type ImportActions = { options: FormAction; apply: FormAction; retry: FormAction };

/**
 * What step the import page shows for what the core says about the import in the URL: gone or
 * expired (null, or `stale: "expired"`), changed since the preview (a retry that recomputes
 * it), applied (the result) or prepared (the preview).
 */
export function importState(preview: ImportPreview | null, locale: Locale, m: Messages, actions: ImportActions): State {
  if (preview === null || preview.stale === "expired") return { step: "stale", reason: "expired" };
  if (preview.stale === "changed") return { step: "stale", reason: "changed", retryAction: actions.retry };
  if (preview.status === "applied") {
    if (preview.result === null) return { step: "stale", reason: "expired" };
    return { step: "result", counts: countTexts(locale, preview.result.counts), duration: durationText(locale, preview.result.durationMs) };
  }

  const i = m.catalogue.import;
  const number = new Intl.NumberFormat(locale);
  const n = (value: number) => number.format(value);
  const { counts, options, largeDelete } = preview;

  const notes: Partial<Record<keyof typeof counts, string>> = {};
  // Rows the catalogue has that the file does not: counted as what is left of the catalogue's rows.
  const absent = Math.max(0, preview.currentRows - counts.updated - counts.unchanged);
  if (largeDelete !== null) notes.deleted = fill(i.percentNote, { percent: percentText(locale, largeDelete.percent) });
  else if (!options.deleteMissingRows && absent > 0) notes.deleted = `${plural(locale, i.absentNote, absent)}. ${i.deleteOffNote}`;
  if (counts.ignored > 0 && preview.ignoredLines.length > 0) {
    const shown = preview.ignoredLines;
    const lines =
      shown.length < counts.ignored
        ? fill(i.ignoredMore, { lines: shown.map(n).join(", "), count: n(counts.ignored - shown.length) })
        : listText(locale, shown);
    notes.ignored = fill(plural(locale, i.ignoredNote, counts.ignored), { lines });
  }

  return {
    step: "preview",
    importId: preview.importId,
    file: {
      name: preview.file.name,
      encoding: encodingName(preview.file.encoding),
      separator: separatorName(i.separators, preview.file.delimiter),
      lines: n(preview.file.lines),
      columns: n(preview.file.columns),
    },
    fileColumns: preview.fileColumns,
    refColumn: options.refColumn,
    counts: countTexts(locale, counts),
    notes,
    newColumns: preview.newColumns,
    missingColumns: preview.missingColumns,
    deleteAbsent: options.deleteMissingRows,
    removeMissingColumns: options.removeMissingColumns,
    optionsAction: actions.options,
    largeDelete: largeDelete === null ? undefined : { count: n(largeDelete.count), percent: percentText(locale, largeDelete.percent) },
    errors: preview.errors.map((e) => ({ line: n(e.line), code: e.code, ref: e.ref, lines: e.lines === undefined ? undefined : listText(locale, e.lines) })),
    blockedNotice: preview.exceedsRowLimit ? i.rowLimit : preview.exceedsSizeLimit ? i.sizeLimit : undefined,
    moreErrors: preview.errorCount > preview.errors.length ? n(preview.errorCount - preview.errors.length) : undefined,
    sample: preview.sample,
    applyAction: actions.apply,
  };
}

/** The template's texts; the sample's caption says how many of the file's rows it shows. */
export function importTexts(m: Messages, locale: Locale, preview: ImportPreview | null): CatalogueImportTemplateProps["texts"] {
  const texts = m.catalogue.import.texts;
  if (preview === null) return texts;
  const number = new Intl.NumberFormat(locale);
  const sampleMeta = fill(texts.preview.sampleMeta, { shown: number.format(preview.sample.rows.length), rows: number.format(preview.file.lines) });
  return { ...texts, preview: { ...texts.preview, sampleMeta } };
}

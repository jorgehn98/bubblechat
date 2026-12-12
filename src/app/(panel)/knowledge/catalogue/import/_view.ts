import type { ImportListKind, ImportListPage, ImportPreview, ProposedRoles } from "@/cores/catalogue";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import type { CatalogueImportTemplateProps } from "@/ui/templates/catalogue/CatalogueImportTemplate";
import { fill } from "@/ui/templates/fill";
import type { FormAction } from "@/ui/templates/form-action";

import { countTexts, durationText, encodingName, listText, percentText, separatorName } from "../_format";

type State = CatalogueImportTemplateProps["state"];

/** The lists of lines a preview pages through, in the order of the tabs. */
export const LIST_KINDS: readonly ImportListKind[] = ["inserted", "updated", "deleted", "ignored", "errors"];

/** A list kind from the URL, or undefined: only the five names are ever used. */
export const listParam = (value: string | undefined): ImportListKind | undefined => LIST_KINDS.find((kind) => kind === value);

/** How many lines each list has, from the counts the preview already holds. */
export function listCounts(preview: ImportPreview): Record<ImportListKind, number> {
  const { counts } = preview;
  return { inserted: counts.inserted, updated: counts.updated, deleted: counts.deleted, ignored: counts.ignored, errors: preview.errorCount };
}

/** The list to open when none is asked for: the lines that block, else the first list that has lines. */
export function defaultList(preview: ImportPreview): ImportListKind | undefined {
  const counts = listCounts(preview);
  return counts.errors > 0 ? "errors" : LIST_KINDS.find((kind) => counts[kind] > 0);
}

/** The forms the preview, the stale notice and the options talk to; the page binds them to the bot and the import. */
export type ImportActions = { options: FormAction; apply: FormAction; retry: FormAction };

/**
 * What step the import page shows for what the core says about the import in the URL: gone or
 * expired (null, or `stale: "expired"`), changed since the preview (a retry that recomputes
 * it), applied (the result) or prepared (the preview).
 */
export function importState(preview: ImportPreview | null, locale: Locale, m: Messages, actions: ImportActions, lists?: ListsView): State {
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

  /** "Lines 2, 5 and 7", or the first ones and how many more. */
  const someLines = (shown: number[], total: number) => {
    const lines =
      shown.length < total ? fill(i.ignoredMore, { lines: shown.map(n).join(", "), count: n(total - shown.length) }) : listText(locale, shown);
    return fill(plural(locale, i.ignoredNote, total), { lines });
  };

  const notes: Partial<Record<keyof typeof counts, string>> = {};
  // Rows the catalogue has that the file does not: counted as what is left of the catalogue's rows.
  const absent = Math.max(0, preview.currentRows - counts.updated - counts.unchanged);
  if (largeDelete !== null) notes.deleted = fill(i.percentNote, { percent: percentText(locale, largeDelete.percent) });
  else if (!options.deleteMissingRows && absent > 0) notes.deleted = `${plural(locale, i.absentNote, absent)}. ${i.deleteOffNote}`;
  if (counts.ignored > 0 && preview.ignoredLines.length > 0) notes.ignored = someLines(preview.ignoredLines, counts.ignored);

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
    roles: preview.proposedRoles === null ? undefined : rolesView(preview.proposedRoles),
    deleteAbsent: options.deleteMissingRows,
    removeMissingColumns: options.removeMissingColumns,
    optionsAction: actions.options,
    largeDelete: largeDelete === null ? undefined : { count: n(largeDelete.count), percent: percentText(locale, largeDelete.percent) },
    // A repeated reference lists every one of its lines: the one that heads the entry is not another.
    errors: preview.errors.map((e) => {
      const others = e.lines?.filter((line) => line !== e.line);
      return { line: n(e.line), code: e.code, ref: e.ref, lines: others && listText(locale, others), oneOtherLine: others?.length === 1 };
    }),
    shortNotice:
      preview.shortLineCount > 0
        ? fill(plural(locale, i.shortNote, preview.shortLineCount), { lines: someLines(preview.shortLines, preview.shortLineCount) })
        : undefined,
    blockedNotice: preview.exceedsSizeLimit ? i.sizeLimit : undefined,
    moreErrors: preview.errorCount > preview.errors.length ? n(preview.errorCount - preview.errors.length) : undefined,
    lines: lists === undefined ? undefined : linesState(preview, locale, m, lists),
    sample: preview.sample,
    applyAction: actions.apply,
  };
}

/** The proposed roles as the preview names them: a role no column got is left out, and the template says «Ninguna». */
function rolesView({ name, price, category, listed }: ProposedRoles): NonNullable<Extract<State, { step: "preview" }>["roles"]> {
  return { ...(name === null ? {} : { name }), ...(price === null ? {} : { price }), ...(category === null ? {} : { category }), listed };
}

/** What the page knows of the list it shows: which, the page the core gave, where it starts and how to link to the others. */
export type ListsView = { kind: ImportListKind; page: ImportListPage; offset: number; href: (list: ImportListKind, at?: { cursor: string; offset: number }) => string };

function linesState(preview: ImportPreview, locale: Locale, m: Messages, { kind, page, offset, href }: ListsView): NonNullable<Extract<State, { step: "preview" }>["lines"]> {
  const i = m.catalogue.import.texts.preview;
  const number = new Intl.NumberFormat(locale);
  const counts = listCounts(preview);
  const first = offset + 1;
  const last = offset + page.items.length;
  return {
    kind,
    tabs: LIST_KINDS.map((tab) => ({ kind: tab, label: `${i.review.tabs[tab]} (${number.format(counts[tab])})`, href: href(tab), current: tab === kind })),
    columns: preview.fileColumns,
    rows: page.items.map((item, index) => {
      const others = item.lines?.filter((line) => line !== item.line);
      const problem =
        item.code === undefined
          ? undefined
          : fill(i.lineErrors[item.code === "duplicate_ref" && others?.length === 1 ? "duplicate_ref_one" : item.code], { ref: item.ref, lines: others === undefined ? "" : listText(locale, others) });
      return {
        // A line can head two entries of the errors list (its own error and a repeated reference).
        key: `${item.line ?? item.ref}-${item.code ?? kind}-${index}`,
        line: item.line === null ? undefined : number.format(item.line),
        ref: item.ref,
        cells: item.cells,
        problem,
      };
    }),
    pagination: {
      status: page.items.length === 0 ? "" : fill(i.review.pages.status, { from: number.format(first), to: number.format(last), total: number.format(counts[kind]) }),
      first: offset > 0 ? href(kind) : undefined,
      next: page.next === null ? undefined : href(kind, { cursor: page.next, offset: last }),
    },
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

import { CatalogueImportTemplate } from "@/ui/templates/catalogue/CatalogueImportTemplate";
import type { ImportCount } from "@/ui/templates/catalogue/CatalogueImportTemplate";
import { fill } from "@/ui/templates/fill";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { count } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { fileColumns, sampleRows } from "../catalogue/_sample";
import { copy } from "./_copy";

// Client users import too; the admin view is enough to show the steps.
const ROLE = "admin" as const;
const STATES = ["file", "file-error", "preview", "preview-first", "preview-delete", "preview-errors", "result", "stale", "stale-expired"] as const;

type Counts = Record<ImportCount, number>;
// The current catalogue has 7,032 rows = updated + unchanged + rows absent from the file.
const REIMPORT: Counts = { inserted: 182, updated: 1406, unchanged: 5573, deleted: 0, ignored: 3 };
const PARTIAL: Counts = { inserted: 12, updated: 2110, unchanged: 2500, deleted: 2422, ignored: 0 };

/**
 * CatalogueImportTemplate: ?state=file | file-error | preview | preview-first (the roles a first import proposes) | preview-delete |
 * preview-errors | result | stale (the catalogue changed) | stale-expired.
 */
export default async function CatalogueImportGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/catalogue-import`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const n = (value: number) => count(ctx.lang, value);
  const fmt = (counts: Counts) =>
    Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, n(v)])) as Record<ImportCount, string>;
  const partial = state === "preview-delete";
  const counts = partial ? PARTIAL : REIMPORT;
  const lines = counts.inserted + counts.updated + counts.unchanged + counts.ignored;
  const percent = ctx.lang === "es" ? "34 %" : "34%";

  const preview = {
    step: "preview" as const,
    importId: "imp_sample",
    file: {
      name: c.file.name,
      encoding: c.file.encoding,
      separator: c.file.separator,
      lines: n(lines),
      columns: n(fileColumns.length),
    },
    fileColumns,
    refColumn: "referencia",
    counts: fmt(counts),
    notes: partial
      ? { deleted: fill(c.percentNote, { percent }) }
      : { deleted: `${fill(c.absentNote, { count: n(53) })}. ${c.deleteOffNote}`, ignored: c.ignoredNote },
    newColumns: ["garantia"],
    missingColumns: ["precio_coste"],
    roles: state === "preview-first" ? { name: "nombre", price: "precio_sin_iva", category: "familia", listed: ["nombre", "familia", "precio_sin_iva", "stock"] } : undefined,
    deleteAbsent: partial,
    removeMissingColumns: false,
    optionsAction: noop,
    largeDelete: partial ? { count: n(PARTIAL.deleted), percent } : undefined,
    errors:
      state === "preview-errors"
        ? [
            { line: n(412), code: "duplicate_ref" as const, ref: "EBIKE-KIT-250", lines: n(3120), oneOtherLine: true },
            { line: n(5006), code: "duplicate_ref" as const, ref: "CAND-U-90", lines: n(5007), oneOtherLine: true },
            { line: n(6250), code: "ref_too_long" as const },
          ]
        : [],
    moreErrors: state === "preview-errors" ? n(4) : undefined,
    shortNotice: state === "preview-errors" ? c.shortNote : undefined,
    lines: {
      kind: state === "preview-errors" ? ("errors" as const) : ("inserted" as const),
      tabs: (["inserted", "updated", "deleted", "ignored", "errors"] as const).map((kind) => ({
        kind,
        label: `${c.texts.preview.review.tabs[kind]} (${kind === "errors" ? "7" : n(counts[kind === "ignored" ? "ignored" : kind])})`,
        href: `${stateHref(ctx, state)}#${kind}`,
        current: kind === (state === "preview-errors" ? "errors" : "inserted"),
      })),
      columns: fileColumns,
      rows:
        state === "preview-errors"
          ? [
              { key: "e1", line: n(412), ref: "EBIKE-KIT-250", cells: [], problem: fill(c.texts.preview.lineErrors.duplicate_ref_one, { ref: "EBIKE-KIT-250", lines: n(3120) }) },
              { key: "e2", line: n(6250), ref: "", cells: [], problem: c.texts.preview.lineErrors.ref_too_long },
            ]
          : sampleRows.map((cells, i) => ({ key: String(i), line: n(i + 2), ref: cells[0] ?? "", cells })),
      pagination: { status: fill(c.texts.preview.review.pages.status, { from: "1", to: n(sampleRows.length), total: n(counts.inserted) }), next: stateHref(ctx, state) },
    },
    sample: { columns: fileColumns, rows: sampleRows },
    applyAction: noop,
  };

  const stateProp =
    state === "file" || state === "file-error"
      ? { step: "file" as const, action: noop, error: state === "file-error" ? { code: "bad_encoding" as const } : undefined }
      : state === "result"
        ? { step: "result" as const, counts: fmt(REIMPORT), duration: c.duration }
        : state === "stale"
          ? { step: "stale" as const, reason: "changed" as const, retryAction: noop }
          : state === "stale-expired"
            ? { step: "stale" as const, reason: "expired" as const }
            : preview;

  return (
    <ShellB
      ctx={ctx}
      role={ROLE}
      current="bots"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <CatalogueImportTemplate
        title={c.title}
        subtitle={fill(c.subtitle, { rows: n(7032) })}
        catalogueHref={stateHref(ctx, undefined, `${T}/catalogue`)}
        fileHref={stateHref(ctx, undefined)}
        state={stateProp}
        texts={{ ...c.texts, preview: { ...c.texts.preview, sampleMeta: fill(c.texts.preview.sampleMeta, { rows: n(lines) }) } }}
      />
    </ShellB>
  );
}
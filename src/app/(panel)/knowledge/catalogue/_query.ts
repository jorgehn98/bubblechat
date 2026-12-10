import type { ImportFileErrorCode } from "@/cores/catalogue";
import { isUuid } from "@/platform/domain";

export const CATALOGUE_PATH = "/knowledge/catalogue";
export const IMPORT_PATH = "/knowledge/catalogue/import";
/** Rows per page of the table. */
export const PAGE_SIZE = 50;
/** The core's limits for a search text and a cursor. */
const SEARCH_MAX = 200;
const CURSOR_MAX = 512;

/** What the catalogue page keeps in its URL. */
export type CatalogueQuery = { bot: string; q?: string; cursor?: string; row?: string; offset?: number };

const clean = (value: string | undefined, max: number): string | undefined => value?.trim().slice(0, max) || undefined;

export const searchParam = (value: string | undefined) => clean(value, SEARCH_MAX);
export const cursorParam = (value: string | undefined) => clean(value, CURSOR_MAX);

/**
 * How many rows come before the page of `cursor`: cursors only go forward, so the page carries its own
 * position for the "51–100 of 300" line. Only the line reads it; a made-up number shows a wrong range, not data.
 */
export function offsetParam(value: string | undefined): number {
  return value !== undefined && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : 0;
}

/** `new`, a row id, or undefined (absent or malformed: a malformed id is a missing one). */
export function rowParam(value: string | undefined): "new" | string | undefined {
  const row = value?.trim();
  return row === "new" || isUuid(row) ? row : undefined;
}

/** `/knowledge/catalogue` with the query; empty values stay out of the URL. */
export function catalogueHref(query: CatalogueQuery): string {
  const params = new URLSearchParams({ bot: query.bot });
  for (const key of ["q", "cursor", "row"] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  if (query.offset) params.set("offset", String(query.offset));
  return `${CATALOGUE_PATH}?${params}`;
}

/** The import page: the file step, or one import (preview, result), or the file step with a file error. */
export function importHref(query: { bot: string; importId?: string; error?: string; line?: number; list?: string; after?: string; offset?: number }): string {
  const params = new URLSearchParams({ bot: query.bot });
  if (query.importId) params.set("import", query.importId);
  if (query.list) params.set("list", query.list);
  if (query.after) params.set("after", query.after);
  if (query.offset) params.set("offset", String(query.offset));
  if (query.error) params.set("error", query.error);
  if (query.line) params.set("line", String(query.line));
  return `${IMPORT_PATH}?${params}`;
}

/** The page with a notice for the next render: a success key (`done`) or an error code (`problem`). */
export function withNotice(href: string, notice: { done: string } | { problem: string }): string {
  return `${href}${href.includes("?") ? "&" : "?"}${new URLSearchParams(notice)}`;
}

/** The file errors the page shows: one per code of the core (a new code is a type error here) and the upload route's `busy`. */
const FILE_ERRORS: Record<ImportFileErrorCode | "busy", true> = {
  busy: true,
  too_large: true,
  too_many_columns: true,
  cell_too_long: true,
  bad_encoding: true,
  empty_file: true,
  bad_header: true,
  unterminated_quote: true,
  missing_ref_column: true,
};

/** A file error code from the URL, or undefined: only codes of the list are ever shown. */
export function fileErrorParam(value: string | undefined): ImportFileErrorCode | "busy" | undefined {
  return value !== undefined && Object.hasOwn(FILE_ERRORS, value) ? (value as ImportFileErrorCode | "busy") : undefined;
}

/** A line number from the URL (1 or more, at most 9 digits), or undefined. */
export function lineParam(value: string | undefined): number | undefined {
  return value !== undefined && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : undefined;
}

/** A notice code from the URL: only a code-shaped text goes on; its wording always comes from the dictionary. */
export function problemParam(value: string | undefined): string | undefined {
  return value !== undefined && /^[a-z][a-z_]{0,39}$/.test(value) ? value : undefined;
}

import { and, eq, inArray, sql } from "drizzle-orm";

import type { CsvRow } from "@/platform/csv";
import { isForeignKeyViolation, type Executor } from "@/platform/db";
import { ConflictError } from "@/platform/domain";

import { classifyRow, planRow, refLabel, type DiffSetup, type RowWrite, type StoredMatch } from "./diff";
import { LARGE_DELETE_PERCENT, LIST_CELL_CHARS, SAMPLE_CELL_CHARS, SAMPLE_ROWS, WRITE_BATCH } from "./limits";
import { cleanText, storedBytes } from "./normalize";
import { exceedsDataLimit } from "./rules";
import { dataBytesColumn, insertRows, updateRows } from "./store";
import {
  STAGED_ACTIONS,
  STAGED_ERRORS,
  type ImportCounts,
  type ImportLineError,
  type ImportLineErrorCode,
  type ImportListItem,
  type ImportListKind,
} from "./types";
import { catRows } from "../schema";

/**
 * The staged rows of an import and everything done with them (CAT-D17). Nothing here loads the file: rows are
 * written in batches while the file is read, and read back a page at a time, in the order of the file, by
 * the diff and by the apply; counts, lists and sums are asked of Postgres.
 */

/** Lines in a page of the staged rows. */
const PAGE = WRITE_BATCH;

const all = <T>(result: Iterable<T>): T[] => [...result];

const ERROR_CODES = { 1: "column_count", 2: "duplicate_ref", 3: "ref_too_long" } as const satisfies Record<number, ImportLineErrorCode>;

/** Writes a batch of the file's records, cleaned for storage and classified by their reference. An import that was replaced meanwhile is `import_expired`. */
export async function stageRows(db: Executor, importId: string, rows: readonly CsvRow[], refIndex: number, headerCount: number): Promise<void> {
  const records = rows.map((row) => {
    const cells = row.cells.map(cleanText);
    const { norm, err } = classifyRow(cells, refIndex, headerCount);
    return { line: row.line, cells, ref_norm: norm, err };
  });
  try {
    await db.execute(sql`
      insert into cat_import_rows (import_id, line, cells, ref_norm, err)
      select ${importId}::uuid, r.line, r.cells, r.ref_norm, r.err
      from jsonb_to_recordset(${JSON.stringify(records)}::text::jsonb) as r(line int, cells jsonb, ref_norm text, err smallint)`);
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new ConflictError("import_expired");
    throw error;
  }
}

/**
 * Brings the planner's statistics of the staging table up to date. A table just filled has none for its import (or
 * stale ones, after another import's lines were deleted), and from them Postgres plans the joins below as if the
 * import had one line: a nested loop that repeats the grouping once per line, which took minutes at 1.5 million
 * lines. Called after staging and before anything joins the staged lines, and never inside the long transaction of a
 * diff: its lock on the table (which any other ANALYZE or VACUUM of it waits for) would make the imports of other
 * bots wait for this one (CAT-D17).
 */
export async function analyzeStaged(tx: Executor): Promise<void> {
  await tx.execute(sql`analyze cat_import_rows`);
}

/** The references and errors of every staged line again, for another reference column. */
export async function reclassify(tx: Executor, importId: string, refIndex: number, headerCount: number): Promise<void> {
  let after = 0;
  for (;;) {
    const page = all(
      await tx.execute<{ line: number; cells: string[] }>(
        sql`select line, cells from cat_import_rows where import_id = ${importId} and line > ${after} order by line limit ${PAGE}`,
      ),
    );
    const last = page.at(-1);
    if (!last) return;
    after = last.line;
    const records = page.map((row) => ({ line: row.line, ...classifyRow(row.cells, refIndex, headerCount) }));
    await tx.execute(sql`
      update cat_import_rows s set ref_norm = v.norm, err = v.err
      from jsonb_to_recordset(${JSON.stringify(records)}::text::jsonb) as v(line int, norm text, err smallint)
      where s.import_id = ${importId} and s.line = v.line`);
  }
}

/** Flags every line whose reference repeats another line's after normalising (the ones with an error of their own too). */
export async function markDuplicates(tx: Executor, importId: string): Promise<void> {
  await tx.execute(sql`update cat_import_rows set dup = false where import_id = ${importId} and dup`);
  // Grouped once, then joined: materialized so that the join cannot ask for the grouping again per line.
  await tx.execute(sql`
    with d as materialized (select ref_norm from cat_import_rows where import_id = ${importId} and ref_norm is not null group by ref_norm having count(*) > 1)
    update cat_import_rows s set dup = true from d where s.import_id = ${importId} and s.ref_norm = d.ref_norm`);
}

async function loadMatches(tx: Executor, botId: string, norms: readonly string[], withData: boolean): Promise<Map<string, StoredMatch>> {
  const rows = await tx
    .select({ id: catRows.id, refNorm: catRows.refNorm, contentHash: catRows.contentHash, bytes: dataBytesColumn, data: withData ? catRows.data : sql<null>`null` })
    .from(catRows)
    .where(and(eq(catRows.botId, botId), inArray(catRows.refNorm, [...norms])));
  return new Map(rows.map((row) => [row.refNorm, { id: row.id, contentHash: row.contentHash, bytes: Number(row.bytes), data: row.data }]));
}

async function loadMatchesById(tx: Executor, botId: string, ids: readonly string[], withData: boolean): Promise<Map<string, StoredMatch>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: catRows.id, contentHash: catRows.contentHash, bytes: dataBytesColumn, data: withData ? catRows.data : sql<null>`null` })
    .from(catRows)
    .where(and(eq(catRows.botId, botId), inArray(catRows.id, [...ids])));
  return new Map(rows.map((row) => [row.id, { id: row.id, contentHash: row.contentHash, bytes: Number(row.bytes), data: row.data }]));
}

/** What the rows of the catalogue weigh once the columns being removed are out of them, as Postgres counts it. */
const keptBytes = (removed: ReadonlySet<string>) =>
  removed.size === 0
    ? sql`octet_length(r.data::text)`
    : sql`octet_length((r.data - array(select jsonb_array_elements_text(${JSON.stringify([...removed])}::text::jsonb)))::text)`;

/** The catalogue rows the file does not mention at all (a line with an error is a mention). */
const absentFrom = (importId: string) => sql`not exists (select 1 from cat_import_rows s where s.import_id = ${importId} and s.ref_norm = r.ref_norm)`;

export interface StagedDiff {
  counts: ImportCounts;
  ignoredLines: number[];
  errors: ImportLineError[];
  errorCount: number;
  shortLines: number[];
  shortLineCount: number;
  currentRows: number;
  largeDelete: { count: number; percent: number } | null;
  exceedsSizeLimit: boolean;
  /** The first rows of the file, by file column, cut for display. */
  sample: string[][];
}

/**
 * Compares the staged lines with the catalogue, a page at a time, under the bot's lock: records on each line
 * what it will do (insert, or update the row it matches; the unchanged ones leave nothing), and answers
 * the counts, the first lines of each list and the size of the catalogue after applying, which are all
 * Postgres aggregates. The rules are the ones of the whole-file diff (CAT-D3).
 */
export async function diffStaged(tx: Executor, input: { importId: string; botId: string; setup: DiffSetup }): Promise<StagedDiff> {
  const { importId, botId, setup } = input;
  const headerCount = setup.headers.length;
  await tx.execute(sql`update cat_import_rows set action = null, row_id = null where import_id = ${importId} and action is not null`);

  const counts: ImportCounts = { inserted: 0, updated: 0, unchanged: 0, deleted: 0, ignored: 0 };
  let writtenBytes = 0;
  let replacedBytes = 0;
  let after = 0;
  for (;;) {
    const page = all(
      await tx.execute<{ line: number; cells: string[]; ref_norm: string }>(sql`
        select line, cells, ref_norm from cat_import_rows
        where import_id = ${importId} and line > ${after} and ref_norm is not null and err is null and not dup
        order by line limit ${PAGE}`),
    );
    const last = page.at(-1);
    if (!last) break;
    after = last.line;
    const matches = await loadMatches(tx, botId, page.map((row) => row.ref_norm), !setup.covers);
    const actions: Array<{ line: number; action: number; row_id: string | null }> = [];
    for (const row of page) {
      const stored = matches.get(row.ref_norm);
      const plan = planRow(setup, row.cells, stored);
      if (plan.action === "unchanged") {
        counts.unchanged++;
        continue;
      }
      writtenBytes += storedBytes(plan.write.data);
      if (plan.action === "insert") {
        counts.inserted++;
        actions.push({ line: row.line, action: STAGED_ACTIONS.insert, row_id: null });
      } else {
        counts.updated++;
        replacedBytes += plan.oldBytes;
        actions.push({ line: row.line, action: STAGED_ACTIONS.update, row_id: stored?.id ?? null });
      }
    }
    if (actions.length > 0) {
      await tx.execute(sql`
        update cat_import_rows s set action = v.action, row_id = v.row_id
        from jsonb_to_recordset(${JSON.stringify(actions)}::text::jsonb) as v(line int, action smallint, row_id uuid)
        where s.import_id = ${importId} and s.line = v.line`);
    }
  }

  const [lines] = all(
    await tx.execute<{ ignored: number; ref_too_long: number; column_count: number; dup_groups: number; short: number }>(sql`
      select
        count(*) filter (where ref_norm is null)::int as ignored,
        count(*) filter (where err = ${STAGED_ERRORS.refTooLong})::int as ref_too_long,
        count(*) filter (where err = ${STAGED_ERRORS.columnCount})::int as column_count,
        count(distinct ref_norm) filter (where dup)::int as dup_groups,
        count(*) filter (where ref_norm is not null and err is null and not dup and jsonb_array_length(cells) < ${headerCount})::int as short
      from cat_import_rows where import_id = ${importId}`),
  );
  counts.ignored = lines?.ignored ?? 0;

  const [current] = all(
    await tx.execute<{ rows: number; before: number; kept: number }>(sql`
      select count(*)::int as rows, coalesce(sum(octet_length(r.data::text)), 0)::float8 as before, coalesce(sum(${keptBytes(setup.removed)}), 0)::float8 as kept
      from cat_rows r where r.bot_id = ${botId}`),
  );
  let deletedBytes = 0;
  if (setup.options.deleteMissingRows) {
    const [absent] = all(
      await tx.execute<{ n: number; bytes: number }>(sql`
        select count(*)::int as n, coalesce(sum(${keptBytes(setup.removed)}), 0)::float8 as bytes
        from cat_rows r where r.bot_id = ${botId} and ${absentFrom(importId)}`),
    );
    counts.deleted = absent?.n ?? 0;
    deletedBytes = absent?.bytes ?? 0;
  }
  const currentRows = current?.rows ?? 0;
  const bytesAfter = (current?.kept ?? 0) - deletedBytes - replacedBytes + writtenBytes;

  const sample = all(
    await tx.execute<{ cells: string[] }>(sql`select cells from cat_import_rows where import_id = ${importId} order by line limit ${SAMPLE_ROWS}`),
  ).map((row) => Array.from({ length: headerCount }, (_, index) => (row.cells[index] ?? "").slice(0, SAMPLE_CELL_CHARS).toWellFormed()));

  const ignored = all(
    await tx.execute<{ line: number }>(sql`select line from cat_import_rows where import_id = ${importId} and ref_norm is null order by line limit 20`),
  );
  const short = all(
    await tx.execute<{ line: number }>(sql`
      select line from cat_import_rows
      where import_id = ${importId} and ref_norm is not null and err is null and not dup and jsonb_array_length(cells) < ${headerCount}
      order by line limit 20`),
  );
  const errors = await listErrors(tx, importId, setup.refIndex, null, 20);

  return {
    counts,
    ignoredLines: ignored.map((row) => row.line),
    errors: errors.map((error) => ({
      line: error.line,
      code: error.code,
      ...(error.code === "column_count" ? {} : { ref: refLabel(error.ref) }),
      ...(error.code === "duplicate_ref" ? { lines: error.lines } : {}),
    })),
    errorCount: (lines?.ref_too_long ?? 0) + (lines?.column_count ?? 0) + (lines?.dup_groups ?? 0),
    shortLines: short.map((row) => row.line),
    shortLineCount: lines?.short ?? 0,
    currentRows,
    largeDelete:
      counts.deleted > 0 && counts.deleted * 100 > currentRows * LARGE_DELETE_PERCENT
        ? { count: counts.deleted, percent: Math.round((counts.deleted * 100) / currentRows) }
        : null,
    exceedsSizeLimit: exceedsDataLimit(current?.before ?? 0, bytesAfter),
    sample,
  };
}

interface ErrorRow {
  line: number;
  code: ImportLineErrorCode;
  ref: string;
  lines: number[];
}

/**
 * The lines that block applying, in the order of the file (a line, then column count, repeated reference,
 * reference too long), starting after `after` (a `[line, rank]` pair). A repeated reference is one entry,
 * at its first line, with its first 20 lines; a line with an error of its own is one entry.
 */
async function listErrors(tx: Executor, importId: string, refIndex: number, after: readonly [number, number] | null, limit: number): Promise<ErrorRow[]> {
  const [afterLine, afterRank] = after ?? [0, 0];
  const rows = all(
    await tx.execute<{ line: number; rank: 1 | 2 | 3; ref: string | null; lines: number[] | null }>(sql`
      select line, rank, ref, lines from (
        select s.line, case s.err when ${STAGED_ERRORS.refTooLong} then 3 else 1 end as rank, s.cells ->> ${refIndex}::int as ref, null::int[] as lines
        from cat_import_rows s where s.import_id = ${importId} and s.err is not null
        union all
        select min(s.line), 2, (array_agg(s.cells ->> ${refIndex}::int order by s.line))[1], (array_agg(s.line order by s.line))[1:20]
        from cat_import_rows s where s.import_id = ${importId} and s.dup group by s.ref_norm
      ) e
      where line > ${afterLine} or (line = ${afterLine} and rank > ${afterRank})
      order by line, rank limit ${limit}`),
  );
  return rows.map((row) => ({ line: row.line, code: ERROR_CODES[row.rank], ref: row.ref ?? "", lines: row.lines ?? [] }));
}

const LIST_LIMIT = 20;
/** What a cursor of each list may look like: a line, a `line:rank` pair, or a normalised reference. */
const LINE_CURSOR = /^[1-9]\d{0,9}$/;
const ERROR_CURSOR = /^[1-9]\d{0,9}:[123]$/;
/** `line` is an `integer` column: a larger number would be a database error and not a refused cursor. */
const MAX_LINE = 2_147_483_647;
const lineOf = (cursor: string) => Number(cursor.split(":")[0]);
const REF_CURSOR_MAX = 400;

export const isListCursor = (kind: ImportListKind, cursor: string): boolean =>
  kind === "errors"
    ? ERROR_CURSOR.test(cursor) && lineOf(cursor) <= MAX_LINE
    : kind === "deleted"
      ? cursor.length >= 1 && cursor.length <= REF_CURSOR_MAX
      : LINE_CURSOR.test(cursor) && lineOf(cursor) <= MAX_LINE;

const cut = (cells: readonly string[]) => cells.map((cell) => cell.slice(0, LIST_CELL_CHARS).toWellFormed());

/** One page of a list of the preview (CAT-D18): the lines that will be inserted, updated or ignored, the rows that will be deleted and the lines that block. */
export async function listStaged(
  tx: Executor,
  input: { importId: string; botId: string; kind: ImportListKind; cursor: string | null; refIndex: number; deleteMissingRows: boolean },
): Promise<{ items: ImportListItem[]; next: string | null }> {
  const { importId, botId, kind, cursor, refIndex } = input;
  const take = LIST_LIMIT + 1;
  const finish = <T>(rows: T[], toItem: (row: T) => ImportListItem, toCursor: (row: T) => string) => ({
    items: rows.slice(0, LIST_LIMIT).map(toItem),
    next: rows.length > LIST_LIMIT ? toCursor(rows[LIST_LIMIT - 1] as T) : null,
  });

  if (kind === "errors") {
    const [line, rank] = cursor === null ? [0, 0] : (cursor.split(":").map(Number) as [number, number]);
    const rows = await listErrors(tx, importId, refIndex, [line, rank], take);
    const rankOf = { column_count: 1, duplicate_ref: 2, ref_too_long: 3 } as const;
    return finish(
      rows,
      (row) => ({ line: row.line, ref: row.code === "column_count" ? "" : refLabel(row.ref), cells: [], code: row.code, ...(row.code === "duplicate_ref" ? { lines: row.lines } : {}) }),
      (row) => `${row.line}:${rankOf[row.code]}`,
    );
  }
  if (kind === "deleted") {
    if (!input.deleteMissingRows) return { items: [], next: null };
    const rows = all(
      await tx.execute<{ ref: string; ref_norm: string }>(sql`
        select r.ref, r.ref_norm from cat_rows r
        where r.bot_id = ${botId} and ${absentFrom(importId)} and (${cursor}::text is null or r.ref_norm > ${cursor})
        order by r.ref_norm limit ${take}`),
    );
    return finish(rows, (row) => ({ line: null, ref: refLabel(row.ref), cells: [] }), (row) => row.ref_norm);
  }
  const where =
    kind === "ignored"
      ? sql`ref_norm is null`
      : sql`action = ${kind === "inserted" ? STAGED_ACTIONS.insert : STAGED_ACTIONS.update}`;
  const rows = all(
    await tx.execute<{ line: number; cells: string[] }>(sql`
      select line, cells from cat_import_rows
      where import_id = ${importId} and ${where} and line > ${cursor === null ? 0 : Number(cursor)}
      order by line limit ${take}`),
  );
  return finish(
    rows,
    (row) => ({ line: row.line, ref: refLabel(row.cells[refIndex] ?? ""), cells: cut(row.cells) }),
    (row) => String(row.line),
  );
}

/**
 * Writes what the diff recorded, in pages, in the caller's transaction: the deletions in one statement, then the
 * rows to insert and to update in the order of the file. Each row is planned again against the catalogue as it is
 * and must come out as it was recorded; if anything differs (it cannot, under the lock and with the same version)
 * the import is `stale_import` and the transaction ends without having changed a thing.
 */
export async function applyStaged(tx: Executor, input: { importId: string; botId: string; setup: DiffSetup; expected: ImportCounts }): Promise<void> {
  const { importId, botId, setup, expected } = input;
  let deleted = 0;
  if (setup.options.deleteMissingRows) {
    const result = await tx.execute(sql`delete from cat_rows r where r.bot_id = ${botId} and ${absentFrom(importId)}`);
    deleted = result.count;
  }
  let inserted = 0;
  let updated = 0;
  let after = 0;
  for (;;) {
    const page = all(
      await tx.execute<{ line: number; cells: string[]; action: number; row_id: string | null }>(sql`
        select line, cells, action, row_id from cat_import_rows
        where import_id = ${importId} and action is not null and line > ${after}
        order by line limit ${PAGE}`),
    );
    const last = page.at(-1);
    if (!last) break;
    after = last.line;
    const stored = await loadMatchesById(tx, botId, page.flatMap((row) => (row.row_id === null ? [] : [row.row_id])), !setup.covers);
    const inserts: RowWrite[] = [];
    const updates: Array<RowWrite & { id: string }> = [];
    for (const row of page) {
      const match = row.row_id === null ? undefined : stored.get(row.row_id);
      const plan = planRow(setup, row.cells, match);
      if (row.action === STAGED_ACTIONS.insert && plan.action === "insert") inserts.push(plan.write);
      else if (row.action === STAGED_ACTIONS.update && plan.action === "update" && match) updates.push({ id: match.id, ...plan.write });
      else throw new ConflictError("stale_import");
    }
    await updateRows(tx, botId, updates);
    await insertRows(tx, botId, inserts);
    inserted += inserts.length;
    updated += updates.length;
  }
  if (deleted !== expected.deleted || inserted !== expected.inserted || updated !== expected.updated) throw new ConflictError("stale_import");
}

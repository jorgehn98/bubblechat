/** stage-02 §8. */
export const CATALOGUE_LIMITS = {
  maxBytes: 20 * 1024 * 1024,
  maxRows: 50_000,
  maxColumns: 60,
  maxCellChars: 5_000,
  maxRefChars: 200,
  maxLabelChars: 120,
} as const;

/** Deletions above this share of the current rows need a second confirmation. */
export const LARGE_DELETE_PERCENT = 30;

/** An import prepared and not applied within this long is expired. */
export const IMPORT_TTL_HOURS = 1;

/** The trigram thresholds of the fuzzy tiers of the agent's search and of the panel's "similar rows" (pg_trgm). */
export const WORD_SIMILARITY = "0.4";
export const SIMILARITY = "0.3";
/** Below this many characters a query only looks for a reference that equals or starts with it. */
export const MIN_FUZZY_CHARS = 3;
/** Rows of the panel's "similar rows". */
export const SIMILAR_ROWS = 20;

/** Rows per statement when writing; the import and the column rewrites go through the same size. */
export const WRITE_BATCH = 1_000;

/** Lines and errors listed in a preview; the counts always cover everything. */
export const PREVIEW_LIST = 20;
export const SAMPLE_ROWS = 5;
export const SAMPLE_CELL_CHARS = 500;

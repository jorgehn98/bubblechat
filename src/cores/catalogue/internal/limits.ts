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

/** Rows per statement when writing; the import and the column rewrites go through the same size. */
export const WRITE_BATCH = 1_000;

/** Lines and errors listed in a preview; the counts always cover everything. */
export const PREVIEW_LIST = 20;
export const SAMPLE_ROWS = 5;
export const SAMPLE_CELL_CHARS = 500;

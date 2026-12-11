/** Limits of the catalogue import and its rows. */
export const CATALOGUE_LIMITS = {
  maxBytes: 20 * 1024 * 1024,
  maxColumns: 60,
  maxCellChars: 5_000,
  maxRefChars: 200,
  maxLabelChars: 120,
  /**
   * Total of the rows' `data` as Postgres writes it. `data` repeats every column key in every row, so a
   * file of the largest size stores as 1.5 to 3 times it (8 columns of text, or 30 of short values):
   * four times the file's limit leaves room for that and bounds what a comparison loads at once.
   */
  maxDataBytes: 80 * 1024 * 1024,
} as const;

/** Deletions above this share of the current rows need a second confirmation. */
export const LARGE_DELETE_PERCENT = 30;

/** An import prepared and not applied within this long is expired. */
export const IMPORT_TTL_HOURS = 1;

/** The trigram thresholds of the fuzzy tiers of the agent's search and of the panel's "similar rows" (pg_trgm). */
export const WORD_SIMILARITY = "0.4";
export const SIMILARITY = "0.3";
/** A query word that no row contains is taken as a typo of a word of a row from this word similarity on (the word tier of CAT-D9). */
export const WORD_TYPO_SIMILARITY = "0.5";
/**
 * Characters of the start of a row's searched text that the text tiers rank by and compare typos with. The first
 * columns say what a row is (the reference and the name, in most files), and word_similarity costs in proportion to
 * the text: over a whole row of 60 columns it took about 0.22 ms a row, over its first 300 characters 0.05 (CAT-D9).
 */
export const HEAD_CHARS = 300;
/** Below this many characters a query only looks for a reference that equals or starts with it. */
export const MIN_FUZZY_CHARS = 3;
/**
 * Longest a search of the agent may run in Postgres. A query shaped to match many rows scans all of a catalogue's rows
 * in the fuzzy tiers, and an agent that stops waiting (the bot's tool timeout, or the visitor leaving) does not cancel the query.
 */
export const SEARCH_STATEMENT_TIMEOUT_MS = 3_000;
/** Rows of the panel's "similar rows". */
export const SIMILAR_ROWS = 20;

/** Rows per statement when writing; the import and the column rewrites go through the same size. */
export const WRITE_BATCH = 1_000;

/** Lines and errors listed in a preview; the counts always cover everything. */
export const PREVIEW_LIST = 20;
export const SAMPLE_ROWS = 5;
export const SAMPLE_CELL_CHARS = 500;
/** Characters of a cell in a page of a list of the preview, whose pages are 20 lines. */
export const LIST_CELL_CHARS = 120;

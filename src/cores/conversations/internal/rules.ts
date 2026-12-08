/** Longest visitor message, in UTF-16 code units (JavaScript `.length`) after `trim()`, as the widget contract says. */
export const MAX_VISITOR_TEXT_LENGTH = 2000;

/** Hard ceiling of a stored message; longer assistant answers are truncated (CNV-D3). */
export const MAX_STORED_TEXT_LENGTH = 50_000;
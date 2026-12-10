// What the extraction child writes to stdout, as one JSON document. Types only: the child and the
// parent share them, and the parent validates the bytes it reads before trusting any of them.

export type ExtractedKind = "pdf" | "docx";

export type ChildFailure = "encrypted" | "too_many_pages" | "too_much_text" | "extraction_failed";

export type ChildResult =
  | { ok: true; kind: "pdf"; /** Raw text of each page, in order. */ pages: string[] }
  | { ok: true; kind: "docx"; markdown: string; warnings: ("tables_lost" | "images_lost")[] }
  | { ok: false; code: ChildFailure };

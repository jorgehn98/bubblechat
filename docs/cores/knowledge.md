# Core `knowledge`: decision log

Level 3, prefix `kno_`. It turns what a client gives a bot (pasted text, `.txt`, `.md`, PDF, DOCX) into searchable chunks. Channels: `addText`, `addFile`, `retryDocument`, `deleteDocument` and `setAgentEnabled` (commands); `listDocuments`, `getDocument` and `getOverview` (panel reads, scoped); `agentStatus` and `search` (for `agent`); `ingestJob` and `ingest` (the `knowledge.ingest` job, registered from `src/instrumentation.ts`); `AddDocumentError` and `KNOWLEDGE_LIMITS`. It imports `bots` (`ownerOf`, `agentConfig`) and `models` (`embed`).

Tables: `kno_settings` (agent switch per bot, on by default), `kno_documents` (the extracted text, its state and its replacement link) and `kno_chunks` (text, normalized search text, `halfvec(1536)` embedding and generated `tsvector`).

## KNO-D1. Hybrid retrieval: `halfvec(1536)`, HNSW by cosine and full-text, fused by rank

This refines [0004](../decisions/0004-datos-postgres-pgvector.md), it does not change it: the 1536 dimensions are stored as `halfvec` (HNSW on `halfvec` goes to 4,000 dimensions, on `vector` to 2,000), with an HNSW index `halfvec_cosine_ops`, plus full-text search because product references and exact names are what customers type and what embeddings blur.

`search` runs one SQL statement in a transaction with `SET LOCAL hnsw.iterative_scan = strict_order` and `hnsw.ef_search = 100`. The vector branch takes the 30 nearest chunks of the bot and of the current embedding model (`ORDER BY distance, id LIMIT 30`: the id breaks ties, so an index scan and an exact scan agree). The text branch takes the 30 best `ts_rank_cd` matches of `websearch_to_tsquery('simple', normalized query)`. Both always carry a `LIMIT`: pgvector 1.0 does not use an index without one. They are fused by reciprocal rank (`1 / (60 + rank)` summed over the branches) and the best 6 are returned with document, heading path, page, content and score. `search_text` is the heading path plus the content, lowercased and stripped of diacritics (NFKD) in the application; the query goes through the same function (`normalizeSearchText`), so no extension (`unaccent`) and no generated column that needs one. `search_tsv` is generated from it with the `simple` configuration (no stemming: it works in any language).

`websearch_to_tsquery` requires every word, so the text branch is for keywords and references; a question phrased in natural language is answered by the vector branch. For a bot with a few thousand chunks the planner may prefer the btree on `(bot_id, document_id)` plus a sort to the HNSW index; both give the same answer, and the integration test checks that (with and without the index, and that the index is usable for this query shape).

## KNO-D2. Extraction runs in a child process, not in a worker thread

PDF and DOCX parsers can use far more memory than the file suggests (`mammoth` does not bound decompression). A `worker_threads` worker would limit only its V8 heap; `ArrayBuffer` memory is outside it, and an out-of-memory worker can still take the process down. A child process can be given a heap, a deadline and an OOM score, and dying is its normal failure mode.

`internal/extract/run.ts` starts `process.execPath --max-old-space-size=256 <script> <pdf|docx>`, writes the bytes to its stdin and reads one JSON result from its stdout, validated with a strict schema. It is killed (SIGKILL) after 30 s (`extraction_timeout`) or when stdout passes 8 MB; a non-zero exit, a signal (the OOM kill) or a malformed answer is `extraction_failed`. The first two record the event `knowledge.extraction_failed` with the code only.

- **Empty environment.** The child is spawned with `env: {}`: it never sees `DATABASE_URL`, the secret key or an OpenRouter key, and no `NODE_OPTIONS`. A parser exploit would land in a process with nothing to read but the one file it was given.
- **`oom_score_adj`.** The child writes `1000` to `/proc/self/oom_score_adj` (raising the own score needs no privilege), so under memory pressure the kernel kills it before the app. Best effort: a system without `/proc` skips it.
- **One at a time.** A semaphore on `globalThis` (`Symbol.for("bubblechat.knowledge.extraction")`, because Next may load a module twice) lets one extraction run in the whole instance, first come first served, with at most two waiting; a fourth request gets `extraction_busy`. Only PDF and DOCX take a turn; text files are decoded in the parent.
- **Two ways to run it.** The image carries the bundle `cli/knowledge-extract.mjs` (built by `pnpm build:cli`, with the PDF engine in `cli/assets/`); a checkout (development, tests, `next start` locally) runs `child.ts` itself with Node's type stripping, so the child and what it imports use relative `.ts` imports and erasable syntax only (`allowImportingTsExtensions` is on in `tsconfig.json` for that). The script is looked up from `process.cwd()`: `./cli/knowledge-extract.mjs` if it exists. The child silences `console`, because the PDF library logs warnings to stdout, which carries the result.
- **Measured (spike, T23).** The 300-page PDF extracts in 0.5 s with 109 MB of peak RSS; SC-09's 400 MB is not at risk.

## KNO-D3. Types, limits and what each type produces

The type comes from the extension and must agree with the first bytes (`%PDF-` for PDF, `PK\x03\x04` for DOCX; a `.txt` that starts like either or has NUL bytes in its first 8 KB is `unsupported_type`). The size is checked before anything is read or spawned. Limits are `KNOWLEDGE_LIMITS`: text 200,000 characters; `.txt` and `.md` 2 MB; PDF 20 MB and 300 pages; DOCX 10 MB; extracted text 1,000,000 characters (more is `too_much_text`, never a silent cut, so the `truncated` warning exists in the type but is not produced); 200 documents and 20,000 chunks per bot.

- **`.txt`, `.md`:** UTF-8 strict, Windows-1252 as the fallback (the same rule as the CSV reader).
- **PDF:** `getDocumentProxy`, then `numPages` (over 300 is `too_many_pages` before any text is read), then `extractText({ mergePages: false })` in batches of 50 pages, stopping at 1,000,000 characters. A password is `encrypted`. The parent normalizes each page on its own and records the offset where each page starts (`page_starts`), so a chunk knows its page.
- **DOCX:** `mammoth.convertToHtml` with a converter that discards images (it never reads their bytes) and `externalFileAccess: false`, then our own walk of the HTML (`internal/extract/html.ts`): `h1`–`h6` become Markdown headings, list items `- `, table rows lines with their cells joined by ` | `. Tables and images are lost as structure and the document gets the warnings `tables_lost` and `images_lost`. (`extractRawText` would drop the headings.)
- **Common:** NFC, CRLF to LF, control characters dropped except newline and tab (and the zero-width space, bidi marks and BOM; the joiners that scripts and emoji need stay), runs of blank lines collapsed. A file with fewer than 100 non-blank characters is `no_text` (a scan; there is no OCR). Pasted text is only required to have some text: a short FAQ entry is legitimate there.

## KNO-D4. Only the text is stored, and only ids and codes leave the core

The uploaded file is never stored, not even temporarily: the bytes live in the request, then in the child's stdin. The database keeps the extracted text (what chunks are cut from, and what the panel previews) and nothing of the original but its name and size. Audit entries carry field names, events and job payloads carry ids and codes (`knowledge.ingest_failed`, `knowledge.extraction_failed`, `knowledge.search_degraded`), never text or provider messages.

Before spawning the child for a DOCX, the parent reads the zip's central directory with no dependency (`internal/extract/zip.ts`) and refuses (`docx_rejected`) a malformed archive, zip64, more than 2,000 entries, more than 50 MB uncompressed in total, or an entry that compresses more than 100 times (entries under 64 KB skip the ratio test: a small repetitive part is normal and the total bounds them). These are the sizes the archive *declares*; one that lies is stopped by the child's 256 MB heap and 30 s deadline.

## KNO-D5. Replacement by name keeps the old version answering

The name is compared through `name_key` (NFC, trimmed, lowercase). Every command and the swap of an ingest run under a per-bot advisory lock (`pg_advisory_xact_lock`). Adding a document whose name already exists in the bot:

- deletes any document of that name that is not ready (a pending or failed replacement, or a failed or processing first version);
- if a ready one exists, inserts the new row as `processing` with `replaces_id` pointing at it; the old one keeps answering and is listed as `replacing`;
- the new row itself is not listed while it processes. A *failed* replacement is listed, so it can be retried or deleted.

The ingest job embeds everything first and then, in one transaction under the same lock, inserts the chunks, deletes the old document (its chunks cascade, and the foreign key `ON DELETE SET NULL` clears `replaces_id`) and marks the new one ready. If anything fails before that, nothing changed for the visitor. Uniqueness is enforced by the database: `(bot_id, name_key) WHERE replaces_id IS NULL` and `replaces_id` unique. Deleting a document also deletes its waiting replacement. A job whose document was deleted or replaced meanwhile finds it missing or no longer processing and ends.

## KNO-D6. The embedding model is a constant, and chunks of another model are never searched

`EMBEDDING_MODEL = "qwen/qwen3-embedding-8b"` and `EMBEDDING_DIMENSIONS = 1536` live in this core; the bot's own `zdr` choice is the only privacy setting passed to `models.embed` (which defaults to `data_collection: "deny"`). Each chunk stores the model that made its vector and each ready document the model and dimensions (shown in the detail). Search filters on the current model, so after a change of the constants old chunks stop answering instead of being compared with vectors from another space. There is no re-embedding command yet: a model change needs one (or documents re-added). Embedding cost is recorded by `models.embed` in `mdl_calls` (`purpose = 'embedding'`).

## KNO-D7. Chunking

`chunkDocument` is pure and deterministic. It cuts at Markdown headings first (a `#` line inside a code fence is not one; a PDF has none), then packs paragraphs up to about 1,200 characters (never over 2,000), repeating the last 150 characters of the previous chunk inside the same section. A paragraph over 1,850 characters is split at sentence ends, then spaces, then anywhere (never inside a surrogate pair). Each chunk keeps its heading path and, for a PDF, the page where its own text starts (not the overlap). What is embedded is `<document name>\n<heading path joined " > ">\n\n<content>`.

## KNO-D8. The ingest job

`knowledge.ingest` has `retryLimit: 3` with backoff from 30 s, so four attempts. The handler counts them in `ingest_attempts` (incremented at the start) because pg-boss does not tell it which retry it is: on the last attempt, or on a failure that repeating will not fix, it marks the document `failed` and returns instead of throwing. `MissingApiKeyError` is `models.missing_key`; a 4xx from the model other than 408 and 429, or a vector of the wrong size, is `models.call_failed` at once; the chunk limit (checked again under the lock, because two documents may be processing at once) is `too_many_chunks`; a job that could not be queued is `ingest_not_queued`. Any other error (a lost connection) is retried and, on the last attempt, reported as `ingest_failed`: a database outage is not a model failure. Embeddings go out in batches of 64, one `mdl_calls` row each. There is no checkpoint: a retry (of the job or of the document) embeds every chunk again and pays for all of them, including the batches that had succeeded before the failure. `retryDocument` accepts only failed documents, from their stored text.

## KNO-D9. Reads and scope

Every command resolves the bot with `bots.ownerOf` and checks it against the `Scope`; a bot the scope cannot see is the same `NotFoundError` as a missing one. `listDocuments` of such a bot is an empty page, `getDocument` and `getOverview` are `null`. Cursors are bound to the client for a client scope. `getDocument` returns the first 5,000 characters of the text as the preview. `createdBy` is always `null` for now: `access` offers no lookup of a user's name by id, and copying the name here would keep personal data in a second place (the user id is stored in `created_by`, without a foreign key, so the name can be added when `access` offers the read). `agentStatus` is on by default and `inUse` needs one ready document; `setAgentEnabled` is admin only and records an audit entry only when the value changes.

## KNO-D10. Search degrades to full text instead of failing

If the query embedding fails (no key, provider error, timeout) `search` still answers with the text branch alone and records `knowledge.search_degraded` with the error code. The query is trimmed and cut to 300 characters; an empty one answers nothing without calling the model.

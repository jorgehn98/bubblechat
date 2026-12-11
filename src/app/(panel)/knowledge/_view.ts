import { isExtractionError, type DocumentDetail, type DocumentSummary, type KnowledgeOverview, type ReindexEstimate } from "@/cores/knowledge";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import type { AddDocumentError, AddDocumentErrorCode } from "@/ui/templates/knowledge/AddDocumentDialog";
import type { DocumentDetail as DocumentDetailView } from "@/ui/templates/knowledge/DocumentDetailTemplate";
import type { DocumentRow } from "@/ui/templates/knowledge/KnowledgeDocumentsTemplate";

type Texts = Messages["knowledge"];

/** The documents page of a bot; `extra` is added to the query. */
export function documentsHref(botId: string, extra?: Record<string, string>): string {
  return `/knowledge?${new URLSearchParams({ bot: botId, ...extra })}`;
}

/** The Documentos / Catálogo tabs of the knowledge pages, with `current` marked. */
export function sectionTabs(botId: string, t: Texts["texts"], current: "documents" | "catalogue") {
  return {
    label: t.sectionsLabel,
    items: [
      { href: documentsHref(botId), label: t.sections.documents, current: current === "documents" },
      { href: `/knowledge/catalogue?${new URLSearchParams({ bot: botId })}`, label: t.sections.catalogue, current: current === "catalogue" },
    ],
  };
}

export const documentHref = (documentId: string): string => `/knowledge/documents/${documentId}`;

/** Where the file form posts: a route handler, since a Server Action caps its body at 1 MB. */
export const uploadUrl = (botId: string): string => `/api/knowledge/documents?${new URLSearchParams({ bot: botId })}`;

/** What the upload route puts in `error` when the core rejects the request itself, not the document. */
export const INVALID_UPLOAD = "invalid";
/** What it puts there when the form arrives without a file chosen (the browser still posts an empty part). */
export const NO_FILE = "no_file";

const ADD_ERROR_CODES: Record<AddDocumentErrorCode, true> = {
  too_large: true,
  too_many_pages: true,
  encrypted: true,
  no_text: true,
  too_much_text: true,
  unsupported_type: true,
  docx_rejected: true,
  extraction_failed: true,
  extraction_timeout: true,
  extraction_busy: true,
  too_many_queued: true,
};

/**
 * The file form's error, from the query the upload route redirects with
 * (`add=file&error=<code>`). Anything that is not a known code is dropped, never echoed.
 */
export function addErrorFromQuery(
  add: string | undefined,
  error: string | undefined,
  texts: { generic: string; noFile: string },
): AddDocumentError | undefined {
  if (add !== "file" || error === undefined) return undefined;
  if (error === INVALID_UPLOAD) return { mode: "file", message: texts.generic };
  if (error === NO_FILE) return { mode: "file", fields: { file: texts.noFile } };
  return Object.hasOwn(ADD_ERROR_CODES, error) ? { mode: "file", code: error as AddDocumentErrorCode } : undefined;
}

/** "512 B", "14 KB", "2,3 MB": whole kilobytes, megabytes with one decimal. */
export function bytesText(locale: Locale, bytes: number): string {
  if (bytes < 1024) return `${new Intl.NumberFormat(locale).format(bytes)} B`;
  if (bytes < 1024 * 1024) return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(bytes / 1024)} KB`;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024))} MB`;
}

type Sized = Pick<DocumentSummary, "type" | "bytes" | "pages" | "characters">;

/** The list's size column: pages for a PDF, bytes for the rest, the characters when neither is known (pasted text). */
export function sizeText(locale: Locale, doc: Sized, k: Texts): string {
  if (doc.type === "pdf" && doc.pages !== null) return plural(locale, k.counts.pages, doc.pages);
  if (doc.bytes !== null) return bytesText(locale, doc.bytes);
  return plural(locale, k.counts.characters, doc.characters);
}

export type RowView = Omit<DocumentRow, "retryAction" | "deleteAction">;

/** A list row without its actions, which the page binds to the document. Chunks are left out while there are none. */
export function rowView(locale: Locale, doc: DocumentSummary, k: Texts): RowView {
  const hasChunks = doc.status !== "processing" && doc.chunks !== 0;
  return {
    id: doc.id,
    name: doc.name,
    href: documentHref(doc.id),
    type: doc.type,
    size: sizeText(locale, doc, k),
    chunks: hasChunks ? new Intl.NumberFormat(locale).format(doc.chunks) : undefined,
    chunksPhrase: hasChunks ? plural(locale, k.counts.chunks, doc.chunks) : undefined,
    status: doc.status,
    outdated: doc.outdated,
    updated: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(doc.updatedAt),
  };
}

/** "3 documentos · 412 trozos". */
export function usageText(locale: Locale, overview: Pick<KnowledgeOverview, "documents" | "chunks">, k: Texts): string {
  return fill(k.usage, { documents: plural(locale, k.counts.documents, overview.documents), chunks: plural(locale, k.counts.chunks, overview.chunks) });
}

/** The finding above the list: the failed document by name when it is the only one, else the count; the link goes to the first failed one in the list, and its text says so. */
export function failedFinding(
  locale: Locale,
  failed: number,
  documents: Pick<DocumentSummary, "id" | "name" | "status">[],
  k: Texts,
): { text: string; href?: string; action: string } | undefined {
  if (failed <= 0) return undefined;
  const first = documents.find((d) => d.status === "failed");
  const href = first === undefined ? undefined : documentHref(first.id);
  const action = failed === 1 ? k.texts.finding.action : k.texts.finding.actionMany;
  if (failed === 1 && first !== undefined) return { text: fill(k.failed.named, { name: first.name }), href, action };
  return { text: plural(locale, k.failed.count, failed), href, action };
}

/** Whether a page should poll: something is waiting to be read, being processed or replaced. */
export function isWorking(documents: Pick<DocumentSummary, "status">[]): boolean {
  return documents.some((d) => d.status === "queued" || d.status === "processing" || d.status === "replacing");
}

/**
 * Whether the retry button is offered: a failed document, or one whose job was lost (stuck for hours). A document
 * whose file could not be read has no text to try again: it is uploaded again instead.
 */
export function canRetry(doc: Pick<DocumentSummary, "status" | "stale" | "errorCode">): boolean {
  return (doc.status === "failed" && !isExtractionError(doc.errorCode)) || doc.stale;
}

/**
 * The detail page's data. The embedding model goes only to the admin; the raw error code
 * travels for everyone but the template shows it to the admin alone.
 */
export function detailView(locale: Locale, doc: DocumentDetail, admin: boolean, k: Texts): DocumentDetailView {
  const number = new Intl.NumberFormat(locale);
  const sizes = [
    doc.bytes === null ? undefined : bytesText(locale, doc.bytes),
    doc.pages === null ? undefined : plural(locale, k.counts.pages, doc.pages),
  ].filter((part) => part !== undefined);
  const shown = [...doc.preview].length;
  return {
    name: doc.name,
    status: doc.status,
    outdated: doc.outdated,
    type: doc.type,
    size: sizes.length === 0 ? undefined : sizes.join(" · "),
    characters: plural(locale, k.counts.characters, doc.characters),
    chunks: doc.status === "processing" || doc.chunks === 0 ? undefined : plural(locale, k.counts.chunks, doc.chunks),
    // Null while access has no lookup of a name: the page then says only when it was added.
    uploadedBy: doc.createdBy ?? undefined,
    uploaded: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(doc.createdAt),
    embedding:
      admin && doc.embeddingModel !== null && doc.embeddingDimensions !== null ? `${doc.embeddingModel} · ${doc.embeddingDimensions}` : undefined,
    warnings: doc.warnings,
    errorCode: doc.errorCode ?? undefined,
    stale: doc.stale,
    preview: { text: doc.preview, shown: number.format(shown), total: number.format(doc.characters) },
  };
}

/**
 * What the admin reads before a change of embedding model reindexes the bot (KNO-D6): the documents and chunks, a
 * floor of their tokens and, when the test call reported a price, what that comes to in USD credits.
 */
export function estimateText(locale: Locale, k: Messages["knowledge"], model: string, estimate: ReindexEstimate): string {
  const number = new Intl.NumberFormat(locale);
  const price = estimate.estimatedUsd === null ? "" : fill(k.models.price, { usd: new Intl.NumberFormat(locale, { maximumSignificantDigits: 3 }).format(Number(estimate.estimatedUsd)) });
  return fill(k.models.estimate, {
    model,
    documents: plural(locale, k.counts.documents, estimate.documents),
    chunks: plural(locale, k.counts.chunks, estimate.chunks),
    tokens: number.format(estimate.estimatedTokens),
    price,
  });
}

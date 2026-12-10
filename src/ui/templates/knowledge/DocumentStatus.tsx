import { StatusPill } from "../../feedback/StatusPill";

/** `queued`: a PDF or DOCX waiting for its turn to be read. `replacing`: a new version is queued or processing while this one still answers. */
export type DocumentStatus = "queued" | "processing" | "ready" | "failed" | "replacing";
export type DocumentType = "text" | "txt" | "md" | "pdf" | "docx";

/** Words shared by the list and the detail. */
export type DocumentTexts = {
  status: Record<DocumentStatus, string>;
  /** Said instead of "ready" for a document whose vectors are of another embedding model: it needs a reindex. */
  outdated: string;
  /** "text" is pasted text. */
  types: Record<DocumentType, string>;
};

const TONE = { queued: "neutral", processing: "neutral", ready: "ok", failed: "danger", replacing: "neutral" } as const;

export function DocumentStatusPill({ status, outdated = false, texts }: { status: DocumentStatus; outdated?: boolean; texts: DocumentTexts }) {
  if (outdated && status === "ready") return <StatusPill tone="warn">{texts.outdated}</StatusPill>;
  return <StatusPill tone={TONE[status]}>{texts.status[status]}</StatusPill>;
}
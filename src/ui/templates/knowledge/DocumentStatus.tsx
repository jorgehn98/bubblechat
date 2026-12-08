import { StatusPill } from "../../feedback/StatusPill";

/** `replacing`: a new version is processing while this one still answers (stage-02 §3.1). */
export type DocumentStatus = "processing" | "ready" | "failed" | "replacing";
export type DocumentType = "text" | "txt" | "md" | "pdf" | "docx";

/** Words shared by the list and the detail. */
export type DocumentTexts = {
  status: Record<DocumentStatus, string>;
  /** "text" is pasted text. */
  types: Record<DocumentType, string>;
};

const TONE = { processing: "neutral", ready: "ok", failed: "danger", replacing: "neutral" } as const;

export function DocumentStatusPill({ status, texts }: { status: DocumentStatus; texts: DocumentTexts }) {
  return <StatusPill tone={TONE[status]}>{texts.status[status]}</StatusPill>;
}
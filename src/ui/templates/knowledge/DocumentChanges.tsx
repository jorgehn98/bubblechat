"use client";

import { useState } from "react";

import { ResultFocus } from "../../a11y/ResultFocus";
import { StatusSlot } from "../../feedback/StatusSlot";
import { fill } from "../fill";
import type { DocumentStatus } from "./DocumentStatus";

/** One sentence per change; each takes `{name}`. */
export type DocumentChangeTexts = { added: string; removed: string; processing: string; ready: string; failed: string };

type Document = { id: string; name: string; status: DocumentStatus };

type Change = { kind: keyof DocumentChangeTexts; name: string };

function changesBetween(before: Document[], after: Document[]): Change[] {
  const was = new Map(before.map((document) => [document.id, document.status]));
  const kept = new Set(after.map((document) => document.id));
  return [
    ...before.filter((document) => !kept.has(document.id)).map(({ name }) => ({ kind: "removed" as const, name })),
    ...after.flatMap(({ id, name, status }): Change[] => {
      if (!was.has(id)) return [{ kind: "added", name }];
      if (was.get(id) === status) return [];
      return [{ kind: status === "replacing" ? "processing" : status, name }];
    }),
  ];
}

/**
 * Says what changed in the documents on screen: a delete or a retry, and the processing that ends while the page
 * re-reads itself. Nothing on the first render. Give it a `key` per list, so another bot's is not a change.
 */
export function DocumentChanges({ documents, texts }: { documents: Document[]; texts: DocumentChangeTexts }) {
  const signature = documents.map((document) => `${document.id}:${document.status}`).join();
  const [seen, setSeen] = useState({ signature, documents });
  const [changes, setChanges] = useState<Change[]>([]);
  if (seen.signature !== signature) {
    setSeen({ signature, documents });
    setChanges(changesBetween(seen.documents, documents));
  }
  return (
    // A deleted row or a finished retry takes its button with it: then the focus comes here.
    <ResultFocus result={signature}>
      <StatusSlot tone={changes.some((change) => change.kind === "failed") ? "warn" : "info"}>
        {changes.length > 0 && changes.map((change) => fill(texts[change.kind], { name: change.name })).join(" ")}
      </StatusSlot>
    </ResultFocus>
  );
}

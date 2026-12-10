"use client";

import { useState } from "react";

import { ResultFocus } from "../../a11y/ResultFocus";
import { StatusSlot } from "../../feedback/StatusSlot";
import { fill } from "../fill";
import type { DocumentStatus } from "./DocumentStatus";

/** One sentence per change; each takes `{name}`. */
export type DocumentChangeTexts = { added: string; removed: string; queued: string; processing: string; ready: string; failed: string };

/** `retry`: it has a retry button (failed or stuck). */
type Document = { id: string; name: string; status: DocumentStatus; retry: boolean };

type Change = { kind: keyof DocumentChangeTexts; name: string };

/** The documents whose controls go away: the deleted ones and those that lose their retry. */
function removedControls(before: Document[], after: Document[]): boolean {
  const now = new Map(after.map((document) => [document.id, document]));
  return before.some((document) => {
    const next = now.get(document.id);
    return next === undefined || (document.retry && !next.retry);
  });
}

function changesBetween(before: Document[], after: Document[]): Change[] {
  const was = new Map(before.map((document) => [document.id, document]));
  const kept = new Set(after.map((document) => document.id));
  return [
    ...before.filter((document) => !kept.has(document.id)).map(({ name }) => ({ kind: "removed" as const, name })),
    ...after.flatMap(({ id, name, status, retry }): Change[] => {
      const previous = was.get(id);
      if (previous === undefined) return [{ kind: "added", name }];
      // A stuck document queued again keeps its status: only its retry goes.
      if (previous.status === status && (retry || !previous.retry)) return [];
      return [{ kind: status === "replacing" ? "processing" : status, name }];
    }),
  ];
}

/**
 * Says what changed in the documents on screen: a delete or a retry, and the processing that ends while the page
 * re-reads itself. Nothing on the first render. Give it a `key` per list, so another bot's is not a change.
 */
export function DocumentChanges({ documents, texts }: { documents: Document[]; texts: DocumentChangeTexts }) {
  const signature = documents.map((document) => `${document.id}:${document.status}:${document.retry}`).join();
  const [seen, setSeen] = useState({ signature, documents });
  const [changes, setChanges] = useState<Change[]>([]);
  // Counts the changes that take a control away: only those may move the focus, never a state the polling reads.
  const [removals, setRemovals] = useState(0);
  if (seen.signature !== signature) {
    setSeen({ signature, documents });
    setChanges(changesBetween(seen.documents, documents));
    if (removedControls(seen.documents, documents)) setRemovals(removals + 1);
  }
  return (
    // A deleted row or a finished retry takes its button with it: then the focus comes here.
    <ResultFocus result={removals}>
      <StatusSlot tone={changes.some((change) => change.kind === "failed") ? "warn" : "info"}>
        {changes.length > 0 && changes.map((change) => fill(texts[change.kind], { name: change.name })).join(" ")}
      </StatusSlot>
    </ResultFocus>
  );
}

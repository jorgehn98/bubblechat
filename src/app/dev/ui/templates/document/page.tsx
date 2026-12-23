import { DocumentDetailTemplate } from "@/ui/templates/knowledge/DocumentDetailTemplate";
import type { DocumentWarning } from "@/ui/templates/knowledge/DocumentDetailTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { count } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { characters, chunks, doc, previewText } from "./_sample";

const STATES = ["ready", "warnings", "failed", "stuck", "replacing", "client"] as const;
const WARNINGS: DocumentWarning[] = ["tables_lost", "images_lost", "content_lost", "hidden_text", "truncated"];

/** DocumentDetailTemplate: ?state=ready | warnings | failed | stuck | replacing | client (no embedding model). */
export default async function DocumentGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/document`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const client = state === "client";
  const role = client ? "client" : "admin";
  const failed = state === "failed";
  const stuck = state === "stuck";

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current={client ? "knowledge" : "bots"}
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <DocumentDetailTemplate
        document={{
          name: doc.name,
          status: failed ? "failed" : stuck ? "processing" : state === "replacing" ? "replacing" : "ready",
          type: "pdf",
          size: doc.size[ctx.lang],
          characters: characters(ctx.lang, doc.characters),
          chunks: failed || stuck ? undefined : chunks(ctx.lang, doc.chunks),
          uploadedBy: doc.uploadedBy,
          uploaded: doc.uploaded[ctx.lang],
          // Passed in every state: the template decides by scope.
          embedding: doc.embedding,
          warnings: state === "warnings" ? WARNINGS : [],
          errorCode: failed ? "models.call_failed" : undefined,
          stale: stuck,
          preview: { text: previewText, shown: count(ctx.lang, previewText.length), total: count(ctx.lang, doc.characters) },
        }}
        scope={role}
        backHref={stateHref(ctx, client ? "client" : "ready", `${T}/knowledge`)}
        retryAction={failed || stuck ? noop : undefined}
        deleteAction={noop}
        texts={c.texts}
      />
    </ShellB>
  );
}
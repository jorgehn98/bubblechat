import { KnowledgeDocumentsTemplate } from "@/ui/templates/knowledge/KnowledgeDocumentsTemplate";
import type { DocumentRow } from "@/ui/templates/knowledge/KnowledgeDocumentsTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { count } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { botOptions, documents, statusOf } from "./_sample";

const STATES = ["ready", "empty", "processing", "stuck", "failed", "replacing", "add", "add-error", "client", "loading"] as const;

/**
 * KnowledgeDocumentsTemplate: ?state=ready | empty | processing | stuck (retry offered) | failed |
 * replacing | add (dialog open) | add-error | client (no agent switch, bot switcher) | loading.
 */
export default async function KnowledgeGallery({ searchParams }: { searchParams: SearchParams }) {
  const path = `${T}/knowledge`;
  const ctx = await galleryContext(searchParams, path);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const client = state === "client";
  const role = client ? "client" : "admin";
  const detail = (docState: string) => stateHref(ctx, client ? "client" : docState, `${T}/document`);

  const rows: DocumentRow[] =
    state === "empty"
      ? []
      : documents.map((d) => {
          const status = statusOf(state, d.id);
          const detailState = status === "failed" || status === "replacing" ? status : "ready";
          return {
            id: d.id,
            name: d.name,
            href: detail(detailState),
            type: d.type,
            size: d.size[ctx.lang],
            // A new document has no chunks until its first ingest succeeds.
            chunks: status === "processing" || status === "failed" ? undefined : count(ctx.lang, d.chunks),
            status,
            updated: d.updated[ctx.lang],
            retryAction: status === "failed" || (state === "stuck" && status === "processing") ? noop : undefined,
            deleteAction: noop,
          };
        });
  const chunks = documents.filter((d) => rows.some((r) => r.id === d.id && r.chunks !== undefined)).reduce((n, d) => n + d.chunks, 0);

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current={client ? "knowledge" : "bots"}
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <KnowledgeDocumentsTemplate
        title={c.title[role]}
        subtitle={c.subtitle[role]}
        bots={
          client
            ? {
                label: c.bots.label,
                name: "bot",
                options: botOptions,
                value: "faro",
                action: path,
                submitLabel: c.bots.submit,
                hidden: { state },
              }
            : undefined
        }
        sections={{ documents: stateHref(ctx, state), catalogue: stateHref(ctx, role, `${T}/catalogue`) }}
        documents={rows}
        usage={c.usage(count(ctx.lang, rows.length), count(ctx.lang, chunks))}
        failed={state === "failed" ? { text: c.failed, href: detail("failed") } : undefined}
        loading={state === "loading"}
        add={{
          fileAction: noop,
          textAction: noop,
          // The real page sends a new key with each failed result.
          openKey: state === "add" || state === "add-error" ? state : undefined,
          error: state === "add-error" ? { mode: "file", code: "no_text" } : undefined,
          limits: { text: 200_000 },
        }}
        canEditAgent={!client}
        agent={client ? undefined : { enabled: true, inUse: rows.some((r) => r.status === "ready"), action: noop }}
        texts={c.texts}
      />
    </ShellB>
  );
}
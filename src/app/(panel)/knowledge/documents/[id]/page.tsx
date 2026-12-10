import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

import { getLocale } from "@/app/_chrome/chrome";
import { getDocument } from "@/cores/knowledge";
import { isUuid } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import { DocumentDetailTemplate } from "@/ui/templates/knowledge/DocumentDetailTemplate";

import { requireScope } from "../../../_auth/access";
import { PanelShell } from "../../../_shell/PanelShell";
import { retryDocumentAction } from "../../actions";
import { AutoRefresh } from "../../AutoRefresh";
import { detailView, documentHref, documentsHref, isWorking } from "../../_view";
import { deleteAndReturnAction } from "./actions";

// A document carries its text: the title and the page read it once per request.
const readDocument = cache(getDocument);

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const [{ scope }, { id }] = await Promise.all([requireScope(), params]);
  // A page that answers 404 must say so here too: a missing title in the streamed metadata empties the 404's own.
  const doc = isUuid(id) ? await readDocument(scope, id) : null;
  if (doc === null) notFound();
  return { title: doc.name };
}

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const signed = await requireScope();
  const { id } = await params;
  const { scope } = signed;
  if (!isUuid(id)) notFound();
  // Null for an unknown document and for one the scope cannot see, all the same.
  const doc = await readDocument(scope, id);
  if (doc === null) notFound();
  const admin = scope.kind === "admin";
  const locale = await getLocale();
  const k = dictionary(locale).knowledge;

  return (
    // The admin reaches knowledge from a bot, so the Bots entry stays current for it.
    <PanelShell signed={signed} section={admin ? "bots" : "knowledge"} path={documentHref(doc.id)}>
      <DocumentDetailTemplate
        document={detailView(locale, doc, admin, k)}
        scope={admin ? "admin" : "client"}
        backHref={documentsHref(doc.botId)}
        retryAction={doc.status === "failed" || doc.stale ? retryDocumentAction.bind(null, doc.id) : undefined}
        deleteAction={deleteAndReturnAction.bind(null, doc.id, doc.botId)}
        texts={{ ...k.detail.texts, document: k.texts.document, changes: k.changes }}
      />
      <AutoRefresh active={isWorking([doc])} />
    </PanelShell>
  );
}

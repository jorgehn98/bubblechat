import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Switch } from "../../controls/Switch";
import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { EmptyState } from "../../feedback/EmptyState";
import { Finding } from "../../feedback/Finding";
import { Skeleton } from "../../feedback/Skeleton";
import { StatusSlot } from "../../feedback/StatusSlot";
import { StatusPill } from "../../feedback/StatusPill";
import { ContentHeader } from "../content/ContentHeader";
import type { BotSwitcher, ContentHeaderProps } from "../content/ContentHeader";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { AddDocumentDialog } from "./AddDocumentDialog";
import type { AddDocumentProps, AddDocumentTexts } from "./AddDocumentDialog";
import { DocumentChanges } from "./DocumentChanges";
import type { DocumentChangeTexts } from "./DocumentChanges";
import { DocumentStatusPill } from "./DocumentStatus";
import type { DocumentStatus, DocumentTexts, DocumentType } from "./DocumentStatus";
import styles from "./knowledge.module.css";
import { ActionForm } from "../ActionForm";

export type DocumentRow = {
  id: string;
  name: string;
  /** The document's detail page. */
  href: string;
  type: DocumentType;
  /** Preformatted: "2,3 MB" or "48 páginas". */
  size: string;
  /** Preformatted; omitted while there are none yet (a grey dash). */
  chunks?: string;
  /** The same with its unit, "52 trozos": a phone's list has no column header to say what the figure is. */
  chunksPhrase?: string;
  status: DocumentStatus;
  /** Ready but embedded with another model: it is not read until it is reindexed. */
  outdated?: boolean;
  /** Preformatted, e.g. "hoy 10:42". */
  updated: string;
  /** Rendered when given: for a failed document, or one whose processing job was lost (stuck for hours). */
  retryAction?: FormAction;
  deleteAction: FormAction;
};

export type KnowledgeDocumentsTexts = {
  document: DocumentTexts;
  sectionsLabel: string;
  sections: { documents: string; catalogue: string };
  listTitle: string;
  columns: { name: string; type: string; size: string; chunks: string; status: string; updated: string; actions: string };
  missing: string;
  /** When the list is empty: what the documents are for; the add button follows. */
  empty: string;
  /** `actionMany` is the button when several documents failed. */
  finding: { label: string; action: string; actionMany: string };
  /** The heading of the finding that says documents need a reindex. */
  outdatedLabel: string;
  retry: string;
  /** `{name}` is the document's name. */
  remove: { trigger: string; title: string; description: string; confirm: string; cancel: string };
  add: AddDocumentTexts;
  /** What is said when a document is added, deleted or changes state while on screen. */
  changes?: DocumentChangeTexts;
  agent: {
    title: string;
    meta?: string;
    label: string;
    description: string;
    save: string;
    /** on: in use; waiting: on but no ready document yet; off: switched off. */
    state: { on: string; waiting: string; off: string };
  };
};

export type KnowledgeAgentSetting = {
  enabled: boolean;
  /** Enabled and with chunks to search (knowledge.agentStatus). */
  inUse: boolean;
  /** Field `agentEnabled` ("on" when checked, absent when not). */
  action: FormAction;
  /** Result of the last save. */
  notice?: { tone: "success" | "danger"; text: string };
};

export type KnowledgeDocumentsTemplateProps = {
  /** The bot's page, for the admin who came from its tabs. */
  back?: ContentHeaderProps["back"];
  /** The bot's name, or "Conocimiento". */
  title: string;
  subtitle?: string;
  /** Rendered only with two or more bots. */
  bots?: BotSwitcher;
  /** Section links: Documentos (this page) / Catálogo. */
  sections: { documents: string; catalogue: string };
  documents: DocumentRow[];
  /** Preformatted, e.g. "3 documentos · 412 trozos". */
  usage?: string;
  /** Shown when some documents failed: one sentence and, if there is one, the failed document's page. `action` words the button when the default does not fit. */
  failed?: { text: string; href?: string; action?: string };
  /** Shown when ready documents were embedded with another model: one sentence saying they answer by keywords only and how to fix it. */
  outdated?: string;
  loading?: boolean;
  add: AddDocumentProps;
  /** Client users never see the agent switch, even if `agent` is passed. */
  canEditAgent: boolean;
  /** Needed when `canEditAgent`. */
  agent?: KnowledgeAgentSetting;
  /** Admin only, under the agent switch: the models of the search (SearchModelsCards). Client users never see it. */
  models?: ReactNode;
  texts: KnowledgeDocumentsTexts;
};

/** A bot's knowledge: documents with their status, the add dialog and, for the admin, the agent switch. */
export function KnowledgeDocumentsTemplate({
  back,
  title,
  subtitle,
  bots,
  sections,
  documents,
  usage,
  failed,
  outdated,
  loading = false,
  add,
  canEditAgent,
  agent,
  models,
  texts,
}: KnowledgeDocumentsTemplateProps) {
  const t = texts;
  const empty = !loading && documents.length === 0;
  const addDialog = <AddDocumentDialog {...add} texts={t.add} />;

  const columns: Array<Column<DocumentRow>> = [
    {
      key: "name",
      header: t.columns.name,
      emphasis: true,
      phone: "title",
      skeleton: "24ch",
      render: (d) => (
        <Link href={d.href} className={styles.name}>
          {d.name}
        </Link>
      ),
    },
    { key: "type", header: t.columns.type, skeleton: "4ch", render: (d) => t.document.types[d.type] },
    { key: "size", header: t.columns.size, numeric: true, render: (d) => d.size },
    {
      key: "chunks",
      header: t.columns.chunks,
      numeric: true,
      render: (d) =>
        d.chunks === undefined ? undefined : (
          <>
            <span className={styles.chunkFigure}>{d.chunks}</span>
            <span className={styles.chunkPhrase}>{d.chunksPhrase}</span>
          </>
        ),
    },
    {
      key: "status",
      header: t.columns.status,
      phone: "side",
      skeleton: "10ch",
      render: (d) => <DocumentStatusPill status={d.status} outdated={d.outdated} texts={t.document} />,
    },
    {
      key: "updated",
      header: t.columns.updated,
      skeleton: "10ch",
      render: (d) => <span className={styles.nowrap}>{d.updated}</span>,
    },
    {
      key: "actions",
      header: <span className="bc-sr-only">{t.columns.actions}</span>,
      align: "end",
      skeleton: "8ch",
      render: (d) => (
        <span className={styles.rowActions}>
          {d.retryAction !== undefined && (
            <ActionForm action={d.retryAction}>
              <Button type="submit" size="sm" icon="refresh">
                {t.retry}
                <span className="bc-sr-only"> {d.name}</span>
              </Button>
            </ActionForm>
          )}
          <ConfirmDialog
            trigger={{
              label: (
                <>
                  {t.remove.trigger}
                  <span className="bc-sr-only"> {d.name}</span>
                </>
              ),
              size: "sm",
            }}
            title={fill(t.remove.title, { name: d.name })}
            description={fill(t.remove.description, { name: d.name })}
            confirmLabel={t.remove.confirm}
            cancelLabel={t.remove.cancel}
            destructive
            action={d.deleteAction}
          />
        </span>
      ),
    },
  ];

  const toolbar = empty ? undefined : (
    <div className={styles.toolbar}>
      <p className={styles.usage}>{loading ? <Skeleton width="28ch" /> : usage}</p>
      {addDialog}
    </div>
  );

  const list = (
    <Card title={t.listTitle} flush busy={loading || undefined}>
      <Table
        caption={t.listTitle}
        captionHidden
        columns={columns}
        rows={documents}
        rowKey={(d) => d.id}
        loading={loading}
        missingLabel={t.missing}
        empty={<EmptyState action={addDialog}>{t.empty}</EmptyState>}
      />
    </Card>
  );

  const showAgent = canEditAgent && agent !== undefined;

  return (
    <>
      <ContentHeader
        back={back}
        title={title}
        subtitle={subtitle}
        bots={bots}
        sections={{
          label: t.sectionsLabel,
          items: [
            { href: sections.documents, label: t.sections.documents, current: true },
            { href: sections.catalogue, label: t.sections.catalogue },
          ],
        }}
      />
      {failed !== undefined && !loading && (
        <Finding
          tone="danger"
          label={t.finding.label}
          action={
            failed.href === undefined ? undefined : (
              <Button href={failed.href} iconEnd="arrow">
                {failed.action ?? t.finding.action}
              </Button>
            )
          }
        >
          {failed.text}
        </Finding>
      )}
      {outdated !== undefined && !loading && (
        <Finding tone="warn" label={t.outdatedLabel}>
          {outdated}
        </Finding>
      )}
      {showAgent && <AgentCard agent={agent} texts={t.agent} />}
      {canEditAgent && models}
      {t.changes && !loading && (
        <DocumentChanges
          key={sections.documents}
          documents={documents.map(({ id, name, status, retryAction }) => ({ id, name, status, retry: retryAction !== undefined }))}
          texts={t.changes}
        />
      )}
      {toolbar}
      {list}
    </>
  );
}

/** Admin only: whether the agent searches these documents. A small card above the list. */
function AgentCard({ agent, texts }: { agent: KnowledgeAgentSetting; texts: KnowledgeDocumentsTexts["agent"] }) {
  const state = !agent.enabled ? "off" : agent.inUse ? "on" : "waiting";
  const tone = { on: "ok", waiting: "warn", off: "neutral" } as const;
  return (
    <form action={agent.action}>
      <Card
        title={texts.title}
        aside={
          <span className={styles.agentAside}>
            {texts.meta}
            <StatusPill tone={tone[state]}>{texts.state[state]}</StatusPill>
          </span>
        }
      >
        <div className={styles.stack}>
          <StatusSlot tone={agent.notice?.tone}>{agent.notice?.text}</StatusSlot>
          <div className={styles.agentRow}>
            <Switch name="agentEnabled" label={texts.label} description={texts.description} defaultChecked={agent.enabled} />
            <Button type="submit" size="sm">
              {texts.save}
            </Button>
          </div>
        </div>
      </Card>
    </form>
  );
}

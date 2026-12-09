import Link from "next/link";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Switch } from "../../controls/Switch";
import { cx } from "../../cx";
import { Card } from "../../data/Card";
import { Pagination } from "../../data/Pagination";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { ContentHeader } from "../content/ContentHeader";
import type { ContentHeaderProps } from "../content/ContentHeader";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { Hidden } from "../Hidden";
import type { CatalogueColumn } from "./column";
import { ColumnsDialog } from "./ColumnsDialog";
import type { ColumnsDialogTexts, ColumnsForm } from "./ColumnsDialog";
import { isNumericColumn } from "./numeric";
import { RowEditor } from "./RowEditor";
import type { RowEditorProps, RowEditorTexts } from "./RowEditor";
import styles from "./catalogue.module.css";

export type { CatalogueColumn } from "./column";

export type CatalogueRow = {
  id: string;
  /** Values by column key, the reference included; an empty one renders the grey dash. */
  cells: Record<string, string | undefined>;
  /** Opens this row in the editor (the page with `?row=<id>`). */
  href: string;
};

export type CatalogueTexts = {
  toolbar: { search: string; searchSubmit: string; import: string; export: string; addRow: string };
  table: { title: string; caption: string; missing: string };
  pages: { label: string; previous: string; next: string };
  /** Empty catalogue: what fills it. Its action is Importar CSV. */
  empty: string;
  /** E.g. "Ninguna fila coincide con «{query}»." */
  noResults: string;
  clearSearch: string;
  /** Above the rows closest to a search that matched none, e.g. "Sin coincidencias exactas. Filas parecidas a «{query}»:". */
  similar: string;
  columns: ColumnsDialogTexts;
  editor: RowEditorTexts;
  agent: { title: string; label: string; save: string };
};

export type CatalogueTemplateProps = {
  /** Title, subtitle, bot switcher and the Documentos / Catálogo tabs. */
  header: Omit<ContentHeaderProps, "aside">;
  /** In display order; the reference column is moved first. */
  columns: CatalogueColumn[];
  refKey: string;
  /** The current page of rows. */
  rows: CatalogueRow[];
  /** The rows are not matches of the search but the closest ones to it (no pagination): says so above them. */
  similarToSearch?: boolean;
  /** Search form (GET). A value with no rows is the no-results state. */
  search: { action: string; name: string; value?: string; hidden?: Record<string, string>; clearHref: string };
  /** E.g. "Última importación: 3 dic. 2026, 18:20". */
  meta?: string;
  /** Cursor pagination: `status` like "1–50 de 7.032"; hrefs of the neighbour pages, absent at the ends. */
  pagination?: { status: string; previous?: string; next?: string };
  links: { import: string; addRow: string };
  /**
   * The CSV download as a GET form, not a link: a link could be prefetched
   * and run the export. `hidden` keeps the query (e.g. the bot).
   */
  exportCsv: { action: string; hidden?: Record<string, string> };
  columnsForm: ColumnsForm;
  /** The row editor, open above the table (`?row=new` or `?row=<id>`). */
  editor?: Omit<RowEditorProps, "columns" | "refKey" | "texts">;
  /** Result of the last save, delete or column change. */
  notice?: { tone: "success" | "danger"; text: string };
  loading?: boolean;
  /** Client users cannot switch the agent tool: the form is not rendered at all. */
  canEditAgent: boolean;
  /** Needed when `canEditAgent`. `action` gets `agentEnabled=on` when checked. */
  agent?: { enabled: boolean; description: string; action: FormAction };
  texts: CatalogueTexts;
};

/** Knowledge · Catálogo: the bot's product table with search, editor, columns, import and export. */
export function CatalogueTemplate({
  header,
  columns,
  refKey,
  rows,
  similarToSearch = false,
  search,
  meta,
  pagination,
  links,
  exportCsv,
  columnsForm,
  editor,
  notice,
  loading = false,
  canEditAgent,
  agent,
  texts,
}: CatalogueTemplateProps) {
  const ordered = [...columns.filter((c) => c.key === refKey), ...columns.filter((c) => c.key !== refKey)];
  const searching = search.value !== undefined && search.value !== "";
  const empty = !loading && !searching && rows.length === 0 && editor === undefined;

  const tableColumns: Array<Column<CatalogueRow>> = ordered.map((column) => {
    // The catalogue has no column types: the page's own values decide (DESIGN.md §7, figures right in mono).
    const numeric = column.key !== refKey && isNumericColumn(rows.map((row) => row.cells[column.key]));
    return {
      key: column.key,
      header: column.label,
      numeric,
      skeleton: column.key === refKey ? "16ch" : "60%",
      render: (row) => {
        const value = row.cells[column.key];
        if (value === undefined || value === "") return undefined;
        if (numeric) return value;
        return column.key === refKey ? (
          <Link href={row.href} className={styles.ref}>
            {value}
          </Link>
        ) : (
          <span className={cx(styles.cell, styles.clamped)}>{value}</span>
        );
      },
    };
  });

  return (
    <>
      <ContentHeader {...header} />
      {notice && (
        // InlineAlert's role prop, not a DOM element that could be an <output>.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <InlineAlert tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
          {notice.text}
        </InlineAlert>
      )}
      {canEditAgent && agent && (
        <form action={agent.action} className={styles.agent} aria-label={texts.agent.title}>
          <Switch name="agentEnabled" label={texts.agent.label} description={agent.description} defaultChecked={agent.enabled} />
          <Button type="submit" size="sm">
            {texts.agent.save}
          </Button>
        </form>
      )}
      {empty ? (
        <Card title={texts.table.title} aside={meta} flush>
          <EmptyState
            action={
              <Button variant="primary" href={links.import} icon="plus">
                {texts.toolbar.import}
              </Button>
            }
          >
            {texts.empty}
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className={styles.toolbar}>
            <form action={search.action} method="get" className={styles.search}>
              <Hidden values={search.hidden} />
              <Field label={texts.toolbar.search}>
                {(p) => <Input {...p} type="search" name={search.name} defaultValue={search.value} />}
              </Field>
              <Button type="submit">{texts.toolbar.searchSubmit}</Button>
            </form>
            <div className={styles.actions}>
              <Button href={links.import}>{texts.toolbar.import}</Button>
              <form action={exportCsv.action} method="get">
                <Hidden values={exportCsv.hidden} />
                <Button type="submit">{texts.toolbar.export}</Button>
              </form>
              <ColumnsDialog columns={ordered} refKey={refKey} form={columnsForm} texts={texts.columns} />
              {/* One primary per screen: while the editor is open, its Guardar is the primary. */}
              <Button variant={editor === undefined ? "primary" : "secondary"} href={links.addRow} icon="plus">
                {texts.toolbar.addRow}
              </Button>
            </div>
          </div>
          {editor && <RowEditor {...editor} columns={ordered} refKey={refKey} texts={texts.editor} />}
          <Card
            title={texts.table.title}
            aside={meta}
            flush
            busy={loading || undefined}
            footer={
              pagination && !loading && rows.length > 0 ? (
                <Pagination
                  label={texts.pages.label}
                  status={pagination.status}
                  previous={{ label: texts.pages.previous, href: pagination.previous }}
                  next={{ label: texts.pages.next, href: pagination.next }}
                />
              ) : undefined
            }
          >
            {/* No rows outside the table: a wide table would scroll the message sideways on phones. */}
            {!loading && rows.length === 0 ? (
              searching ? (
                <EmptyState
                  action={
                    <Button variant="ink" href={search.clearHref} iconEnd="arrow">
                      {texts.clearSearch}
                    </Button>
                  }
                >
                  {fill(texts.noResults, { query: search.value ?? "" })}
                </EmptyState>
              ) : (
                // An empty catalogue with the editor open (`?row=new`): Importar CSV is in the toolbar.
                <EmptyState>{texts.empty}</EmptyState>
              )
            ) : (
              <>
                {similarToSearch && searching && (
                  // A note inside the card, above the table: it says what the rows are.
                  <p className={styles.similar}>{fill(texts.similar, { query: search.value ?? "" })}</p>
                )}
              <Table
                caption={texts.table.caption}
                captionHidden
                columns={tableColumns}
                rows={rows}
                rowKey={(row) => row.id}
                loading={loading}
                loadingRows={6}
                missingLabel={texts.table.missing}
              />
              </>
            )}
          </Card>
        </>
      )}
    </>
  );
}
import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { Finding } from "../../feedback/Finding";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { StatusSlot } from "../../feedback/StatusSlot";
import { PageHeader } from "../../layout/PageHeader";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { safeWebhookHeaders, type WebhookHeaderInput } from "../leads/LeadFormTemplate";
import { SubmitButton } from "../SubmitButton";
import { McpServerForm } from "./McpServerForm";
import { McpToolsCard } from "./McpToolsCard";
import type { McpConnection, McpConnectionStatus, McpServerFormState, McpServerNotice, McpServerTemplateProps, McpServerTexts } from "./mcp-server";
import { ToolTestPanel } from "./ToolTestPanel";
import styles from "./tools.module.css";
import { ActionForm } from "../ActionForm";

export type {
  McpConnection,
  McpConnectionStatus,
  McpListed,
  McpServerFormAction,
  McpServerFormState,
  McpServerTemplateProps,
  McpServerTexts,
  McpServerValues,
  McpToolRow,
  McpToolState,
} from "./mcp-server";

const CONNECTION_TONE = { never: "neutral", connected: "ok", failed: "danger", down: "warn" } as const satisfies Record<McpConnectionStatus, string>;

/** A state the page opens the form with, with its secrets' values dropped. */
function safeState(state: McpServerFormState<WebhookHeaderInput> | undefined): McpServerFormState | undefined {
  if (state === undefined) return undefined;
  const { values, ...rest } = state;
  return values === undefined ? rest : { ...rest, values: { ...values, headers: safeWebhookHeaders(values.headers) } };
}

function ConnectionCard({
  connection,
  texts: t,
  refreshAction,
  notice,
}: {
  connection: McpConnection;
  texts: McpServerTexts["connection"];
  refreshAction: FormAction;
  notice?: McpServerNotice;
}) {
  const listed = "listed" in connection ? connection.listed : undefined;
  return (
    <Card title={t.title} aside={<StatusPill tone={CONNECTION_TONE[connection.status]}>{t.states[connection.status]}</StatusPill>}>
      <div className={styles.stack}>
        {listed === undefined ? (
          <p className={styles.note}>{t.never}</p>
        ) : (
          <dl className={styles.facts}>
            <dt>{t.protocol}</dt>
            <dd className={styles.mono}>{listed.protocol}</dd>
            <dt>{t.serverName}</dt>
            <dd>{listed.server}</dd>
            <dt>{t.refreshed}</dt>
            <dd>{listed.refreshedAt}</dd>
            <dt>{t.tools}</dt>
            <dd>{listed.summary}</dd>
          </dl>
        )}
        {/* No live role: these are the page's state when it loads, not a result of something the admin just did. */}
        {connection.status === "failed" && (
          <InlineAlert tone="danger">
            <span>
              <code className={styles.path}>{connection.error.code}</code> {connection.error.text} · {connection.error.at}
              {listed !== undefined && <> {t.failed}</>}
            </span>
          </InlineAlert>
        )}
        {connection.status === "down" && <InlineAlert tone="warn">{fill(t.down, { since: connection.downSince })}</InlineAlert>}
        <StatusSlot tone={notice?.tone}>{notice?.text}</StatusSlot>
        <ActionForm action={refreshAction}>
          <SubmitButton variant="secondary" icon="refresh" pendingLabel={t.connecting}>
            {t.connect}
          </SubmitButton>
        </ActionForm>
      </div>
    </Card>
  );
}

/**
 * Admin only: the MCP server of a bot: its address and headers, its connection, the tools it offers (each one
 * off until the admin switches it on), the review of a tool that changed, and a test. A Server Component on
 * purpose: its form is client code, so the headers are made safe here first (a secret keeps its name only).
 */
export function McpServerTemplate({
  title,
  subtitle,
  backHref,
  backLabel,
  initial,
  notice,
  connectionNotice,
  toolsNotice,
  initialState,
  savedUrl,
  limits,
  texts: t,
  action,
  saved,
}: McpServerTemplateProps) {
  const changed = saved?.tools.filter((tool) => tool.state === "changed").length ?? 0;
  const supported = saved?.tools.filter((tool) => tool.state !== "unsupported") ?? [];

  return (
    <>
      <div>
        <Button variant="ink" href={backHref} icon="chevron-left">
          {backLabel}
        </Button>
      </div>
      <PageHeader title={title} subtitle={subtitle} />
      {changed > 0 && (
        <Finding tone="warn" label={t.changed.label}>
          {fill(changed === 1 ? t.changed.one : t.changed.other, { count: String(changed) })}
        </Finding>
      )}
      <div className={saved === undefined ? `${styles.layout} ${styles.alone}` : styles.layout}>
        <div className={styles.form}>
          <McpServerForm
            initial={{ ...initial, headers: safeWebhookHeaders(initial.headers) }}
            notice={notice}
            // Every way in is made safe, the state a page opens with included: a secret keeps its name only.
            initialState={safeState(initialState)}
            savedUrl={savedUrl}
            limits={limits}
            texts={t}
            action={action}
          />
          {saved !== undefined && <ConnectionCard connection={saved.connection} texts={t.connection} refreshAction={saved.refreshAction} notice={connectionNotice} />}
          {saved !== undefined && saved.removed.length > 0 && (
            <InlineAlert tone="warn">
              <span>
                {t.removed}{" "}
                {saved.removed.map((name, i) => (
                  <span key={name}>
                    {i > 0 && ", "}
                    <code className={styles.path}>{name}</code>
                  </span>
                ))}
                {saved.removedMore !== undefined && saved.removedMore > 0 && <> {fill(t.removedMore, { count: String(saved.removedMore) })}</>}
              </span>
            </InlineAlert>
          )}
          <McpToolsCard tools={saved?.tools ?? []} unsaved={saved === undefined} texts={t} optionsAction={saved?.optionsAction} notice={toolsNotice} />
        </div>
        {saved !== undefined && (
          <div className={styles.side}>
            {supported.length > 0 && (
              <ToolTestPanel
                // A new list, or other examples, start the test over: no result of the old one.
                key={JSON.stringify(supported.map((tool) => [tool.remoteName, tool.exampleInput]))}
                texts={t.test}
                example={supported[0]?.exampleInput ?? "{}"}
                action={saved.testAction}
                initial={saved.initialTest}
                selector={{ label: t.test.tool, tools: supported.map((tool) => ({ remoteName: tool.remoteName, label: tool.exposedName, example: tool.exampleInput })) }}
              />
            )}
            <Card title={t.remove.title}>
              <div className={styles.stack}>
                <p className={styles.note}>{t.remove.help}</p>
                <div>
                  <ConfirmDialog
                    trigger={{ label: t.remove.trigger, variant: "danger" }}
                    title={fill(t.remove.dialogTitle, { name: saved.name })}
                    description={t.remove.dialogDescription}
                    confirmLabel={t.remove.confirm}
                    cancelLabel={t.remove.cancel}
                    destructive
                    action={saved.deleteAction}
                  />
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}

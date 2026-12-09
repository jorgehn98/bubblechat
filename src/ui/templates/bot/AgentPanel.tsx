import Link from "next/link";

import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { Icon } from "../../icons/Icon";
import { Col, Grid } from "../../layout/Grid";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import type { BotStatus } from "../bots/BotsListTemplate";
import { SubmitButton } from "../SubmitButton";
import { AgentFields } from "./AgentFields";
import type { AgentFieldsTexts, AgentValues } from "./AgentFields";
import styles from "./bot.module.css";

/** The built-in tools the agent gets from each core (stage-02 §5). */
export type BuiltinToolKey = "knowledge" | "catalogue" | "leads";

/**
 * active: offered to the model. off: switched off for this bot. empty:
 * switched on but with nothing to use yet (no ready document, no row).
 */
export type BuiltinToolState = "active" | "off" | "empty";

export type BuiltinTool = {
  key: BuiltinToolKey;
  state: BuiltinToolState;
  /** One preformatted line, e.g. "4 documentos listos" or "Ningún documento listo todavía". */
  reason: string;
  /** The screen where it is switched on and filled. */
  href: string;
};

export type BuiltinToolsTexts = {
  title: string;
  meta?: string;
  names: Record<BuiltinToolKey, string>;
  states: Record<BuiltinToolState, string>;
};

const TOOL_TONE = { active: "ok", off: "neutral", empty: "warn" } as const;

/** active: offered to the model. off: switched off. error: the last real call failed. */
export type WebhookToolState = "active" | "off" | "error";

export type WebhookToolRow = {
  id: string;
  name: string;
  /** Preformatted, e.g. "POST · hooks.example.com". */
  summary: string;
  state: WebhookToolState;
  /** Preformatted: what failed last and when. Only when the tool has a last error. */
  error?: string;
  /** The webhook's editor. */
  href: string;
};

export type WebhooksTexts = {
  title: string;
  meta?: string;
  add: string;
  empty: string;
  states: Record<WebhookToolState, string>;
};

const WEBHOOK_TONE = { active: "ok", off: "neutral", error: "warn" } as const;

/** active: offered to the model. off: the server is switched off. error: its last call or listing failed. changed: tools to approve again. */
export type McpServerState = "active" | "off" | "error" | "changed";

export type McpServerRow = {
  id: string;
  /** The server's prefix, shown as its name. */
  prefix: string;
  /** Preformatted, e.g. "crm.example.com · protocolo 2026-07-28". */
  summary: string;
  state: McpServerState;
  /** Tools that changed and wait for the admin; the "changed" pill says how many. */
  changedCount: number;
  /** Preformatted, e.g. "3 de 8 herramientas activas". */
  tools: string;
  /** Preformatted: what failed last and when. Only when the server has a last error. */
  error?: string;
  /** The server's screen. */
  href: string;
};

export type McpServersTexts = {
  title: string;
  meta?: string;
  add: string;
  /** Shown instead of the add button when the bot has the most servers. */
  full: string;
  empty: string;
  /** "changed" carries `{count}`. */
  states: Record<McpServerState, string>;
};

const MCP_TONE = { active: "ok", off: "neutral", error: "warn", changed: "warn" } as const;

export type AgentPanelTexts = AgentFieldsTexts & {
  title: string;
  meta?: string;
  save: string;
  saving: string;
  state: {
    title: string;
    active: string;
    paused: string;
    pause: string;
    pauseTitle: string;
    pauseDescription: string;
    pauseConfirm: string;
    cancel: string;
    resume: string;
  };
  status: Record<BotStatus, string>;
  tools: BuiltinToolsTexts;
  /** Needed with `webhooks`. */
  webhooks?: WebhooksTexts;
  /** Needed with `mcpServers`. */
  mcp?: McpServersTexts;
};

export type AgentPanelProps = {
  values: AgentValues;
  models: Array<{ id: string; label: string }>;
  status: BotStatus;
  /** Saves prompt, model, fallbacks and ZDR (fields systemPrompt, model, fallbackModels[], zdr). */
  action: FormAction;
  pauseAction: FormAction;
  resumeAction: FormAction;
  /** Server-side errors by field name. */
  errors?: { systemPrompt?: string; model?: string; fallbackModels?: string };
  /** A failure that is not about one field. */
  formError?: string;
  /** Result of the last save, pause or resume. */
  notice?: { tone: "success" | "danger"; text: string };
  /** The built-in tools summary, in the side column. */
  tools?: BuiltinTool[];
  /** The bot's webhook tools, below the built-in ones (admin only; T32). */
  webhooks?: { items: WebhookToolRow[]; addHref: string };
  /** The bot's MCP servers, below the webhooks (admin only). `addHref` is absent when the bot has the most servers. */
  mcpServers?: { items: McpServerRow[]; addHref?: string };
  texts: AgentPanelTexts;
};

/** The Agente tab: prompt, models and data policy; the status lives beside it. */
export function AgentPanel({
  values,
  models,
  status,
  action,
  pauseAction,
  resumeAction,
  errors,
  formError,
  notice,
  tools,
  webhooks,
  mcpServers,
  texts,
}: AgentPanelProps) {
  const s = texts.state;
  return (
    <Grid>
      <Col>
        <form action={action} className={styles.form}>
          <Card
            title={texts.title}
            aside={texts.meta}
            footer={
              <>
                <span />
                <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
              </>
            }
          >
            <div className={styles.fields}>
              {notice && (
                // InlineAlert's role prop, not a DOM element that could be an <output>.
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                <InlineAlert tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
                  {notice.text}
                </InlineAlert>
              )}
              {formError !== undefined && (
                <InlineAlert tone="danger" role="alert">
                  {formError}
                </InlineAlert>
              )}
              <AgentFields values={values} models={models} errors={errors} texts={texts} />
            </div>
          </Card>
        </form>
      </Col>
      <Col>
        <Card
          title={s.title}
          aside={<StatusPill tone={status === "active" ? "ok" : "neutral"}>{texts.status[status]}</StatusPill>}
        >
          <div className={styles.state}>
            <p>{status === "active" ? s.active : s.paused}</p>
            {status === "active" ? (
              <ConfirmDialog
                trigger={{ label: s.pause }}
                title={s.pauseTitle}
                description={s.pauseDescription}
                confirmLabel={s.pauseConfirm}
                cancelLabel={s.cancel}
                action={pauseAction}
              />
            ) : (
              <form action={resumeAction}>
                <Button type="submit">{s.resume}</Button>
              </form>
            )}
          </div>
        </Card>
        {tools !== undefined && tools.length > 0 && (
          <Card title={texts.tools.title} aside={texts.tools.meta} flush>
            <ul className={styles.tools}>
              {tools.map((tool) => (
                <li key={tool.key}>
                  <span className={styles.toolHead}>
                    <Link href={tool.href} className={styles.link}>
                      {texts.tools.names[tool.key]}
                    </Link>
                    <span className={styles.toolEnd}>
                      <StatusPill tone={TOOL_TONE[tool.state]}>{texts.tools.states[tool.state]}</StatusPill>
                      {/* The row is a link (its name's box covers it): the chevron says so. */}
                      <Icon name="chevron-right" size="sm" className={styles.go} />
                    </span>
                  </span>
                  <span className={styles.reason}>{tool.reason}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {webhooks !== undefined && texts.webhooks !== undefined && (
          <Card
            title={texts.webhooks.title}
            aside={texts.webhooks.meta}
            flush
            footer={
              <Button variant="ink" href={webhooks.addHref} icon="plus">
                {texts.webhooks.add}
              </Button>
            }
          >
            {webhooks.items.length === 0 ? (
              <EmptyState>{texts.webhooks.empty}</EmptyState>
            ) : (
              <ul className={styles.tools}>
                {webhooks.items.map((tool) => (
                  <li key={tool.id}>
                    <span className={styles.toolHead}>
                      <Link href={tool.href} className={styles.link}>
                        {tool.name}
                      </Link>
                      <StatusPill tone={WEBHOOK_TONE[tool.state]}>{texts.webhooks?.states[tool.state]}</StatusPill>
                    </span>
                    <span className={styles.reason}>{tool.summary}</span>
                    {tool.error !== undefined && <span className={styles.reason}>{tool.error}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {mcpServers !== undefined && texts.mcp !== undefined && (
          <Card
            title={texts.mcp.title}
            aside={texts.mcp.meta}
            flush
            footer={
              mcpServers.addHref === undefined ? (
                <span className={styles.reason}>{texts.mcp.full}</span>
              ) : (
                <Button variant="ink" href={mcpServers.addHref} icon="plus">
                  {texts.mcp.add}
                </Button>
              )
            }
          >
            {mcpServers.items.length === 0 ? (
              <EmptyState>{texts.mcp.empty}</EmptyState>
            ) : (
              <ul className={styles.tools}>
                {mcpServers.items.map((server) => (
                  <li key={server.id}>
                    <span className={styles.toolHead}>
                      <Link href={server.href} className={styles.link}>
                        {server.prefix}
                      </Link>
                      <StatusPill tone={MCP_TONE[server.state]}>
                        {fill(texts.mcp?.states[server.state] ?? "", { count: String(server.changedCount) })}
                      </StatusPill>
                    </span>
                    <span className={styles.reason}>{server.summary}</span>
                    <span className={styles.reason}>{server.tools}</span>
                    {server.error !== undefined && <span className={styles.reason}>{server.error}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </Col>
    </Grid>
  );
}

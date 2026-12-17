import Link from "next/link";
import { Fragment } from "react";

import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { EmptyState } from "../../feedback/EmptyState";
import { StatusSlot } from "../../feedback/StatusSlot";
import { StatusPill } from "../../feedback/StatusPill";
import { Icon } from "../../icons/Icon";
import { Col, Grid } from "../../layout/Grid";
import type { FormAction } from "../form-action";
import type { BotStatus } from "../bots/BotsListTemplate";
import { SubmitButton } from "../SubmitButton";
import { AgentFields } from "./AgentFields";
import type { AgentFieldsTexts, AgentValues } from "./AgentFields";
import { AgentImages } from "./AgentImages";
import type { AgentImagesTexts, AgentImagesValues } from "./AgentImages";
import { AgentLimits } from "./AgentLimits";
import type { AgentLimitErrors, AgentLimitsTexts, AgentLimitValues } from "./AgentLimits";
import { AgentProvider } from "./AgentProvider";
import type { AgentProviderTexts, AgentProviderValues } from "./AgentProvider";
import styles from "./bot.module.css";

/** The built-in tools the agent gets from each core. */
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

/** active: offered to the model. off: switched off. error: the last refresh of its tools failed. down: the agent stopped offering its tools after repeated failures. */
export type McpServerState = "active" | "off" | "error" | "down";

export type McpServerRow = {
  id: string;
  /** The prefix the model sees its tools under (`alameda`), or the server's name. */
  name: string;
  /** Preformatted, e.g. "mcp.example.com · 3 de 7 herramientas activas". */
  summary: string;
  state: McpServerState;
  /** Preformatted: what failed last and when. Only when the last refresh failed. */
  error?: string;
  /** The server's screen. */
  href: string;
};

export type McpServersTexts = {
  title: string;
  meta?: string;
  add: string;
  empty: string;
  states: Record<McpServerState, string>;
};

const MCP_TONE = { active: "ok", off: "neutral", error: "warn", down: "danger" } as const;

type ExternalTool<S extends string> = { id: string; name: string; summary: string; state: S; error?: string; href: string };

/** A card of the bot's own tools (webhooks, MCP servers): a row each with its state and last error, and the add link. Admin only. */
function ExternalToolsCard<S extends string>({
  texts,
  items,
  addHref,
  tones,
}: {
  texts: { title: string; meta?: string; add: string; empty: string; states: Record<S, string> };
  items: Array<ExternalTool<S>>;
  addHref?: string;
  tones: Record<S, "ok" | "warn" | "danger" | "neutral">;
}) {
  return (
    <Card
      title={texts.title}
      aside={texts.meta}
      flush
      footer={
        addHref !== undefined && (
          <Button variant="ink" href={addHref} icon="plus">
            {texts.add}
          </Button>
        )
      }
    >
      {items.length === 0 ? (
        <EmptyState>{texts.empty}</EmptyState>
      ) : (
        <ul className={styles.tools}>
          {items.map((tool) => (
            <li key={tool.id}>
              <span className={styles.toolHead}>
                <Link href={tool.href} className={styles.link}>
                  {tool.name}
                </Link>
                <StatusPill tone={tones[tool.state]}>{texts.states[tool.state]}</StatusPill>
              </span>
              <span className={styles.reason}>{tool.summary}</span>
              {tool.error !== undefined && <span className={styles.reason}>{tool.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export type AgentPanelTexts = AgentFieldsTexts & AgentProviderTexts & AgentImagesTexts & AgentLimitsTexts & {
  title: string;
  meta?: string;
  /** The link to this bot's version history (BOT-D16), shown in the card's footer. */
  versionsLink?: string;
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
  mcpServers?: McpServersTexts;
};

export type AgentPanelProps = {
  values: AgentValues & AgentProviderValues & AgentImagesValues & AgentLimitValues;
  /** The bot's version history; only the admin gets it. */
  versionsHref?: string;
  /** The list of models the admin looks an id up in; opens in a new tab. */
  modelsUrl: string;
  /** The OpenRouter page of the saved model's providers; opens in a new tab. */
  providersUrl: string;
  status: BotStatus;
  /** Saves prompt, model, fallbacks, ZDR, provider, picture hosts and the optional settings (fields systemPrompt, model, fallbackModels[], zdr, provider, providerMode, imageHosts, reasoningEffort, maxOutputTokens, turnTimeoutSeconds, toolTimeoutSeconds, maxSteps, maxToolCalls, historyMessages). */
  action: FormAction;
  pauseAction: FormAction;
  resumeAction: FormAction;
  /** Server-side errors by field name. */
  errors?: { systemPrompt?: string; model?: string; fallbackModels?: string; provider?: string; imageHosts?: string } & AgentLimitErrors;
  /** A failure that is not about one field. */
  formError?: string;
  /** Result of the last save, pause or resume. */
  notice?: { tone: "success" | "danger"; text: string };
  /** The built-in tools summary, in the side column. */
  tools?: BuiltinTool[];
  /** The bot's webhook tools, below the built-in ones (admin only). */
  webhooks?: { items: WebhookToolRow[]; addHref: string };
  /** The bot's MCP servers, below the webhooks (admin only). */
  /** `addHref` is absent when the bot already has the most servers. */
  mcpServers?: { items: McpServerRow[]; addHref?: string };
  /** Changes with every save: the uncontrolled fields mount again with the values the result carries. */
  formKey?: number;
  texts: AgentPanelTexts;
};

/** The Agente tab: prompt, models and data policy; the status lives beside it. */
export function AgentPanel({
  values,
  versionsHref,
  modelsUrl,
  providersUrl,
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
  formKey,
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
                {versionsHref !== undefined && texts.versionsLink !== undefined ? (
                  <Button variant="ink" href={versionsHref} iconEnd="arrow">
                    {texts.versionsLink}
                  </Button>
                ) : (
                  <span />
                )}
                <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
              </>
            }
          >
            <div className={styles.fields}>
              <StatusSlot tone={notice?.tone}>{notice?.text}</StatusSlot>
              <StatusSlot tone="danger">{formError}</StatusSlot>
              {/* One key for both: the uncontrolled fields mount again together with the saved values. */}
              <Fragment key={formKey}>
                <AgentFields values={values} modelsUrl={modelsUrl} errors={errors} texts={texts} />
                <AgentProvider values={values} providersUrl={providersUrl} error={errors?.provider} texts={texts} />
                <AgentImages values={values} error={errors?.imageHosts} texts={texts} />
                <AgentLimits values={values} errors={errors} texts={texts} />
              </Fragment>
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
          <ExternalToolsCard texts={texts.webhooks} items={webhooks.items} addHref={webhooks.addHref} tones={WEBHOOK_TONE} />
        )}
        {mcpServers !== undefined && texts.mcpServers !== undefined && (
          <ExternalToolsCard texts={texts.mcpServers} items={mcpServers.items} addHref={mcpServers.addHref} tones={MCP_TONE} />
        )}
      </Col>
    </Grid>
  );
}

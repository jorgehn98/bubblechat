import Link from "next/link";

import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { Coat } from "../../data/Coat";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { StatusPill } from "../../feedback/StatusPill";
import { PageHeader } from "../../layout/PageHeader";
import styles from "./bots.module.css";

export type BotStatus = "active" | "paused";

/** What a client user may see of a bot. */
export type BotRow = {
  id: string;
  name: string;
  /** The bot's page. */
  href: string;
  status: BotStatus;
  appearances: Array<{ id: string; name: string; coat: string }>;
  /** Preformatted by the platform i18n; null while there is no data (the dash). */
  conversations30d: string | null;
};

/** The admin also sees whose bot it is and its model. */
export type AdminBotRow = BotRow & {
  client: { name: string; coat: string };
  /** The spend cap, when the bot is at 80 % of it or more. */
  cap?: "near" | "reached";
  /** OpenRouter model id, e.g. "anthropic/claude-haiku-5-5". */
  model: string;
};

export type BotsListTexts = {
  title: string;
  subtitle?: string;
  /** Card title and meta above the table. */
  listTitle: string;
  listMeta?: string;
  newBot: string;
  columns: { bot: string; client: string; status: string; model: string; appearances: string; conversations30d: string };
  status: Record<BotStatus, string>;
  /** The badge next to the status of a bot near or at its spend cap. */
  cap: { near: string; reached: string };
  missing: string;
  /** When the list is empty: when it will fill up. */
  empty: string;
};

type Common = { loading?: boolean; texts: BotsListTexts };

/**
 * "client" has no client or model column and no new-bot action, and its rows
 * cannot even carry a model: the type keeps admin-only data out of a client page.
 */
export type BotsListTemplateProps = Common &
  ({ scope: "admin"; bots: AdminBotRow[]; newBotHref?: string } | { scope: "client"; bots: BotRow[] });

const MAX_COATS = 3;

/** Bots of the instance (admin) or of one client (client user). */
export function BotsListTemplate(props: BotsListTemplateProps) {
  const { loading = false, texts } = props;

  const name: Column<BotRow> = {
    key: "bot",
    header: texts.columns.bot,
    emphasis: true,
    skeleton: "12ch",
    render: (bot) => (
      <Link href={bot.href} className={styles.name}>
        {bot.name}
      </Link>
    ),
  };
  const status: Column<BotRow> = {
    key: "status",
    header: texts.columns.status,
    skeleton: "8ch",
    render: (bot) => <StatusPill tone={bot.status === "active" ? "ok" : "neutral"}>{texts.status[bot.status]}</StatusPill>,
  };
  const adminStatus: Column<AdminBotRow> = {
    ...status,
    render: (bot) => (
      <span className={styles.states}>
        <StatusPill tone={bot.status === "active" ? "ok" : "neutral"}>{texts.status[bot.status]}</StatusPill>
        {bot.cap !== undefined && <StatusPill tone={bot.cap === "near" ? "warn" : "danger"}>{texts.cap[bot.cap]}</StatusPill>}
      </span>
    ),
  };
  const appearances: Column<BotRow> = {
    key: "appearances",
    header: texts.columns.appearances,
    skeleton: "6ch",
    render: (bot) => {
      if (bot.appearances.length === 0) return null;
      const extra = bot.appearances.length - MAX_COATS;
      return (
        <span className={styles.coats}>
          {bot.appearances.slice(0, MAX_COATS).map((a) => (
            <Coat key={a.id} color={a.coat} />
          ))}
          {extra > 0 && <span aria-hidden="true">+{extra}</span>}
          <span className="bc-sr-only">{bot.appearances.map((a) => a.name).join(", ")}</span>
        </span>
      );
    },
  };
  const conversations: Column<BotRow> = {
    key: "conversations30d", // gitleaks:allow (a column key, not a secret)
    header: texts.columns.conversations30d,
    numeric: true,
    render: (bot) => bot.conversations30d,
  };
  const client: Column<AdminBotRow> = {
    key: "client",
    header: texts.columns.client,
    skeleton: "18ch",
    render: (bot) => (
      <span className={styles.client}>
        <Coat color={bot.client.coat} />
        {bot.client.name}
      </span>
    ),
  };
  const model: Column<AdminBotRow> = {
    key: "model",
    header: texts.columns.model,
    skeleton: "22ch",
    render: (bot) => <span className={styles.model}>{bot.model}</span>,
  };

  const shared = {
    caption: texts.listTitle,
    captionHidden: true,
    rowKey: (bot: BotRow) => bot.id,
    loading,
    loadingRows: 3,
    missingLabel: texts.missing,
    empty: <EmptyState>{texts.empty}</EmptyState>,
  };

  return (
    <>
      <PageHeader
        title={texts.title}
        subtitle={texts.subtitle}
        aside={
          props.scope === "admin" && props.newBotHref !== undefined ? (
            <Button href={props.newBotHref} icon="plus">
              {texts.newBot}
            </Button>
          ) : undefined
        }
      />
      <Card title={texts.listTitle} aside={texts.listMeta} flush busy={loading || undefined}>
        {props.scope === "admin" ? (
          <Table {...shared} columns={[name, client, adminStatus, model, appearances, conversations]} rows={props.bots} />
        ) : (
          <Table {...shared} columns={[name, status, appearances, conversations]} rows={props.bots} />
        )}
      </Card>
    </>
  );
}

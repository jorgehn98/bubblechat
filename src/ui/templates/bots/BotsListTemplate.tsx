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

export type BotRow = {
  id: string;
  name: string;
  /** The bot's page. */
  href: string;
  /** Rendered only in the admin scope. */
  client?: { name: string; coat: string };
  status: BotStatus;
  /** OpenRouter model id, e.g. "anthropic/claude-haiku-5-5". */
  model: string;
  appearances: Array<{ name: string; coat: string }>;
  conversations30d: number;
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
  missing: string;
  /** When the list is empty: when it will fill up. */
  empty: string;
};

export type BotsListTemplateProps = {
  /** "client" hides the client column and the new-bot action. */
  scope: "admin" | "client";
  bots: BotRow[];
  loading?: boolean;
  /** Admin only. */
  newBotHref?: string;
  texts: BotsListTexts;
};

const MAX_COATS = 3;

/** Bots of the instance (admin) or of one client (client user). */
export function BotsListTemplate({ scope, bots, loading = false, newBotHref, texts }: BotsListTemplateProps) {
  const admin = scope === "admin";
  const newBot =
    admin && newBotHref !== undefined ? (
      <Button href={newBotHref} icon="plus">
        {texts.newBot}
      </Button>
    ) : undefined;

  const columns: Array<Column<BotRow>> = [
    {
      key: "bot",
      header: texts.columns.bot,
      emphasis: true,
      skeleton: "12ch",
      render: (bot) => (
        <Link href={bot.href} className={styles.name}>
          {bot.name}
        </Link>
      ),
    },
    ...(admin
      ? [
          {
            key: "client",
            header: texts.columns.client,
            skeleton: "18ch",
            render: (bot: BotRow) =>
              bot.client && (
                <span className={styles.client}>
                  <Coat color={bot.client.coat} />
                  {bot.client.name}
                </span>
              ),
          } satisfies Column<BotRow>,
        ]
      : []),
    {
      key: "status",
      header: texts.columns.status,
      skeleton: "8ch",
      render: (bot) => (
        <StatusPill tone={bot.status === "active" ? "ok" : "neutral"}>{texts.status[bot.status]}</StatusPill>
      ),
    },
    {
      key: "model",
      header: texts.columns.model,
      skeleton: "22ch",
      render: (bot) => <span className={styles.model}>{bot.model}</span>,
    },
    {
      key: "appearances",
      header: texts.columns.appearances,
      skeleton: "6ch",
      render: (bot) => {
        if (bot.appearances.length === 0) return null;
        const extra = bot.appearances.length - MAX_COATS;
        return (
          <span className={styles.coats}>
            {bot.appearances.slice(0, MAX_COATS).map((a) => (
              <Coat key={a.name} color={a.coat} />
            ))}
            {extra > 0 && <span aria-hidden="true">+{extra}</span>}
            <span className="bc-sr-only">{bot.appearances.map((a) => a.name).join(", ")}</span>
          </span>
        );
      },
    },
    {
      key: "conversations30d",
      header: texts.columns.conversations30d,
      numeric: true,
      render: (bot) => bot.conversations30d,
    },
  ];

  return (
    <>
      <PageHeader title={texts.title} subtitle={texts.subtitle} aside={newBot} />
      <Card title={texts.listTitle} aside={texts.listMeta} flush busy={loading || undefined}>
        <Table
          caption={texts.listTitle}
          captionHidden
          columns={columns}
          rows={bots}
          rowKey={(bot) => bot.id}
          loading={loading}
          loadingRows={3}
          missingLabel={texts.missing}
          empty={<EmptyState>{texts.empty}</EmptyState>}
        />
      </Card>
    </>
  );
}

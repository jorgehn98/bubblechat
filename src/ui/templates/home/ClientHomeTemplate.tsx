import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { Coat } from "../../data/Coat";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Col, Grid } from "../../layout/Grid";
import { PageHeader } from "../../layout/PageHeader";
import styles from "./home.module.css";
import { MonthKpis } from "./MonthKpis";
import type { MonthKpisProps } from "./MonthKpis";
import { MonthUsageCard } from "./MonthUsageCard";
import type { MonthUsageProps } from "./MonthUsageCard";

export type ClientHomeBot = {
  id: string;
  name: string;
  /** The bot's page. */
  href: string;
  /** The coats of its appearances; the row shows the first few and counts the rest. */
  appearances: Array<{ id: string; name: string; coat: string }>;
  /** The month's conversations, preformatted; null while there is no data (the dash). */
  conversations: string | null;
};

export type ClientHomeTexts = {
  bots: {
    title: string;
    meta?: string;
    columns: { bot: string; appearances: string; conversations: string };
    /** No bot yet: when it will show up. */
    empty: string;
    missing: string;
    retry: string;
  };
};

export type ClientHomeTemplateProps = {
  texts: ClientHomeTexts;
  /** The client's name: the title is the object, never a greeting. */
  name: string;
  coat: string;
  /** One line with data, preformatted: how many bots and which day of the month. */
  subtitle: string;
  /** Optional Finding (one per screen), with its primary action. */
  finding?: ReactNode;
  /** The month's figures, when there are any. The strip is the same one the admin's clients list uses. */
  kpis?: MonthKpisProps;
  bots: {
    rows: ClientHomeBot[];
    loading?: boolean;
    /** The list could not be read: what failed and when the last good data was; `rows` keep that data. */
    error?: { text: string; retryHref: string };
  };
  /** Month usage: total, forecast and previous months, with no breakdown (ADR 0013). */
  usage: MonthUsageProps;
};

const MAX_COATS = 3;

/** What a client user sees on arriving: the month's figures, their bots and what they have consumed. */
export function ClientHomeTemplate({ texts, name, coat, subtitle, finding, kpis, bots, usage }: ClientHomeTemplateProps) {
  const t = texts.bots;
  const columns: Array<Column<ClientHomeBot>> = [
    {
      key: "bot",
      header: t.columns.bot,
      emphasis: true,
      skeleton: "12ch",
      phone: "title",
      render: (b) => (
        <Link href={b.href} className={styles.name}>
          {b.name}
        </Link>
      ),
    },
    {
      key: "appearances",
      header: t.columns.appearances,
      skeleton: "6ch",
      render: (b) => {
        if (b.appearances.length === 0) return null;
        const extra = b.appearances.length - MAX_COATS;
        return (
          <span className={styles.coats}>
            {b.appearances.slice(0, MAX_COATS).map((a) => (
              <Coat key={a.id} color={a.coat} />
            ))}
            {extra > 0 && <span aria-hidden="true">+{extra}</span>}
            <span className="bc-sr-only">{b.appearances.map((a) => a.name).join(", ")}</span>
          </span>
        );
      },
    },
    { key: "conversations", header: t.columns.conversations, numeric: true, skeleton: "3ch", phone: "side", render: (b) => b.conversations },
  ];

  const loading = bots.loading ?? false;
  const hasRows = bots.rows.length > 0;

  return (
    <>
      <PageHeader
        title={
          <span className={styles.named}>
            <Coat color={coat} size="lg" />
            {name}
          </span>
        }
        subtitle={subtitle}
      />
      {finding}
      {kpis && <MonthKpis {...kpis} />}
      <Grid>
        <Col>
          <Card title={t.title} aside={loading ? undefined : t.meta} flush busy={loading}>
            {bots.error && (
              <div className={styles.pad}>
                <InlineAlert
                  action={
                    <Button size="sm" href={bots.error.retryHref} icon="refresh">
                      {t.retry}
                    </Button>
                  }
                >
                  {bots.error.text}
                </InlineAlert>
              </div>
            )}
            {(hasRows || loading || !bots.error) && (
              <Table
                caption={t.title}
                captionHidden
                columns={columns}
                rows={bots.rows}
                rowKey={(b) => b.id}
                loading={loading}
                loadingRows={2}
                empty={<EmptyState>{t.empty}</EmptyState>}
                missingLabel={t.missing}
              />
            )}
          </Card>
        </Col>
        <Col>
          <MonthUsageCard {...usage} />
        </Col>
      </Grid>
    </>
  );
}

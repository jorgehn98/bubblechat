import { Button } from "../../controls/Button";
import type { Column } from "../../data/Table";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { Icon } from "../../icons/Icon";
import { fill } from "../fill";
import type { MonthKpisProps } from "../home/MonthKpis";
import styles from "./clients.module.css";

/**
 * What makes a row's figures less than plain, as a short mark under the client's bots:
 * - no-source: the client has no infrastructure source; its Infra is a dash, not a 0 passed off as a real cost.
 * - unreconciled: includes days not yet reconciled with OpenRouter, so it is an estimate.
 * - instance-key: part of the AI ran on the instance's key, which the cost does not split by client.
 * - no-rate: there is no exchange rate yet; what depends on it is not made up.
 * - infra-uncovered: Railway was not read from the month's first day; the infrastructure is unknown, not 0.
 * - infra-unpriced: some infrastructure usage has no price; what depends on it is not made up.
 * - no-history: the client is too new for a forecast; the month so far is not passed off as one.
 * - archived: the client is archived; the money view has no status column to say it.
 */
export type ClientMark = "no-source" | "unreconciled" | "instance-key" | "no-rate" | "infra-uncovered" | "infra-unpriced" | "no-history" | "archived";

/** The month's money of one client, all preformatted; null while a figure cannot be had (the dash). */
export type ClientMoney = {
  conversations: string | null;
  fee: string | null;
  infra: string | null;
  /** The AI at OpenRouter's cost, without its commission. */
  ai: string | null;
  /** The margin as a percentage, e.g. "20 %". */
  margin: string | null;
  /** Total so far this month, the figure that answers the screen. */
  today: string | null;
  forecast: string | null;
  /** `text` is the pill ("3 errores") when `count` > 0, and "0" otherwise; null while there is no count (the dash). */
  errors: { count: number; text: string } | null;
  marks: ClientMark[];
};

export type BillingTexts = {
  columns: {
    bots: string;
    conversations: string;
    fee: string;
    infra: string;
    ai: string;
    margin: string;
    today: string;
    forecast: string;
    errors: string;
  };
  total: string;
  marks: Record<ClientMark, string>;
  /** The formula of ADR 0013 with a `{commission}` placeholder (the factor, e.g. "1,055"). */
  formula: string;
};

export type BillingNotice = {
  tone: "info" | "warn" | "danger";
  /** What is wrong, and when the last good data was, if it failed to refresh. */
  text: string;
  action?: { label: string; href: string };
};

export type ClientsBilling = {
  texts: BillingTexts;
  /** "Diciembre hasta hoy": what the instance bills, what it costs and what it earns. */
  kpis: MonthKpisProps;
  /** The factor applied to the AI at cost, preformatted: "1,055". */
  commission: string;
  /** How fresh each source is: OpenRouter reconciled up to, Railway read, ECB rate of. */
  freshness: string[];
  /** The total row, by column; null leaves it out. */
  total: {
    /** Says what the row adds up when it is more than the rows listed; `texts.total` without it. */
    label?: string;
    bots: string;
    conversations: string;
    fee: string | null;
    infra: string | null;
    ai: string | null;
    today: string | null;
    forecast: string | null;
    errors: string | null;
  } | null;
  /** Railway disconnected, days not reconciled, no exchange rate, or a refresh that failed: above the table. */
  notices?: BillingNotice[];
};

/** What the columns read of a row: `ClientRow` has it (the list imports this file, so it cannot be imported back). */
export type BillingRow = { bots: string[] | null; botsMore?: number; money?: ClientMoney };

function figure<Row extends BillingRow>(key: string, header: string, pick: (m: ClientMoney) => string | null, emphasis = false): Column<Row> {
  return {
    key,
    header,
    numeric: true,
    emphasis,
    skeleton: "6ch",
    render: (c) => (c.money === undefined ? null : pick(c.money)),
  };
}

/** The columns after the client's, in the order of DESIGN §7. */
export function billingColumns<Row extends BillingRow>(texts: BillingTexts): Array<Column<Row>> {
  return [
    { key: "bots", header: texts.columns.bots, numeric: true, skeleton: "2ch", render: (c) => (c.bots === null ? null : c.bots.length + (c.botsMore ?? 0)) },
    figure("conversations", texts.columns.conversations, (m) => m.conversations),
    figure("fee", texts.columns.fee, (m) => m.fee),
    figure("infra", texts.columns.infra, (m) => m.infra),
    figure("ai", texts.columns.ai, (m) => m.ai),
    figure("margin", texts.columns.margin, (m) => m.margin),
    figure("today", texts.columns.today, (m) => m.today, true),
    figure("forecast", texts.columns.forecast, (m) => m.forecast),
    {
      key: "errors",
      header: texts.columns.errors,
      skeleton: "8ch",
      render: (c) => {
        if (c.money?.errors == null) return null;
        const { count, text } = c.money.errors;
        return count > 0 ? <StatusPill tone="danger">{text}</StatusPill> : <span className={styles.zero}>{text}</span>;
      },
    },
  ];
}

export function billingTotal(billing: ClientsBilling): Partial<Record<string, string | null>> | undefined {
  const t = billing.total;
  if (t === null) return undefined;
  const { label, ...figures } = t;
  return { client: label ?? billing.texts.total, ...figures };
}

/** Inside the table's card, above the rows. */
export function BillingNotices({ notices }: { notices: BillingNotice[] }) {
  if (notices.length === 0) return null;
  return (
    <div className={styles.notices}>
      {notices.map((n) => (
        <InlineAlert
          key={n.text}
          tone={n.tone}
          action={
            n.action && (
              <Button size="sm" href={n.action.href}>
                {n.action.label}
              </Button>
            )
          }
        >
          {n.text}
        </InlineAlert>
      ))}
    </div>
  );
}

/** The formula and how fresh each source is, in the table's footer. */
export function BillingFooter({ billing }: { billing: ClientsBilling }) {
  return (
    <div className={styles.billingFooter}>
      <p>{fill(billing.texts.formula, { commission: billing.commission })}</p>
      <p className={styles.freshness}>
        <Icon name="refresh" size="sm" />
        <span>{billing.freshness.join(" · ")}</span>
      </p>
    </div>
  );
}

import { botSpendCap, clientAccount } from "@/cores/models";
import { botsOfClients, getBot } from "@/cores/bots";
import { getClient } from "@/cores/clients";
import { safeErrorCode } from "@/platform/db";
import type { AdminScope } from "@/platform/domain";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import { compare, div, formatMoney } from "@/platform/money";
import { fill } from "@/ui/templates/fill";
import type { ActionFindingProps } from "@/ui/templates/home/ActionFinding";
import type { ErrorsFindingProps } from "@/ui/templates/home/ErrorsFinding";

import { activityHref } from "../activity/_query";
import { recentErrorsText, type RecentErrors } from "../activity/_recent-errors";
import { spendAnomalies, type SpendAnomaly } from "./anomalies";
import { addDays } from "./format";

export type AdminFinding = { kind: "action"; props: ActionFindingProps } | { kind: "errors"; props: ErrorsFindingProps };

/** The most clients one grouped read of their bots takes, and the most bots of each. */
const MAX_CLIENTS = 200;
const BOTS_PER_CLIENT = 100;
/** Bots asked for their cap, at most: there is no grouped read of the caps, so each one is a query. */
const MAX_CAP_READS = 100;
/** Reads in flight at once: a courtesy must not take the database's connections from the pages. */
const BATCH = 3;
/** Bots named in the uncapped sentence; the rest are only counted. */
const NAMED = 3;

async function inBatches<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += BATCH) results.push(...(await Promise.all(items.slice(i, i + BATCH).map(run))));
  return results;
}

/** How many times its average a bot spent, with one decimal, or null without an average to compare with. */
const ratioOf = (row: SpendAnomaly): string | null => (compare(row.baselineUsd, "0") > 0 ? div(row.spentUsd, row.baselineUsd, 1) : null);

/** Today's before yesterday's, and within a day the furthest above its average. */
function worst(rows: SpendAnomaly[]): SpendAnomaly | undefined {
  return rows.toSorted((a, b) => b.day.localeCompare(a.day) || compare(ratioOf(b) ?? "0", ratioOf(a) ?? "0"))[0];
}

async function anomalyFinding(scope: AdminScope, locale: Locale, m: Messages, today: string): Promise<AdminFinding | null> {
  const since = addDays(today, -1);
  const row = worst((await spendAnomalies(scope, { since })).filter((anomaly) => anomaly.day >= since));
  if (row === undefined) return null;
  const [bot, client] = await Promise.all([getBot(scope, row.botId), getClient(scope, row.clientId)]);
  if (bot === null || client === null) return null;
  const t = m.clients.billing.findings.anomaly;
  const ratio = ratioOf(row);
  const sentence = row.day === today ? (ratio === null ? t.todayNoBase : t.today) : ratio === null ? t.yesterdayNoBase : t.yesterday;
  return {
    kind: "action",
    props: {
      label: t.label,
      action: t.action,
      href: `/bots/${bot.id}`,
      text: fill(sentence, {
        bot: bot.name,
        client: client.name,
        amount: formatMoney(row.spentUsd, "USD", locale),
        ratio: ratio === null ? "" : new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(ratio as `${number}`),
      }),
    },
  };
}

/**
 * The active bots that spend on their client's own key and have no monthly cap. When there are more clients or
 * bots than it reads, the count it gives is a floor and the sentence says so.
 */
async function readUncapped(scope: AdminScope, locale: Locale, m: Messages, clientIds: readonly string[]): Promise<ActionFindingProps | null> {
  const groups = Object.entries(await botsOfClients(scope, { clientIds: clientIds.slice(0, MAX_CLIENTS), perClient: BOTS_PER_CLIENT }))
    .map(([clientId, group]) => ({ clientId, total: group.total, items: group.items, active: group.items.filter((bot) => bot.status === "active") }));
  // Only a client with an active bot needs its account read.
  const accounts = await inBatches(
    groups.filter((group) => group.active.length > 0),
    async (group) => ({ group, account: await clientAccount(scope, group.clientId) }),
  );
  const ownKey = accounts.filter(({ account }) => account.source !== "instance" && account.status === "ready").map(({ group }) => group);
  const bots = ownKey.flatMap((group) => group.active);
  const partial =
    clientIds.length > MAX_CLIENTS || bots.length > MAX_CAP_READS || groups.some((group) => group.total > group.items.length);
  const caps = await inBatches(bots.slice(0, MAX_CAP_READS), async (bot) => ({ bot, cap: await botSpendCap(scope, bot.id) }));
  const uncapped = caps.filter(({ cap }) => cap.monthlyUsd === null).map(({ bot }) => bot);
  const first = uncapped[0];
  if (first === undefined) return null;
  const t = m.clients.billing.findings.uncapped;
  const named = uncapped.slice(0, NAMED).map((bot) => bot.name);
  const names = uncapped.length > NAMED ? `${named.join(", ")}, …` : new Intl.ListFormat(locale, { type: "unit" }).format(named);
  return {
    label: t.label,
    action: t.action,
    href: `/bots/${first.id}?tab=settings`,
    text: fill(plural(locale, partial ? t.atLeast : t, uncapped.length), { names }),
  };
}

/** A finding is a courtesy: a failed read leaves the screen without it instead of breaking the page. */
async function quietly<T>(read: Promise<T | null>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    console.error(`Reading a finding failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/**
 * The finding of the admin's screen that cannot wait: a bot spending far above its average, else the errors of
 * the last 24 hours. With neither, the screen shows `uncappedFinding`, which is slower and comes after.
 */
export async function adminFinding(
  scope: AdminScope,
  { locale, m, today, errors }: { locale: Locale; m: Messages; today: string; errors: RecentErrors | null },
): Promise<AdminFinding | null> {
  const anomaly = await quietly(anomalyFinding(scope, locale, m, today));
  if (anomaly !== null) return anomaly;
  if (errors === null || errors.count === 0) return null;
  return {
    kind: "errors",
    props: {
      count: errors.count,
      text: recentErrorsText(locale, m.activity.finding, errors),
      label: m.activity.finding.label,
      action: m.activity.finding.action,
      href: activityHref({ tab: "events", level: "error" }),
    },
  };
}

/** Bots with their own key and no cap, or null. */
export function uncappedFinding(
  scope: AdminScope,
  { locale, m, activeClientIds }: { locale: Locale; m: Messages; activeClientIds: () => Promise<string[]> },
): Promise<ActionFindingProps | null> {
  return quietly(activeClientIds().then((ids) => readUncapped(scope, locale, m, ids)));
}

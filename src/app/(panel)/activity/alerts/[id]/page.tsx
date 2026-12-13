import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getAlert } from "@/cores/alerts";
import { getBot } from "@/cores/bots";
import { getClient } from "@/cores/clients";
import { dictionary } from "@/platform/i18n";
import { AlertDetailTemplate, type AlertTime } from "@/ui/templates/activity/AlertDetailTemplate";

import { requireAdmin } from "../../../_auth/access";
import { PanelShell } from "../../../_shell/PanelShell";
import { timeFormat } from "../../_rows";
import { ALERTS_HREF, executionLink } from "./_view";
import { deleteAlertAction } from "./actions";

type Params = { params: Promise<{ id: string }> };

// The tab's title is not the alert's: free text an outside system sent stays out of the browser's history and tabs.
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const [{ scope }, { id }] = await Promise.all([requireAdmin(), params]);
  // Without the alert the page answers 404; a missing title in the streamed metadata would empty the 404's own.
  if ((await getAlert(scope, id)) === null) notFound();
  return { title: dictionary(await getLocale()).activity.alerts.detail.title };
}

/** One alert of the operator's automations. Admin only: a client user gets a 404, as for Activity. */
export default async function AlertPage({ params }: Params) {
  const signed = await requireAdmin();
  const { id } = await params;
  const { scope } = signed;
  const alert = await getAlert(scope, id);
  if (alert === null) notFound();
  const [client, bot, locale] = await Promise.all([
    getClient(scope, alert.clientId),
    alert.botId === null ? null : getBot(scope, alert.botId),
    getLocale(),
  ]);
  const a = dictionary(locale).activity;
  const time = timeFormat(locale);
  const at = (date: Date): AlertTime => ({ text: time.format(date), dateTime: date.toISOString() });

  return (
    <PanelShell signed={signed} section="activity" path={`/activity/alerts/${alert.id}`}>
      <AlertDetailTemplate
        title={alert.title}
        source={alert.source}
        detail={alert.detail}
        level={alert.level}
        client={client === null ? { name: alert.clientId } : { name: client.name, href: `/clients/${client.id}` }}
        // Deleting a bot deletes its alerts (ALR-D6): a missing bot here is one deleted between the two reads, shown by its id.
        bot={alert.botId === null ? null : bot === null ? { name: alert.botId } : { name: bot.name, href: `/bots/${bot.id}` }}
        occurrences={new Intl.NumberFormat(locale).format(alert.occurrences)}
        firstReceived={at(alert.receivedAt)}
        lastReceived={at(alert.lastReceivedAt)}
        declaredAt={alert.declaredAt === null ? null : at(alert.declaredAt)}
        url={executionLink(alert.url)}
        backHref={ALERTS_HREF}
        deleteAction={deleteAlertAction.bind(null, alert.id)}
        texts={{ ...a.alerts.detail, levels: a.levels, missing: a.missing }}
      />
    </PanelShell>
  );
}
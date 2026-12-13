import type { AlertKey } from "@/cores/alerts";
import type { Locale } from "@/platform/i18n";
import type { AlertsTabProps } from "@/ui/templates/client/AlertsTab";

import { ago, mediumDate } from "../../_billing/format";

/** The full guide: fields, answers, grouping and the n8n node, in the project's repository. */
export const ALERTS_GUIDE_URL = "https://github.com/jorgehn98/bubblechat/blob/main/docs/guides/alerts.md";

/** A body the endpoint accepts, with made-up values; the guide has the n8n expression that builds one. */
export const ALERT_EXAMPLE = JSON.stringify(
  {
    level: "error",
    source: "n8n · Orders",
    title: 'Node "Read sheet" failed',
    detail: "The sheet could not be read: permission denied",
    url: "https://n8n.example.com/workflow/12/executions/345",
  },
  null,
  2,
);

/** The key as the tab shows it: its prefix and dates, never the key or its hash (the core gives neither). */
export function alertKeyView(locale: Locale, key: AlertKey | null, now: Date): AlertsTabProps["alertKey"] {
  if (key === null) return null;
  return {
    status: key.status,
    prefix: key.prefix,
    created: mediumDate(locale, key.createdAt),
    lastReceived: key.lastReceivedAt === null ? null : ago(locale, key.lastReceivedAt, now),
    revoked: key.revokedAt === null ? null : mediumDate(locale, key.revokedAt),
  };
}
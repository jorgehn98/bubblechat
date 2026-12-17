import type { IngestKey } from "@/cores/ingest";
import type { Locale } from "@/platform/i18n";
import type { IngestTabProps } from "@/ui/templates/client/IngestTab";

import { ago, mediumDate } from "../../_billing/format";

/** The full guide: fields, answers, codes and the n8n examples, in the project's repository. */
export const INGEST_GUIDE_URL = "https://github.com/jorgehn98/bubblechat/blob/main/docs/guides/ingest-api.md";

/** The two ingest endpoints of the instance, from its public URL. */
export function ingestEndpoints(publicUrl: string): { documents: string; catalogue: string } {
  const base = publicUrl.replace(/\/+$/, "");
  return { documents: `${base}/api/ingest/documents`, catalogue: `${base}/api/ingest/catalogue` };
}

/** The key as the tab shows it: its prefix and dates, never the key or its hash (the core gives neither). */
export function ingestKeyView(locale: Locale, key: IngestKey | null, now: Date): IngestTabProps["ingestKey"] {
  if (key === null) return null;
  return {
    status: key.status,
    prefix: key.prefix,
    created: mediumDate(locale, key.createdAt),
    lastUsed: key.lastUsedAt === null ? null : ago(locale, key.lastUsedAt, now),
    revoked: key.revokedAt === null ? null : mediumDate(locale, key.revokedAt),
  };
}

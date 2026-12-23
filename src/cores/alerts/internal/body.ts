import { z } from "zod";

import type { EventLevel } from "@/platform/events";

/** What an alert may carry (ALR-D3), in characters after cleaning. */
export const ALERT_LIMITS = { source: 100, title: 200, detail: 4000, url: 2000 } as const;

// C0 and C1 controls and DEL (\p{Cc}), except tab and line feed: a carriage return goes too, so CRLF becomes LF.
// And the bidirectional controls (ALM, LRM, RLM, the embeddings, overrides and isolates), which can make the panel
// show a title in another order than it has. Other format characters stay: ZWJ joins emoji.
const CONTROLS = /[^\P{Cc}\t\n]|[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** A required field that is absent is `required`, as an empty one; present with another type, `invalid`. */
const missingOrInvalid = { error: (issue: { input: unknown }) => (issue.input === undefined ? "required" : "invalid") };

/** Text without control characters (NUL included) other than tab and line feed, trimmed, of 1 to `max` characters. */
const text = (max: number, min = 1) =>
  z
    .string(missingOrInvalid)
    .transform((value) => value.replace(CONTROLS, "").trim())
    .pipe(z.string().min(min, "required").max(max, "too_long"));

const levels = { error: "error", warning: "warn", info: "info" } as const satisfies Record<string, EventLevel>;

/**
 * An http(s) URL with a host and no credentials, as the URL parser writes it (`href`), so the panel links to
 * exactly what was checked. The limit applies to that form, which percent-encoding can make longer.
 */
const webUrl = text(ALERT_LIMITS.url)
  .transform((value, context) => {
    const url = URL.parse(value);
    if (url === null || (url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "" || url.username !== "" || url.password !== "") {
      context.addIssue({ code: "custom", message: "invalid_url" });
      return z.NEVER;
    }
    return url.href;
  })
  .pipe(z.string().max(ALERT_LIMITS.url, "too_long"));

export const alertBodySchema = z.strictObject({
  level: z.enum(["error", "warning", "info"], missingOrInvalid).transform((level) => levels[level]),
  source: text(ALERT_LIMITS.source),
  title: text(ALERT_LIMITS.title),
  // Empty after cleaning means none.
  detail: text(ALERT_LIMITS.detail, 0)
    .transform((value) => value || null)
    .optional(),
  url: webUrl.optional(),
  // ISO 8601 with a zone (`Z` or an offset), informative only: a year that is no real time (.NET's empty date, say), or
  // that Postgres refuses, is dropped and the alert stays. The offset can change the year, so it is read in UTC.
  at: z.iso
    .datetime({ offset: true, error: "invalid" })
    .transform((value) => {
      const date = new Date(value);
      const year = date.getUTCFullYear();
      return year >= 1970 && year <= 2999 ? date : null;
    })
    .optional(),
  botId: z.uuid("invalid").optional(),
});

export type AlertBody = z.output<typeof alertBodySchema>;
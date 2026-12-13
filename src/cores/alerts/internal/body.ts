import { z } from "zod";

import type { EventLevel } from "@/platform/events";

/** What an alert may carry (ALR-D3), in characters after cleaning. */
export const ALERT_LIMITS = { source: 100, title: 200, detail: 4000, url: 2000 } as const;

// C0 and C1 controls and DEL (\p{Cc}), except tab and line feed. A carriage return goes too, so CRLF becomes LF.
const CONTROLS = /[^\P{Cc}\t\n]/gu;

/** Text without control characters (NUL included) other than tab and line feed, trimmed, of 1 to `max` characters. */
const text = (max: number, min = 1) =>
  z
    .string("invalid")
    .transform((value) => value.replace(CONTROLS, "").trim())
    .pipe(z.string().min(min, "required").max(max, "too_long"));

const levels = { error: "error", warning: "warn", info: "info" } as const satisfies Record<string, EventLevel>;

const isWebUrl = (value: string) => {
  const url = URL.parse(value);
  return url !== null && (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
};

export const alertBodySchema = z.strictObject({
  level: z.enum(["error", "warning", "info"], "invalid").transform((level) => levels[level]),
  source: text(ALERT_LIMITS.source),
  title: text(ALERT_LIMITS.title),
  // Empty after cleaning means none.
  detail: text(ALERT_LIMITS.detail, 0)
    .transform((value) => value || null)
    .optional(),
  url: text(ALERT_LIMITS.url).refine(isWebUrl, "invalid_url").optional(),
  // ISO 8601 with a zone (`Z` or an offset), informative only.
  at: z.iso
    .datetime({ offset: true, error: "invalid" })
    .transform((value) => new Date(value))
    .optional(),
  botId: z.uuid("invalid").optional(),
});

export type AlertBody = z.output<typeof alertBodySchema>;
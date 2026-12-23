import type { ReactNode } from "react";

import { StatusPill } from "../../feedback/StatusPill";
import { fill } from "../fill";

/** `led_leads` delivery state: no webhook, waiting or retrying, delivered, failed for good. */
export type LeadDelivery = "none" | "pending" | "delivered" | "failed";

/** What a client user's lead carries: the core folds pending, failed and no webhook into one "undelivered". */
export type ClientDelivery = "delivered" | "undelivered";

/** Who looks: the admin sees the four states and the error codes; a client user only "delivered or not". */
export type LeadScope = "admin" | "client";

export type DeliveryTexts = {
  admin: Record<LeadDelivery, string>;
  client: { delivered: string; undelivered: string };
};

/**
 * Explanations of the codes a delivery or a webhook test can end with: those of `platform/outbound`
 * it can meet and those of `leads`. `http` takes `{status}` (from `http_<n>`), `other` takes `{code}`.
 */
export type ErrorCodeTexts = {
  blocked_address: string;
  dns_failed: string;
  timeout: string;
  redirect_refused: string;
  network: string;
  invalid_url: string;
  invalid_request: string;
  secret_unreadable: string;
  webhook_disabled: string;
  enqueue_failed: string;
  internal_error: string;
  stuck: string;
  no_webhook: string;
  http: string;
  other: string;
};

/** Any table of code → sentence with the two templates `ErrorCodeTexts` has: the tools' editor has more codes than leads. */
export type CodeTexts = { http: string; other: string } & Readonly<Record<string, string>>;

/**
 * One sentence for an error code (an outbound one, or any other the table words); the code itself is shown beside it.
 * `http` and `other` are the templates, not codes.
 */
export function errorCodeText(code: string, texts: CodeTexts): string {
  const http = /^http_(\d{3})$/.exec(code);
  if (http) return fill(texts.http, { status: http[1]! });
  const named = code !== "http" && code !== "other" && Object.hasOwn(texts, code) ? texts[code] : undefined;
  return named ?? fill(texts.other, { code });
}

/**
 * The delivery pill. A client user cannot act on a failing webhook (it is the
 * admin's configuration), so for them everything not delivered is one "not
 * delivered", a bot without webhook included: that is how the list and the CSV
 * reach them (LED-D10). Only the detail page passes `none` for such a lead, which
 * is no pill: `undefined`.
 */
export function deliveryPill(status: LeadDelivery | ClientDelivery, scope: LeadScope, texts: DeliveryTexts): ReactNode {
  if (scope === "client" || status === "undelivered") {
    if (status === "none") return undefined;
    return status === "delivered" ? (
      <StatusPill tone="ok">{texts.client.delivered}</StatusPill>
    ) : (
      <StatusPill tone="neutral">{texts.client.undelivered}</StatusPill>
    );
  }
  const tone = status === "delivered" ? "ok" : status === "failed" ? "danger" : "neutral";
  return <StatusPill tone={tone}>{texts.admin[status]}</StatusPill>;
}

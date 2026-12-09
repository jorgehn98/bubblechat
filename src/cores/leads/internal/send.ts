import { DecryptError } from "@/platform/crypto";
import { OutboundError, request } from "@/platform/outbound";

import type { StoredHeader } from "./fields";
import { revealHeaders } from "./headers";

/** One deadline for the whole call, DNS and reading the status included. */
export const DELIVERY_TIMEOUT_MS = 10_000;
/** A delivery slower than this is worth an event even when it succeeds. */
export const SLOW_DELIVERY_MS = 5_000;

export interface WebhookBody {
  event: "lead.created" | "lead.updated";
  /** Present, and true, only on the example sent by `testWebhook`. */
  test?: true;
  lead: {
    id: string;
    revision: number;
    createdAt: string;
    updatedAt: string;
    language: string;
    fields: Record<string, string>;
  };
  bot: { id: string; name: string };
  brand: { appearanceId: string; name: string };
  conversationId: string;
}

export type SendResult =
  | { ok: true; status: number; durationMs: number }
  /** `retry`: the same request may work later (a timeout, a 5xx, a 429); anything else is final. */
  | { ok: false; code: string; retry: boolean; durationMs: number };

// Errors that say nothing about the target's configuration: the network or the other side may recover.
const RETRYABLE_OUTBOUND = new Set(["dns_failed", "timeout", "network"]);
// The two headers the delivery itself sets. setWebhook refuses them, and a stored row written around
// it must not be able to replace them either (a differently cased name would not be overwritten below).
const OWN_HEADERS = new Set(["content-type", "idempotency-key"]);

const RETRYABLE_STATUS = (status: number) => status === 408 || status === 429 || status >= 500;

/**
 * POSTs a body to a lead webhook, never reading the response (only its status counts). The secret
 * headers are decrypted here and nowhere else; a result carries a code, never a header, URL or body.
 */
export async function sendWebhook(input: {
  botId: string;
  url: string;
  headers: readonly StoredHeader[];
  idempotencyKey: string;
  body: WebhookBody;
  internalHosts: readonly string[];
}): Promise<SendResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  let configured: Record<string, string>;
  try {
    configured = Object.fromEntries(
      Object.entries(revealHeaders(input.botId, input.headers)).filter(([name]) => !OWN_HEADERS.has(name.toLowerCase())),
    );
  } catch (error) {
    if (error instanceof DecryptError) return { ok: false, code: "secret_unreadable", retry: false, durationMs: elapsed() };
    throw error;
  }
  try {
    const response = await request({
      url: input.url,
      method: "POST",
      // The two the delivery depends on, which no configured header can replace.
      headers: { ...configured, "Content-Type": "application/json", "Idempotency-Key": input.idempotencyKey },
      body: JSON.stringify(input.body),
      timeoutMs: DELIVERY_TIMEOUT_MS,
      maxResponseBytes: 0,
      internalHosts: input.internalHosts,
    });
    if (response.status >= 200 && response.status < 300) return { ok: true, status: response.status, durationMs: response.durationMs };
    return { ok: false, code: `http_${response.status}`, retry: RETRYABLE_STATUS(response.status), durationMs: response.durationMs };
  } catch (error) {
    if (!(error instanceof OutboundError)) throw error;
    return { ok: false, code: error.code, retry: RETRYABLE_OUTBOUND.has(error.code), durationMs: elapsed() };
  }
}

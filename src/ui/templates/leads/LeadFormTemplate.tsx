import { LeadFormEditor } from "./LeadFormEditor";
import type { LeadFormTemplateProps, WebhookHeader, WebhookHeaderInput } from "./lead-form";

export type {
  LeadField,
  LeadFieldType,
  LeadFormTemplateProps,
  LeadFormTexts,
  WebhookHeader,
  WebhookHeaderInput,
  WebhookTestResult,
} from "./lead-form";

/**
 * The headers the editor may see: a secret keeps its name and loses any
 * value, plain or encrypted, whatever the caller passed.
 */
export function safeWebhookHeaders(headers: readonly WebhookHeaderInput[]): WebhookHeader[] {
  return headers.map((h) =>
    h.secret ? (h.pending ? { name: h.name, secret: true, pending: true } : { name: h.name, secret: true }) : { name: h.name, secret: false, value: h.value ?? "" },
  );
}

/**
 * Admin only: the contact form the agent asks for, and the webhook each
 * contact is sent to. A Server Component on purpose: the editor is client
 * code, so everything passed to it reaches the browser; the headers are made
 * safe here first.
 */
export function LeadFormTemplate({ initial, ...props }: LeadFormTemplateProps) {
  const webhook = { ...initial.webhook, headers: safeWebhookHeaders(initial.webhook.headers) };
  return <LeadFormEditor {...props} initial={{ ...initial, webhook }} />;
}
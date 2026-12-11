/** How a bot's lead webhook shapes its body (LED-D7): the envelope by default, or the form's fields at the root. */
export const WEBHOOK_FORMATS = ["envelope", "flat"] as const;
export type WebhookFormat = (typeof WEBHOOK_FORMATS)[number];

/** The envelope (LED-D7): the lead's own record with the bot and brand around it. */
export interface WebhookBody {
  event: "lead.created" | "lead.updated";
  /** Present, and true, only on the example sent by `testWebhook` and a contact of a test conversation (LED-D22). */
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

/** The flat body: the form's fields at the root, then the system keys (see `shapeBody`). */
export type FlatWebhookBody = Record<string, string | number | boolean>;

/** The first name free in `taken`: `key`, else `bc_key`, else `bc_bc_key`… A system key never replaces a form field. */
function freeName(key: string, taken: Record<string, unknown>): string {
  let name = key;
  while (Object.hasOwn(taken, name)) name = `bc_${name}`;
  return name;
}

/**
 * The body a webhook receives, from the envelope a delivery or a test builds: itself in `envelope`
 * format, and in `flat` format `{ ...fields, visitor_id, conversation_id, event, revision }` (plus
 * `test` on the example and on a contact of a test conversation). Both ids are the lead's conversation id, which is what the flows this format
 * is for expect as `visitor_id`. Every key of the lead's stored data counts as taken, including those of
 * fields the form no longer defines, so a system key that clashes with one is the one that is renamed.
 */
export function shapeBody(envelope: WebhookBody, format: WebhookFormat): WebhookBody | FlatWebhookBody {
  if (format === "envelope") return envelope;
  const { fields } = envelope.lead;
  const body: FlatWebhookBody = { ...fields };
  const system: Array<[string, string | number | boolean]> = [
    ["visitor_id", envelope.conversationId],
    ["conversation_id", envelope.conversationId],
    ["event", envelope.event],
    ["revision", envelope.lead.revision],
    ...(envelope.test ? [["test", true] as [string, boolean]] : []),
  ];
  // Names are chosen against the fields alone: a prefixed system key starts with `bc_`, which no other system key does.
  for (const [key, value] of system) body[freeName(key, fields)] = value;
  return body;
}

import type { TurnEpilogue } from "../api/types";

/**
 * U+001E (record separator) opens the epilogue of a turn the widget asked for one: the server strips it from
 * the model's text, so the first one in the body is the epilogue's (docs/widget-api.md, `turn`).
 */
const SEPARATOR = "\u001e";

/** What the visitor may see of a reply body, whole or so far: never the epilogue, nor its start. */
export function replyText(body: string): string {
  const at = body.indexOf(SEPARATOR);
  return at < 0 ? body : body.slice(0, at);
}

/** The epilogue of a reply body that ended cleanly; empty without one, unreadable or with only unknown keys. */
export function replyEpilogue(body: string): TurnEpilogue {
  const at = body.indexOf(SEPARATOR);
  if (at < 0) return {};
  try {
    const epilogue: unknown = JSON.parse(body.slice(at + 1));
    if ((epilogue as { contact?: unknown } | null)?.contact === "created") return { contact: "created" };
  } catch {
    // Unreadable: the answer stands, the page just hears nothing.
  }
  return {};
}

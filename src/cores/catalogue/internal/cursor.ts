import { z } from "zod";

import { InvalidCursorError } from "@/platform/db";
import { isUuid } from "@/platform/domain";

// Rows are listed by normalised reference, not by date, so the generic cursor of platform/db does
// not fit: this one carries the last reference and id. Like it, the cursor names its scope (the
// client for a client user, and the bot) so another reader cannot replay it, and the id is checked
// before the cursor reaches Postgres.
const positionSchema = z.tuple([z.string().max(400), z.string().refine(isUuid), z.string().max(400)]);

export interface RowPosition {
  refNorm: string;
  id: string;
}

export function scopeKeyOf(clientId: string | null, botId: string): string {
  return `${clientId ?? ""}:${botId}`;
}

export function encodeRowCursor(position: RowPosition, scopeKey: string): string {
  return Buffer.from(JSON.stringify([position.refNorm, position.id, scopeKey])).toString("base64url");
}

export function decodeRowCursor(cursor: string, scopeKey: string): RowPosition {
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw new InvalidCursorError();
  }
  const parsed = positionSchema.safeParse(raw);
  // A reference is stored without NUL, and Postgres refuses it in text.
  if (!parsed.success || parsed.data[2] !== scopeKey || parsed.data[0].includes("\0")) throw new InvalidCursorError();
  return { refNorm: parsed.data[0], id: parsed.data[1] };
}

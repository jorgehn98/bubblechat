import { z } from "zod";

import { isUuid } from "@/platform/domain";

/** A client id: cli_clients.id, a uuid. */
export const clientIdSchema = z.string().refine(isUuid, "must be a client id");

/** Most messages a transcript returns: the most recent ones. */
export const MAX_TRANSCRIPT_MESSAGES = 1000;

/** Most characters (code points) of text a transcript returns, counted from the newest message back. */
export const MAX_TRANSCRIPT_CHARS = 200_000;

/** Most tool calls a transcript returns: the most recent ones. */
export const MAX_TRANSCRIPT_TOOL_CALLS = 1000;

/** Longest JSON, in characters, of the input of a tool call, as recordToolCall accepts it. */
export const MAX_TOOL_INPUT_LENGTH = 4000;

/**
 * What the database accepts for it, in bytes of the jsonb text form, as defence in depth. 4000 UTF-16 units
 * take at most 12000 bytes of UTF-8, and jsonb adds a space after each `:` and `,` (2000 at most).
 */
export const MAX_TOOL_INPUT_BYTES = 16_000;

/** Longest visitor message, in UTF-16 code units (JavaScript `.length`) after `trim()`, as the widget contract says. */
export const MAX_VISITOR_TEXT_LENGTH = 2000;

/** Hard ceiling of a stored message; longer assistant answers are truncated (CNV-D3). */
export const MAX_STORED_TEXT_LENGTH = 50_000;
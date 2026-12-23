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

/** The two values a visitor can give an assistant answer. */
export const FEEDBACK_VALUES = ["positive", "negative"] as const;
export type FeedbackValue = (typeof FEEDBACK_VALUES)[number];

/** The opaque reference of an assistant message that feedback is sent against (32 base64url characters). */
export const MESSAGE_REF_PATTERN = /^[A-Za-z0-9_-]{32}$/;

/** The id the widget gives a visitor's send, the same in every repetition of it (32 lowercase hexadecimal characters). */
export const SEND_ID_PATTERN = /^[0-9a-f]{32}$/;

/** The highest attempt of a send: what the integer column holds. */
export const MAX_SEND_ATTEMPT = 2_147_483_647;

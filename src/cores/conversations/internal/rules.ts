import { z } from "zod";

import { isUuid } from "@/platform/domain";

/** A client id: cli_clients.id, a uuid. */
export const clientIdSchema = z.string().refine(isUuid, "must be a client id");

/** Longest visitor message, in UTF-16 code units (JavaScript `.length`) after `trim()`, as the widget contract says. */
export const MAX_VISITOR_TEXT_LENGTH = 2000;

/** Hard ceiling of a stored message; longer assistant answers are truncated (CNV-D3). */
export const MAX_STORED_TEXT_LENGTH = 50_000;
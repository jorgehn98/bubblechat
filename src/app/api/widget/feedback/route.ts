import { bindSession } from "@/cores/agent";
import { botFeedbackEnabled } from "@/cores/bots";
import { admitRead, setMessageFeedback } from "@/cores/conversations";
import { clientIp } from "@/platform/http";
import { InvalidInputError } from "@/platform/domain";

import { apiError, json, missingClientIp, preflight, route } from "../_lib/http";
import { panelCaller, requestOrigin } from "../_lib/panel";
import { bearerToken, readJsonObject } from "../_lib/request";

export const OPTIONS = preflight;

export function POST(request: Request): Promise<Response> {
  return route(async (context) => {
    const origin = requestOrigin(request);
    if (origin === null) return apiError("origin_denied");
    // Generic bodies, echoed before the origin is authorized (see the history route).
    context.cors = origin;
    const token = bearerToken(request);
    if (token === null) return apiError("unauthorized", { cors: origin });
    const ip = clientIp(request.headers);
    if (ip === null) return missingClientIp(origin);
    // A cheap write: it spends the same read budget as history and config, before the body or any database access.
    const read = await admitRead({ ip });
    if (!read.ok) return apiError("rate_limited", { cors: origin, retryAfterSeconds: read.retryAfterSeconds });
    const body = await readJsonObject(request);
    if (body === null) return apiError("invalid", { cors: origin });

    const panel = await panelCaller(request, origin);
    const session = await bindSession({ token, origin, panel });
    if (session === null) return apiError("unauthorized", { cors: origin });
    // A bot with answer feedback off has no ratable messages: answer like an unknown reference.
    if ((await botFeedbackEnabled(session.botId)) !== true) return apiError("not_found", { cors: origin });
    const { ref, value } = body;
    if (typeof ref !== "string" || (value !== null && value !== "positive" && value !== "negative")) {
      return apiError("invalid", { cors: origin });
    }
    let updated: boolean;
    try {
      updated = await setMessageFeedback({ conversationId: session.conversationId, ref, value });
    } catch (error) {
      // A ref with the wrong shape is an invalid body, not a server failure.
      if (error instanceof InvalidInputError) return apiError("invalid", { cors: origin });
      throw error;
    }
    if (!updated) return apiError("not_found", { cors: origin });
    return json({ value }, { cors: origin });
  });
}

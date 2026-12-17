import { runTurn } from "@/cores/agent";
import { admitRead } from "@/cores/conversations";
import { clientIp } from "@/platform/http";

import { apiError, missingClientIp, preflight, route, textStream } from "../_lib/http";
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
    // Before the body or any database access, like the other routes.
    const read = await admitRead({ ip });
    if (!read.ok) return apiError("rate_limited", { cors: origin, retryAfterSeconds: read.retryAfterSeconds });
    const body = await readJsonObject(request);
    if (body === null) return apiError("invalid", { cors: origin });

    const panel = await panelCaller(request, origin);
    const result = await runTurn({ token, origin, panel, ip, text: body.text, language: body.language, epilogue: body.epilogue === true, signal: request.signal });
    switch (result.kind) {
      case "invalid":
        return apiError("invalid", { cors: origin });
      case "unauthorized":
        return apiError("unauthorized", { cors: origin });
      case "not_active":
        return apiError("not_active", { cors: origin, status: result.status });
      case "rate_limited":
        return apiError("rate_limited", { cors: origin, retryAfterSeconds: result.retryAfterSeconds });
      case "failed":
        return apiError("internal", { cors: origin });
      case "stream":
        // An error in the agent's stream errors this body, and Next then aborts the connection.
        return textStream(result.stream.pipeThrough(new TextEncoderStream()), origin, result.messageRef);
    }
  });
}

import { bindSession } from "@/cores/agent";
import { admitRead, history } from "@/cores/conversations";
import { publicStatus } from "@/cores/publication";
import { clientIp } from "@/platform/http";

import { apiError, json, missingClientIp, preflight, route } from "../_lib/http";
import { panelCaller, requestOrigin } from "../_lib/panel";
import { bearerToken } from "../_lib/request";

export const OPTIONS = preflight;

// Fixed by the server, whatever the client asks: the conversation behind a token is its own data.
const MAX_MESSAGES = 100;
const MAX_CHARS = 100_000;

export function GET(request: Request): Promise<Response> {
  return route(async (context) => {
    const origin = requestOrigin(request);
    if (origin === null) return apiError("origin_denied");
    // The body of these answers is generic, so the origin is echoed even before it is authorized: the
    // widget has to read a 401 to drop a dead session (docs/widget-api.md).
    context.cors = origin;
    const token = bearerToken(request);
    if (token === null) return apiError("unauthorized", { cors: origin });
    const ip = clientIp(request.headers);
    if (ip === null) return missingClientIp(origin);
    const read = await admitRead({ ip });
    if (!read.ok) return apiError("rate_limited", { cors: origin, retryAfterSeconds: read.retryAfterSeconds });

    const session = await bindSession({ token, origin, panel: await panelCaller(request, origin) });
    if (session === null) return apiError("unauthorized", { cors: origin });
    const messages = await history({ conversationId: session.conversationId, maxMessages: MAX_MESSAGES, maxChars: MAX_CHARS });
    // The interface's language now: the visitor may have changed it since the conversation was opened.
    const language = new URL(request.url).searchParams.get("lang") || session.language;
    const status = await publicStatus({ appearanceId: session.appearanceId, language });
    return json(
      {
        messages: messages.map(({ role, text, at, complete, ref, feedback, sendId, attempt }) => ({
          role,
          text,
          at: at.toISOString(),
          complete,
          ...(ref === null ? {} : { ref }),
          ...(feedback === null ? {} : { feedback }),
          ...(sendId === null ? {} : { sendId }),
          ...(attempt === null ? {} : { attempt }),
        })),
        status,
      },
      { cors: origin },
    );
  });
}

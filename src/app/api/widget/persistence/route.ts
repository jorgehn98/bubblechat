import { bindSession } from "@/cores/agent";
import { conversationPersistenceOf } from "@/cores/appearances";
import { admitRead, setSessionExpiry } from "@/cores/conversations";
import { clientIp } from "@/platform/http";

import { apiError, json, missingClientIp, preflight, route } from "../_lib/http";
import { panelCaller, requestOrigin } from "../_lib/panel";
import { bearerToken, readJsonObject } from "../_lib/request";

export const OPTIONS = preflight;

/**
 * The visitor's persistence gesture (APP-D19, CNV-D20): extend the session to 30 days from its start
 * when they tick "remember" (only for an appearance that enables persistence), or shorten it back to
 * 24 hours from its start when they untick it (always allowed for a visitor session, even if the
 * appearance disabled the option, so consent can be withdrawn). Test sessions are always refused.
 */
export function POST(request: Request): Promise<Response> {
  return route(async (context) => {
    const origin = requestOrigin(request);
    if (origin === null) return apiError("origin_denied");
    // The bodies of authenticated calls are generic, so the origin is echoed even before it is authorized.
    context.cors = origin;
    const token = bearerToken(request);
    if (token === null) return apiError("unauthorized", { cors: origin });
    const ip = clientIp(request.headers);
    if (ip === null) return missingClientIp(origin);
    const read = await admitRead({ ip });
    if (!read.ok) return apiError("rate_limited", { cors: origin, retryAfterSeconds: read.retryAfterSeconds });
    const body = await readJsonObject(request);
    if (body === null || typeof body.remember !== "boolean") return apiError("invalid", { cors: origin });

    const session = await bindSession({ token, origin, panel: await panelCaller(request, origin) });
    if (session === null) return apiError("unauthorized", { cors: origin });
    if (session.test) return apiError("forbidden", { cors: origin });

    let ttlHours = 24;
    if (body.remember) {
      const persistence = await conversationPersistenceOf(session.appearanceId);
      if (persistence === null) return apiError("forbidden", { cors: origin });
      ttlHours = persistence.days * 24;
    }
    // Withdrawing consent (remember: false) is always allowed for a visitor session, even when the
    // admin has since disabled the option; only lengthening requires the option.
    const expiresAt = await setSessionExpiry({ conversationId: session.conversationId, ttlHours });
    if (expiresAt === null) return apiError("unauthorized", { cors: origin });
    return json({ expiresAt: expiresAt.toISOString() }, { cors: origin });
  });
}

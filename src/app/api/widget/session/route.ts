import { brandFor, conversationPersistenceOf } from "@/cores/appearances";
import { admitRead, admitSession, openSession } from "@/cores/conversations";
import { publicStatus } from "@/cores/publication";
import { clientIp } from "@/platform/http";

import { apiError, json, missingClientIp, preflight, route } from "../_lib/http";
import { grantAppearance, requestOrigin } from "../_lib/panel";
import { readJsonObject } from "../_lib/request";

export const OPTIONS = preflight;

export function POST(request: Request): Promise<Response> {
  return route(async (context) => {
    const origin = requestOrigin(request);
    if (origin === null) return apiError("origin_denied");
    const ip = clientIp(request.headers);
    if (ip === null) return missingClientIp(null);
    // Before the body or any database access: whoever floods this route pays from the read budget first.
    // A limit by IP says nothing about any appearance, so its answer may be read from the asking origin.
    const read = await admitRead({ ip });
    if (!read.ok) return apiError("rate_limited", { cors: origin, retryAfterSeconds: read.retryAfterSeconds });

    // The origin is not authorized yet, so these two answers carry no CORS headers.
    const body = await readJsonObject(request);
    if (body === null) return apiError("invalid");
    const { appearanceId, language } = body;
    if (typeof appearanceId !== "string") return apiError("origin_denied");
    // From the panel's origin, only for a signed-in user who may see the appearance: a test session (decision 0019).
    const granted = await grantAppearance(request, origin, appearanceId);
    if (granted === null) return apiError("origin_denied");
    context.cors = origin;
    if (typeof language !== "string") return apiError("invalid", { cors: origin });

    const brand = await brandFor(granted.appearanceId, language);
    if (brand === null) return apiError("origin_denied");
    const status = await publicStatus({ appearanceId: granted.appearanceId, language: brand.language });
    if (status.state !== "active") return json({ token: null, expiresAt: null, status }, { cors: origin });

    // The client, the bot and the test flag come from the grant, never from the body.
    const { clientId, botId, test } = granted;
    const admission = await admitSession({ ip, clientId, botId });
    if (!admission.ok) return apiError("rate_limited", { cors: origin, retryAfterSeconds: admission.retryAfterSeconds });

    // Test sessions and appearances without persistence keep the 24-hour token; persistent ones get 30 days
    // (720 hours, within openSession's 744-hour maximum).
    const persistence = test ? null : await conversationPersistenceOf(granted.appearanceId);
    const ttlHours = persistence === null ? 24 : persistence.days * 24;
    const session = await openSession({ clientId, botId, appearanceId: granted.appearanceId, language: brand.language, test, ttlHours });
    return json({ token: session.token, expiresAt: session.expiresAt.toISOString(), status }, { cors: origin });
  });
}

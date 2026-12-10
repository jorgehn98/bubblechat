import { authorizeOrigin, publicConfig } from "@/cores/appearances";
import { admitRead } from "@/cores/conversations";
import { publicStatus } from "@/cores/publication";
import { clientIp } from "@/platform/http";

import { apiError, json, missingClientIp, originOf, preflight, route } from "../_lib/http";

export const OPTIONS = preflight;

export function GET(request: Request): Promise<Response> {
  return route(async (context) => {
    const origin = originOf(request);
    if (origin === null) return apiError("origin_denied");
    const ip = clientIp(request.headers);
    if (ip === null) return missingClientIp(null);
    // A limit by IP says nothing about any appearance, so its answer may be read from the asking origin.
    const read = await admitRead({ ip });
    if (!read.ok) return apiError("rate_limited", { cors: origin, retryAfterSeconds: read.retryAfterSeconds });

    const { searchParams } = new URL(request.url);
    const appearanceId = searchParams.get("a") ?? "";
    // Unknown, malformed and not authorized all answer alike, and without CORS.
    const granted = await authorizeOrigin(appearanceId, origin);
    if (granted === null) return apiError("origin_denied");
    context.cors = origin;
    const config = await publicConfig(granted.appearanceId, searchParams.get("lang") ?? "");
    if (config === null) return apiError("origin_denied");
    const status = await publicStatus({ appearanceId: granted.appearanceId, language: config.language });
    return json({ ...config, status }, { cors: origin });
  });
}

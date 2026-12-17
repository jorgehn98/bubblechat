import { publicConfig } from "@/cores/appearances";
import { admitRead } from "@/cores/conversations";
import { publicStatus } from "@/cores/publication";
import { clientIp } from "@/platform/http";

import { apiError, json, missingClientIp, preflight, route } from "../_lib/http";
import { grantAppearance, requestOrigin } from "../_lib/panel";

export const OPTIONS = preflight;

export function GET(request: Request): Promise<Response> {
  return route(async (context) => {
    const origin = requestOrigin(request);
    if (origin === null) return apiError("origin_denied");
    const ip = clientIp(request.headers);
    if (ip === null) return missingClientIp(null);
    // A limit by IP says nothing about any appearance, so its answer may be read from the asking origin.
    const read = await admitRead({ ip });
    if (!read.ok) return apiError("rate_limited", { cors: origin, retryAfterSeconds: read.retryAfterSeconds });

    const { searchParams } = new URL(request.url);
    const appearanceId = searchParams.get("a") ?? "";
    // Unknown, malformed and not authorized all answer alike, and without CORS; so does the panel's
    // origin without a signed-in user who may see the appearance (decision 0019).
    const granted = await grantAppearance(request, origin, appearanceId);
    if (granted === null) return apiError("origin_denied");
    context.cors = origin;
    let config = await publicConfig(granted.appearanceId, searchParams.get("lang") ?? "");
    if (config === null) return apiError("origin_denied");
    // Test sessions in the panel never offer persistent conversations (APP-D19).
    if (granted.test && config.conversationPersistence !== undefined) {
      const { conversationPersistence: _persistence, ...siteConfig } = config;
      config = siteConfig;
    }
    const status = await publicStatus({ appearanceId: granted.appearanceId, language: config.language });
    return json({ ...config, status }, { cors: origin });
  });
}

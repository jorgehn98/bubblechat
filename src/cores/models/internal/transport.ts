import { getEnv } from "@/platform/config/env";

export const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";

/** Where and with which key the core reaches OpenRouter. Tests point it at a local fake server. */
export interface Transport {
  apiKey: string | undefined;
  baseURL: string;
}

/** Stage 1: the single instance key (key mode `instance`). */
export function envTransport(): Transport {
  const env = getEnv();
  return { apiKey: env.OPENROUTER_API_KEY, baseURL: env.OPENROUTER_BASE_URL ?? DEFAULT_BASE_URL };
}
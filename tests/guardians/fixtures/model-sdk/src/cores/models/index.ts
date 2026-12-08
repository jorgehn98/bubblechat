import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { streamText } from "ai";

export const provider = createOpenRouter;
export const stream = streamText;
export const baseUrl = "https://openrouter.ai/api/v1";

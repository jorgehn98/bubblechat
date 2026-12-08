// @ts-nocheck
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { streamText } from "ai";

export const provider = createOpenRouter;
export const stream = streamText;

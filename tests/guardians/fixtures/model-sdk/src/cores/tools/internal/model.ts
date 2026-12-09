// Violations: the tools core gets no other model SDK, only the MCP client.
import { streamText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";

export const run = [streamText, createOpenAI];

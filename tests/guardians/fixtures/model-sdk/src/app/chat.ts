// @ts-nocheck
import { stream } from "@/cores/models";
// Violation: composition uses OpenRouter directly.
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
// Not the SDK: a package whose name merely starts with "ai".
import { helper } from "ai-helpers";

export const chat = [stream, createOpenRouter, helper];

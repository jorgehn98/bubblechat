// @ts-nocheck
// Violations: a type-only import of the SDK and a dynamic import of a provider package that is not even installed.
import type { ModelMessage } from "ai";

export type Message = ModelMessage;
export const load = () => import("@ai-sdk/openai");

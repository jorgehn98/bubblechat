// Allowed: the MCP client, with a type import and as a dynamic import, in the tools core. Its stdio subpath is not
// (it is in internal/stdio.ts).
import { createMCPClient } from "@ai-sdk/mcp";
import type { MCPClient } from "@ai-sdk/mcp";

export const connect = createMCPClient;
export const later = () => import("@ai-sdk/mcp");
export type Client = MCPClient;

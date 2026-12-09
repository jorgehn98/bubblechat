// Allowed: the MCP client, with its subpath and as a dynamic import, in the tools core.
import { createMCPClient } from "@ai-sdk/mcp";
import type { MCPClient } from "@ai-sdk/mcp";
import { Experimental_StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";

export const connect = createMCPClient;
export const stdio = Experimental_StdioMCPTransport;
export const later = () => import("@ai-sdk/mcp");
export type Client = MCPClient;

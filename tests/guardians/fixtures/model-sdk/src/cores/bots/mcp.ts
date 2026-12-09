// Violations: the MCP client belongs to the tools core only, subpaths included.
import { createMCPClient } from "@ai-sdk/mcp";
import { Experimental_StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";

export const client = [createMCPClient, Experimental_StdioMCPTransport];

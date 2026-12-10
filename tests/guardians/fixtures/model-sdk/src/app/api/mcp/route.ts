// Allowed: the MCP surface, subfolders included.
import { createMcpHandler } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

export const handler = [createMcpHandler, StdioServerTransport];

// Violations: another route of the app, and any package of the protocol, types included.
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Tool } from "@modelcontextprotocol/core";

export const handler: Tool[] = [createMcpHandler];

/**
 * How each MCP client is pointed at the instance, as the created-token dialog shows it: the one place to
 * change them. Without a token they show `<token>`.
 */
export function mcpExamples(endpoint: string, token = "<token>"): Array<{ label: string; code: string }> {
  return [
    {
      label: "Claude Code",
      code: `claude mcp add --transport http bubblechat ${endpoint} --header "Authorization: Bearer ${token}"`,
    },
    {
      label: "OpenCode (opencode.json)",
      code: JSON.stringify({ mcp: { servers: { bubblechat: { type: "remote", url: endpoint, headers: { Authorization: `Bearer ${token}` } } } } }),
    },
  ];
}

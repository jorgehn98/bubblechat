// Archiving a client is composed by the caller: clients.archiveClient, then
// access.revokeClientSessions (decision 0006). getScope denies the archived
// client's users on their next request even if the second step fails.
// Restoring is composed the same way: clients.restoreClient, then
// access.revokeClientSessions, so sessions opened while archived do not revive.
export { bootstrapAdmin, resetAdmin } from "./admin";
export { createMcpToken, listMcpTokens, MCP_TOKEN_LIMITS, revokeMcpToken, validMcpToken, type McpAccess, type McpToken, type NewMcpToken } from "./mcp-tokens";
export { getScope, handleAuthRequest, type Account, type ScopeResult } from "./session";
export { signIn, signOut, type SignInResult } from "./sign-in";
export {
  changeOwnPassword,
  countUsers,
  createClientUser,
  disableUser,
  enableUser,
  listUsers,
  revokeClientSessions,
  setTemporaryPassword,
  userNames,
  type ClientUser,
  type ClientUserRef,
  type CountUsersInput,
  type ListUsersInput,
  type UserName,
} from "./users";
// Archiving a client is composed by the caller: clients.archiveClient, then
// access.revokeClientSessions (decision 0006). getScope denies the archived
// client's users on their next request even if the second step fails.
export { bootstrapAdmin, resetAdmin } from "./admin";
export { getScope, handleAuthRequest, type ScopeResult } from "./session";
export {
  changeOwnPassword,
  createClientUser,
  disableUser,
  enableUser,
  listUsers,
  revokeClientSessions,
  setTemporaryPassword,
  type ClientUser,
  type ListUsersInput,
} from "./users";
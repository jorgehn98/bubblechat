export type { ClientCredential } from "./credential";
export {
  ConflictError,
  DomainError,
  ForbiddenError,
  InvalidInputError,
  isUuid,
  NotFoundError,
  parseInput,
} from "./errors";
export { uuidListSchema } from "./ids";
export { actorOf, assertAdmin, type AdminScope, type Scope } from "./scope";

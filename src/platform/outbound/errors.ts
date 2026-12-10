export type OutboundErrorCode =
  | "invalid_url"
  | "invalid_request"
  | "blocked_address"
  | "dns_failed"
  | "timeout"
  | "redirect_refused"
  | "response_too_large"
  | "aborted"
  | "network";

/**
 * The message is the code only: target URLs, hosts, headers and resolved
 * addresses are configuration that may carry secrets, so they never reach an
 * error (and no underlying error is attached as `cause`).
 */
export class OutboundError extends Error {
  constructor(readonly code: OutboundErrorCode) {
    super(code);
    this.name = "OutboundError";
  }
}

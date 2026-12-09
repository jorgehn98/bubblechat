/** The failures that say the server is not there. A server that answers, even with an error, is up. */
const DOWN_CODES: ReadonlySet<string> = new Set(["network", "timeout", "dns_failed"]);

const FAILURES_TO_OPEN = 3;
const OPEN_MS = 60_000;

interface State {
  failures: number;
  /** Zero while closed. */
  openUntil: number;
}

/**
 * The switch of each MCP server (TOL-D19), in memory: there is one replica. Three failures in a row with a
 * network, timeout or DNS code open it for 60 s; a success resets the count; when the time passes it closes with
 * the count at 0. `now` is replaced by tests.
 */
export const breaker = {
  now: (): number => Date.now(),
  states: new Map<string, State>(),

  isOpen(serverId: string): boolean {
    const state = this.states.get(serverId);
    if (!state || state.openUntil === 0) return false;
    if (this.now() < state.openUntil) return true;
    this.states.delete(serverId);
    return false;
  },

  success(serverId: string): void {
    this.states.delete(serverId);
  },

  /** True when this failure is the one that opens the switch: the caller records `tools.mcp_down` once. */
  failure(serverId: string, code: string): boolean {
    if (!DOWN_CODES.has(code) || this.isOpen(serverId)) return false;
    const state = this.states.get(serverId) ?? { failures: 0, openUntil: 0 };
    state.failures++;
    if (state.failures < FAILURES_TO_OPEN) {
      this.states.set(serverId, state);
      return false;
    }
    this.states.set(serverId, { failures: state.failures, openUntil: this.now() + OPEN_MS });
    return true;
  },

  forget(serverId: string): void {
    this.states.delete(serverId);
  },
};
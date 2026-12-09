import { MCPClientError } from "@ai-sdk/mcp";
import { describe, expect, it } from "vitest";

import { DecryptError } from "@/platform/crypto";
import { OutboundError } from "@/platform/outbound";

import { classifyMcpError } from "./mcp-client";

const timeout = () => new DOMException("The operation timed out.", "TimeoutError");
const aborted = (reason: unknown) => AbortSignal.abort(reason);
const wrapped = (cause: unknown) => new MCPClientError({ message: "Failed to process server response", cause });

describe("classifyMcpError", () => {
  it("names what outbound said, directly or as the cause of the SDK's error", () => {
    expect(classifyMcpError(new OutboundError("network"))).toBe("network");
    expect(classifyMcpError(wrapped(new OutboundError("response_too_large")))).toBe("response_too_large");
    expect(classifyMcpError(wrapped(wrapped(new OutboundError("dns_failed"))))).toBe("dns_failed");
  });

  it("calls a deadline a timeout: outbound's, the SDK's own, ours or the caller's", () => {
    expect(classifyMcpError(new OutboundError("timeout"))).toBe("timeout");
    // The SDK's request timeout carries no code and no status; its message is the only thing that tells it apart.
    expect(classifyMcpError(new MCPClientError({ message: "Request timed out after 10000ms" }))).toBe("timeout");
    expect(classifyMcpError(new MCPClientError({ message: "MCP client initialization timed out after 10000ms" }))).toBe("timeout");
    // A deadline that aborted a request: the SDK says "aborted" and keeps the reason as the cause.
    expect(classifyMcpError(new MCPClientError({ message: "Request was aborted", cause: timeout() }))).toBe("timeout");
    expect(classifyMcpError(timeout())).toBe("timeout");
  });

  it("never reads the message of an error that carries the server's own code or status", () => {
    // A server whose text says it timed out is a server that answered.
    expect(classifyMcpError(new MCPClientError({ message: "Request timed out after 5ms", code: -32000 }))).toBe("mcp_error");
    expect(classifyMcpError(new MCPClientError({ message: "Request timed out after 5ms", statusCode: 504 }))).toBe("http_504");
    expect(classifyMcpError(new MCPClientError({ message: "bad request", code: -32601, statusCode: 400 }))).toBe("mcp_error");
    expect(classifyMcpError(new MCPClientError({ message: "gateway", statusCode: 502 }))).toBe("http_502");
  });

  it("answers secret_unreadable for a header that cannot be decrypted, and mcp_protocol for anything it does not know", () => {
    expect(classifyMcpError(new DecryptError())).toBe("secret_unreadable");
    expect(classifyMcpError(new MCPClientError({ message: "Failed to parse server response", cause: new TypeError("x") }))).toBe("mcp_protocol");
    expect(classifyMcpError(new RangeError("Maximum call stack size exceeded"))).toBe("mcp_protocol");
    expect(classifyMcpError("a string")).toBe("mcp_protocol");
    expect(classifyMcpError(undefined)).toBe("mcp_protocol");
  });

  it("is aborted only when the caller cancelled for a reason that is not a deadline, whatever failed with it", () => {
    const cancelled = aborted(new Error("turn cancelled"));
    expect(classifyMcpError(new MCPClientError({ message: "Request was aborted", cause: cancelled.reason }), cancelled)).toBe("aborted");
    expect(classifyMcpError(new OutboundError("network"), cancelled)).toBe("aborted");
    expect(classifyMcpError(new Error("anything"), aborted("a string reason"))).toBe("aborted");
    // A signal that has not aborted says nothing.
    expect(classifyMcpError(new OutboundError("network"), new AbortController().signal)).toBe("network");
  });

  it("is a timeout when an abort that reached us as outbound's own \"aborted\" was a deadline, and aborted when it was not", () => {
    const expired = aborted(timeout());
    expect(classifyMcpError(new OutboundError("aborted"), expired)).toBe("timeout");
    expect(classifyMcpError(wrapped(new OutboundError("aborted")), expired)).toBe("timeout");
    // The deadline as the reason in the chain, with no signal at hand.
    expect(classifyMcpError(new MCPClientError({ message: "Request was aborted", cause: timeout() }))).toBe("timeout");
    // A turn that was cancelled, or an abort nobody explains, is not a deadline.
    expect(classifyMcpError(new OutboundError("aborted"), aborted(new Error("turn cancelled")))).toBe("aborted");
    expect(classifyMcpError(new OutboundError("aborted"))).toBe("aborted");
    // Combined signals keep the reason of whichever aborted first: the caller's deadline, or ours.
    const caller = new AbortController();
    const first = AbortSignal.any([caller.signal, AbortSignal.abort(timeout())]);
    expect(classifyMcpError(new OutboundError("aborted"), first)).toBe("timeout");
    caller.abort(new Error("cancelled"));
    expect(classifyMcpError(new OutboundError("aborted"), AbortSignal.any([caller.signal, new AbortController().signal]))).toBe("aborted");
  });

  it("is a timeout when the caller's own deadline expired (the agent's per-tool timeout), so it counts against the server", () => {
    const expired = aborted(timeout());
    expect(classifyMcpError(new MCPClientError({ message: "Request was aborted", cause: expired.reason }), expired)).toBe("timeout");
    // Even when what failed was something the abort left behind.
    expect(classifyMcpError(new Error("socket hang up"), expired)).toBe("timeout");
    expect(classifyMcpError(new OutboundError("network"), expired)).toBe("network");
  });
});

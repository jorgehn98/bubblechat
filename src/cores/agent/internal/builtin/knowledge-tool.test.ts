import { describe, expect, it, vi } from "vitest";

import { search } from "@/cores/knowledge";

import { knowledgeTools } from "./knowledge";

vi.mock("@/cores/knowledge", () => ({ search: vi.fn<typeof search>() }));

const turn = { conversationId: "c", clientId: "cl", botId: "b", appearanceId: "a", language: "en" };

describe("search_knowledge", () => {
  it("hands the tool's abort signal to the search, so the search stops when the call is cut", async () => {
    let given: AbortSignal | undefined;
    // A search that only ends when it is told to stop, as a slow embedding does.
    vi.mocked(search).mockImplementation(
      (_botId, _query, options) =>
        new Promise((resolve) => {
          given = options?.abortSignal;
          given?.addEventListener("abort", () => resolve([]));
        }),
    );
    const [tool] = knowledgeTools(turn);
    const call = new AbortController();
    const running = tool!.run({ query: "returns" }, { ...turn, signal: call.signal, turnId: "t", toolCallId: "tc" });

    expect(given).toBeInstanceOf(AbortSignal);
    expect(given?.aborted).toBe(false);
    call.abort();
    await running;
    expect(given?.aborted).toBe(true);
    expect(vi.mocked(search)).toHaveBeenCalledWith("b", "returns", expect.objectContaining({ conversationId: "c" }));
  });
});

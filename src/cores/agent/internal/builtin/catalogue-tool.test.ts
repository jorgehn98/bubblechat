import { describe, expect, it, vi } from "vitest";

import { getByRef, search } from "@/cores/catalogue";

import { catalogueTools } from "./catalogue";

vi.mock("@/cores/catalogue", () => ({ search: vi.fn<typeof search>(), getByRef: vi.fn<typeof getByRef>() }));

const turn = { conversationId: "c", clientId: "cl", botId: "b", appearanceId: "a", language: "en" };
const context = (signal: AbortSignal) => ({ ...turn, signal, turnId: "t", toolCallId: "tc" });

describe("the catalogue tools hand the tool's abort signal to the reads, so a cut call stops them", () => {
  const [searchTool, itemTool] = catalogueTools(turn, [{ label: "Name" }], null);

  it("search_catalogue", async () => {
    vi.mocked(search).mockResolvedValue({ total: 0, rows: [] });
    const call = new AbortController();
    await searchTool!.run({ query: "bolt" }, context(call.signal));
    expect(vi.mocked(search)).toHaveBeenCalledWith("b", "bolt", { abortSignal: call.signal });
  });

  it("get_catalogue_item", async () => {
    vi.mocked(getByRef).mockResolvedValue({ found: false, suggestions: [] });
    const call = new AbortController();
    await itemTool!.run({ reference: "A-1" }, context(call.signal));
    expect(vi.mocked(getByRef)).toHaveBeenCalledWith("b", "A-1", { abortSignal: call.signal });
  });
});

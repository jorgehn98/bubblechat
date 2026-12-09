import { describe, expect, it } from "vitest";

import type { AppearanceSummary } from "@/cores/appearances";
import type { Bot } from "@/cores/bots";

import { appearanceOptions, botOptions, type Names } from "./_labels";

const at = new Date(0);
const bot = (id: string, name: string): [string, Bot] => [id, { id, clientId: "c", name, status: "active", createdAt: at }];
const appearance = (id: string, botId: string, name: string): [string, AppearanceSummary] => [
  id,
  { id, botId, name, domains: [], accent: "#000000", createdAt: at },
];

const names: Names = {
  bots: new Map([bot("b1", "Ventas"), bot("b2", "Soporte")]),
  appearances: new Map([appearance("a1", "b1", "Web"), appearance("a2", "b2", "Web"), appearance("a3", "b2", "Tienda")]),
};

describe("conversation filter options", () => {
  it("lists every visible bot by name after the 'all' option", () => {
    expect(botOptions(names, "All")).toEqual([
      { value: "", label: "All" },
      { value: "b2", label: "Soporte" },
      { value: "b1", label: "Ventas" },
    ]);
  });

  it("tells apart appearances with the same name by their bot", () => {
    expect(appearanceOptions(names, "All", undefined).map((o) => o.label)).toEqual(["All", "Tienda", "Web · Soporte", "Web · Ventas"]);
  });

  it("keeps a selected filter it cannot name, as unknown", () => {
    expect(botOptions(names, "All", "zz", "?").at(-1)).toEqual({ value: "zz", label: "?" });
    expect(botOptions(names, "All", "b1", "?")).toHaveLength(3);
    expect(appearanceOptions(names, "All", "b1", "a3", "?").map((o) => o.value)).toEqual(["", "a1", "a3"]);
  });

  it("keeps only the selected bot's appearances", () => {
    expect(appearanceOptions(names, "All", "b2")).toEqual([
      { value: "", label: "All" },
      { value: "a3", label: "Tienda" },
      { value: "a2", label: "Web" },
    ]);
  });
});

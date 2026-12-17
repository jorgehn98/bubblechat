import { describe, expect, it } from "vitest";

import { catalogueTools } from "./catalogue";
import { contactTools } from "./contact";
import { BUILTIN_NAMES } from "./external";
import { knowledgeTools } from "./knowledge";
import { createNoticeGate } from "./notice";

const turn = { conversationId: "c", clientId: "cl", botId: "b", appearanceId: "a", language: "en" };

describe("reserved built-in names", () => {
  it("cover every built-in tool, so an external tool never takes the name of a new one", () => {
    const gate = createNoticeGate({ appearanceId: turn.appearanceId, language: turn.language, shownBefore: false });
    const builtins = [
      ...knowledgeTools(turn),
      ...catalogueTools(turn, [{ label: "Name" }], "en"),
      ...contactTools(turn, [{ key: "email", type: "email", required: true, labels: { es: "Email", en: "Email" } }], gate).tools,
    ];
    expect(builtins.map((tool) => tool.name).filter((name) => !BUILTIN_NAMES.has(name))).toEqual([]);
    expect(builtins.length).toBeGreaterThan(0);
  });
});
import { expect, it } from "vitest";

import { headerAad } from "./headers";

it("binds a secret header to the bot and the lowercased name, so a ciphertext cannot move to another row or header", () => {
  expect(headerAad("bot-1")("X-Token")).toBe("led_forms:bot-1:header:x-token");
});

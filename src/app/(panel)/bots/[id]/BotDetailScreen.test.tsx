// @vitest-environment happy-dom
// Only a save of the agent remounts the page (to show the saved model, trimmed, in a fresh field). Pausing or
// resuming must leave the unsaved edits and the focus of the Agente form where they are.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { copy } from "@/app/dev/ui/templates/bot/_copy";
import { agentValues, MODELS_URL } from "@/app/dev/ui/templates/bot/_sample";

import type { BotAgentState } from "./actions";
import { BotDetailScreen } from "./BotDetailScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const c = copy.es;
async function action(_previous: BotAgentState, data: FormData): Promise<BotAgentState> {
  const intent = data.get("intent");
  return { intent: intent === "save" || intent === "resume" ? intent : "pause", notice: { tone: "success", text: "ok" } };
}

let root: Root;
let host: HTMLElement;

beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <BotDetailScreen
        bot={{ name: "Faro", status: "paused", subtitle: "" }}
        appearances={[]}
        kpis={[]}
        recent={[]}
        tab="agent"
        links={{ summary: "/s", agent: "/a", appearances: "/p", conversations: "/c" }}
        canEditAgent
        agent={{ values: agentValues, modelsUrl: MODELS_URL, texts: c.agent }}
        texts={c.texts}
        action={action}
      />,
    );
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const prompt = () => host.querySelector<HTMLTextAreaElement>("textarea[name=systemPrompt]")!;
const submit = (form: HTMLFormElement | null) =>
  act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

describe("BotDetailScreen", () => {
  it("takes the model and the fallbacks as plain text fields, with a link to OpenRouter's models in a new tab", () => {
    const model = host.querySelector<HTMLInputElement>("input[name=model]")!;
    expect([model.type, model.value, model.getAttribute("autocomplete"), model.getAttribute("spellcheck")]).toEqual(["text", agentValues.model, "off", "false"]);
    expect([...host.querySelectorAll<HTMLInputElement>("input[name=fallbackModels]")].map((input) => input.value)).toEqual([...agentValues.fallbackModels, ""]);
    expect(host.querySelector("select")).toBeNull();
    const link = host.querySelector<HTMLAnchorElement>(`a[href='${MODELS_URL}']`);
    expect(link).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
  });

  it("keeps the unsaved prompt (and its element) when the bot is resumed", async () => {
    const typed = prompt();
    typed.value = "Edited, not saved";
    const resume = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Reactivar"));
    await submit(resume?.closest("form") ?? null);
    expect(host.textContent).toContain("ok");
    expect(prompt()).toBe(typed);
    expect(prompt().value).toBe("Edited, not saved");
  });

  it("remounts after a save, so its fields start from the saved values", async () => {
    const before = prompt();
    await submit(before.closest("form"));
    expect(host.textContent).toContain("ok");
    expect(prompt()).not.toBe(before);
  });
});

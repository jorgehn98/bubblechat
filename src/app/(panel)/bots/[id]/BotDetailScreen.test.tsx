// @vitest-environment happy-dom
// Only a save of the agent remounts the page (to show the saved model, trimmed, in a fresh field). Pausing or
// resuming must leave the unsaved edits and the focus of the Agente form where they are.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { copy } from "@/app/dev/ui/templates/bot/_copy";
import { agentValues, MODELS_URL, PROVIDERS_URL } from "@/app/dev/ui/templates/bot/_sample";
import { REASONING_EFFORTS } from "@/cores/models";
import { dictionary } from "@/platform/i18n";

import { readAgentForm } from "./_agent-form";
import type { BotAgentState } from "./actions";
import { BotDetailScreen } from "./BotDetailScreen";
import { RetentionScreen } from "./RetentionScreen";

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
        agent={{ values: agentValues, modelsUrl: MODELS_URL, providersUrl: PROVIDERS_URL, texts: c.agent }}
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

/** What the Agente form posts with these fields, as the core receives it. */
function posted(entries: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ systemPrompt: "p", model: "a/b", ...entries })) data.set(key, value);
  return readAgentForm(data).patch;
}

describe("BotDetailScreen", () => {
  it("takes the model and the fallbacks as plain text fields, with a link to OpenRouter's models in a new tab", () => {
    const model = host.querySelector<HTMLInputElement>("input[name=model]")!;
    expect([model.type, model.value, model.getAttribute("autocomplete"), model.getAttribute("spellcheck")]).toEqual(["text", agentValues.model, "off", "false"]);
    expect([...host.querySelectorAll<HTMLInputElement>("input[name=fallbackModels]")].map((input) => input.value)).toEqual([...agentValues.fallbackModels, ""]);
    expect(host.querySelector("select[name=model]")).toBeNull();
    const link = host.querySelector<HTMLAnchorElement>(`a[href='${MODELS_URL}']`);
    expect(link).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
  });

  it("offers an empty provider, preferred by default, with a link to the saved model's providers in a new tab", () => {
    const provider = host.querySelector<HTMLInputElement>("input[name=provider]")!;
    expect([provider.value, provider.getAttribute("autocomplete"), provider.getAttribute("spellcheck")]).toEqual(["", "off", "false"]);
    const mode = host.querySelector<HTMLSelectElement>("select[name=providerMode]")!;
    expect([mode.value, [...mode.options].map((option) => option.value)]).toEqual(["prefer", ["prefer", "only"]]);
    expect(host.querySelector<HTMLAnchorElement>(`a[href='${PROVIDERS_URL}']`)).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
  });

  it("reads an empty provider as none, and anything but «only» as preferred", () => {
    expect(posted({ provider: "  ", providerMode: "only" })).toMatchObject({ provider: null, providerOnly: true });
    expect(posted({ provider: "deepinfra", providerMode: "only" })).toMatchObject({ provider: "deepinfra", providerOnly: true });
    expect(posted({ provider: "deepinfra", providerMode: "anything" })).toMatchObject({ provider: "deepinfra", providerOnly: false });
    expect(posted({})).toMatchObject({ provider: null, providerOnly: false });
  });

  it("offers the picture hosts empty, and reads them one per line", () => {
    expect(host.querySelector<HTMLTextAreaElement>("textarea[name=imageHosts]")!.value).toBe("");
    expect(posted({ imageHosts: " img.example.com \r\n\r\ncdn.example.org\n" })).toMatchObject({ imageHosts: ["img.example.com", "cdn.example.org"] });
    expect(posted({})).toMatchObject({ imageHosts: [] });
  });

  it("offers the reasoning effort with the model's own choice first, and every limit empty: nothing is limited by default", () => {
    const select = host.querySelector<HTMLSelectElement>("select[name=reasoningEffort]")!;
    expect([select.value, select.options[0]?.value, select.options[0]?.textContent]).toEqual(["", "", c.agent.reasoning.default]);
    // The levels of the list are the ones the core sends, in the same order.
    expect([...select.options].slice(1).map((option) => option.value)).toEqual([...REASONING_EFFORTS]);
    const limits = ["maxOutputTokens", "turnTimeoutSeconds", "toolTimeoutSeconds", "maxSteps", "maxToolCalls", "historyMessages", "mcpConcurrentCalls"].map((name) => host.querySelector<HTMLInputElement>(`input[name=${name}]`)!);
    expect(limits.map((input) => [input.value, input.placeholder])).toEqual(limits.map(() => ["", c.agent.limits.off]));
    expect([...host.querySelectorAll("fieldset legend")].map((legend) => legend.textContent)).toContain(c.agent.limits.title);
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

describe("BotDetailScreen settings", () => {
  it("does not send the focus of a saved cap to a field the retention card still marks invalid", async () => {
    const { spend, retention } = dictionary("es").bots.settings;
    await act(async () => {
      root.render(
        <BotDetailScreen
          bot={{ name: "Faro", status: "active", subtitle: "" }}
          appearances={[]}
          kpis={[]}
          recent={[]}
          tab="settings"
          links={{ summary: "/s", agent: "/a", settings: "/t", appearances: "/p", conversations: "/c" }}
          canEditAgent
          settings={{
            spend: { state: "none", value: "", figures: { month: "0 USD", hour: "0 USD", cap: null, ceiling: null }, percent: null, texts: spend },
            after: (
              <RetentionScreen
                values={{ conversations: 12, contacts: 24 }}
                texts={retention}
                action={async () => ({ kind: "contacts", typed: "0", error: "Entre 1 y 120." })}
              />
            ),
          }}
          texts={{ ...c.texts, tabs: { ...c.texts.tabs, settings: "Ajustes" } }}
          action={async () => ({ intent: "cap-save", spend: { value: "5", notice: { tone: "success", text: "Tope guardado." } } })}
        />,
      );
    });
    const months = host.querySelectorAll<HTMLInputElement>("input[name=months]")[1]!;
    await submit(months.closest("form"));
    expect(document.activeElement).toBe(months);
    months.blur();

    await submit(host.querySelector<HTMLInputElement>("input[name=monthlyUsd]")!.closest("form"));

    expect(months.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Tope guardado.");
  });
});

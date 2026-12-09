// @vitest-environment happy-dom
// What the screen shows of a secret and of the server's own text, and what a refused row says. happy-dom stands in for the browser.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import type { McpToolView, ServerEditorValues } from "./_editor";
import { NEW_SERVER, serverLimits } from "./_form";
import type { McpTestState, RefreshState, ServerFormState, ToolOptionsState } from "./actions";
import { McpServerScreen } from "./McpServerScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = dictionary("en");
const texts = m.tools.mcp.editor;

// A configured secret reaches the screen as only its name; the stray value is what a leak would look like.
const saved: ServerEditorValues = {
  ...NEW_SERVER,
  prefix: "crm",
  url: "https://crm.example.com/mcp",
  headers: [{ name: "Authorization", secret: true, value: "leaked-value" } as never],
};

const hostile = '<img src="x" onerror="alert(1)"> **not bold** <script>alert(2)</script>';
const tool = (over: Partial<McpToolView> = {}): McpToolView => ({
  remoteName: "get-item",
  exposedName: "crm_get_item",
  description: hostile,
  fingerprint: "fp-current",
  supported: true,
  enabled: false,
  personalData: false,
  recordFields: [],
  properties: ["id", "note"],
  example: '{\n  "id": 0,\n  "note": ""\n}',
  ...over,
});

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

type Saved = NonNullable<Parameters<typeof McpServerScreen>[0]["saved"]>;

async function render(tools: McpToolView[], over: Partial<Saved> = {}, initial: ServerEditorValues = saved) {
  if (host === undefined || !host.isConnected) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => {
    root?.render(
      <McpServerScreen
        title="crm"
        subtitle="s"
        backHref="/b"
        backLabel="Bot"
        initial={initial}
        limits={serverLimits()}
        texts={texts}
        headerTexts={m.tools.editor.headers}
        action={async (): Promise<ServerFormState> => ({})}
        saved={{
          name: "crm",
          connection: { status: "Not listed yet." },
          tools,
          refreshAction: async (): Promise<RefreshState> => ({}),
          optionsAction: async (): Promise<ToolOptionsState> => ({}),
          testAction: async (): Promise<McpTestState> => ({}),
          deleteAction: () => {},
          ...over,
        }}
      />,
    );
  });
}

const q = <T extends Element>(selector: string) => {
  const found = host?.querySelector<T>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};
const has = (selector: string) => host?.querySelector(selector) != null;

describe("McpServerScreen", () => {
  it("never renders a value for a configured secret: it posts keep, and a value field only appears when it is replaced", async () => {
    await render([]);

    expect(host?.innerHTML).not.toContain("leaked-value");
    expect(has('input[name="headers.0.value"]')).toBe(false);
    expect(q<HTMLInputElement>('input[name="headers.0.keep"]').value).toBe("1");
    expect(host?.textContent).toContain(m.tools.editor.headers.saved);
  });

  it("shows the description a third party wrote as plain text, whatever markup it carries, and never as elements", async () => {
    await render([tool()]);

    expect(host?.textContent).toContain(hostile);
    expect(has("img")).toBe(false);
    expect(has("script")).toBe(false);
    expect(host?.innerHTML).not.toContain("<img");
  });

  it("clamps a long description until it is asked for, and says which state the button leaves it in", async () => {
    await render([tool({ description: "word ".repeat(100) })]);
    const more = [...(host?.querySelectorAll("button") ?? [])].find((b) => b.textContent === texts.tools.showMore);
    expect(more?.getAttribute("aria-expanded")).toBe("false");

    await act(async () => more?.click());
    const less = [...(host?.querySelectorAll("button") ?? [])].find((b) => b.textContent === texts.tools.showLess);
    expect(less?.getAttribute("aria-expanded")).toBe("true");
  });

  it("posts the fingerprint of the entry as shown, with the tool's name, so the core can refuse a text the admin did not see", async () => {
    await render([tool()]);
    const rowForm = q<HTMLInputElement>('input[name="fingerprint"]').form;
    expect(q<HTMLInputElement>('input[name="fingerprint"]').value).toBe("fp-current");
    expect(rowForm?.querySelector<HTMLInputElement>('input[name="remoteName"]')?.value).toBe("get-item");
    expect([...(rowForm?.querySelectorAll<HTMLInputElement>('input[name="recordFields"]') ?? [])].map((box) => box.value)).toStrictEqual(["id", "note"]);
  });

  it("flags a changed tool, shows what it was and what it is now side by side, and warns above the table", async () => {
    await render(
      [tool({ changed: { before: { description: "Old text", schema: '{"old":true}' }, schema: '{"new":true}' } }), tool({ remoteName: "other", exposedName: "crm_other" })],
      { changedNotice: "1 tool changed since you approved it and was turned off. Review it before turning it on again." },
    );

    expect(host?.textContent).toContain(texts.tools.changed);
    expect(host?.textContent).toContain("1 tool changed since you approved it");
    const sides = [...(host?.querySelectorAll("details pre") ?? [])].map((pre) => pre.textContent);
    expect(sides).toStrictEqual(['{"old":true}', '{"new":true}']);
    expect(host?.querySelectorAll("details")).toHaveLength(1);
  });

  it("disables the controls of a tool that is not available, gives the reason and offers no save", async () => {
    await render([tool({ supported: false, reason: "name_conflict" })]);

    const rowForm = q<HTMLInputElement>('input[name="fingerprint"]').form!;
    expect(rowForm.querySelector("fieldset")?.disabled).toBe(true);
    expect(rowForm.querySelector('button[type="submit"]')).toBeNull();
    expect(host?.textContent).toContain(texts.tools.reasons.name_conflict);
  });

  it("shows the refusal of a row on that row only", async () => {
    const refused: ToolOptionsState = { remoteName: "get-item", errors: ["The tool changed since you loaded this page; review it again."] };
    await render([tool(), tool({ remoteName: "other", exposedName: "crm_other" })], { optionsAction: async () => refused });
    const first = q<HTMLInputElement>('input[name="fingerprint"]').form!;
    await act(async () => first.requestSubmit(first.querySelector<HTMLButtonElement>('button[type="submit"]')!));

    const alerts = [...(host?.querySelectorAll("[role=alert]") ?? [])];
    expect(alerts.map((alert) => alert.textContent)).toStrictEqual([refused.errors?.[0]]);
    expect(first.contains(alerts[0] ?? null)).toBe(true);
  });

  it("starts the test from the example of the chosen tool and shows the result as text", async () => {
    const answered: McpTestState = { result: { ok: true, duration: "12 ms", preview: '<b>not bold</b>' } };
    await render([tool(), tool({ remoteName: "other", exposedName: "crm_other", example: '{"x": ""}' })], { testAction: async () => answered });
    expect(q<HTMLTextAreaElement>('textarea[name="input"]').value).toBe('{\n  "id": 0,\n  "note": ""\n}');

    const testForm = q<HTMLTextAreaElement>('textarea[name="input"]').form!;
    await act(async () => testForm.requestSubmit(testForm.querySelector<HTMLButtonElement>('button[type="submit"]')!));
    expect(q<HTMLElement>("section[tabindex]").textContent).toBe("<b>not bold</b>");
    expect(has("section[tabindex] b")).toBe(false);
  });

  it("leaves the validation of the form to the panel, so its own es/en refusals show and not the browser's bubbles", async () => {
    await render([]);
    expect(q<HTMLFormElement>('input[name="prefix"]').form?.noValidate).toBe(true);
  });
});

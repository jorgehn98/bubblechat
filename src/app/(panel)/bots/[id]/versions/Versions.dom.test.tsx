// @vitest-environment happy-dom
// The version screen as the browser runs it: a matching version offers no restore, and confirming a restore submits
// through useFormAction and announces the result.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import { AgentVersionDetailTemplate } from "@/ui/templates/bot/AgentVersionDetailTemplate";
import { AgentVersionsListTemplate } from "@/ui/templates/bot/AgentVersionsListTemplate";
import type { RestoreVersionState } from "./actions";
import { VersionDetailScreen } from "./[versionId]/VersionDetailScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = dictionary("es");
const d = m.bots.versions.detail;
let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

function baseProps() {
  return {
    title: "Versión del 17 dic 2026, 10:30",
    subtitle: "Configuración del agente de Faro",
    backHref: "/bots/b/versions",
    backLabel: m.bots.versions.backToList,
    time: "17 dic 2026, 10:30",
    dateTime: "2026-12-17T10:30:00.000Z",
    actor: "Sistema",
    origin: m.bots.versions.origins.initial,
    matchesCurrent: false,
    changedFields: [m.bots.fields.prompt.label],
    changedRows: [],
    fields: [{ key: "model", label: m.bots.fields.model.label, value: "openai/gpt-5.5", changed: false }],
    promptChanged: true,
    promptFull: "Nuevo prompt",
    promptDiff: [
      { kind: "removed" as const, text: "Viejo prompt" },
      { kind: "added" as const, text: "Nuevo prompt" },
    ],
    diffFallback: false,
    texts: d,
  };
}

describe("version detail screen", () => {
  it("renders the diff with text prefixes, not only color, and shows the restore confirmation", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <VersionDetailScreen
          {...baseProps()}
          action={async (): Promise<RestoreVersionState> => ({ notice: { tone: "success", text: d.restoreSaved } })}
        />,
      );
    });
    expect(host.textContent).toContain(d.diffRemoved);
    expect(host.textContent).toContain(d.diffAdded);
    const diffBox = host.querySelector<HTMLElement>(`section[aria-label="${d.diffLabel}"]`)!;
    expect(diffBox.tabIndex).toBe(0);
    expect([...diffBox.querySelectorAll("span[aria-hidden='true']")].map((span) => span.textContent)).toEqual(["-", "+"]);
    const fullPrompt = host.querySelector<HTMLPreElement>("pre")!;
    expect(fullPrompt.tabIndex).toBe(0);
    expect(fullPrompt.getAttribute("aria-label")).toBe(d.fullPromptLabel);
    expect([...host.querySelectorAll("button")].some((button) => button.textContent?.includes(d.restore))).toBe(true);
  });

  it("confirms a restore through the action and announces the result", async () => {
    let calls = 0;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <VersionDetailScreen
          {...baseProps()}
          action={async (): Promise<RestoreVersionState> => {
            calls += 1;
            return { notice: { tone: "success", text: d.restoreSaved } };
          }}
        />,
      );
    });
    const button = (name: string) => [...host!.querySelectorAll("button")].find((candidate) => candidate.textContent === name);
    await act(async () => button(d.restore)!.click());
    expect(button(d.restoreConfirm)).toBeTruthy();
    const dialog = host.querySelector("dialog")!;
    expect(document.getElementById(dialog.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(d.restoreTitle);
    expect(document.getElementById(dialog.getAttribute("aria-describedby") ?? "")?.textContent).toBe(d.restoreDescription);
    await act(async () => {
      button(d.restoreConfirm)!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(calls).toBe(1);
    expect(host.textContent).toContain(d.restoreSaved);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(d.restoreSaved);
  });

  it("shows the empty state and the cursor links in the version list", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const texts = m.bots.versions.list;
    await act(async () => {
      root!.render(
        <AgentVersionsListTemplate
          title={m.bots.versions.title}
          subtitle="Configuración del agente de Faro"
          backHref="/bots/b?tab=agent"
          backLabel={m.bots.versions.backToList}
          rows={[]}
          previousHref="/bots/b/versions?cursor=next"
          firstHref="/bots/b/versions"
          texts={texts}
        />,
      );
    });
    expect(host.textContent).toContain(texts.empty);
    expect(host.querySelector('a[href="/bots/b/versions?cursor=next"]')?.textContent).toContain(texts.previous);
    expect(host.querySelector('a[href="/bots/b/versions"]')?.textContent).toContain(texts.first);
    expect(host.querySelector('a[href="/bots/b?tab=agent"]')?.textContent).toContain(m.bots.versions.backToList);
  });

  it("offers no restore button when the version already matches the current configuration", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <AgentVersionDetailTemplate {...baseProps()} matchesCurrent promptChanged={false} promptDiff={[]} changedFields={[]} />,
      );
    });
    expect(host.textContent).toContain(d.matchesCurrentNote);
    expect([...host.querySelectorAll("button")].some((button) => button.textContent?.includes(d.restore))).toBe(false);
  });
});

// The alert detail's contract: the execution's link only for http(s), opened apart and with the host it goes to,
// and the text an automation sent read in its own direction.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { AlertDetailTemplate } from "@/ui/templates/activity/AlertDetailTemplate";

import { noop } from "../../_actions";
import { alertSample } from "./_sample";
import type { AlertState } from "./_sample";

const a = dictionary("es").activity;
const html = (state: AlertState) =>
  renderToStaticMarkup(
    <AlertDetailTemplate {...alertSample("es", state)} backHref="/activity" deleteAction={noop} texts={{ ...a.alerts.detail, levels: a.levels, missing: a.missing }} />,
  );

describe("AlertDetailTemplate", () => {
  it("links the execution in a new tab, without opener or referrer, with its host beside it", () => {
    const out = html("full");
    expect(out).toContain('<a href="https://n8n.example.com/workflow/12/executions/345" target="_blank" rel="noopener noreferrer"');
    expect(out).toContain("Dominio: n8n.example.com");
  });

  it("leaves a URL that is not http(s) as text", () => {
    const out = html("text-url");
    expect(out).not.toContain('target="_blank"');
    expect(out).toContain("n8n.example.com/workflow/12/executions/345");
  });

  it("reads the title, source and detail in their own direction", () => {
    const out = html("rtl");
    for (const sent of ["שגיאה בצומת קריאה", "n8n · זרימה", "לא ניתן לקרוא את הגיליון"]) expect(out).toMatch(new RegExp(`dir="auto"[^>]*>${sent}<`));
  });

  it("says what an alert without bot, detail, link or declared time lacks", () => {
    const out = html("minimal");
    expect(out).toContain(a.alerts.detail.noBot);
    expect(out).toContain(a.missing);
  });
});
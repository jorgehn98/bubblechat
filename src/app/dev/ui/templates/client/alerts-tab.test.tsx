// The Alerts tab of a client: the example body scrolls in a region the keyboard can reach, named by its heading,
// and the key appears only when the screen hands it over.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { AlertsTab } from "@/ui/templates/client/AlertsTab";

import { noop } from "../../_actions";
import { alertsSample } from "./_sample";

const texts = dictionary("es").clients.alerts;
const actions = { create: noop, regenerate: noop, revoke: noop };

describe("AlertsTab", () => {
  it("puts the example in a focusable region named by its heading", () => {
    const out = renderToStaticMarkup(<AlertsTab texts={texts} actions={actions} {...alertsSample("es", "alerts-active")} />);
    const region = /<section aria-labelledby="([^"]+)" tabindex="0"[^>]*><pre/.exec(out);
    expect(region).not.toBeNull();
    expect(out).toContain(`<h3 id="${region![1]}"`);
    expect(out).toMatch(new RegExp(`<h3 id="${region![1]}"[^>]*>${texts.n8n.example}</h3>`));
  });

  it("shows the key only right after it was created, and its prefix otherwise", () => {
    const created = alertsSample("es", "alerts-created");
    expect(renderToStaticMarkup(<AlertsTab texts={texts} actions={actions} {...created} />)).toContain(created.newKey);
    const out = renderToStaticMarkup(<AlertsTab texts={texts} actions={actions} {...alertsSample("es", "alerts-active")} />);
    expect(out).not.toContain(created.newKey);
    expect(out).toContain("bcalr_q7Tz2m…");
    expect(renderToStaticMarkup(<AlertsTab texts={texts} actions={actions} {...alertsSample("es", "alerts-none")} />)).toContain(texts.none);
  });
});
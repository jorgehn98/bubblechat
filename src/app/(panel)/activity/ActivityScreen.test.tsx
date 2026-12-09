import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import { ActivityScreen, type ActivityScreenProps } from "./ActivityScreen";
import type { ChangeRow, EventRow } from "./_rows";

const t = dictionary("es").activity;
const BOT = "9b8a7c6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d";

const base: Omit<ActivityScreenProps, "table"> = {
  texts: t,
  tabs: [
    { href: "/activity", label: t.tabs.events, current: true },
    { href: "/activity?tab=changes", label: t.tabs.changes, current: false },
  ],
  filters: { action: "/activity", hidden: {}, fields: [{ name: "from", label: t.filters.from, value: "" }] },
};

const eventRow: EventRow = {
  id: 7,
  at: "5 nov 2026, 23:30:15",
  level: "error",
  levelLabel: "Error",
  label: "Llamada al modelo fallida",
  code: "models.call_failed",
  client: { text: "Lumbre Norte", isId: false, href: "/clients/c1" },
  subject: { typeLabel: "Llamada al modelo", id: "turn-1" },
  data: ["botId=b1", "step=0"],
};

const changeRow: ChangeRow = {
  id: 3,
  at: "5 nov 2026, 23:30:15",
  actor: { text: "Sistema", id: "leads", href: "/activity?tab=changes&actor=leads" },
  label: null,
  code: "nobody.knows",
  client: null,
  subject: { typeLabel: "Bot", id: BOT, href: `/bots/${BOT}` },
  fields: ["status"],
};

const render = (props: Partial<ActivityScreenProps> & Pick<ActivityScreenProps, "table">) => renderToStaticMarkup(<ActivityScreen {...base} {...props} />);

describe("ActivityScreen", () => {
  it("shows an event with its label and raw code, its level word, its client and its data", () => {
    const html = render({ table: { kind: "events", rows: [eventRow] }, meta: "1 evento" });
    for (const text of ["Llamada al modelo fallida", "models.call_failed", "Error", "Lumbre Norte", "botId=b1", "step=0", "Hora (UTC)", "Los días cuentan en UTC."]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('href="/clients/c1"');
    expect(html).toContain('aria-current="page"');
  });

  it("links an actor's name to that actor's changes and shows a code with no label as the code alone", () => {
    const html = render({ table: { kind: "changes", rows: [changeRow] } });
    expect(html).toContain('href="/activity?tab=changes&amp;actor=leads"');
    expect(html).toContain("Sistema");
    expect(html).toContain("nobody.knows");
    expect(html).toContain(`href="/bots/${BOT}"`);
  });

  it("offers the way to remove an actor filter set from the table, and keeps it in the form", () => {
    const html = render({
      table: { kind: "changes", rows: [changeRow] },
      filters: { ...base.filters, hidden: { tab: "changes", actor: "leads" }, actor: { text: "Actor: leads", removeHref: "/activity?tab=changes" } },
    });
    expect(html).toContain("Actor: leads");
    expect(html).toContain('href="/activity?tab=changes"');
    expect(html).toContain('<input type="hidden" name="actor" value="leads"/>');
  });

  it("says there is nothing yet, or that the filters leave nothing with the way to clear them", () => {
    expect(render({ table: { kind: "events", rows: [] } })).toContain(t.events.empty);
    const filtered = render({ table: { kind: "changes", rows: [] }, filters: { ...base.filters, clearHref: "/activity?tab=changes" } });
    expect(filtered).toContain(t.changes.noResults);
    expect(filtered).toContain(t.filters.clear);
  });

  it("replaces the table with the error and a retry link when the read failed", () => {
    const html = render({ table: { kind: "events", rows: [] }, error: { retryHref: "/activity?level=error" } });
    expect(html).toContain(t.error);
    expect(html).toContain('href="/activity?level=error"');
    expect(html).not.toContain(t.events.empty);
  });
});
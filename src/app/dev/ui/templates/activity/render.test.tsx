// The activity template's contract with the page that wires it (T37): the level, the raw code
// and the subject's link, the two actors that are not people, and the empty states.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ActivityTemplate } from "@/ui/templates/activity/ActivityTemplate";
import type { ActivityTemplateProps } from "@/ui/templates/activity/ActivityTemplate";

import { copy } from "./_copy";
import { actorOptions, changeRows, clientOptions, coreOptions, eventRows, subjectTypeOptions } from "./_sample";

const c = copy.es;
const options = (rest: Array<{ value: string; label: string }>) => [{ value: "", label: "Todos" }, ...rest];

const common = {
  hrefs: { events: "/activity", changes: "/activity?tab=changes" },
  filterAction: "/activity",
  clearFiltersHref: "/activity",
  texts: c.texts,
};

const events = (rest: Partial<Extract<ActivityTemplateProps, { tab: "events" }>> = {}): ActivityTemplateProps => ({
  ...common,
  tab: "events",
  rows: eventRows("es"),
  filters: { level: "", client: { options: options(clientOptions), value: "" }, core: { options: options(coreOptions), value: "" } },
  ...rest,
});

const changes = (rest: Partial<Extract<ActivityTemplateProps, { tab: "changes" }>> = {}): ActivityTemplateProps => ({
  ...common,
  tab: "changes",
  rows: changeRows("es"),
  filters: {
    client: { options: options(clientOptions), value: "" },
    actor: { options: options(actorOptions), value: "" },
    subjectType: { options: options(subjectTypeOptions("es")), value: "" },
  },
  ...rest,
});

const html = (props: ActivityTemplateProps) => renderToStaticMarkup(<ActivityTemplate {...props} />);

describe("ActivityTemplate events", () => {
  it("shows each level as a word, the raw code under the label, and links a subject that has a page", () => {
    const out = html(events());
    for (const level of ["Error", "Aviso", "Info"]) expect(out).toContain(`>${level}</span>`);
    expect(out).toContain("models.spend_cap_reached");
    expect(out).toMatch(/<a [^>]*href="[^"]*\/bot"[^>]*>bot_4k9x2m7q<\/a>/);
  });

  it("shows the raw code once when the catalogue had no label for it", () => {
    const out = html(events());
    expect(out.split("conversations.transcript_viewed").length - 1).toBe(1);
  });

  it("offers to clear the filters only when they are what emptied the table", () => {
    const none = html(events({ rows: [] }));
    expect(none).toContain(c.texts.events.empty);
    expect(none).not.toContain(c.texts.clearFilters);
    const filtered = html(events({ rows: [], filtered: true }));
    expect(filtered).toContain(c.texts.events.noResults);
    expect(filtered).toContain(c.texts.clearFilters);
  });

  it("replaces the table with the message and a retry link when the read failed", () => {
    const out = html(events({ rows: [], error: { retryHref: "/activity?level=error" } }));
    expect(out).toContain(c.texts.error.message);
    expect(out).toContain('href="/activity?level=error"');
    expect(out).not.toContain("<table");
  });
});

describe("ActivityTemplate changes", () => {
  it("names the jobs and a deleted user from the texts, and shows a user by name", () => {
    const out = html(changes());
    expect(out).toContain(c.texts.actor.system);
    expect(out).toContain(c.texts.actor.deleted);
    expect(out).toContain("Admin");
  });

  it("keeps the subject of an erased record as text, and the changed fields as names", () => {
    const out = html(changes());
    expect(out).toContain("led_6m1z9c");
    expect(out).not.toMatch(/<a [^>]*>led_6m1z9c<\/a>/);
    expect(out).toContain("monthly_cap");
  });
});

describe("ActivityTemplate, what the wired page adds", () => {
  it("links the client's name only when the page gives its link, and says the days count in UTC", () => {
    const out = html(
      events({
        rows: [
          { ...eventRows("es")[0]!, id: "a", client: "Ciclos Alameda", clientHref: "/clients/c1" },
          { ...eventRows("es")[0]!, id: "b", client: "c2-unresolved", clientHref: undefined },
        ],
        texts: { ...c.texts, filters: { ...c.texts.filters, daysHelp: "Los días cuentan en UTC." } },
      }),
    );
    expect(out).toMatch(/<a [^>]*href="\/clients\/c1"[^>]*>Ciclos Alameda<\/a>/);
    expect(out).toContain("c2-unresolved");
    expect(out).not.toContain("/clients/c2");
    expect(out).toContain("Los días cuentan en UTC.");
  });

  it("shows an actor's id under its name, links the name, and offers the chip that removes an actor filter", () => {
    const row = changeRows("es")[0]!;
    const out = html(
      changes({
        rows: [{ ...row, actor: { kind: "system", id: "leads", href: "/activity?tab=changes&actor=leads" } }],
        filters: {
          client: { options: options(clientOptions), value: "" },
          actor: { options: options([{ value: "admin", label: "Admin" }]), value: "admin", name: "actorType" },
          actorChip: { text: "Actor: leads", removeLabel: "Quitar", removeHref: "/activity?tab=changes" },
          subjectType: { options: options(subjectTypeOptions("es")), value: "" },
        },
      }),
    );
    expect(out).toMatch(/<a [^>]*href="\/activity\?tab=changes&amp;actor=leads"[^>]*>/);
    expect(out).toContain("<code");
    expect(out).toContain(">leads</code>");
    expect(out).toContain('name="actorType"');
    expect(out).toContain("Actor: leads");
    expect(out).toContain('href="/activity?tab=changes"');
  });
});
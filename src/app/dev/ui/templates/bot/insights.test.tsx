// The bot's month block: the cost and the link to the analytics settings are the admin's (even when the page
// passes them by mistake), and the two states without analysis show the usage figures only.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BotInsights } from "@/ui/templates/bot/BotInsights";
import type { BotInsightsProps } from "@/ui/templates/bot/BotInsights";

import { copy } from "./_copy";
import { insightsMetricsOnly, insightsReady } from "./_sample";

const c = copy.es;
const links = { flagged: "/f", unresolved: "/u", unanswered: "/q" };
// Spanish money has a no-break space before the sign.
const COST = "2,23\u00a0€";

const props = (view: BotInsightsProps["view"], showCost: boolean): BotInsightsProps => ({
  title: c.months["2026-12"],
  month: { value: "2026-12", options: [{ value: "2026-12", label: c.months["2026-12"] }] },
  view,
  showCost,
  texts: c.insights,
});

describe("BotInsights cost", () => {
  it("shows the admin the month's AI cost", () => {
    const html = renderToStaticMarkup(<BotInsights {...props(insightsReady("es", links, true), true)} />);
    expect(html).toContain(COST);
    expect(html).toContain(c.insights.cost.label);
  });

  it("shows a client user none of it, even when the view carries it", () => {
    const html = renderToStaticMarkup(<BotInsights {...props(insightsReady("es", links, true), false)} />);
    expect(html).not.toContain(COST);
    expect(html).not.toContain(c.insights.cost.label);
  });

  it("shows the client the tokens of every purpose and nothing of the cost", () => {
    const html = renderToStaticMarkup(<BotInsights {...props(insightsReady("es", links, false), false)} />);
    expect(html).toContain("86.200");
    // Every figure of the column is grouped alike, the 4-digit one too.
    expect(html).toContain("9.800");
    expect(html).toContain(c.insights.appearances.meta);
  });
});

const off = (showCost: boolean) =>
  renderToStaticMarkup(<BotInsights {...props(insightsMetricsOnly("es", { state: "off", settingsHref: "/settings" }, showCost), showCost)} />);

describe("BotInsights without analysis", () => {
  it("gives the admin the link to the analytics settings", () => {
    expect(off(true)).toContain('href="/settings"');
  });

  it("gives a client user the sentence only", () => {
    const html = off(false);
    expect(html).toContain(c.insights.off);
    expect(html).not.toContain('href="/settings"');
    expect(html).not.toContain(c.insights.offSettings);
  });

  it("shows the usage figures but not the analysed ones", () => {
    const html = off(false);
    expect(html).toContain(c.insights.kpis.conversations);
    expect(html).not.toContain(c.insights.kpis.resolved);
    expect(html).not.toContain(c.insights.attention.title);
  });

  it("says when analysis starts while nothing is analysed yet", () => {
    const html = renderToStaticMarkup(<BotInsights {...props(insightsMetricsOnly("es", { state: "waiting", minutes: "30" }, false), false)} />);
    expect(html).toContain("30 minutos sin mensajes");
  });
});

describe("BotInsights error", () => {
  it("keeps the last good month under the alert, and names it only then", () => {
    const withLast = renderToStaticMarkup(
      <BotInsights {...props({ state: "error", retryHref: "/retry", last: insightsReady("es", links, false) }, false)} />,
    );
    expect(withLast).toContain(c.insights.errorLast);
    expect(withLast).toContain('href="/retry"');
    expect(withLast).toContain(c.insights.kpis.conversations);
    expect(withLast).toContain("86.200");

    const bare = renderToStaticMarkup(<BotInsights {...props({ state: "error", retryHref: "/retry" }, false)} />);
    expect(bare).toContain(c.insights.error);
    expect(bare).not.toContain(c.insights.errorLast);
    expect(bare).not.toContain(c.insights.kpis.conversations);
  });
});

describe("BotInsights resolved share", () => {
  it("arrives calculated: 9 resolved of the 12 that are not unclear, 75 %", () => {
    const html = renderToStaticMarkup(<BotInsights {...props(insightsReady("es", links, false), false)} />);
    expect(html).toContain("75");
    expect(html).toContain("Sin contar las 2 poco claras");
  });
});

// Admin-only controls must not reach a client user's markup, even when the
// caller passes the admin data by mistake: the template decides by `canEdit…`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { spendView } from "@/app/(panel)/bots/[id]/_spend";
import { dictionary } from "@/platform/i18n";
import { BotDetailTemplate } from "@/ui/templates/bot/BotDetailTemplate";
import type { BotDetailTemplateProps } from "@/ui/templates/bot/BotDetailTemplate";
import { SpendCard } from "@/ui/templates/bot/SpendCard";

import { noop } from "../../_actions";
import { copy } from "./_copy";
import { agentValues, appearances, MODELS_URL, PROVIDERS_URL, spendStates } from "./_sample";

const c = copy.es;

function props(canEditAgent: boolean): BotDetailTemplateProps {
  return {
    bot: { name: "Faro", status: "active", subtitle: c.subtitle },
    appearances: appearances.map((a) => ({ ...a, conversations30d: "1" })),
    kpis: [],
    recent: [],
    tab: "settings",
    links: { summary: "/s", agent: "/a", settings: "/st", appearances: "/ap", conversations: "/c" },
    canEditAgent,
    settings: <SpendCard {...spendView("es", dictionary("es"), spendStates["spend-near"])} save={noop} remove={noop} texts={dictionary("es").bots.settings.spend} />,
    agent: {
      values: agentValues,
      modelsUrl: MODELS_URL,
      providersUrl: PROVIDERS_URL,
      action: noop,
      pauseAction: noop,
      resumeAction: noop,
      tools: [{ key: "leads", state: "off", reason: c.toolReasons.leads, href: "/lf" }],
      texts: c.agent,
    },
    texts: c.texts,
  };
}

describe("BotDetailTemplate admin controls", () => {
  it("renders the agent form for the admin", () => {
    const html = renderToStaticMarkup(<BotDetailTemplate {...props(true)} tab="agent" />);
    expect(html).toContain('name="systemPrompt"');
    expect(html).toContain(c.agent.tools.title);
    expect(html).toContain('href="/lf"');
  });

  it("links the Agente and Ajustes tabs from the summary, where their data is not read", () => {
    const html = renderToStaticMarkup(<BotDetailTemplate {...props(true)} tab="summary" agent={undefined} settings={undefined} />);
    expect(html).toContain('href="/a"');
    expect(html).toContain('href="/st"');
    expect(html).not.toContain('name="systemPrompt"');
    expect(html).not.toContain('name="monthlyUsd"');
  });

  it("links neither tab to a client user, on any tab", () => {
    for (const tab of ["summary", "agent", "settings"] as const) {
      const html = renderToStaticMarkup(<BotDetailTemplate {...props(false)} tab={tab} />);
      expect(html).not.toContain('href="/a"');
      expect(html).not.toContain('href="/st"');
    }
  });

  it("renders the spend card and its tab for the admin", () => {
    const html = renderToStaticMarkup(<BotDetailTemplate {...props(true)} />);
    expect(html).toContain('name="monthlyUsd"');
    expect(html).toContain('href="/st"');
  });

  it("renders no agent tab, form or built-in tools for a client user, even with agent data", () => {
    const html = renderToStaticMarkup(<BotDetailTemplate {...props(false)} tab="agent" />);
    expect(html).not.toContain('name="systemPrompt"');
    expect(html).not.toContain(`>${c.texts.tabs.agent}<`);
    expect(html).not.toContain(agentValues.systemPrompt.slice(0, 40));
    expect(html).not.toContain(c.agent.tools.title);
    expect(html).not.toContain('href="/lf"');
  });

  it("renders no Ajustes tab nor spend card for a client user, even with the settings data and the tab asked for", () => {
    const html = renderToStaticMarkup(<BotDetailTemplate {...props(false)} />);
    expect(html).not.toContain('name="monthlyUsd"');
    expect(html).not.toContain('href="/st"');
    expect(html).not.toContain(c.texts.tabs.settings);
    expect(html).not.toContain(dictionary("es").bots.settings.spend.title);
  });
});

// Admin-only controls must not reach a client user's markup, even when the
// caller passes the admin data by mistake: the template decides by `canEdit…`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BotDetailTemplate } from "@/ui/templates/bot/BotDetailTemplate";
import type { BotDetailTemplateProps } from "@/ui/templates/bot/BotDetailTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";
import { agentValues, appearances, models } from "./_sample";

const c = copy.es;

function props(canEditAgent: boolean): BotDetailTemplateProps {
  return {
    bot: { name: "Faro", status: "active", subtitle: c.subtitle },
    appearances: appearances.map((a) => ({ ...a, conversations30d: "1" })),
    kpis: [],
    recent: [],
    tab: "agent",
    links: { summary: "/s", agent: "/a", appearances: "/ap", conversations: "/c" },
    canEditAgent,
    agent: { values: agentValues, models, action: noop, pauseAction: noop, resumeAction: noop, texts: c.agent },
    texts: c.texts,
  };
}

describe("BotDetailTemplate admin controls", () => {
  it("renders the agent form for the admin", () => {
    const html = renderToStaticMarkup(<BotDetailTemplate {...props(true)} />);
    expect(html).toContain('name="systemPrompt"');
  });

  it("renders no agent tab or form for a client user, even with agent data", () => {
    const html = renderToStaticMarkup(<BotDetailTemplate {...props(false)} />);
    expect(html).not.toContain('name="systemPrompt"');
    expect(html).not.toContain(`>${c.texts.tabs.agent}<`);
    expect(html).not.toContain(agentValues.systemPrompt.slice(0, 40));
  });
});
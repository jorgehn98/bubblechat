import { dictionary, plural } from "@/platform/i18n";
import { Button } from "@/ui/controls/Button";
import { BotDetailTemplate } from "@/ui/templates/bot/BotDetailTemplate";
import type { BotInsightsView } from "@/ui/templates/bot/BotInsights";
import { RetentionCard } from "@/ui/templates/bot/RetentionCard";
import { SpendCard } from "@/ui/templates/bot/SpendCard";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { spendView } from "@/app/(panel)/bots/[id]/_spend";

import { galleryContext } from "../../_context";
import { sample } from "../../_sample";
import { ShellB } from "../_shell-b";
import { keptParams, pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { agentValues, appearances, faroConversations, insightsMetricsOnly, insightsReady, manyAppearances, MODELS_URL, PROVIDERS_URL, spendStates, timeSavedSample } from "./_sample";

const SPEND_STATES = ["spend-none", "spend-ok", "spend-near", "spend-reached", "spend-pending"] as const;
const INSIGHTS_STATES = ["insights-loading", "insights-empty", "insights-error", "analytics-off", "analytics-off-client", "analytics-waiting"] as const;
const STATES = ["admin", "agent", "client", "paused", "many", ...INSIGHTS_STATES, ...SPEND_STATES] as const;

/**
 * BotDetailTemplate: ?state=admin (Resumen, with the month's analytics and the bot's cost) | agent (Agente tab) |
 * client (Resumen without the cost, no Agente tab) | paused | many (six appearances) | insights-loading, insights-empty
 * (a month without conversations), insights-error (the block failed), analytics-off (admin: with the link to the
 * settings) | analytics-off-client (one sentence) | analytics-waiting (on, nothing analysed yet) | spend-none, spend-ok,
 * spend-near, spend-reached, spend-pending (the Ajustes tab's spend card).
 */
export default async function BotGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/bot`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const client = state === "client" || state === "analytics-off-client";
  const role = client ? "client" : "admin";
  const paused = state === "paused";
  const status = paused ? "paused" : "active";
  const transcript = stateHref(ctx, role, `${T}/transcript`);
  const spend = SPEND_STATES.find((s) => s === state);
  const m = dictionary(ctx.lang);
  const links = {
    flagged: stateHref(ctx, client ? "client-flagged" : "flagged", `${T}/conversations`),
    unresolved: stateHref(ctx, client ? "client-unresolved" : "unresolved", `${T}/conversations`),
    unanswered: stateHref(ctx, role, `${T}/unanswered`),
  };
  const settingsHref = stateHref(ctx, "analytics-off", `${T}/settings`);
  const insightsView: BotInsightsView =
    state === "insights-loading"
      ? { state: "loading" }
      : state === "insights-empty"
        ? { state: "empty", action: { href: stateHref(ctx, role, `${T}/appearance`), label: c.insightsEmptyAction } }
        : state === "insights-error"
          ? { state: "error", retryHref: stateHref(ctx, state), last: insightsReady(ctx.lang, links, !client) }
          : state === "analytics-off" || state === "analytics-off-client"
            ? insightsMetricsOnly(ctx.lang, { state: "off", settingsHref: client ? undefined : settingsHref }, !client)
            : state === "analytics-waiting"
              ? insightsMetricsOnly(ctx.lang, { state: "waiting", minutes: "30" }, !client)
              : insightsReady(ctx.lang, links, !client);

  const finding = paused
    ? {
        tone: "warn" as const,
        label: c.pausedFinding.label,
        text: c.pausedFinding.text,
        action: (
          <form action={noop}>
            <Button type="submit" variant="primary">
              {c.pausedFinding.action}
            </Button>
          </form>
        ),
      }
    : {
        tone: "warn" as const,
        label: c.finding.label,
        text: c.finding.text,
        action: (
          <Button variant="primary" href={stateHref(ctx, role, `${T}/conversations`)} iconEnd="arrow">
            {c.finding.action}
          </Button>
        ),
      };

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current={client ? "home" : "bots"}
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <BotDetailTemplate
        bot={{ name: sample.bot, status, subtitle: c.subtitle }}
        appearances={(state === "many" ? manyAppearances : appearances).map((a) => ({
          ...a,
          conversations30d: plural(ctx.lang, dictionary(ctx.lang).bots.detail.in30d, a.conversations30d),
          href: stateHref(ctx, role, `${T}/appearance`),
        }))}
        finding={finding}
        // The month's figures of the insights block replace the 7-day strip.
        kpis={[]}
        insights={{
          title: c.months["2026-12"],
          meta: c.insightsMeta,
          month: {
            value: "2026-12",
            options: Object.entries(c.months).map(([value, label]) => ({ value, label })),
            action: `${T}/bot`,
            hidden: { ...keptParams(ctx), state },
          },
          view: insightsView,
          showCost: !client,
          timeSaved: client ? undefined : timeSavedSample(ctx.lang, stateHref(ctx, state), state === "insights-error"),
          texts: c.insights,
        }}
        recent={faroConversations(ctx.lang).map((row) => ({ ...row, href: transcript, cost: undefined }))}
        tab={state === "agent" ? "agent" : spend !== undefined ? "settings" : "summary"}
        links={{
          summary: stateHref(ctx, client ? "client" : "admin"),
          agent: stateHref(ctx, "agent"),
          settings: client ? undefined : stateHref(ctx, "spend-ok"),
          appearances: stateHref(ctx, role, `${T}/appearance`),
          conversations: stateHref(ctx, role, `${T}/conversations`),
          // The knowledge gallery opens on its empty state; "ready" matches the tools card.
          knowledge: stateHref(ctx, client ? "client" : "ready", `${T}/knowledge`),
          contacts: stateHref(ctx, role, `${T}/contacts`),
          newAppearance: client ? undefined : stateHref(ctx, "create", `${T}/appearance`),
        }}
        canEditAgent={!client}
        agent={
          client
            ? undefined
            : {
                values: agentValues,
                modelsUrl: MODELS_URL,
                providersUrl: PROVIDERS_URL,
                action: noop,
                pauseAction: noop,
                resumeAction: noop,
                tools: [
                  { key: "knowledge", state: "active", reason: c.toolReasons.knowledge, href: stateHref(ctx, "ready", `${T}/knowledge`) },
                  { key: "catalogue", state: "empty", reason: c.toolReasons.catalogue, href: stateHref(ctx, undefined, `${T}/catalogue`) },
                  { key: "leads", state: "off", reason: c.toolReasons.leads, href: stateHref(ctx, undefined, `${T}/lead-form`) },
                ],
                texts: c.agent,
              }
        }
        settings={
          client
            ? undefined
            : (
                <>
                  <SpendCard {...spendView(ctx.lang, m, spendStates[spend ?? "spend-ok"])} save={noop} remove={noop} texts={m.bots.settings.spend} />
                  <RetentionCard values={{ conversations: 12, contacts: 24 }} action={noop} result={{}} texts={m.bots.settings.retention} />
                </>
              )
        }
        texts={c.texts}
      />
    </ShellB>
  );
}

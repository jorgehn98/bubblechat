import { dictionary } from "@/platform/i18n";
import { Button } from "@/ui/controls/Button";
import { BotDetailTemplate } from "@/ui/templates/bot/BotDetailTemplate";
import { RetentionCard } from "@/ui/templates/bot/RetentionCard";
import { SpendCard } from "@/ui/templates/bot/SpendCard";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { spendView } from "@/app/(panel)/bots/[id]/_spend";

import { galleryContext } from "../../_context";
import { count, sample } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { agentValues, appearances, faroConversations, kpiValues, manyAppearances, MODELS_URL, spendStates } from "./_sample";

const SPEND_STATES = ["spend-none", "spend-ok", "spend-near", "spend-reached", "spend-pending"] as const;
const STATES = ["admin", "agent", "client", "paused", "many", ...SPEND_STATES] as const;

/**
 * BotDetailTemplate: ?state=admin (Resumen) | agent (Agente tab) | client (no Agente tab) | paused | many (six
 * appearances) | spend-none, spend-ok, spend-near, spend-reached, spend-pending (the Ajustes tab's spend card).
 */
export default async function BotGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/bot`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const client = state === "client";
  const role = client ? "client" : "admin";
  const paused = state === "paused";
  const status = paused ? "paused" : "active";
  const transcript = stateHref(ctx, role, `${T}/transcript`);
  const spend = SPEND_STATES.find((s) => s === state);
  const m = dictionary(ctx.lang);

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
          conversations30d: count(ctx.lang, a.conversations30d),
          href: stateHref(ctx, role, `${T}/appearance`),
        }))}
        finding={finding}
        kpis={c.kpis.map((k, i) => {
          const { value, unit } = kpiValues[i]!;
          return { ...k, value: count(ctx.lang, value), unit, deltaTone: i === 2 ? "warn" : "neutral" };
        })}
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

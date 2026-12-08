import { Button } from "@/ui/controls/Button";
import { BotDetailTemplate } from "@/ui/templates/bot/BotDetailTemplate";

import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { sample } from "../../_sample";
import { pickState, ShellB, stateHref } from "../_shell-b";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { agentValues, appearances, faroConversations, kpiValues, models } from "./_sample";

const STATES = ["admin", "agent", "client", "paused"] as const;

/** BotDetailTemplate: ?state=admin (Resumen) | agent (Agente tab) | client (no Agente tab) | paused. */
export default async function BotGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/bot`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const client = state === "client";
  const role = client ? "client" : "admin";
  const paused = state === "paused";
  const status = paused ? "paused" : "active";
  const transcript = stateHref(ctx, role, `${T}/transcript`);

  const finding = paused
    ? {
        tone: "warn" as const,
        label: c.pausedFinding.label,
        text: c.pausedFinding.text,
        action: (
          <form action="#resumed">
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
        appearances={appearances.map((a) => ({ ...a, href: stateHref(ctx, role, `${T}/appearance`) }))}
        finding={finding}
        kpis={c.kpis.map((k, i) => ({ ...k, ...kpiValues[i]!, deltaTone: i === 2 ? "warn" : "neutral" }))}
        recent={faroConversations(ctx.lang).map((row) => ({ ...row, href: transcript, cost: undefined }))}
        tab={state === "agent" ? "agent" : "summary"}
        links={{
          summary: stateHref(ctx, client ? "client" : "admin"),
          agent: stateHref(ctx, "agent"),
          appearances: stateHref(ctx, role, `${T}/appearance`),
          conversations: stateHref(ctx, role, `${T}/conversations`),
          newAppearance: client ? undefined : "#new-appearance",
        }}
        canEditAgent={!client}
        agent={
          client
            ? undefined
            : {
                values: agentValues,
                models,
                action: "#saved",
                pauseAction: "#paused",
                resumeAction: "#resumed",
                texts: c.agent,
              }
        }
        texts={c.texts}
      />
    </ShellB>
  );
}

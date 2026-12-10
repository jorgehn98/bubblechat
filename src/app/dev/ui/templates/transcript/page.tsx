import { dictionary } from "@/platform/i18n";
import { TranscriptTemplate } from "@/ui/templates/transcript/TranscriptTemplate";
import type { TranscriptAnalysisView } from "@/ui/templates/transcript/AnalysisCard";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { sample } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { analysisWords } from "../conversations/_copy";
import { copy } from "./_copy";
import { analysis, conversation, itemsFor, modelCalls } from "./_sample";

const STATES = ["admin", "client", "pending", "failed", "off-admin", "off-client"] as const;

/**
 * TranscriptTemplate: ?state=admin (analysis with its model; model, tokens, cost in the instance currency and in
 * USD credits, tool names and details) | client (analysis without the model, no cost, tool calls as a summary only) |
 * pending (waiting to be analysed) | failed (the analysis failed) | off-admin (analytics off, with the link to its
 * settings) | off-client (analytics off, one sentence).
 */
export default async function TranscriptGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/transcript`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const admin = state !== "client" && state !== "off-client";
  const role = admin ? "admin" : "client";
  const { usage } = conversation;
  const words = analysisWords[ctx.lang];
  const analysed = state === "admin" || state === "client";

  const view: TranscriptAnalysisView =
    state === "pending"
      ? { state: "pending", minutes: "30" }
      : state === "failed"
        ? { state: "failed", reason: c.failedReason }
        : state === "off-admin" || state === "off-client"
          ? { state: "off" }
          : {
              state: "done",
              summary: analysis.summary[ctx.lang],
              intent: words.intents.product_info,
              topics: analysis.topics,
              sentiment: words.sentiments.neutral,
              resolution: words.resolutions.unresolved,
              unanswered: analysis.unanswered,
              flag: words.flags.bot_error,
              analyzedAt: analysis.analyzedAt[ctx.lang],
              // Never hand the model to a client user's page.
              model: admin ? analysis.model : undefined,
            };

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current="conversations"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <TranscriptTemplate
        title={conversation.title}
        // A conversation not analysed yet (or whose analysis failed, or with analytics off) has no pill.
        status={analysed ? "unresolved" : undefined}
        appearance={conversation.appearance}
        language={c.language}
        started={c.started}
        bot={sample.bot}
        notices={conversation.notices}
        items={itemsFor(ctx.lang, admin)}
        counts={c.counts}
        showCost={admin}
        usage={
          admin ? { model: usage.model, tokens: usage.tokens[ctx.lang], cost: usage.cost[ctx.lang], credits: usage.credits[ctx.lang] } : undefined
        }
        calls={admin ? { rows: modelCalls[ctx.lang], truncated: false, texts: dictionary(ctx.lang).conversations.detail.calls } : undefined}
        analysis={{
          view,
          settingsHref: admin ? stateHref(ctx, "analytics-off", `${T}/settings`) : undefined,
          texts: c.analysis,
        }}
        backHref={stateHref(ctx, role, `${T}/conversations`)}
        deleteAction={noop}
        texts={c.texts}
      />
    </ShellB>
  );
}

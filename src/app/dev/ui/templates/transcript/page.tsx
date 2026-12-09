import { TranscriptTemplate } from "@/ui/templates/transcript/TranscriptTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { sample } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { conversation, itemsFor } from "./_sample";

const STATES = ["admin", "client"] as const;

/** TranscriptTemplate: ?state=admin (model, tokens, cost, tool names and details) | client (tool calls as a summary only). */
export default async function TranscriptGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/transcript`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const admin = state === "admin";
  const { usage } = conversation;

  return (
    <ShellB
      ctx={ctx}
      role={state}
      current="conversations"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <TranscriptTemplate
        title={conversation.title}
        status="unresolved"
        appearance={conversation.appearance}
        language={c.language}
        started={c.started}
        bot={sample.bot}
        notices={conversation.notices}
        items={itemsFor(ctx.lang, admin)}
        counts={c.counts}
        showCost={admin}
        usage={admin ? { model: usage.model, tokens: usage.tokens[ctx.lang], cost: usage.cost[ctx.lang] } : undefined}
        backHref={stateHref(ctx, state, `${T}/conversations`)}
        deleteAction={noop}
        texts={c.texts}
      />
    </ShellB>
  );
}

import { ConversationsListTemplate } from "@/ui/templates/conversations/ConversationsListTemplate";

import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { allConversations, appearanceOptions, botOptions, faroConversations, range } from "./_sample";

const STATES = ["admin", "client", "empty", "loading", "error"] as const;

/** ConversationsListTemplate: ?state=admin | client | empty | loading | error. */
export default async function ConversationsGallery({ searchParams }: { searchParams: SearchParams }) {
  const path = `${T}/conversations`;
  const ctx = await galleryContext(searchParams, path);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const admin = state !== "client";
  const scope = admin ? "admin" : "client";
  const transcript = stateHref(ctx, scope, `${T}/transcript`);
  const rows = (admin ? allConversations(ctx.lang) : faroConversations(ctx.lang)).map((row) => ({
    ...row,
    href: transcript,
    // Never hand a cost to a client user's list.
    cost: admin ? row.cost : undefined,
  }));
  const here = stateHref(ctx, state);

  return (
    <ShellB
      ctx={ctx}
      role={scope}
      current="conversations"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <ConversationsListTemplate
        rows={state === "empty" ? [] : rows}
        showCost={admin}
        loading={state === "loading"}
        error={state === "error" ? { retryHref: here } : undefined}
        filterAction={path}
        filters={{
          bot: admin ? { options: [{ value: "", label: c.allBots }, ...botOptions], value: "" } : undefined,
          appearance: { options: [{ value: "", label: c.allAppearances }, ...appearanceOptions], value: "" },
          // The real page keeps its status tab here; the gallery keeps its ?state=.
          hidden: state === "admin" ? undefined : { state },
          from: range.from,
          to: range.to,
          status: [
            { key: "all", label: c.status.all, href: here, current: true },
            { key: "unresolved", label: c.status.unresolved, href: `${here}#unresolved` },
            { key: "resolved", label: c.status.resolved, href: `${here}#resolved` },
          ],
        }}
        pagination={{
          label: c.pages,
          status: c.page,
          previous: { label: c.previous, disabled: true },
          next: { label: c.next, href: `${here}#page-2` },
        }}
        emptyAction={state === "empty" ? { href: here, label: c.clearFilters } : undefined}
        texts={{ ...c.texts, listMeta: state === "admin" || state === "client" ? c.listMeta[scope] : undefined }}
      />
    </ShellB>
  );
}

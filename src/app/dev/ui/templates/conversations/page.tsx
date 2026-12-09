import { ConversationsListTemplate } from "@/ui/templates/conversations/ConversationsListTemplate";

import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { count } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { allConversations, analysedAll, analysedFaro, appearanceOptions, botOptions, faroConversations, flaggedOnly, range, unresolvedOnly } from "./_sample";

const STATES = [
  "admin",
  "client",
  "unresolved",
  "flagged",
  "client-unresolved",
  "client-flagged",
  "unresolved-empty",
  "flagged-empty",
  "analytics-off",
  "empty",
  "loading",
  "error",
] as const;

/**
 * ConversationsListTemplate: ?state=admin | client (Todas, with the analysis pill, intent and flag) |
 * unresolved | flagged (the admin's tabs) | client-unresolved | client-flagged | unresolved-empty |
 * flagged-empty (a tab with nothing in it) | analytics-off (stage 3: no tabs, no pills) | empty | loading | error.
 */
export default async function ConversationsGallery({ searchParams }: { searchParams: SearchParams }) {
  const path = `${T}/conversations`;
  const ctx = await galleryContext(searchParams, path);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const admin = !state.startsWith("client");
  const scope = admin ? "admin" : "client";
  const tab = state.includes("unresolved") ? "unresolved" : state.includes("flagged") ? "flagged" : "all";
  const tabEmpty = state.endsWith("-empty");
  const analyticsOff = state === "analytics-off";
  const transcript = stateHref(ctx, scope, `${T}/transcript`);

  const all = analyticsOff ? (admin ? allConversations(ctx.lang) : faroConversations(ctx.lang)) : admin ? analysedAll(ctx.lang) : analysedFaro(ctx.lang);
  // Stage 3 had a status from the first sample; with analytics off there is none.
  const base = analyticsOff ? all.map((row) => ({ ...row, status: undefined, topic: undefined })) : all;
  const shown = tab === "unresolved" ? unresolvedOnly(base) : tab === "flagged" ? flaggedOnly(base) : base;
  const rows = (tabEmpty ? [] : shown).map((row) => ({
    ...row,
    href: transcript,
    // Never hand a cost to a client user's list.
    cost: admin ? row.cost : undefined,
  }));
  const here = stateHref(ctx, state);
  const tabState = (key: "all" | "unresolved" | "flagged") => (key === "all" ? scope : admin ? key : `client-${key}`);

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
          // With analytics off the conversations have no status, so there are no tabs.
          status: analyticsOff
            ? undefined
            : (["all", "unresolved", "flagged"] as const).map((key) => ({
                key,
                label: c.status[key],
                href: stateHref(ctx, tabState(key)),
                current: key === tab,
              })),
        }}
        pagination={
          state === "empty" || tabEmpty
            ? undefined
            : {
                label: c.pages,
                status: c.page,
                previous: { label: c.previous, disabled: true },
                next: { label: c.next, href: `${here}#page-2` },
              }
        }
        emptyAction={state === "empty" || tabEmpty ? { href: stateHref(ctx, scope), label: tabEmpty ? c.allTab : c.clearFilters } : undefined}
        texts={{
          ...c.texts,
          empty: tab === "all" ? c.texts.empty : c.emptyTab[tab],
          listMeta: tab === "all" ? (state === "admin" || state === "client" || analyticsOff ? c.listMeta[scope] : undefined) : tabEmpty ? undefined : c.tabMeta(count(ctx.lang, rows.length)),
        }}
      />
    </ShellB>
  );
}
